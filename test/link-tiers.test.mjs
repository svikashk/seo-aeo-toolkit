import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CrawlSession } from '../dist/crawl.js'
import { inspectHtml } from '../dist/html.js'
import { Network, renderReport, runReport } from '../dist/index.js'

const base = 'https://www.example.com'
const u = (path) => `${base}${path}`
const now = new Date('2026-12-07T00:00:00Z')

// Every page shares a menu that links to the money page and the guides.
const menu =
  '<header><nav><a href="/crm/">CRM software</a> <a href="/guides/">Guides</a></nav></header>'
const crm =
  'Our sales crm keeps every deal, contact and pipeline stage in one shared place for small sales teams.'
const page = (title, body, head = '') =>
  `<html><head><title>${title}</title>${head}</head><body>${menu}<main><h1>${title}</h1>${body}</main><footer><a href="/privacy/">Privacy</a></footer></body></html>`
const site = () => ({
  '/': page('Example', '<p>Welcome to the example company homepage.</p>'),
  '/crm/': page('CRM software', `<p>${crm}</p>`),
  '/guides/': page('Guides', '<p>Practical reading about sales work.</p>'),
  '/guides/pipeline/': page(
    'Pipeline stages guide',
    `<p>${crm}</p><p>Most teams pick a CRM software plan before they agree on what each pipeline stage means.</p>`,
  ),
  '/guides/contacts/': page(
    'Contact management guide',
    `<p>${crm}</p><p>Read the <a href="/crm/">sales crm</a> page to see how contact records work.</p>`,
  ),
  '/guides/deals/': page(
    'Deal tracking guide',
    `<p>${crm}</p><p>A pipeline stages guide helps a sales team track each deal from the first call.</p>`,
  ),
  '/guides/forecast/': page(
    'Sales forecast guide',
    `<p>${crm}</p><p>Forecast each deal from its pipeline stage.</p>`,
  ),
  '/recipes/soup/': page(
    'Tomato soup',
    '<p>Roast tomatoes, garlic and basil, then simmer the soup slowly for an hour.</p>',
  ),
  '/privacy/': page('Privacy', '<p>How we handle personal data.</p>'),
})

function mock(t, pages, status = {}) {
  t.mock.method(CrawlSession.prototype, 'beforePage', async () => {})
  t.mock.method(Network.prototype, 'get', async (url) => {
    const path = new URL(url).pathname
    const moved = status[path]?.to
    const at = moved ?? path
    const robots = path === '/robots.txt'
    const map = path === '/sitemap.xml'
    const body = robots
      ? 'User-agent: *\nAllow: /'
      : map
        ? `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${Object.keys(
            pages,
          )
            .map((p) => `<url><loc>${u(p)}</loc></url>`)
            .join('')}</urlset>`
        : (pages[at] ?? 'missing')
    return {
      url: u(at),
      status: robots || map || pages[at] ? (status[path]?.code ?? 200) : 404,
      headers: {
        'content-type': robots
          ? 'text/plain'
          : map
            ? 'application/xml'
            : 'text/html',
      },
      body,
      bytes: body.length,
      redirects: moved ? [{ url, status: 301 }] : [],
    }
  })
}
const run = (params = {}, ctx = {}) =>
  runReport(
    'site.link-tiers',
    { moneyPages: [u('/crm/')], ...params },
    { now, ...ctx },
  )
const tierOf = (r, path) => r.data.pages.find((p) => p.url === u(path))?.tier
const codes = (r, code) =>
  r.findings.filter((f) => f.code === code).map((f) => f.url)

/** Search Console stub: rows for page totals and for page x query. */
const google = (byPage, byQuery = []) => ({
  accessToken: 't',
  fetch: async (_url, init) => {
    const { dimensions } = JSON.parse(init.body)
    const rows = dimensions.includes('query')
      ? byQuery.map(([path, query, impressions]) => ({
          keys: dimensions.map((d) => (d === 'page' ? u(path) : query)),
          clicks: 0,
          impressions,
          ctr: 0,
          position: 9,
        }))
      : Object.entries(byPage).map(([path, impressions]) => ({
          keys: [u(path)],
          clicks: 1,
          impressions,
          ctr: 0,
          position: 9,
        }))
    return new Response(JSON.stringify({ rows }), { status: 200 })
  },
})

test('link regions separate menus and site chrome from article text', () => {
  const html = `<body>
    <header><a href="/a">menu</a></header>
    <main><nav><a href="/b">crumb</a></nav>
      <article><header><a href="/c">byline</a></header>
        <h2>A heading with <a href="/d">a link</a> and more than eight words in it</h2>
        <p>Teams compare <a href="/e">linked words</a> before they choose a plan for the whole company.</p>
        <p>Too short.</p><p hidden>Hidden text never counts as a place to put another link.</p>
        <aside><a href="/f">callout</a></aside><footer><a href="/g">tags</a></footer>
      </article>
      <aside><a href="/h">sidebar</a></aside></main>
    <div role="contentinfo"><a href="/i">legal</a></div></body>`
  const response = {
    url: u('/x'),
    status: 200,
    headers: {},
    body: `<html>${html}</html>`,
    bytes: 1,
    redirects: [],
  }
  const p = inspectHtml(response, { keepLinkContext: true })
  assert.deepEqual(p.linkContext.regions, [
    'header',
    'navigation',
    'content',
    'content',
    'content',
    'content',
    'content',
    'aside',
    'footer',
  ])
  assert.equal(p.linkContext.passages.length, 1)
  assert.match(p.linkContext.passages[0], /^Teams compare \0+ before they/)
  assert.match(p.linkContext.contentText, /linked words/)
  assert.doesNotMatch(p.linkContext.contentText, /menu|sidebar|legal|Hidden/)
  assert.equal(inspectHtml(response).linkContext, undefined)
})

test('a menu link never counts as support, and a missing body link names the sentence to edit', async (t) => {
  mock(t, site())
  const r = await run()
  const [group] = r.data.groups
  assert.equal(group.bodyLinksIn, 1)
  assert.ok(group.menuLinksIn >= 7)
  const s = r.data.suggestions.find(
    (x) => x.source === u('/guides/pipeline/') && x.target === u('/crm/'),
  )
  assert.equal(s.kind, 'up')
  assert.equal(s.anchor, 'CRM software')
  assert.equal(s.anchorFound, true)
  assert.match(s.passage, /pick a CRM software plan/)
  assert.ok(codes(r, 'tier-link-missing').includes(u('/guides/pipeline/')))
  assert.ok(
    !r.data.suggestions.some(
      (x) => x.source === u('/guides/contacts/') && x.target === u('/crm/'),
    ),
    'an existing body link is not suggested again',
  )
  const [header, first] = renderReport(r, 'csv').split('\n')
  assert.match(header, /^source,target,kind,.*anchor,.*passage/)
  assert.ok(first.startsWith(r.data.suggestions[0].source))
  assert.equal(
    group.bodyLinksInAfterPlan,
    1 + r.data.suggestions.filter((x) => x.target === u('/crm/')).length,
  )
})

test('off-topic, utility and home pages stay out, whatever their search demand', async (t) => {
  mock(t, site())
  const r = await run(
    { site: `${base}/` },
    { google: google({ '/recipes/soup/': 90000, '/guides/pipeline/': 40 }) },
  )
  assert.equal(tierOf(r, '/recipes/soup/'), undefined)
  assert.ok(r.data.unplaced.some((p) => p.url === u('/recipes/soup/')))
  const reasons = Object.fromEntries(
    r.data.excluded.map((e) => [new URL(e.url).pathname, e.reason]),
  )
  assert.equal(reasons['/'], 'homepage')
  assert.equal(reasons['/privacy/'], 'utility page')
})

test('search demand and page value decide which supporting page is tier 2', async (t) => {
  mock(t, site())
  const one = { tier2PerMoneyPage: 1, exclude: ['/guides/'] }
  const tier2 = (r) =>
    r.data.pages.filter((p) => p.tier === 2).map((p) => new URL(p.url).pathname)
  const searched = await run(
    { ...one, site: `${base}/` },
    { google: google({ '/guides/forecast/': 5000, '/guides/deals/': 3 }) },
  )
  assert.deepEqual(tier2(searched), ['/guides/forecast/'])
  assert.equal(searched.data.demandSource, 'search-console')
  assert.equal(searched.data.window.startDate, '2026-09-06')
  assert.equal(searched.data.skippedByExclude, 1)
  const valued = await run({
    ...one,
    pageData: [
      { url: u('/guides/deals/'), value: 12000 },
      { url: u('/nowhere/'), value: 5 },
    ],
  })
  assert.deepEqual(tier2(valued), ['/guides/deals/'])
  assert.equal(valued.data.demandSource, 'none')
  assert.ok(valued.coverage.reasons.some((x) => /1 pageData rows/.test(x)))
  const chosen = await run({ ...one, tier2Pages: [u('/guides/contacts/')] })
  assert.deepEqual(tier2(chosen), ['/guides/contacts/'])
  await assert.rejects(
    run({
      site: `${base}/`,
      pageData: [{ url: u('/guides/deals/'), impressions: 5 }],
    }),
    { code: 'INVALID_INPUT' },
  )
})

test('anchors prefer supplied phrases, skip agent-like queries and give one phrase to one page', async (t) => {
  const pages = site()
  pages['/guides/deals/'] = page(
    'Deal tracking guide',
    `<p>${crm}</p><p>Every team that tracks deals needs a deal desk checklist and a pipeline stages guide before the quarter ends.</p>`,
  )
  mock(t, pages)
  const r = await run(
    {
      site: `${base}/`,
      tier2PerMoneyPage: 1,
      tier2Pages: [u('/guides/pipeline/')],
    },
    {
      google: google({ '/guides/pipeline/': 100 }, [
        [
          '/guides/pipeline/',
          'comprehensive list of pipeline tools for sales teams, including pricing, reviews and integrations 2026',
          900,
        ],
        ['/guides/pipeline/', 'deal desk checklist', 50],
      ]),
    },
  )
  const up = r.data.suggestions.find(
    (s) => s.source === u('/guides/deals/') && s.kind === 'up',
  )
  assert.equal(up.target, u('/guides/pipeline/'))
  assert.equal(up.anchor, 'deal desk checklist')
  assert.equal(up.anchorBasis, 'query')

  const mine = await run({
    tier2Pages: [u('/guides/deals/')],
    pageData: [{ url: u('/crm/'), phrases: ['deal desk checklist'] }],
  })
  const own = mine.data.suggestions.find(
    (s) => s.source === u('/guides/deals/') && s.target === u('/crm/'),
  )
  assert.equal(own.anchor, 'deal desk checklist')
  assert.equal(own.anchorBasis, 'your phrase')

  // The same words already link to another page, so they cannot be reused.
  pages['/guides/forecast/'] = page(
    'Sales forecast guide',
    `<p>${crm}</p><p>Start with a <a href="/guides/pipeline/">deal desk checklist</a>.</p>`,
  )
  const taken = await run({
    tier2Pages: [u('/guides/deals/')],
    pageData: [{ url: u('/crm/'), phrases: ['deal desk checklist'] }],
  })
  assert.notEqual(
    taken.data.suggestions.find(
      (s) => s.source === u('/guides/deals/') && s.target === u('/crm/'),
    ).anchor,
    'deal desk checklist',
  )
})

test('redirected, slashless, tagged and canonical links reach the same page; nofollow does not count', async (t) => {
  const pages = site()
  const linkTo = (href, rel = '') =>
    page(
      'Pipeline stages guide',
      `<p>${crm}</p><p>See the <a href="${href}"${rel}>product page</a> for more.</p>`,
    )
  pages['/crm-copy/'] = page(
    'CRM software',
    `<p>${crm}</p>`,
    `<link rel="canonical" href="${u('/crm/')}">`,
  )
  mock(t, pages, { '/old-crm/': { to: '/crm/' } })
  const missing = async (href, rel) => {
    pages['/guides/pipeline/'] = linkTo(href, rel)
    const r = await run()
    return r.data.suggestions.find(
      (s) => s.source === u('/guides/pipeline/') && s.target === u('/crm/'),
    )
  }
  for (const href of [
    '/crm',
    '/crm/?utm_source=x',
    '/crm/#plans',
    '/crm-copy/',
  ])
    assert.equal(await missing(href), undefined, href)
  const nofollow = await missing('/crm/', ' rel="nofollow"')
  assert.match(nofollow.note, /Remove nofollow/)
  assert.equal(nofollow.anchor, 'product page')
})

test('pages that send too many links down are flagged, except section indexes', async (t) => {
  const pages = site()
  const guides = ['pipeline', 'contacts', 'deals', 'forecast']
  const list = guides
    .map((g) => `<li><a href="/guides/${g}/">the ${g} page</a></li>`)
    .join('')
  pages['/crm/'] = page('CRM software', `<p>${crm}</p><ul>${list}</ul>`)
  pages['/guides/'] = page('Guides', `<p>${crm}</p><ul>${list}</ul>`)
  mock(t, pages)
  const r = await run({
    maxDownLinks: 2,
    tier2PerMoneyPage: 1,
    tier2Pages: [u('/guides/')],
  })
  assert.deepEqual(codes(r, 'tier-down-links-heavy'), [u('/crm/')])
  const index = r.data.downLinks.find((d) => d.source === u('/guides/'))
  assert.equal(index.sectionIndex, true)
  const down = r.data.downLinks.find((d) => d.source === u('/crm/'))
  assert.equal(down.count, 5 - 1)
  assert.ok(down.links.every((l) => l.onlyBodyLink === false))
  const calm = await run({ tier2PerMoneyPage: 1 })
  assert.deepEqual(codes(calm, 'tier-down-links-heavy'), [])
})

test('a body link repeated on most pages counts as a template', async (t) => {
  const pages = site()
  for (const path of Object.keys(pages))
    pages[path] = pages[path].replace(
      '</main>',
      '<div><a href="/crm/">Start free</a></div></main>',
    )
  mock(t, pages)
  const r = await run()
  assert.equal(r.data.repeatedLinks[0].text, 'Start free')
  assert.equal(r.data.groups[0].bodyLinksIn, 1)
})

test('a link with no natural place says so and raises no finding', async (t) => {
  const pages = site()
  pages['/crm/deep/'] = page(
    'Field notes',
    '<p>Tomatoes, garlic and basil simmer slowly while nobody mentions anything else today.</p>',
  )
  mock(t, pages)
  const r = await run({ tier2Pages: [u('/crm/deep/')] })
  const row = r.data.pages.find((p) => p.url === u('/crm/deep/'))
  assert.equal(row.placedBy, 'folder')
  const s = r.data.suggestions.find((x) => x.source === u('/crm/deep/'))
  assert.equal(s.passage, '')
  assert.match(s.note, /Skip the link/)
  assert.ok(!codes(r, 'tier-link-missing').includes(u('/crm/deep/')))
})

test('unusable money pages, other origins and a failed Search Console read are reported', async (t) => {
  const pages = site()
  pages['/hidden/'] = page(
    'Hidden',
    '<p>x</p>',
    '<meta name="robots" content="noindex">',
  )
  mock(t, pages)
  const r = await run({ moneyPages: [u('/hidden/'), u('/gone/')] })
  assert.equal(r.coverage.status, 'unavailable')
  assert.deepEqual(
    codes(r, 'money-page-unusable').sort(),
    [u('/gone/'), u('/hidden/')].sort(),
  )
  await assert.rejects(run({ url: 'https://example.com/' }), {
    code: 'SCOPE_MISMATCH',
  })
  const failed = await run(
    { site: `${base}/` },
    {
      google: {
        accessToken: 't',
        fetch: async () => new Response('{}', { status: 403 }),
      },
    },
  )
  assert.equal(failed.data.demandSource, 'none')
  assert.ok(
    failed.coverage.reasons.some((x) => /Search Console was unavail/.test(x)),
  )
  assert.ok(failed.data.suggestions.length)
})

test('a money page past the crawl limit is still read, and thin support is explained', async (t) => {
  mock(t, site())
  const r = await run({ url: `${base}/`, maxPages: 1 })
  assert.equal(r.data.counts.tier1, 1)
  assert.deepEqual(codes(r, 'money-page-unsupported'), [u('/crm/')])
  assert.equal(r.coverage.status, 'partial')
})
