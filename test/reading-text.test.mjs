import assert from 'node:assert/strict'
import test from 'node:test'
import { CrawlSession } from '../dist/crawl.js'
import { runReport } from '../dist/index.js'
import { sentences } from '../dist/reports/page-text.js'

const url = 'https://shop.test/guide/'
const read = (t, body) => {
  t.mock.method(CrawlSession.prototype, 'html', async () => ({
    url,
    status: 200,
    headers: { 'content-type': 'text/html' },
    redirects: [],
    bytes: body.length,
    body,
  }))
  return runReport('page.text', { url, keyword: 'content calendar' })
}

test('blocks printed without a space between them are separate sentences', async (t) => {
  const { data } = await read(
    t,
    '<html><head><title>Guide</title></head><body><nav><a href="/">Home</a><a href="/pricing">Pricing</a></nav><main><h1>Plan your month</h1><p>Start with one channel.</p><p>A content calendar shows gaps in 2026.</p><ul><li>Pick a day</li><li>Pick a time</li></ul></main><footer>All rights reserved.</footer></body></html>',
  )
  assert.deepEqual(
    [data.sentences, data.words, data.averageWordsPerSentence],
    [5, 20, 4],
  )
  assert.equal(
    data.longestSentences[0].text,
    'A content calendar shows gaps in 2026.',
  )
  assert.equal(data.keyword.exactCount, 1)
  assert.equal(data.placement.first100Words, true)
})

test('menus, footers and hidden parts are not read', async (t) => {
  const { data } = await read(
    t,
    '<html><body><nav>Content calendar menu</nav><div><p>One short line.</p><p hidden>Secret line.</p><p style="display: none">Another one.</p></div><footer>Content calendar footer</footer></body></html>',
  )
  assert.equal(data.words, 3)
  assert.equal(data.keyword.exactCount, 0)
})

test('an empty main element does not hide the text beside it', async (t) => {
  const { data } = await read(
    t,
    '<html><body><main></main><div><p>The text is here.</p></div></body></html>',
  )
  assert.equal(data.words, 4)
})

test('cards for related posts and a small main element do not replace the page', async (t) => {
  const { data } = await read(
    t,
    '<html><body><main><p>Three short words.</p></main><div><p>This is the text of the page, and it is longer than all the cards below it.</p></div><article><p>Related post one.</p></article><article><p>Related post two.</p></article></body></html>',
  )
  assert.equal(data.words, 26)
})

test('wrapped plain text stays together, and a blank line ends a heading', () => {
  assert.deepEqual(sentences('A line that\nis wrapped. Second one.'), [
    'A line that is wrapped.',
    'Second one.',
  ])
  assert.deepEqual(sentences('Heading\r\n\r\nFirst sentence.'), [
    'Heading',
    'First sentence.',
  ])
})
