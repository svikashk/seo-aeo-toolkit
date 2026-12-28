import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { setRenderer } from '../dist/browser.js'
import { runReport } from '../dist/index.js'

const page = 'https://www.example.com/post'
const image =
  '<img src="https://cdn.example.net/hero.png" loading="lazy" class="hero">'
const req = (url, type, bytes, startMs, entity) => ({
  url,
  resourceType: type,
  transferSize: bytes,
  networkRequestTime: startMs,
  statusCode: 200,
  entity,
})
const GTM = 'https://www.googletagmanager.com/gtm.js?id=GTM-ABC'
const ADS = 'https://www.googletagmanager.com/gtag/js?id=AW-123'
const AGENT = 'https://d111.cloudfront.net/widget.js'
function lighthouse(changes = {}) {
  const audit = (items) => ({ details: { items } })
  return {
    lighthouseResult: {
      finalDisplayedUrl: page,
      categories: { performance: { score: 0.44 } },
      entities: [
        { name: 'cloudfront.net' },
        { name: 'Acme Pixel', category: 'ad' },
      ],
      audits: {
        'first-contentful-paint': { numericValue: 2000 },
        'largest-contentful-paint': { numericValue: 4600 },
        'total-blocking-time': { numericValue: 1000 },
        interactive: { numericValue: 20000 },
        'network-requests': audit([
          req(page, 'Document', 50_000, 0, 'example.com'),
          req(GTM, 'Script', 200_000, 500),
          req(`${ADS}&cx=c&gtm=4e6`, 'Script', 168_000, 1100),
          req(ADS, 'Script', 168_000, 4100),
          req(AGENT, 'Script', 400_000, 900, 'cloudfront.net'),
          req(
            'https://d111.cloudfront.net/a.mp4',
            'Media',
            700_000,
            4500,
            'cloudfront.net',
          ),
          req(
            'https://px.acme.test/p.js?visitor=secret-visitor',
            'Script',
            9000,
            1500,
            'Acme Pixel',
          ),
          req('https://forms.hsforms.com/embed.js', 'Script', 5000, 1600),
          { url: 'data:image/png;base64,AAAA', transferSize: 0 },
        ]),
        'long-tasks': audit([
          { url: `${ADS}&cx=c&gtm=4e6`, startTime: 3000, duration: 450 },
          { url: `${ADS}&cx=c&gtm=4e6`, startTime: 1000, duration: 900 },
          { url: AGENT, startTime: 5000, duration: 200 },
          { url: AGENT, startTime: 21000, duration: 900 },
          { url: '_lighthouse-eval.js', startTime: 6000, duration: 400 },
        ]),
        'bootup-time': audit([{ url: AGENT, total: 800 }]),
        'lcp-discovery-insight': audit([
          {
            type: 'checklist',
            items: {
              priorityHinted: { value: false },
              requestDiscoverable: { value: true },
              eagerlyLoaded: { value: false },
            },
          },
          { type: 'node', snippet: image },
        ]),
        ...changes,
      },
    },
    loadingExperience: {
      metrics: {
        LARGEST_CONTENTFUL_PAINT_MS: { percentile: 3149 },
        INTERACTION_TO_NEXT_PAINT: { percentile: 589 },
        CUMULATIVE_LAYOUT_SHIFT_SCORE: { percentile: 2 },
      },
    },
  }
}
const google = (body, status = 200) => ({
  env: { GOOGLE_API_KEY: 'test-key' },
  fetch: async () => Response.json(body, { status }),
})
const codes = (r) => r.findings.map((f) => f.code)
const of = (r, code) => r.findings.find((f) => f.code === code)

test('site.slow-causes names the scripts, the repeated tag, the heavy service and the lazy image from one Google test', async () => {
  const asked = []
  const r = await runReport(
    'site.slow-causes',
    { url: page },
    {
      env: { GOOGLE_API_KEY: 'test-key' },
      fetch: async (url) => {
        asked.push(new URL(url).searchParams)
        return Response.json(lighthouse())
      },
    },
  )
  assert.equal(asked.length, 1)
  assert.equal(asked[0].get('strategy'), 'mobile')
  assert.equal(r.coverage.status, 'complete')
  assert.equal(r.data.score, 44)
  assert.deepEqual(r.data.visitors, {
    scope: 'this page',
    lcpMs: 3149,
    inpMs: 589,
    cls: 0.02,
  })
  assert.equal(r.data.mainImage.imageUrl, 'https://cdn.example.net/hero.png')
  assert.equal(of(r, 'main-image-lazy').severity, 'error')

  // Tasks before first paint, after the page settled, or from the test itself
  // do not count. The first 50 ms of each task never does.
  const [first, second] = r.data.services
  assert.equal(first.service, 'Google Ads')
  assert.equal(first.blockingMs, 400)
  assert.equal(second.service, 'd111.cloudfront.net')
  assert.equal(second.blockingMs, 150)
  assert.equal(second.cpuMs, 800)
  assert.equal(second.kind, 'other')

  const [tag, ...others] = r.data.repeatedTags
  assert.equal(others.length, 0)
  assert.equal(tag.tag, 'Google Ads tag')
  assert.equal(tag.id, 'AW-123')
  assert.equal(tag.extraBytes, 168_000)
  assert.deepEqual(
    tag.copies.map((c) => [c.startMs, c.loadedBy]),
    [
      [1100, null],
      [4100, null],
    ],
  )
  assert.match(of(r, 'tag-loaded-twice').verify, /conversion/)
  assert.match(of(r, 'heavy-service').observation, /1\.1 MB of 1\.7 MB/)
  assert.match(of(r, 'video-downloaded-early').observation, /700 KB/)
  assert.equal(r.data.comparison, null)
  assert.match(r.coverage.notes.join(' '), /block set to/)
  // Neither the key nor visitor identifiers in tracking URLs may leak out.
  assert.doesNotMatch(JSON.stringify(r), /test-key|secret-visitor/)
})

test('site.slow-causes stays quiet on a light page and separates a hidden image from a lazy one', async () => {
  const quiet = lighthouse({
    'total-blocking-time': { numericValue: 40 },
    'network-requests': {
      details: {
        items: [
          req(page, 'Document', 20_000, 0),
          req('https://www.example.com/app.js?v=1', 'Script', 9000, 100),
          // Different settings are different scripts, not a repeat.
          req('https://cdn.example.net/x.js?form=1', 'Script', 900, 200),
          req('https://cdn.example.net/x.js?form=2', 'Script', 900, 210),
        ],
      },
    },
    'long-tasks': { details: { items: [] } },
    'lcp-discovery-insight': { details: { items: [] } },
  })
  const r = await runReport('site.slow-causes', { url: page }, google(quiet))
  assert.deepEqual(codes(r), [])
  assert.equal(r.data.mainImage, null)
  assert.deepEqual(r.data.repeatedTags, [])
  assert.equal(r.data.services[0].kind, 'this site')

  const hidden = lighthouse({
    'lcp-discovery-insight': {
      details: {
        items: [
          {
            type: 'checklist',
            items: {
              requestDiscoverable: { value: false },
              eagerlyLoaded: { value: true },
            },
          },
          { type: 'node', snippet: '<div class="hero">' },
        ],
      },
    },
  })
  const h = await runReport('site.slow-causes', { url: page }, google(hidden))
  assert.ok(codes(h).includes('main-image-hidden'))
  assert.ok(!codes(h).includes('main-image-lazy'))
})

const load = (blockingMs, requests, extra = {}) => ({
  finalUrl: page,
  status: 200,
  browser: 'Chromium test',
  loadFinished: true,
  fcpMs: 800,
  lcpMs: 1000,
  blockingMs,
  main: null,
  tasks: [],
  requests,
  heldBack: 0,
  refused: 0,
  ...extra,
})
const seen = (url, startMs, loadedBy = [], bytes = 1000) => ({
  url,
  type: 'Script',
  status: 200,
  bytes,
  startMs,
  loadedBy,
})
const local = (t, routes = {}) => {
  // robots.txt is read from the site itself, so serve one locally.
  const server = createServer((request, response) => {
    if (request.url === '/robots.txt')
      return response.end(routes.robots ?? 'User-agent: *\nAllow: /')
    response.statusCode = 404
    response.end()
  })
  return new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () => {
      t.after(() => {
        server.close()
        setRenderer(undefined)
      })
      resolve(`http://127.0.0.1:${server.address().port}/`)
    }),
  )
}

test('site.slow-causes compares alternating browser loads and traces each copy of a tag', async (t) => {
  const url = await local(t)
  const calls = []
  let closed = 0
  setRenderer(async () => ({
    render: async () => assert.fail('render is not used'),
    measure: async (_, options) => {
      calls.push(options)
      return options.block.length
        ? load(300 + calls.length, [seen(AGENT, 900)], { heldBack: 2 })
        : load(1500 + calls.length, [
            seen(GTM, 500, [page]),
            seen(`${ADS}&cx=c`, 1100, [GTM, page]),
            seen(ADS, 4100, ['https://js.hsadspixel.net/pixels.js', GTM, page]),
          ])
    },
    close: async () => {
      closed++
    },
  }))
  const r = await runReport(
    'site.slow-causes',
    { url, block: ['trackers', 'https://widget.example.net/x'] },
    { ...google(lighthouse()), network: { allowPrivate: true } },
  )
  assert.equal(closed, 1)
  assert.deepEqual(
    calls.map((c) => c.block.length > 0),
    [false, true, true, false, false, true],
  )
  assert.ok(calls.every((c) => c.mobile && c.observeMs === calls[0].observeMs))
  const blocked = calls[1].block
  assert.ok(blocked.includes('googletagmanager.com'))
  assert.ok(blocked.includes('px.acme.test'), 'services Google recognized')
  assert.ok(blocked.includes('widget.example.net/x'))
  assert.ok(!blocked.some((b) => /hsforms|cloudfront|trackers/.test(b)))
  assert.equal(r.data.comparison.result.blockingMs, 'faster')
  assert.equal(r.data.comparison.result.lcpMs, 'no clear difference')
  assert.equal(r.data.comparison.requestsHeldBack, 2)
  assert.ok(codes(r).includes('faster-without-scripts'))
  assert.deepEqual(
    r.data.repeatedTags[0].copies.map((c) => c.loadedBy[0].service),
    ['Google Tag Manager', 'HubSpot ads'],
  )
  assert.match(
    of(r, 'tag-loaded-twice').observation,
    /Google Tag Manager, then HubSpot ads/,
  )
})

test('site.slow-causes reports overlap, idle block lists and slow loads as gaps instead of a win', async (t) => {
  const url = await local(t)
  let n = 0
  const times = [900, 880, 700, 1000, 950, 910]
  setRenderer(async () => ({
    measure: async () =>
      load(times[n++], [seen(AGENT, 900)], { loadFinished: false }),
    close: async () => {},
  }))
  const r = await runReport(
    'site.slow-causes',
    { url, block: ['unused.example'] },
    { ...google(lighthouse()), network: { allowPrivate: true } },
  )
  assert.equal(r.data.comparison.result.blockingMs, 'no clear difference')
  assert.ok(!codes(r).includes('faster-without-scripts'))
  assert.equal(r.coverage.status, 'partial')
  assert.match(r.coverage.reasons.join(' '), /nothing on the block list/)
  assert.match(r.coverage.reasons.join(' '), /still loading/)
})

test('site.slow-causes works from the browser alone when Google refuses, and says so when neither works', async (t) => {
  const url = await local(t)
  const slow = 'https://cdn.example.net/slow.js'
  setRenderer(async () => ({
    measure: async (_, o) =>
      load(o.block.length ? 100 : 900, [seen(slow, 100)], {
        heldBack: o.block.length ? 1 : 0,
        tasks: [
          { url: slow, ms: 700 },
          { url: '', ms: 40 },
        ],
        main: {
          tag: 'img',
          imageUrl: `${url}hero.png`,
          lazy: true,
          highPriority: false,
          snippet: image,
        },
      }),
    close: async () => {},
  }))
  const refused = google({ message: 'do-not-print' }, 429)
  const context = { ...refused, network: { allowPrivate: true } }
  const r = await runReport(
    'site.slow-causes',
    { url, block: ['cdn.example.net'], runs: 2 },
    context,
  )
  assert.equal(r.data.source, 'local-browser')
  assert.equal(r.data.score, null)
  assert.equal(r.data.services[0].blockingMs, 700)
  assert.equal(r.data.services[0].cpuMs, null)
  assert.ok(codes(r).includes('main-image-lazy'))
  assert.equal(r.coverage.status, 'partial')
  assert.doesNotMatch(JSON.stringify(r), /do-not-print/)

  const none = await runReport('site.slow-causes', { url: page }, refused)
  assert.equal(none.coverage.status, 'unavailable')
  assert.deepEqual(none.data.services, [])
  assert.deepEqual(none.findings, [])
  assert.match(none.coverage.reasons.join(' '), /429/)
})

test('site.slow-causes respects robots.txt and rejects unusable input before loading anything', async (t) => {
  const url = await local(t, { robots: 'User-agent: *\nDisallow: /' })
  setRenderer(async () => assert.fail('the browser must not open'))
  const r = await runReport(
    'site.slow-causes',
    { url, block: ['trackers'] },
    { ...google(lighthouse()), network: { allowPrivate: true } },
  )
  assert.equal(r.data.comparison, null)
  assert.match(r.coverage.reasons.join(' '), /robots\.txt/)
  for (const params of [
    { url: page, runs: 3 },
    { url: page, block: [] },
    { url: page, block: ['not a host'] },
    { url: page, block: ['trackers'], runs: 1 },
  ])
    await assert.rejects(runReport('site.slow-causes', params, google({})))
})
