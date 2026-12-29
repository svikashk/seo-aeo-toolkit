import { z } from 'zod'
import {
  dateRange,
  GENERATIVE_AI_START,
  googleSites,
  searchConsoleAi,
} from '../google.js'
import { failure, GwgError, report } from '../model.js'
import { aiTotals, analyzeAiInsights } from './ai-insights-analysis.js'
import { aiSeries } from './search-ai-analysis.js'
import {
  addDays,
  define,
  isoDay,
  resolveWindow,
  site,
  window,
} from './shared.js'

export const aiType = z.enum(['web', 'webMultimodal', 'discover'])
const groups = z
  .array(
    z.strictObject({
      group: z.string().trim().min(1).max(240),
      impressions: z.number().int().nonnegative(),
      share: z
        .string()
        .max(30)
        .nullable()
        .describe('The displayed 20-point range, or null when missing.'),
    }),
  )
  .min(1)
  .max(250)
const pages = z
  .array(
    z.strictObject({
      page: z.string().url().max(2048),
      title: z.string().max(500).optional(),
      query: z.string().max(500).optional(),
      answer: z
        .boolean()
        .optional()
        .describe('Did you verify a direct answer? Omit if unknown.'),
      proof: z
        .boolean()
        .optional()
        .describe('Did you verify supporting evidence? Omit if unknown.'),
    }),
  )
  .max(3000)

export const reports = [
  define({
    id: 'search.ai-insights',
    category: 'ai',
    requires: [],
    description:
      'Compare Google AI impression share ranges by query group from supplied Search Console Insights rows. Suggest pages to review using page paths, titles and Web queries.',
    schema: z.strictObject({
      groups: groups.describe(
        'Current groups from the Insights card. Include group, impressions and share.',
      ),
      previous: groups
        .optional()
        .describe(
          'Earlier groups from the same property and filters for an equal preceding period.',
        ),
      pages: pages
        .optional()
        .describe(
          'Candidate page URLs and optional title, query, answer and proof checks.',
        ),
    }),
    run: async (input) => {
      try {
        const data = analyzeAiInsights(input)
        const gaps = []
        if (data.earlierOnly.length)
          gaps.push('Earlier-only groups have no observed current share.')
        if (data.groups.some((r) => !r.share))
          gaps.push(
            'Some groups have no reported range. Missing shares are unknown.',
          )
        return report(
          'search.ai-insights',
          data,
          gaps,
          [],
          [
            'Manually supplied Insights rows. Verify dates and filters. Matching uses exact group labels ignoring spacing and case. A label can change.',
            'Review the two lowest ranges and declines first. Suggestions use words shared with the supplied pages. Google does not identify which page earned each group impression.',
          ],
        )
      } catch (error) {
        throw new GwgError(
          'INVALID_INPUT',
          error instanceof Error
            ? error.message
            : 'Check the supplied groups and pages.',
        )
      }
    },
  }),
  define({
    id: 'search.ai-properties',
    category: 'ai',
    requires: ['google-search-console'],
    description:
      'Compare Google AI clicks, impressions and CTR across selected verified website, YouTube, Instagram, TikTok and X properties. Use exact identifiers from google.sites.',
    schema: z.strictObject({
      sites: z
        .array(site)
        .min(1)
        .max(10)
        .describe(
          'Up to 10 distinct siteUrl values from google.sites, including sc-creator-profile: identifiers.',
        ),
      searchType: aiType
        .optional()
        .describe('One Google surface for all properties. Defaults to web.'),
      ...window,
    }),
    run: async (input, ctx) => {
      for (const d of [input.startDate, input.endDate])
        if (d !== undefined) dateRange(d, d)
      const w = resolveWindow(input, ctx)
      if (
        w.startDate < GENERATIVE_AI_START ||
        w.endDate > addDays(isoDay(ctx.now ?? new Date()), -3)
      )
        throw new GwgError(
          'INVALID_DATE',
          'Use dates from May 18, 2026 ending at least three days ago.',
        )
      if (new Set(input.sites).size !== input.sites.length)
        throw new GwgError('INVALID_PROPERTY', 'Choose each property once.')
      const listed = await googleSites(ctx.google)
      const searchType = input.searchType ?? 'web'
      const reasons: string[] = []
      const properties = []
      let requests = 1
      if (listed.data.truncated)
        reasons.push('The Sites API list was limited to 1,000 entries.')
      for (const site of input.sites) {
        const entry = listed.data.sites.find((s) => s.siteUrl === site)
        const meta = entry?.platformProperty
        const platform = site.startsWith('sc-creator-profile:')
          ? typeof meta?.platform === 'string'
            ? meta.platform.slice(0, 60)
            : 'Profile'
          : 'Website'
        const handle =
          typeof meta?.handle === 'string' ? meta.handle.slice(0, 250) : null
        const base = { site, platform, handle, searchType }
        let reason: string
        if (
          !entry ||
          !['siteOwner', 'siteFullUser', 'siteRestrictedUser'].includes(
            entry.permissionLevel,
          )
        ) {
          reason = 'Missing or unverified in google.sites'
        } else {
          try {
            const result = await searchConsoleAi(
              { site, searchType, ...w, dimensions: ['date'], maxRows: 500 },
              ctx.google,
            )
            requests += result.requests
            const days = aiSeries(
              result.rows.map((r) => ({ ...r, date: r.keys[0] ?? '' })),
              w,
            )
            const counts = aiTotals(days)
            if (counts) {
              if (days.length < w.days)
                reasons.push(
                  site +
                    ' has missing dates. Compare observed totals with care.',
                )
              properties.push({
                ...base,
                ...counts,
                days: days.length,
                missingDays: w.days - days.length,
                status: days.length === w.days ? 'observed' : 'partial',
              })
              continue
            }
            reason = 'No observed daily rows'
          } catch (error) {
            reason = `Data unavailable (${failure(error).code})`
          }
        }
        reasons.push(`${site} ${reason}`)
        properties.push({
          ...base,
          clicks: null,
          impressions: null,
          ctr: null,
          days: 0,
          missingDays: w.days,
          status: reason,
        })
      }
      const result = report(
        'search.ai-properties',
        { properties, window: w, searchType, requests },
        reasons,
        [],
        [
          'Counts cover returned dates only. Platform history starts at verification. Property scopes may overlap, so the rows are kept separate. Request counts include completed reads.',
        ],
      )
      if (!properties.some((p) => p.days))
        result.coverage.status = 'unavailable'
      return result
    },
  }),
]
