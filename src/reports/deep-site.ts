import { z } from 'zod'
import { largeId } from './crawl-large.js'
import { withAudienceInput } from './deep-search-audience.js'
import { canonicalReport } from './deep-site-canonical.js'
import {
  freshnessReport,
  linkSuggestionsReport,
  schemaReport,
} from './deep-site-content.js'
import { hreflangReport } from './deep-site-hreflang.js'
import { indexNowReport } from './deep-site-indexnow.js'
import { linkTiersReport } from './link-tiers.js'
import { returnStates, savedHreflang } from './saved-hreflang.js'
import { day, define, site, url } from './shared.js'

const scope = {
  url: url.optional().describe('Start URL to crawl (same origin)'),
  urls: z
    .array(url)
    .min(1)
    .max(100)
    .optional()
    .describe('Explicit pages to check instead of crawling'),
  maxPages: z.number().int().min(1).max(500).optional(),
  maxDepth: z.number().int().min(0).max(10).optional(),
  seedSitemaps: z
    .boolean()
    .optional()
    .describe('Queue sitemap URLs too (default true)'),
}
const needsScope = (v: { url?: string; urls?: string[] }) =>
  !!v.url || !!v.urls?.length
const scopeMessage = { message: 'Provide url (to crawl) or urls.' }
const maxTargets = z.number().int().min(0).max(500).optional()

export const reports = [
  define({
    id: 'site.schema-validate',
    category: 'site',
    requires: ['web'],
    description:
      'Check JSON-LD against Google rich-result required and recommended properties for common types (Article, FAQPage, HowTo, Product/Offer, BreadcrumbList, Organization, LocalBusiness, Person, Event, Recipe, VideoObject, SoftwareApplication, Review/AggregateRating). Presence and format checks, not eligibility.',
    schema: z.strictObject(scope).refine(needsScope, scopeMessage),
    run: (input, ctx) => schemaReport(input, ctx),
  }),
  define({
    id: 'site.hreflang',
    category: 'site',
    requires: ['web'],
    description:
      'Validate hreflang codes, self references, return links, conflicts, x-default and target health across HTML, HTTP Link headers and sitemaps. Supply a completed crawlId for offline analysis by language and return status.',
    schema: z
      .strictObject({
        ...scope,
        sitemap: url.optional().describe('Sitemap with xhtml:link alternates'),
        maxTargets,
        crawlId: largeId.optional(),
        limit: z
          .number()
          .int()
          .min(1)
          .max(50)
          .optional()
          .describe('Saved alternate rows per page, default 25'),
        offset: z
          .number()
          .int()
          .min(0)
          .max(300000000)
          .optional()
          .describe('Matching saved rows to skip'),
        problemsOnly: z
          .boolean()
          .optional()
          .describe('Saved rows with findings only'),
        language: z
          .string()
          .trim()
          .min(1)
          .max(40)
          .optional()
          .describe('Exact alternate label, ignoring case, in saved results'),
        channel: z
          .enum(['page', 'sitemap'])
          .optional()
          .describe('Saved page or sitemap declarations'),
        returnStatus: z
          .enum(returnStates)
          .optional()
          .describe('Saved return-link verdict'),
      })
      .refine(
        (v) =>
          v.crawlId
            ? [
                v.sitemap,
                v.urls,
                v.maxDepth,
                v.maxPages,
                v.seedSitemaps,
                v.maxTargets,
              ].every((x) => x === undefined)
            : needsScope(v) &&
              [
                v.limit,
                v.offset,
                v.problemsOnly,
                v.channel,
                v.language,
                v.returnStatus,
              ].every((x) => x === undefined),
        {
          message:
            'Provide url or urls for a live check. Use crawlId with an optional exact start url and saved filters for offline analysis.',
        },
      ),
    run: (input, ctx) =>
      input.crawlId
        ? savedHreflang(input.crawlId, input, ctx)
        : hreflangReport(input, ctx),
  }),
  define({
    id: 'site.canonicals',
    category: 'site',
    requires: ['web'],
    description:
      'Check canonical chains, loops, conflicts, redirects, noindex, errors, blocked targets, URL mismatches, sitemaps and internal links. Use crawlId for an offline graph of a completed large crawl including HTTP Link declarations.',
    schema: z
      .strictObject({
        ...scope,
        maxTargets,
        crawlId: largeId.optional(),
        limit: z
          .number()
          .int()
          .min(1)
          .max(50)
          .optional()
          .describe('Saved rows per page, default 25'),
        offset: z
          .number()
          .int()
          .min(0)
          .max(1000000)
          .optional()
          .describe('Skip this many matching saved rows'),
        problemsOnly: z
          .boolean()
          .optional()
          .describe('Only saved pages with findings'),
      })
      .refine(
        (v) =>
          v.crawlId
            ? [
                v.urls,
                v.maxDepth,
                v.maxPages,
                v.seedSitemaps,
                v.maxTargets,
              ].every((x) => x === undefined)
            : needsScope(v) &&
              [v.limit, v.offset, v.problemsOnly].every((x) => x === undefined),
        {
          message:
            'Use url or urls for a live check. Use crawlId with optional start url, limit, offset and problemsOnly for saved analysis.',
        },
      ),
    run: (input, ctx) => canonicalReport(input, ctx),
  }),
  define({
    id: 'site.freshness',
    category: 'site',
    requires: ['web'],
    description:
      'Compare declared publication and update dates with sitemap lastmod and HTTP Last-Modified. Flags stale pages, conflicting or future dates, generated sitemap lastmod, outdated title years, and old pages with time-sensitive wording.',
    schema: z
      .strictObject({
        ...scope,
        staleDays: z.number().int().min(30).max(3650).optional(),
        sensitiveDays: z.number().int().min(14).max(3650).optional(),
      })
      .refine(needsScope, scopeMessage),
    run: (input, ctx) => freshnessReport(input, ctx),
  }),
  define({
    id: 'site.link-suggestions',
    category: 'site',
    requires: ['web'],
    description:
      'Suggest internal links (source page, target page, anchor text) from TF-IDF content similarity across a crawl, skipping pairs already linked. Optional Search Console demand boosts targets with impressions.',
    schema: z
      .strictObject({
        ...scope,
        maxPages: z.number().int().min(2).max(300).optional(),
        site: site.optional(),
        startDate: day.optional(),
        endDate: day.optional(),
        minScore: z.number().min(0).max(1).optional(),
        maxSuggestions: z.number().int().min(1).max(500).optional(),
        perSource: z.number().int().min(1).max(20).optional(),
      })
      .refine(needsScope, scopeMessage),
    run: (input, ctx) => linkSuggestionsReport(input, ctx),
  }),
  withAudienceInput(
    define({
      id: 'site.link-tiers',
      category: 'site',
      requires: ['web'],
      description:
        'Plan internal links toward your money pages. Sorts related pages into tiers by search demand, page value and topic match, then lists the missing body links up to each money page with anchor text and the passage to edit, and pages that send too many links down. Menu and footer links are counted apart. Search Console is optional.',
      schema: z.strictObject({
        ...scope,
        moneyPages: z
          .array(url)
          .min(1)
          .max(10)
          .describe('Tier 1: the pages that should earn customers'),
        site: site.optional(),
        startDate: day
          .optional()
          .describe('Defaults to 90 days ending 3 days ago, at most 490 days'),
        endDate: day.optional(),
        pageData: z
          .array(
            z.strictObject({
              url,
              impressions: z.number().min(0).max(1e12).optional(),
              value: z.number().min(0).max(1e12).optional(),
              phrases: z
                .array(z.string().trim().min(2).max(100))
                .min(1)
                .max(10)
                .optional(),
            }),
          )
          .min(1)
          .max(2000)
          .optional()
          .describe(
            'What you know per page. value can be conversions or pipeline, in one unit. impressions replaces site. phrases are tried first as anchor text.',
          ),
        tier2Pages: z
          .array(url)
          .min(1)
          .max(50)
          .optional()
          .describe('Pages you want in tier 2 whatever their score'),
        tier2PerMoneyPage: z
          .number()
          .int()
          .min(1)
          .max(50)
          .optional()
          .describe('Default: a quarter of the group, from 2 to 10'),
        exclude: z
          .array(z.string().min(1).max(4096))
          .min(1)
          .max(50)
          .optional()
          .describe(
            'URLs or path patterns to leave unread, such as /careers/*',
          ),
        minSimilarity: z
          .number()
          .min(0)
          .max(1)
          .optional()
          .describe('Topic match needed to place a page, default 0.15'),
        maxDownLinks: z
          .number()
          .int()
          .min(0)
          .max(400)
          .optional()
          .describe(
            'Body links to lower tiers before a page is flagged, default 10',
          ),
        maxSuggestions: z.number().int().min(1).max(500).optional(),
      }),
      run: (input, ctx) => linkTiersReport(input, ctx),
    }),
  ),
  define({
    id: 'site.indexnow',
    category: 'site',
    requires: ['web'],
    description:
      'Prepare an IndexNow notification for changed URLs (a list, or sitemap URLs with lastmod since a date) and verify the key file. Dry run by default; only submit: true sends it. Use expectedBatch to detect changes to the approved URL list.',
    schema: z.strictObject({
      url: url.describe('Site URL; submitted URLs must share its host'),
      urls: z.array(url).min(1).max(10000).optional(),
      sitemap: url.optional(),
      since: day
        .optional()
        .describe('Only sitemap URLs with lastmod on or after'),
      key: z
        .string()
        .regex(/^[a-zA-Z0-9-]{8,128}$/)
        .optional()
        .describe('IndexNow key; defaults to INDEXNOW_KEY'),
      keyLocation: url.optional(),
      expectedBatch: z
        .string()
        .regex(/^[a-f0-9]{64}$/)
        .optional()
        .describe(
          'Optional batchDigest from the reviewed dry run. A different ordered list stops before submission.',
        ),
      submit: z
        .boolean()
        .optional()
        .describe('Send the notification. Default false (dry run).'),
      maxUrls: z.number().int().min(1).max(10000).optional(),
    }),
    run: (input, ctx) => indexNowReport(input, ctx),
  }),
]
