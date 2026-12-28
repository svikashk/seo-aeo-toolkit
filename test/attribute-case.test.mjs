import assert from 'node:assert/strict'
import test from 'node:test'
import { inspectHtml, runReport, suggestStructuredData } from '../dist/index.js'
import { Network } from '../dist/network.js'
import { datesOf, parsePage } from '../dist/reports/ai-html.js'

// React and Next.js print hrefLang, dateTime and itemProp. HTML ignores the case.
const reply = (url, body, type = 'text/html') => ({
  url,
  status: 200,
  headers: { 'content-type': type },
  body,
  bytes: body.length,
  redirects: [],
})
const languages = (name) =>
  ['en', 'de', 'x-default']
    .map(
      (code) =>
        `<link rel="alternate" ${name}="${code}" href="https://shop.test/${code === 'de' ? 'de/' : ''}"/>`,
    )
    .join('')
const page = (name, code) =>
  `<html lang="${code}"><head><title>${code}</title>${languages(name)}</head><body><h1>${code}</h1></body></html>`

test('language tags and dates are found however their attributes are written', () => {
  for (const [language, date] of [
    ['hreflang', 'datetime'],
    ['hrefLang', 'dateTime'],
    ['HREFLANG', 'DATETIME'],
  ]) {
    const body = `<html><head>${languages(language)}</head><body><main><time itemProp="datePublished" ${date}="2026-05-12">May 12</time></main></body></html>`
    const response = reply('https://shop.test/', body)
    const seen = inspectHtml(response, { keepExtras: true })
    assert.deepEqual(
      seen.hreflang.map((link) => link.language),
      ['en', 'de', 'x-default'],
      language,
    )
    assert.deepEqual(seen.extras.dates, [
      { source: 'time:published', value: '2026-05-12' },
    ])
    assert.equal(datesOf(parsePage(response)).published, '2026-05-12', date)
  }
})

test('the first of two repeated attributes counts, as in browsers', () => {
  const first = (attributes) =>
    inspectHtml(
      reply(
        'https://shop.test/',
        `<html><head><link rel="alternate" ${attributes} href="/x"></head><body></body></html>`,
      ),
    ).hreflang[0].language
  assert.equal(first('hrefLang="fr" hreflang="de"'), 'fr')
  assert.equal(first('hreflang="de" hrefLang="fr"'), 'de')
})

test('mixed-case microdata reaches the structured data draft', () => {
  const draft = (prop) =>
    JSON.stringify(
      suggestStructuredData(
        `<html><head><title>Guide</title></head><body><article><h1>Guide</h1><span ${prop}="author">Ada Lovelace</span><p>${'Words about planning. '.repeat(40)}</p></article></body></html>`,
        'https://shop.test/blog/guide/',
      ),
    )
  assert.equal(draft('itemProp'), draft('itemprop'))
  assert.match(draft('itemProp'), /Ada Lovelace/)
})

test('a time of day in a sample calendar is not a publish date', () => {
  const draft = (times) =>
    JSON.stringify(
      suggestStructuredData(
        `<html><head><title>Calendar</title></head><body><article><h1>Calendar</h1>${times}<p>${'Plan your posts. '.repeat(40)}</p></article></body></html>`,
        'https://shop.test/features/calendar',
      ),
    )
  assert.doesNotMatch(draft('<time dateTime="08:00">8:00 AM</time>'), /08:00/)
  assert.match(
    draft(
      '<time dateTime="08:00">8:00 AM</time><time dateTime="2026-05-12">May 12</time>',
    ),
    /"datePublished":"2026-05-12"/,
  )
})

for (const name of ['hreflang', 'hrefLang'])
  test(`site.hreflang reads ${name} on a complete pair without findings`, async (t) => {
    t.mock.method(Network.prototype, 'get', async (url) =>
      url.endsWith('/robots.txt')
        ? reply(url, 'User-agent: *\nAllow: /', 'text/plain')
        : reply(url, page(name, url.endsWith('/de/') ? 'de' : 'en')),
    )
    const result = await runReport('site.hreflang', {
      urls: ['https://shop.test/', 'https://shop.test/de/'],
      maxTargets: 0,
    })
    assert.equal(result.data.pagesFetched, 2)
    assert.equal(result.data.pagesAnnotated, 2)
    assert.deepEqual(result.findings, [])
  })
