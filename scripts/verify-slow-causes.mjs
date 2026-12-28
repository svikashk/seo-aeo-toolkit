/** Opt-in smoke test for the timed browser loads, without remote pages. */

import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import { runReport } from '../dist/index.js'

const busy = (ms) =>
  `{const e=performance.now()+${ms};while(performance.now()<e);}`
const serve = (handler) =>
  new Promise((resolve) => {
    const server = createServer(handler)
    server.listen(0, '127.0.0.1', () => resolve(server))
  })
// Chrome leaves near-empty images out of its main-content timing, so draw noise.
function photo(side = 200) {
  const pixels = side * side * 3
  const head = Buffer.alloc(54)
  head.write('BM')
  head.writeUInt32LE(54 + pixels, 2)
  head.writeUInt32LE(54, 10)
  head.writeUInt32LE(40, 14)
  head.writeInt32LE(side, 18)
  head.writeInt32LE(side, 22)
  head.writeUInt16LE(1, 26)
  head.writeUInt16LE(24, 28)
  return Buffer.concat([head, randomBytes(pixels)])
}
// 127.0.0.1 is the site and localhost is the outside service.
const outside = await serve((req, res) => {
  res.setHeader('Content-Type', 'text/javascript')
  const add = (src) =>
    `{const s=document.createElement('script');s.src='${src}';document.head.append(s)}`
  if (req.url === '/loader-a.js') return res.end(add(`${base}/tag.js?ts=1`))
  if (req.url === '/loader-b.js')
    return res.end(`setTimeout(()=>${add(`${base}/tag.js?ts=2`)},800)`)
  res.end(`setTimeout(()=>${busy(120)},300)`)
})
const base = `http://localhost:${outside.address().port}`
const site = await serve((req, res) => {
  if (req.url === '/robots.txt') return res.end('User-agent: *\nAllow: /')
  if (req.url === '/hero.bmp') {
    res.setHeader('Content-Type', 'image/bmp')
    return res.end(photo())
  }
  res.setHeader('Content-Type', 'text/html')
  res.end(
    `<!doctype html><title>Test</title><meta name="viewport" content="width=device-width"><p>Hi</p><img src="/hero.bmp" width="400" height="500" loading="lazy" alt=""><script src="${base}/loader-a.js"></script><script src="${base}/loader-b.js"></script>`,
  )
})
try {
  const r = await runReport(
    'site.slow-causes',
    {
      url: `http://127.0.0.1:${site.address().port}/`,
      block: ['localhost'],
      runs: 2,
    },
    {
      network: { allowPrivate: true },
      // Keep Google out of it, so the browser supplies everything.
      env: {},
      fetch: async () => new Response('', { status: 429 }),
    },
  )
  assert.equal(r.data.source, 'local-browser')
  assert.equal(r.data.comparison.result.blockingMs, 'faster')
  assert.equal(r.data.mainImage.lazy, true)
  const slowest = r.data.services[0]
  assert.equal(slowest.service, 'localhost')
  assert.ok(slowest.blockingMs > 100, `blocking ${slowest.blockingMs}`)
  const [tag] = r.data.repeatedTags
  assert.deepEqual(
    tag.copies.map((c) => c.loadedBy[0].url),
    [`${base}/loader-a.js`, `${base}/loader-b.js`],
  )
  console.log(
    'Verified blocking time, a lazy main image, a repeated tag and its loaders in Chromium.',
  )
} finally {
  site.close()
  outside.close()
}
