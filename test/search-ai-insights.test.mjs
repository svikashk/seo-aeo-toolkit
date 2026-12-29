import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  aiWeek,
  analyzeAiInsights,
  renderReport,
  runReport,
  searchConsoleAi,
} from '../dist/index.js'

const site = 'sc-domain:example.com',
  profile = 'sc-creator-profile:youtube.com/channel/example'
const now = new Date('2026-12-18T00:00:00Z')
const window = { startDate: '2026-12-01', endDate: '2026-12-14' }
const date = (i) => `2026-12-${String(i + 1).padStart(2, '0')}`
const row = (name, i = 10) => ({
  keys: [name],
  impressions: i,
  clicks: 1,
  ctr: 1 / i,
})
function setup(log, omit = false) {
  return {
    now,
    google: {
      accessToken: 'fixture',
      fetch: async (url, init) => {
        if (!init.body)
          return Response.json({
            siteEntry: [
              { siteUrl: site, permissionLevel: 'siteOwner' },
              {
                siteUrl: profile,
                permissionLevel: 'siteFullUser',
                platformProperty: { platform: 'YOUTUBE', handle: '@example' },
              },
              {
                siteUrl: 'sc-domain:unverified',
                permissionLevel: 'siteUnverifiedUser',
              },
            ],
          })
        const req = JSON.parse(init.body)
        log.push([decodeURIComponent(url), req])
        const d = req.dimensions[0]
        if (d === 'date')
          return Response.json({
            rows: Array.from({ length: omit ? 13 : 14 }, (_, i) =>
              row(date(i), i < 7 ? 20 : 10),
            ),
          })
        if (d === 'country')
          return Response.json({ rows: [row('usa', 10), row('ind', 15)] })
        if (d === 'device') return Response.json({ rows: [row('DESKTOP', 25)] })
        const rows = [
          row('https://example.com/blog/a', 10),
          row('https://example.com/blog/b', 15),
        ]
        return Response.json({
          rows: req.scope ? rows : rows.map((r) => ({ ...r, position: 3 })),
        })
      },
    },
  }
}
test('AI properties uses user-selected, verified site identifiers and daily sums', async () => {
  const log = []
  const r = await runReport(
    'search.ai-properties',
    {
      ...window,
      sites: [site, profile, 'sc-domain:unverified', 'sc-domain:other'],
      searchType: 'discover',
    },
    setup(log),
  )
  assert.equal(log.length, 2)
  assert.ok(log[1][0].includes(profile))
  assert.ok(
    log.every(
      ([, q]) =>
        q.scope === 'generativeAi' &&
        q.type === 'discover' &&
        q.dimensions[0] === 'date',
    ),
  )
  const [web, social, noAccess, missing] = r.data.properties
  assert.equal(web.clicks, 14)
  assert.equal(social.handle, '@example')
  assert.equal(social.impressions, 210)
  assert.equal(social.ctr, 14 / 210)
  assert.equal(noAccess.clicks, null)
  assert.equal(missing.impressions, null)
  assert.match(renderReport(r, 'csv'), /YOUTUBE/)
  assert.equal(r.coverage.status, 'partial')
  await assert.rejects(
    runReport('search.ai-properties', { sites: [site, site] }, setup([])),
    /once/,
  )
})
test('one failing property preserves others and does not leak request errors', async () => {
  const ctx = setup([], true),
    ok = ctx.google.fetch
  ctx.google.fetch = (u, o) =>
    decodeURIComponent(u).includes(profile)
      ? Promise.reject(Error('secret'))
      : ok(u, o)
  const r = await runReport(
    'search.ai-properties',
    { ...window, sites: [site, profile] },
    ctx,
  )
  assert.equal(r.data.properties[0].missingDays, 1)
  assert.equal(r.data.properties[1].clicks, null)
  assert.doesNotMatch(JSON.stringify(r), /secret/)
})
test('AI traffic by surface keeps separate views, dates and CTR denominators', async () => {
  for (const searchType of ['web', 'discover', 'webMultimodal']) {
    const log = []
    const r = await runReport(
      'search.ai-features',
      {
        site,
        ...window,
        searchType,
        weeklyAlerts: true,
        breakdowns: ['country', 'device', 'section'],
      },
      setup(log),
    )
    const [geo, device, sections] = r.data.breakdowns
    assert.equal(geo.rows[0].label, 'ind')
    assert.equal(geo.rows[0].impressionChange, 0)
    assert.equal(sections.rows[0].previousImpressions, 25)
    assert.equal(device.rows[0].label, 'DESKTOP')
    assert.equal(sections.rows.length, 1)
    assert.equal(sections.rows[0].ctr, 2 / 25)
    assert.equal(r.data.weekly.changePct, -50)
    assert.ok(r.findings.some((f) => f.code === 'ai-weekly-decline'))
    assert.ok(log.every(([, q]) => q.type === searchType))
    assert.equal(r.data.requests, log.length)
    if (searchType !== 'web') {
      assert.ok(log.every(([, q]) => q.scope === 'generativeAi'))
      assert.equal(r.data.totals.aiShareOfImpressions, null)
    }
  }
  await assert.rejects(
    runReport(
      'search.ai-features',
      { site, searchType: 'discover', compareWeb: true },
      setup([]),
    ),
    /Web comparisons/,
  )
  await assert.rejects(
    searchConsoleAi({
      site,
      ...window,
      searchType: 'news',
      dimensions: ['date'],
    }),
    /supports? web/,
  )
})
test('weekly alerts require fourteen complete dates and a meaningful baseline', async () => {
  const r = await runReport(
    'search.ai-features',
    { site, ...window, weeklyAlerts: true },
    setup([], true),
  )
  assert.equal(r.data.weekly.status, 'incomplete')
  assert.deepEqual(r.data.weekly.missing, ['2026-12-14'])
  assert.equal(r.data.weekly.changePct, null)
  const days = Array.from({ length: 14 }, (_, i) => ({
    date: date(i),
    clicks: 1,
    impressions: i < 7 ? 5 : 30,
  }))
  assert.equal(aiWeek(days, window.endDate).status, 'below minimum')
  assert.equal(aiWeek(days, window.endDate, 20).status, 'growth')
})
test('AI groups compare only reported bands, rank review rows and suggest candidate edits without fetching', async () => {
  const groups = [
    { group: 'Lead routing', impressions: 300, share: '20-40%' },
    { group: 'no share', impressions: 10, share: null },
    { group: 'candidate', impressions: 999, share: '80-100%' },
  ]
  const previous = [
    { group: 'lead  routing', impressions: 250, share: '60–80%' },
    { group: 'missing', impressions: 120, share: '0-20%' },
  ]
  const pages = [
    { page: 'https://example.com/lead-routing/', proof: false, answer: true },
  ]
  const r = await runReport('search.ai-insights', { groups, previous, pages })
  const [first] = r.data.groups
  assert.equal(first.change, 'Down')
  assert.equal(first.impressionChange, 50)
  assert.equal(first.page, pages[0].page)
  assert.match(first.action, /worked example/)
  assert.equal(r.data.reviewCount, 1)
  assert.equal(r.data.earlierOnly[0].group, 'missing')
  assert.equal(r.data.groups[2].change, 'Unknown')
  assert.match(renderReport(r, 'csv'), /Lead routing/)
  assert.throws(
    () => analyzeAiInsights({ groups: [...groups, ...groups] }),
    /distinct/,
  )
  assert.throws(
    () => analyzeAiInsights({ groups: [{ ...groups[0], share: '35%' }] }),
    /range/,
  )
  assert.equal(
    analyzeAiInsights({
      groups,
      pages: [...pages, { page: 'https://example.com/lead-routing' }],
    }).groups[0].page,
    null,
  )
})
