import assert from 'node:assert/strict'
import test from 'node:test'
import { suggestStructuredData } from '../dist/index.js'

const authorOf = (byline) =>
  suggestStructuredData(
    `<html><head><title>Guide</title></head><body><article><h1>Planning a month of posts</h1>${byline}<p>${'Words about planning. '.repeat(40)}</p></article></body></html>`,
    'https://shop.test/blog/guide/',
  ).entities.find((entity) => entity.type === 'BlogPosting').jsonLd.author

test('a job title beside the name is not part of the name', () => {
  assert.deepEqual(
    authorOf(
      '<a rel="author" href="/authors/ada"><img src="/ada.png" alt=""/><span><span>Ada Lovelace</span><span>Senior Content Writer @ Shop</span></span></a>',
    ),
    {
      '@type': 'Person',
      name: 'Ada Lovelace',
      url: 'https://shop.test/authors/ada',
    },
  )
})

test('two people in one byline become two people', () => {
  assert.deepEqual(
    authorOf(
      '<p class="byline">By <a href="/authors/ada">Ada Lovelace</a> and <a href="/authors/grace">Grace Hopper</a></p>',
    ),
    [
      { '@type': 'Person', name: 'Ada Lovelace' },
      { '@type': 'Person', name: 'Grace Hopper' },
    ],
  )
})

test('a name in lower case is kept as written', () => {
  assert.deepEqual(authorOf('<p class="author">by ada, editor</p>'), {
    '@type': 'Person',
    name: 'ada, editor',
  })
})

test('a label or a date in the author box is not a name', () => {
  assert.deepEqual(
    authorOf(
      '<div class="author-box"><h2 class="author-title">About the author</h2><p class="author-name">Ada Lovelace</p></div>',
    ),
    { '@type': 'Person', name: 'Ada Lovelace' },
  )
  assert.equal(
    authorOf(
      '<div class="byline">Jul 29, 2025 Last updated Dec 14, 2026</div>',
    ),
    undefined,
  )
  assert.equal(
    authorOf('<h2 class="author-title">About the author</h2>'),
    undefined,
  )
})

test('the line that says it is the name wins over a job title above it', () => {
  assert.deepEqual(
    authorOf(
      '<div class="post-author"><p class="post-author__byline">Pattern Designer &amp; Teacher</p><p class="post-author__name">Ada Lovelace</p></div>',
    ),
    { '@type': 'Person', name: 'Ada Lovelace' },
  )
})

test('a job title with "and" in it does not become a second person', () => {
  assert.deepEqual(
    authorOf(
      '<div class="author"><a>Ada Lovelace</a><div>App Developer and Product Creator</div></div>',
    ),
    { '@type': 'Person', name: 'Ada Lovelace' },
  )
})

test('"Read" is a surname in a name and a label in "Read more"', () => {
  assert.deepEqual(
    authorOf(
      '<div class="author"><h2 class="author-name">Ada Read</h2><span>Former Head of Content</span><a class="author-link">Read More Posts</a></div>',
    ),
    { '@type': 'Person', name: 'Ada Read' },
  )
  assert.equal(authorOf('<div class="author">Read More Posts</div>'), undefined)
})

test('an empty author box and a customer quote give no author', () => {
  assert.equal(
    authorOf('<div class="author-text"><div>By</div></div>'),
    undefined,
  )
  assert.equal(
    authorOf('<div class="author-panel">Meet the author</div>'),
    undefined,
  )
  assert.equal(
    authorOf(
      '<div class="author-quote"><blockquote><p>It works.</p></blockquote><p class="quote-author">Ada Lovelace, Accounts Officer</p></div>',
    ),
    undefined,
  )
})

test('a comma between a name and a job title does not make two people', () => {
  assert.deepEqual(
    authorOf(
      '<div class="byline"><span>Reviewed by</span><span>Ada Lovelace</span>, <span>Launch Program Lead</span></div>',
    ),
    { '@type': 'Person', name: 'Ada Lovelace' },
  )
  assert.deepEqual(
    authorOf(
      '<p class="byline"><a>Ada Lovelace</a>, <a>Grace Hopper</a>, and <a>Mary Kenneth Keller</a></p>',
    ).map((person) => person.name),
    ['Ada Lovelace', 'Grace Hopper', 'Mary Kenneth Keller'],
  )
})
