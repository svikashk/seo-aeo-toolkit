import type { Page } from '../html.js'
import { LINKED, type LinkRegion } from '../link-context.js'
import { type Finding, failure, GwgError, report, webUrl } from '../model.js'
import { classifyQuery } from './deep-search-classify.js'
import {
  type AcquireInput,
  acquire,
  finding,
  isNoindex,
  sortFindings,
  tokens,
} from './deep-site-lib.js'
import { matchPage } from './outcomes-analysis.js'
import { fetchRows } from './search-lib.js'
import { type RunContext, resolveWindow, round } from './shared.js'
import { compareDocs, type Doc, vectorize } from './text-similarity.js'

export type LinkTiersInput = AcquireInput & {
  moneyPages: string[]
  tier2Pages?: string[]
  tier2PerMoneyPage?: number
  exclude?: string[]
  pageData?: {
    url: string
    impressions?: number
    value?: number
    phrases?: string[]
  }[]
  site?: string
  startDate?: string
  endDate?: string
  minSimilarity?: number
  maxDownLinks?: number
  maxSuggestions?: number
}
type Tier = 1 | 2 | 3
type Demand = { impressions: number; clicks: number | null }
type Node = {
  doc: Doc
  url: string
  tier: Tier
  /** The money page this page supports; a money page is its own group. */
  group: string
  relevance: number
  placedBy: 'you' | 'folder' | 'topic' | 'section'
  score: number
  pinned: boolean
  index: boolean
  parent: string | null
  demand?: Demand
  value?: number
}
type Link = { target: string; text: string; nofollow: boolean }

const WEIGHTS = { demand: 0.4, value: 0.3, relevance: 0.3 }
const UTILITY =
  /^(?:404|account|accessibility|cart|checkout|contact(?:-us)?|cookies?(?:-policy)?|dpa|gdpr|impressum|imprint|legal|log-?in|log-?out|privacy(?:-policy)?|register|search|sign-?in|sign-?up|site-?map|subscribe|terms(?:-(?:of-(?:service|use)|and-conditions))?|thank-?s?(?:-?you)?|unsubscribe)(?:\.html?)?$/i
const ARCHIVE = /\/(?:tags?|authors?)\/|\/page\/\d+\/?$/i

/** One key per page: protocol, www, trailing slash and campaign tags ignored. */
function pageKey(value: string) {
  const u = new URL(value)
  for (const name of [...u.searchParams.keys()])
    if (name.startsWith('utm_')) u.searchParams.delete(name)
  return `${u.host.replace(/^www\./, '')}${u.pathname.replace(/\/+$/, '')}${u.search}`
}
const phrase = (text: string) =>
  text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
/** The first clause of a heading, cut to eight words. */
const shortHeading = (text: string) =>
  (text.split(/\s[|–—-]\s|[:.?!]\s/)[0] ?? text)
    .split(/\s+/)
    .slice(0, 8)
    .join(' ')
    .replace(/[\s,;:]+$/, '')
const log = (n: number) => Math.log10(1 + n)

/** Find words in order inside one unlinked run of text, as the page spells them. */
function locate(words: string[], passages: string[]) {
  const re = new RegExp(
    `(?<![\\p{L}\\p{N}])${words.join("[\\s\\-/’']+")}(?![\\p{L}\\p{N}])`,
    'iu',
  )
  for (const passage of passages) {
    const m = re.exec(passage)
    if (m) return { anchor: m[0], passage: excerpt(passage, m.index) }
  }
  return undefined
}
/** Unlinked sentences of at least five words. */
const sentences = (passages: string[]) =>
  passages
    .flatMap((p) => p.split(/(?<=[.?!])\s+/))
    .filter((x) => x.split(/\s+/).length >= 5)

/** The sentence around a position, at most 240 characters. */
function excerpt(passage: string, at = 0) {
  const before = passage.slice(0, at)
  const start = Math.max(
    before.lastIndexOf('. ') + 1,
    before.lastIndexOf('? ') + 1,
    before.lastIndexOf('! ') + 1,
    at - 160,
    0,
  )
  const rest = passage.slice(start)
  const stop = rest.slice(at - start).search(/[.?!](?:\s|$)/)
  const end = stop < 0 ? 240 : Math.min(240, at - start + stop + 1)
  return rest
    .slice(0, end)
    .replaceAll(LINKED, '…')
    .replace(/(?:…\s*)+/g, '… ')
    .replace(/\s+/g, ' ')
    .trim()
}

export async function linkTiersReport(input: LinkTiersInput, ctx: RunContext) {
  const money = [...new Set(input.moneyPages.map((u) => webUrl(u)))]
  const origin = new URL(money[0] as string).origin
  const foreign = [
    ...money,
    ...(input.url ? [input.url] : []),
    ...(input.urls ?? []),
  ].find((u) => new URL(u).origin !== origin)
  if (foreign)
    throw new GwgError(
      'SCOPE_MISMATCH',
      'Use money pages and start URLs from one origin, including the same protocol and www choice.',
    )
  if (input.site && input.pageData?.some((p) => p.impressions !== undefined))
    throw new GwgError(
      'INVALID_INPUT',
      'Use site or supplied impressions in pageData, not both. Values can accompany either.',
    )
  const keep = { keepExtras: true, keepLinkContext: true }
  // Excluded pages are never read, which leaves the page limit for the rest.
  const skipped = new Set<string>()
  const skip = (url: string) => {
    const match =
      !money.some((m) => pageKey(m) === pageKey(url)) &&
      !!input.exclude?.some((rule) => matchPage(rule, url))
    if (match) skipped.add(pageKey(url))
    return match
  }
  const listed = [
    ...new Set([...money, ...(input.urls ?? []).filter((u) => !skip(u))]),
  ]
  const acquired = await acquire(
    input.urls?.length
      ? { urls: listed }
      : {
          ...input,
          url: input.url ?? `${origin}/`,
          maxPages: input.maxPages ?? 200,
        },
    ctx,
    { ...keep, skip },
  )
  const { pages, failures } = acquired
  const notes = [...acquired.notes]
  const gaps = acquired.reasons.filter((r) => !notes.includes(r))
  if (acquired.remaining)
    gaps.push(
      'Body link counts cover fetched pages only, so they are a minimum. Raise maxPages, or use exclude to spend the limit on the sections that matter.',
    )
  if (listed.length > 100)
    gaps.push('Only the first 100 pages were read, starting with money pages.')

  // The page limit can stop a crawl before it reaches a money page.
  const reached = new Set(
    pages.flatMap((p) =>
      [p.url, ...p.redirects.map((r) => r.url)].map(pageKey),
    ),
  )
  for (const url of input.urls?.length ? [] : money)
    if (!reached.has(pageKey(url)) && !failures.some((f) => f.url === url))
      try {
        pages.push(await acquired.session.page(url, origin, keep))
      } catch (error) {
        failures.push({ url, ...failure(error) })
      }

  /* ------------------ which pages can take part ------------------ */

  const byKey = new Map<string, Page>()
  for (const p of pages)
    if (!byKey.has(pageKey(p.url))) byKey.set(pageKey(p.url), p)
  for (const p of [...byKey.values()])
    for (const r of p.redirects)
      if (!byKey.has(pageKey(r.url))) byKey.set(pageKey(r.url), p)
  const canonicalOf = (p: Page) =>
    p.canonicals.find((c) => pageKey(c) !== pageKey(p.url))
  /** The page a URL ends up on, through redirects and one canonical step. */
  const resolve = (value: string): Page | undefined => {
    if (!URL.canParse(value)) return undefined
    const p = byKey.get(pageKey(value))
    const canonical = p && canonicalOf(p)
    return canonical ? (byKey.get(pageKey(canonical)) ?? p) : p
  }
  const problem = (p: Page) =>
    p.status !== 200
      ? `HTTP ${p.status}`
      : isNoindex(p)
        ? 'noindex'
        : canonicalOf(p)
          ? 'canonical points to another page'
          : undefined

  const findings: Finding[] = []
  const moneyKeys = new Set<string>()
  const moneyMissing: { url: string; reason: string }[] = []
  for (const url of money) {
    const p = byKey.get(pageKey(url))
    const reason = p
      ? problem(p)
      : (failures.find((f) => f.url === url)?.code ?? 'not fetched')
    if (p && !reason) moneyKeys.add(pageKey(p.url))
    else {
      moneyMissing.push({ url, reason: reason ?? 'not fetched' })
      findings.push(
        finding(
          'money-page-unusable',
          url,
          `This money page cannot anchor a plan: ${reason}.`,
          'Open the URL signed out. Fix the status, noindex or canonical, or name the page that should rank instead, then rerun.',
          'error',
        ),
      )
    }
  }
  if (moneyMissing.length)
    gaps.push(`${moneyMissing.length} money pages were left out of the plan.`)

  const excluded: { url: string; reason: string }[] = []
  const usable: Page[] = []
  for (const p of new Set(byKey.values())) {
    const path = new URL(p.url).pathname
    const reason =
      problem(p) ??
      (moneyKeys.has(pageKey(p.url))
        ? undefined
        : path === '/'
          ? 'homepage'
          : UTILITY.test(path.split('/').filter(Boolean).at(-1) ?? '')
            ? 'utility page'
            : ARCHIVE.test(path)
              ? 'archive page'
              : undefined)
    if (reason) excluded.push({ url: p.url, reason })
    else usable.push(p)
  }

  /* ------------------------ existing links ------------------------ */

  // A link repeated on half the pages comes from a template, even without <nav>.
  const live = [...new Set(byKey.values())].filter((p) => p.status === 200)
  const repeated = new Map<
    string,
    { url: string; text: string; pages: number }
  >()
  const each = (
    p: Page,
    run: (link: Link, region: LinkRegion, id: string) => void,
  ) =>
    p.links.forEach((l, i) => {
      if (new URL(l.url).origin !== origin) return
      const target = resolve(l.url)?.url ?? l.url
      if (pageKey(target) === pageKey(p.url)) return
      run(
        { target, text: l.text, nofollow: l.nofollow },
        p.linkContext?.regions[i] ?? 'content',
        `${pageKey(target)} ${l.text.toLowerCase()}`,
      )
    })
  for (const p of live) {
    const seen = new Set<string>()
    each(p, (l, region, id) => {
      if (region !== 'content' || seen.has(id)) return
      seen.add(id)
      const row = repeated.get(id) ?? { url: l.target, text: l.text, pages: 0 }
      row.pages++
      repeated.set(id, row)
    })
  }
  const template = new Map(
    [...repeated].filter(
      ([, r]) => live.length >= 8 && r.pages / live.length >= 0.5,
    ),
  )
  const content = new Map<string, Link[]>()
  const menuPages = new Map<string, Set<string>>()
  const contentSources = new Map<string, Set<string>>()
  const put = (m: Map<string, Set<string>>, k: string, v: string) =>
    m.set(k, (m.get(k) ?? new Set()).add(v))
  for (const p of live) {
    const links: Link[] = []
    each(p, (l, region, id) => {
      if (region !== 'content' || template.has(id))
        put(menuPages, l.target, p.url)
      else {
        links.push(l)
        if (!l.nofollow) put(contentSources, l.target, p.url)
      }
    })
    content.set(p.url, links)
  }
  const cut = new Set(
    live
      .filter((p) => p.truncated.some((t) => t.startsWith('a[href]')))
      .map((p) => p.url),
  )

  /* ------------------------ demand and value ------------------------ */

  const demand = new Map<string, Demand>()
  const queries = new Map<string, Map<string, number>>()
  let source: 'search-console' | 'supplied' | 'none' = 'none'
  let window: { startDate: string; endDate: string } | undefined
  const addDemand = (
    url: string,
    impressions: number,
    clicks: number | null,
  ) => {
    const page = resolve(url)?.url
    if (!page) return
    const d = demand.get(page) ?? { impressions: 0, clicks: null }
    d.impressions += impressions
    if (clicks !== null) d.clicks = (d.clicks ?? 0) + clicks
    demand.set(page, d)
  }
  if (input.site) {
    window = resolveWindow(input, ctx, 90)
    try {
      // Page totals include queries that Google hides from the query rows.
      const totals = await fetchRows(ctx, {
        site: input.site,
        window,
        dimensions: ['page'],
      })
      for (const r of totals.rows)
        addDemand(r.page ?? '', r.impressions, r.clicks)
      const detail = await fetchRows(ctx, {
        site: input.site,
        window,
        dimensions: ['page', 'query'],
      })
      for (const r of detail.rows) {
        const words = phrase(r.query ?? '')
        const p = resolve(r.page ?? '')
        if (
          !p ||
          words.length < 2 ||
          words.length > 6 ||
          classifyQuery(r.query ?? '').audience === 'agent'
        )
          continue
        const list = queries.get(p.url) ?? new Map<string, number>()
        list.set(r.query ?? '', (list.get(r.query ?? '') ?? 0) + r.impressions)
        queries.set(p.url, list)
      }
      if (demand.size) source = 'search-console'
      gaps.push(...totals.gaps, ...detail.gaps)
      notes.push(...totals.notes)
    } catch (error) {
      gaps.push(
        `Search Console was unavailable (${failure(error).code}). Tiers use the other signals only.`,
      )
    }
  }
  const values = new Map<string, number>()
  const phrases = new Map<string, string[]>()
  let unmatched = 0
  for (const row of input.pageData ?? []) {
    const page = resolve(row.url)?.url
    if (!page) {
      unmatched++
      continue
    }
    if (row.impressions !== undefined) {
      addDemand(row.url, row.impressions, null)
      source = 'supplied'
    }
    if (row.phrases)
      phrases.set(page, [...(phrases.get(page) ?? []), ...row.phrases])
    if (row.value !== undefined)
      values.set(page, (values.get(page) ?? 0) + row.value)
  }
  if (unmatched)
    gaps.push(`${unmatched} pageData rows did not match a fetched page.`)
  if (source === 'none')
    gaps.push(
      'No search demand was available, so it did not affect the tiers. Add site for Search Console, or impressions in pageData.',
    )

  /* ----------------------------- tiers ----------------------------- */

  const minSimilarity = input.minSimilarity ?? 0.15,
    maxDownLinks = input.maxDownLinks ?? 10
  const docs = vectorize(usable, (p) => p.linkContext?.contentText ?? '')
  const paths = usable.map((p) => new URL(p.url).pathname.replace(/\/+$/, ''))
  const isIndex = (p: Page) => {
    const path = new URL(p.url).pathname.replace(/\/+$/, '')
    return paths.filter((x) => x.startsWith(`${path}/`)).length >= 3
  }
  const nodes = new Map<string, Node>()
  const moneyDocs = docs.filter((d) => moneyKeys.has(pageKey(d.page.url)))
  for (const doc of moneyDocs)
    nodes.set(doc.page.url, {
      doc,
      url: doc.page.url,
      tier: 1,
      group: doc.page.url,
      relevance: 1,
      placedBy: 'you',
      score: 1,
      pinned: true,
      index: isIndex(doc.page),
      parent: null,
    })
  const pins = new Set((input.tier2Pages ?? []).map((u) => pageKey(u)))
  const unplaced: { url: string; similarity: number }[] = []
  type Match = { url: string; s: number; folder: number }
  const place = (doc: Doc, best: Match, placedBy: Node['placedBy']) =>
    nodes.set(doc.page.url, {
      doc,
      url: doc.page.url,
      tier: 3,
      group: best.url,
      relevance: best.s,
      placedBy,
      score: 0,
      pinned: pins.has(pageKey(doc.page.url)),
      index: isIndex(doc.page),
      parent: null,
    })
  const section = (value: string) =>
    new URL(value).pathname.split('/').filter(Boolean).slice(0, -1)[0]
  const sections = new Map<string, { size: number; by: Map<string, number> }>()
  const leftOver: { doc: Doc; matches: Match[] }[] = []
  for (const doc of docs) {
    if (nodes.has(doc.page.url)) continue
    const matches = moneyDocs
      .map((m) => ({
        url: m.page.url,
        s: compareDocs(doc, m).similarity,
        folder: pageKey(doc.page.url).startsWith(`${pageKey(m.page.url)}/`)
          ? pageKey(m.page.url).length
          : 0,
      }))
      .sort(
        (a, b) =>
          b.folder - a.folder || b.s - a.s || a.url.localeCompare(b.url),
      )
    // A page inside a money page's folder belongs to it, whatever its wording.
    const best = matches[0]
    const placed =
      best &&
      (best.folder ||
        best.s >= minSimilarity ||
        pins.has(pageKey(doc.page.url)))
    const name = section(doc.page.url)
    if (name) {
      const row = sections.get(name) ?? { size: 0, by: new Map() }
      row.size++
      if (placed) row.by.set(best.url, (row.by.get(best.url) ?? 0) + 1)
      sections.set(name, row)
    }
    if (placed) place(doc, best, best.folder ? 'folder' : 'topic')
    else leftOver.push({ doc, matches })
  }
  // When half of a section already belongs to one money page, near misses in
  // that section follow, so a template is not split by a rounding difference.
  for (const { doc, matches } of leftOver) {
    const row = sections.get(section(doc.page.url) ?? '')
    const near = matches.find(
      (m) =>
        m.s >= minSimilarity / 2 &&
        row &&
        row.size >= 5 &&
        (row.by.get(m.url) ?? 0) / row.size >= 0.5,
    )
    if (near) place(doc, near, 'section')
    else
      unplaced.push({
        url: doc.page.url,
        similarity: round(matches[0]?.s ?? 0, 3),
      })
  }
  for (const n of nodes.values()) {
    n.demand = demand.get(n.url)
    n.value = values.get(n.url)
  }
  const support = [...nodes.values()].filter((n) => n.tier !== 1)
  const topDemand = Math.max(
    0,
    ...support.map((n) => n.demand?.impressions ?? 0),
  )
  const topValue = Math.max(0, ...support.map((n) => n.value ?? 0))
  const groups = moneyDocs.map(({ page }) => {
    const members = support.filter((n) => n.group === page.url)
    const topRelevance = Math.max(0, ...members.map((n) => n.relevance))
    for (const n of members) {
      const parts: [number, number][] = [
        [WEIGHTS.relevance, topRelevance ? n.relevance / topRelevance : 0],
      ]
      if (topDemand)
        parts.push([
          WEIGHTS.demand,
          log(n.demand?.impressions ?? 0) / log(topDemand),
        ])
      if (topValue)
        parts.push([WEIGHTS.value, log(n.value ?? 0) / log(topValue)])
      n.score = round(
        parts.reduce((s, [w, v]) => s + w * v, 0) /
          parts.reduce((s, [w]) => s + w, 0),
        4,
      )
    }
    members.sort((a, b) => b.score - a.score || a.url.localeCompare(b.url))
    const size =
      input.tier2PerMoneyPage ??
      (members.length <= 3
        ? members.length
        : Math.min(10, Math.max(2, Math.ceil(members.length / 4))))
    const pinned = members.filter((n) => n.pinned)
    for (const n of [
      ...pinned,
      ...members
        // A near miss that followed its section can support, never lead.
        .filter((n) => !n.pinned && n.placedBy !== 'section')
        .slice(0, Math.max(0, size - pinned.length)),
    ])
      n.tier = 2
    return { url: page.url, members }
  })

  /* ------------------------------ plan ------------------------------ */

  const nearest = (from: Node, options: Node[]) =>
    options
      .filter((n) => n !== from)
      .map((n) => ({ node: n, s: compareDocs(from.doc, n.doc).similarity }))
      .filter((x) => x.s >= minSimilarity)
      .sort((a, b) => b.s - a.s || a.node.url.localeCompare(b.node.url))[0]

  // One phrase, one page: an anchor already pointing somewhere stays there.
  const owners = new Map<string, Map<string, number>>()
  for (const links of content.values())
    for (const l of links) {
      const key = phrase(l.text).join(' ')
      if (!key) continue
      const m = owners.get(key) ?? new Map<string, number>()
      m.set(l.target, (m.get(l.target) ?? 0) + 1)
      owners.set(key, m)
    }
  const owner = new Map(
    [...owners].map(([key, m]) => [
      key,
      (
        [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0] as [
          string,
          number,
        ]
      )[0],
    ]),
  )
  const anchorFor = (from: Node, to: Node) => {
    const passages = from.doc.page.linkContext?.passages ?? []
    const top = [...(queries.get(to.url) ?? [])]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 20)
      .map(([q]) => q)
    const heading = to.doc.page.headings[0] || to.doc.page.title
    const words = phrase(heading)
    const mine = phrases.get(to.url) ?? []
    const options = [
      ...mine.map((q) => ({ words: phrase(q), basis: 'your phrase' })),
      ...top.map((q) => ({ words: phrase(q), basis: 'query' })),
    ].filter((o) => o.words.length)
    const title = ` ${phrase(to.doc.page.title).join(' ')} `
    for (let len = Math.min(6, words.length); len >= 2; len--)
      for (let i = 0; i + len <= words.length; i++) {
        const part = words.slice(i, i + len)
        // A short phrase must be in the title too, or it is only a fragment.
        if (len < 4 && !title.includes(` ${part.join(' ')} `)) continue
        // Start and end on real words, so "guide to the" never qualifies.
        if (
          tokens(part[0] as string).length &&
          tokens(part[len - 1] as string).length
        )
          options.push({ words: part, basis: 'heading' })
      }
    for (const o of options) {
      const key = o.words.join(' ')
      if ((owner.get(key) ?? to.url) !== to.url) continue
      const hit = locate(o.words, passages)
      if (!hit) continue
      owner.set(key, to.url)
      return { ...hit, anchorBasis: o.basis, anchorFound: true }
    }
    // No phrase to reuse: name the sentence closest to the target's topic. Only
    // its strongest terms count, so a sentence of common words never qualifies.
    const topic = new Map(
      [...to.doc.weights].sort((a, b) => b[1] - a[1]).slice(0, 25),
    )
    const named = new Set(tokens(heading))
    let place = '',
      best = 0
    for (const sentence of sentences(passages)) {
      const words = tokens(sentence)
      const hits = [...new Set(words)].filter((t) => topic.has(t))
      if (hits.length < 2 || !words.some((t) => named.has(t))) continue
      const w =
        hits.reduce((s, t) => s + (topic.get(t) ?? 0), 0) /
        Math.sqrt(words.length)
      if (w > best) {
        best = w
        place = sentence
      }
    }
    const free = [...mine, ...top].find(
      (q) => (owner.get(phrase(q).join(' ')) ?? to.url) === to.url,
    )
    return {
      anchor: free ?? shortHeading(heading),
      passage: excerpt(place),
      anchorBasis: !free
        ? 'heading'
        : mine.includes(free)
          ? 'your phrase'
          : 'query',
      anchorFound: false,
    }
  }

  type Suggestion = {
    source: string
    target: string
    kind: 'up' | 'sideways'
    sourceTier: Tier
    targetTier: Tier
    similarity: number
    anchor: string
    anchorBasis: string
    anchorFound: boolean
    passage: string
    note?: string
  }
  const plan: Suggestion[] = []
  const linkedTo = new Map<string, Link[]>()
  const counts = { up: 0, sideways: 0, down: 0, betweenGroups: 0 }
  const downward = new Map<string, Link[]>()
  for (const n of nodes.values()) {
    const targets = new Map<string, Link>()
    for (const l of content.get(n.url) ?? [])
      if (nodes.has(l.target) && (!targets.get(l.target) || !l.nofollow))
        targets.set(l.target, l)
    linkedTo.set(n.url, [...targets.values()])
    for (const l of targets.values()) {
      const to = nodes.get(l.target) as Node
      if (to.tier > n.tier) {
        counts.down++
        downward.set(n.url, [...(downward.get(n.url) ?? []), l])
      } else if (to.group !== n.group && to.tier !== 1) counts.betweenGroups++
      else if (to.tier < n.tier) counts.up++
      else counts.sideways++
    }
  }
  const suggest = (
    from: Node,
    to: Node,
    kind: Suggestion['kind'],
    s: number,
  ) => {
    const existing = linkedTo.get(from.url)?.find((l) => l.target === to.url)
    const text = existing
      ? {
          anchor: existing.text,
          anchorBasis: 'existing link',
          anchorFound: true,
          passage: '',
        }
      : anchorFor(from, to)
    const fits = !!existing || !!text.passage
    const note = existing
      ? 'A nofollow link to this page already exists. Remove nofollow instead of adding a second link.'
      : cut.has(from.url)
        ? 'Only the first 400 links on this page were read. Check that the link is really missing.'
        : fits
          ? undefined
          : 'No sentence on this page is close to the target topic. Skip the link unless you can write one that a reader would want.'
    plan.push({
      source: from.url,
      target: to.url,
      kind,
      sourceTier: from.tier,
      targetTier: to.tier,
      similarity: round(s, 3),
      ...text,
      ...(note ? { note } : {}),
    })
    return fits
  }
  const linksUp = (n: Node) =>
    (linkedTo.get(n.url) ?? []).some((l) => {
      const to = nodes.get(l.target) as Node
      return !l.nofollow && to.group === n.group && to.tier < n.tier
    })
  const stranded: string[] = []
  for (const tier of [2, 3] as const)
    for (const { url, members } of groups)
      for (const n of members.filter((m) => m.tier === tier)) {
        const top = { node: nodes.get(url) as Node, s: n.relevance }
        // Without a close tier 2 page, the money page is the honest target.
        const best =
          tier === 2
            ? top
            : (nearest(
                n,
                members.filter((m) => m.tier === 2),
              ) ?? (n.relevance >= minSimilarity ? top : undefined))
        n.parent = best?.node.url ?? null
        if (linksUp(n)) continue
        if (!best) {
          stranded.push(n.url)
          continue
        }
        const fits = suggest(n, best.node, 'up', best.s)
        if (fits && !cut.has(n.url))
          findings.push(
            finding(
              'tier-link-missing',
              n.url,
              tier === 2
                ? `Tier 2 page with no followed link to its money page ${url} in the body text.`
                : `Tier 3 page with no followed link to a tier 2 page or money page in its group. The closest is ${best.node.url}.`,
              'Read the suggested passage and add the link only if a reader would want it there. Check the rendered page first if links are added by JavaScript.',
            ),
          )
      }
  for (const { members } of groups)
    for (const n of members) {
      const peers = members.filter((m) => m.tier === n.tier)
      if (
        (linkedTo.get(n.url) ?? []).some((l) =>
          peers.some((m) => m.url === l.target),
        )
      )
        continue
      const best = nearest(n, peers)
      if (best) suggest(n, best.node, 'sideways', best.s)
    }

  const downLinks = [...downward]
    .filter(([, links]) => links.length > maxDownLinks)
    .map(([url, links]) => {
      const n = nodes.get(url) as Node
      return {
        source: url,
        tier: n.tier,
        count: links.length,
        // A section index exists to link down, so it is listed without a finding.
        sectionIndex: n.index,
        links: links
          .map((l) => ({
            target: l.target,
            tier: (nodes.get(l.target) as Node).tier,
            text: l.text,
            score: (nodes.get(l.target) as Node).score,
            onlyBodyLink: (contentSources.get(l.target)?.size ?? 0) <= 1,
          }))
          .sort(
            (a, b) =>
              Number(a.onlyBodyLink) - Number(b.onlyBodyLink) ||
              a.score - b.score ||
              a.target.localeCompare(b.target),
          )
          .slice(0, 50),
      }
    })
    .sort((a, b) => b.count - a.count || a.source.localeCompare(b.source))
  for (const d of downLinks)
    if (!d.sectionIndex)
      findings.push(
        finding(
          'tier-down-links-heavy',
          d.source,
          `Tier ${d.tier} page with ${d.count} body links to lower tiers (limit ${maxDownLinks}).`,
          'Keep links a reader needs and any marked onlyBodyLink. Review the rest, starting with the lowest score.',
        ),
      )

  const groupRows = groups.map(({ url, members }) => {
    const now = contentSources.get(url)?.size ?? 0
    const second = members.filter((n) => n.tier === 2)
    if (!second.some((n) => contentSources.get(url)?.has(n.url)))
      findings.push(
        finding(
          'money-page-unsupported',
          url,
          second.length
            ? `None of its ${second.length} tier 2 pages links to this money page from the body text.`
            : 'No fetched page is close enough in topic to support this money page.',
          second.length
            ? 'Start with the tier 2 suggestions for this page.'
            : 'Check that the crawl reached the related pages. If it did, this topic needs supporting content before it needs links.',
        ),
      )
    return {
      moneyPage: url,
      tier2: second.length,
      tier3: members.length - second.length,
      bodyLinksIn: now,
      bodyLinksInAfterPlan:
        now + plan.filter((s) => s.target === url && s.kind === 'up').length,
      menuLinksIn: menuPages.get(url)?.size ?? 0,
      tier2LinkingUp: second.filter(linksUp).length,
      tier3LinkingUp: members.filter((n) => n.tier === 3 && linksUp(n)).length,
    }
  })

  /* ----------------------------- output ----------------------------- */

  if (cut.size)
    gaps.push(
      `Links after the first 400 on a page were not read. Pages affected: ${cut.size}.`,
    )
  if (nodes.size && !counts.up && !counts.sideways && !counts.down)
    gaps.push(
      'No body links between these pages were found. Links added by JavaScript are not visible to this report.',
    )
  notes.push(
    `score is a weighted average of demand (${WEIGHTS.demand}), value (${WEIGHTS.value}) and relevance (${WEIGHTS.relevance}), each from 0 to 1. Demand and value use a log scale against the highest supporting page. A signal with no data is left out and the other weights are rescaled. A page without rows counts as zero for ranking, which does not prove zero demand.`,
    'A page inside the folder of a money page is placed there. Other pages go to the money page with the closest topic, and near misses follow into tier 3 when half of their section already did.',
    'Relevance compares shared words (TF-IDF), not meaning. Two pages that use different words for one topic can be missed.',
    'Body links exclude menus, headers, footers, sidebars and any link repeated on at least half of eight or more pages.',
    'Tiers are an editorial plan, not a Google rule. Links down to supporting pages are normal; only pages over maxDownLinks are flagged.',
  )
  const limit = input.maxSuggestions ?? 100
  // Upward links first, tier 2 before tier 3, and links with a natural place
  // before links that need new writing. The sort is stable, so score decides.
  const rank = (x: Suggestion) =>
    (x.kind === 'up' ? 0 : 4) +
    (x.sourceTier === 2 ? 0 : 2) +
    (x.passage || x.anchorBasis === 'existing link' ? 0 : 1)
  plan.sort((a, b) => rank(a) - rank(b))
  const result = report(
    'site.link-tiers',
    {
      start: acquired.start,
      ...(window ? { window } : {}),
      demandSource: source,
      counts: {
        pagesFetched: live.length,
        tier1: moneyDocs.length,
        tier2: support.filter((n) => n.tier === 2).length,
        tier3: support.filter((n) => n.tier === 3).length,
        unplaced: unplaced.length,
        excluded: excluded.length,
        bodyLinks: counts,
        suggestedUp: plan.filter((s) => s.kind === 'up').length,
        suggestedSideways: plan.filter((s) => s.kind === 'sideways').length,
      },
      parameters: { minSimilarity, maxDownLinks, maxSuggestions: limit },
      skippedByExclude: skipped.size,
      groups: groupRows,
      suggestions: plan.slice(0, limit),
      downLinks: downLinks.slice(0, 50),
      pages: [...nodes.values()]
        .sort(
          (a, b) =>
            a.group.localeCompare(b.group) ||
            a.tier - b.tier ||
            b.score - a.score ||
            a.url.localeCompare(b.url),
        )
        .map((n) => ({
          url: n.url,
          tier: n.tier,
          moneyPage: n.group,
          linkUpTo: n.parent,
          linksUp: n.tier === 1 ? null : linksUp(n),
          score: n.tier === 1 ? null : n.score,
          relevance: round(n.relevance, 3),
          placedBy: n.placedBy,
          impressions: n.demand?.impressions ?? null,
          clicks: n.demand?.clicks ?? null,
          value: n.value ?? null,
          bodyLinksIn: contentSources.get(n.url)?.size ?? 0,
          ...(n.pinned && n.tier === 2 ? { chosenByYou: true } : {}),
        })),
      noTier2Match: stranded.slice(0, 100),
      unplaced: unplaced
        .sort(
          (a, b) => b.similarity - a.similarity || a.url.localeCompare(b.url),
        )
        .slice(0, 100),
      excluded: excluded.slice(0, 100),
      repeatedLinks: [...template.values()]
        .sort((a, b) => b.pages - a.pages || a.url.localeCompare(b.url))
        .slice(0, 50),
      failures: failures.slice(0, 100),
    },
    plan.length > limit
      ? [
          ...gaps,
          `Showing ${limit} of ${plan.length} suggestions. Raise maxSuggestions to see the rest.`,
        ]
      : gaps,
    sortFindings(findings).slice(0, 500),
    notes,
  )
  if (!moneyDocs.length) result.coverage.status = 'unavailable'
  return result
}
