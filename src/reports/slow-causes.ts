import { z } from 'zod'
import { isPublicHost, openRenderer } from '../browser.js'
import { CrawlSession } from '../crawl.js'
import { type Finding, failure, GwgError, report, webUrl } from '../model.js'
import { pagespeedKey } from '../providers/google-key.js'
import { providerJson } from '../providers/http.js'
import {
  type LoadRequest,
  type MainElement,
  type MeasuredLoad,
  matchesBlock,
  PROFILE,
} from '../speed-browser.js'
import {
  define,
  type ReportDefinition,
  type RunContext,
  url,
} from './shared.js'
import {
  type Entity,
  plainUrl,
  type ServiceKind,
  serviceFor,
  TRACKER_HOSTS,
  tagIdentity,
} from './slow-services.js'
import { fieldSample } from './technical-site.js'

type Input = {
  url: string
  strategy?: 'mobile' | 'desktop'
  block?: string[]
  runs?: number
}
type SeenRequest = LoadRequest & { entity?: Entity }
/** One load, from Google or from a local browser, in the same shape. */
type Observation = {
  source: 'google-lighthouse' | 'local-browser'
  score: number | null
  fcpMs: number | null
  lcpMs: number | null
  blockingMs: number | null
  requests: SeenRequest[]
  /** Time beyond 50 ms per long task, by script. */
  tasks: { url: string; ms: number }[]
  cpu: { url: string; ms: number }[]
  main: (MainElement & { inHtml: boolean | null }) | null
}
type Row = Record<string, unknown>

const OBSERVE_MS = 12_000,
  RUN_BUDGET_MS = 300_000
const record = (v: unknown): v is Row =>
  v !== null && typeof v === 'object' && !Array.isArray(v)
const list = (v: unknown): Row[] => (Array.isArray(v) ? v.filter(record) : [])
const amount = (v: unknown) =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0
const metric = (v: unknown) =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.round(v) : null
const size = (bytes: number) =>
  bytes >= 1e6
    ? `${(bytes / 1e6).toFixed(1)} MB`
    : `${Math.round(bytes / 1000)} KB`
const secs = (ms: number) => `${(ms / 1000).toFixed(1)} s`
const share = (part: number, whole: number) =>
  whole > 0 ? Math.round((part / whole) * 1000) / 1000 : 0
const percent = (part: number, whole: number) =>
  `${Math.round(share(part, whole) * 100)}%`
const median = (values: number[]) => {
  const v = [...values].sort((a, b) => a - b),
    middle = Math.floor(v.length / 2)
  return v.length % 2
    ? (v[middle] as number)
    : ((v[middle - 1] as number) + (v[middle] as number)) / 2
}

function audits(lh: Row) {
  const all = record(lh.audits) ? lh.audits : {}
  const audit = (name: string) => (record(all[name]) ? all[name] : {})
  const details = (name: string) => {
    const d = audit(name).details
    return record(d) ? d : {}
  }
  return {
    has: (name: string) => record(audit(name).details),
    value: (name: string) => metric(audit(name).numericValue),
    items: (name: string) => list(details(name).items),
  }
}

/** Read the parts of Google's Lighthouse answer that explain a slow load. */
function fromGoogle(data: Row): Observation | undefined {
  const lh = record(data.lighthouseResult) ? data.lighthouseResult : {}
  if (lh.runtimeError) return undefined
  const a = audits(lh)
  if (!a.has('network-requests')) return undefined
  const entities = new Map<string, Entity>()
  for (const e of list(lh.entities))
    entities.set(String(e.name ?? ''), {
      name: String(e.name ?? '').slice(0, 100),
      category: String(e.category ?? ''),
    })
  const requests = a
    .items('network-requests')
    .filter((r) => /^https?:/i.test(String(r.url ?? '')))
    .map((r) => ({
      url: String(r.url),
      type: String(r.resourceType ?? 'Other'),
      status: amount(r.statusCode),
      bytes: amount(r.transferSize),
      startMs: Math.round(amount(r.networkRequestTime)),
      loadedBy: [],
      entity: entities.get(String(r.entity ?? '')),
    }))
  if (!requests.length) return undefined
  const fcp = a.value('first-contentful-paint'),
    settled = a.value('interactive') ?? Number.POSITIVE_INFINITY
  const tasks = a
    .items('long-tasks')
    .filter(
      (t) =>
        /^https?:/i.test(String(t.url ?? '')) &&
        amount(t.startTime) >= (fcp ?? 0) &&
        amount(t.startTime) < settled,
    )
    .map((t) => ({
      url: String(t.url),
      ms: Math.max(0, amount(t.duration) - 50),
    }))
  const discovery = a.items('lcp-discovery-insight')
  const checks = discovery.find((d) => d.type === 'checklist')?.items
  const node = discovery.find((d) => d.type === 'node')
  let main: Observation['main'] = null
  if (record(checks) && node) {
    const passed = (name: string) => {
      const c = checks[name]
      return record(c) && typeof c.value === 'boolean' ? c.value : null
    }
    const snippet = String(node.snippet ?? '').slice(0, 300)
    main = {
      tag: snippet.match(/^<([a-z0-9-]+)/i)?.[1]?.toLowerCase() ?? '',
      imageUrl: snippet.match(/\ssrc="([^"…]+)"/)?.[1] ?? '',
      lazy: passed('eagerlyLoaded') === false,
      highPriority: passed('priorityHinted') === true,
      inHtml: passed('requestDiscoverable'),
      snippet,
    }
  }
  const categories = record(lh.categories) ? lh.categories : {}
  const performance = record(categories.performance)
    ? categories.performance.score
    : null
  return {
    source: 'google-lighthouse',
    score:
      typeof performance === 'number' && performance >= 0 && performance <= 1
        ? Math.round(performance * 100)
        : null,
    fcpMs: fcp,
    lcpMs: a.value('largest-contentful-paint'),
    blockingMs: a.value('total-blocking-time'),
    requests,
    tasks,
    cpu: a
      .items('bootup-time')
      .filter((r) => /^https?:/i.test(String(r.url ?? '')))
      .map((r) => ({ url: String(r.url), ms: amount(r.total) })),
    main,
  }
}

function fromBrowser(load: MeasuredLoad): Observation {
  return {
    source: 'local-browser',
    score: null,
    fcpMs: load.fcpMs,
    lcpMs: load.lcpMs,
    blockingMs: load.blockingMs,
    requests: load.requests,
    tasks: load.tasks.filter((t) => /^https?:/i.test(t.url)),
    cpu: [],
    main: load.main?.imageUrl ? { ...load.main, inHtml: null } : null,
  }
}

type RepeatedTag = {
  tag: string
  id: string
  service: string
  copies: {
    startMs: number
    bytes: number
    url: string
    /** Nearest first. Null when only Google's test ran. */
    loadedBy: { service: string; url: string }[] | null
  }[]
  extraBytes: number
}

function repeatedTags(
  seen: Observation,
  traced: MeasuredLoad | undefined,
  pageHost: string,
): RepeatedTag[] {
  const group = (requests: SeenRequest[]) => {
    const groups = new Map<string, SeenRequest[]>()
    for (const r of requests) {
      if (r.type !== 'Script' || (r.status !== 200 && r.status !== 0)) continue
      const tag = tagIdentity(r.url)
      if (!tag) continue
      const key = JSON.stringify([tag.tag, tag.id])
      groups.set(key, [...(groups.get(key) ?? []), r])
    }
    return groups
  }
  const chains = traced ? group(traced.requests) : undefined
  return [...group(seen.requests)]
    .filter(([, copies]) => copies.length > 1)
    .map(([key, unordered]) => {
      const copies = [...unordered].sort((a, b) => a.startMs - b.startMs)
      const first = copies[0] as SeenRequest
      const tag = tagIdentity(first.url) as { tag: string; id: string }
      // Match copies by order only when both loads saw the same number.
      const matched = [...(chains?.get(key) ?? [])].sort(
        (a, b) => a.startMs - b.startMs,
      )
      const known = !tag.tag.includes('/')
      return {
        tag: tag.tag,
        id: known ? tag.id : '',
        service: serviceFor(first.url, pageHost, first.entity).name,
        copies: copies.map((copy, i) => ({
          startMs: copy.startMs,
          bytes: copy.bytes,
          url: plainUrl(copy.url),
          loadedBy:
            matched.length === copies.length
              ? (matched[i] as SeenRequest).loadedBy.map((source) => ({
                  service: serviceFor(source, pageHost).name,
                  url: plainUrl(source),
                }))
              : null,
        })),
        extraBytes: copies.slice(1).reduce((n, c) => n + c.bytes, 0),
      }
    })
    .sort((a, b) => b.extraBytes - a.extraBytes || a.tag.localeCompare(b.tag))
    .slice(0, 20)
}

type ServiceRow = {
  service: string
  kind: ServiceKind
  blockingMs: number
  cpuMs: number | null
  bytes: number
  shareOfDownload: number
  requests: number
  firstSeenMs: number
  bytesByType: Record<string, number>
  hosts: string[]
}

function services(seen: Observation, pageHost: string): ServiceRow[] {
  const entities = new Map<string, Entity | undefined>()
  for (const r of seen.requests) entities.set(new URL(r.url).host, r.entity)
  const rows = new Map<string, ServiceRow>()
  const at = (target: string) => {
    const host = new URL(target).host
    const s = serviceFor(target, pageHost, entities.get(host))
    const key = JSON.stringify([s.name, s.kind])
    let found = rows.get(key)
    if (!found) {
      found = {
        service: s.name,
        kind: s.kind,
        blockingMs: 0,
        cpuMs: seen.cpu.length ? 0 : null,
        bytes: 0,
        shareOfDownload: 0,
        requests: 0,
        firstSeenMs: Number.POSITIVE_INFINITY,
        bytesByType: {},
        hosts: [],
      }
      rows.set(key, found)
    }
    if (!found.hosts.includes(host)) found.hosts.push(host)
    return found
  }
  for (const r of seen.requests) {
    const s = at(r.url)
    s.requests++
    s.bytes += r.bytes
    s.firstSeenMs = Math.min(s.firstSeenMs, r.startMs)
    s.bytesByType[r.type] = (s.bytesByType[r.type] ?? 0) + r.bytes
  }
  for (const t of seen.tasks) at(t.url).blockingMs += t.ms
  for (const c of seen.cpu) {
    const s = at(c.url)
    s.cpuMs = (s.cpuMs ?? 0) + c.ms
  }
  const total = seen.requests.reduce((n, r) => n + r.bytes, 0)
  return [...rows.values()]
    .map((s) => ({
      ...s,
      blockingMs: Math.round(s.blockingMs),
      cpuMs: s.cpuMs === null ? null : Math.round(s.cpuMs),
      shareOfDownload: share(s.bytes, total),
      firstSeenMs: Number.isFinite(s.firstSeenMs) ? s.firstSeenMs : 0,
      hosts: s.hosts.sort().slice(0, 10),
    }))
    .sort(
      (a, b) =>
        b.blockingMs - a.blockingMs ||
        b.bytes - a.bytes ||
        a.service.localeCompare(b.service),
    )
}

type Measure = {
  median: number | null
  values: number[]
}
const measure = (
  loads: MeasuredLoad[],
  of: (l: MeasuredLoad) => number | null,
) =>
  ((values: number[]): Measure => ({
    median: values.length ? Math.round(median(values)) : null,
    values,
  }))(loads.map(of).filter((v): v is number => v !== null))

/** A change counts only when the two sets of runs do not overlap at all. */
function verdict(normal: Measure, without: Measure) {
  if (normal.values.length < 2 || without.values.length < 2) return 'unknown'
  if (Math.max(...without.values) < Math.min(...normal.values)) return 'faster'
  if (Math.min(...without.values) > Math.max(...normal.values)) return 'slower'
  return 'no clear difference'
}

async function blockTest(
  target: string,
  patterns: string[],
  runs: number,
  strategy: 'mobile' | 'desktop',
  ctx: RunContext,
) {
  const allowPrivate = ctx.network?.allowPrivate === true
  if (!(await new CrawlSession(ctx.network).allowed(target)))
    throw new GwgError(
      'ROBOTS_BLOCKED',
      'robots.txt does not allow this page, so the browser test was not run.',
    )
  if (!allowPrivate && !(await isPublicHost(new URL(target).hostname)))
    throw new GwgError(
      'PRIVATE_ADDRESS',
      'Private and special-use network destinations require allowPrivate=true.',
    )
  const renderer = await openRenderer()
  const normal: MeasuredLoad[] = [],
    without: MeasuredLoad[] = []
  let failed = 0
  try {
    if (!renderer.measure)
      throw new GwgError(
        'RENDERER_MISSING',
        'The configured browser renderer cannot time page loads.',
      )
    const deadline = Date.now() + RUN_BUDGET_MS
    // One load at a time, or they would slow each other down. The order flips
    // each round so a drifting connection or computer affects both sides.
    for (let round = 0; round < runs; round++)
      for (const held of round % 2 ? [true, false] : [false, true]) {
        if (Date.now() + OBSERVE_MS > deadline) {
          failed++
          continue
        }
        try {
          const load = await renderer.measure(target, {
            mobile: strategy === 'mobile',
            block: held ? patterns : [],
            allowPrivate,
            timeoutMs: 45_000,
            observeMs: OBSERVE_MS,
            maxRequests: 1500,
          })
          if (load.status !== 200)
            throw new GwgError(
              'RENDER_STATUS',
              `The browser received status ${load.status}. A 200 page is required.`,
            )
          ;(held ? without : normal).push(load)
        } catch (error) {
          if (error instanceof GwgError && error.code === 'RENDER_STATUS')
            throw error
          failed++
        }
      }
  } finally {
    await renderer.close()
  }
  return { normal, without, failed }
}

export async function slowCauses(input: Input, ctx: RunContext) {
  const target = webUrl(input.url),
    strategy = input.strategy ?? 'mobile',
    runs = input.runs ?? 3
  if (input.runs !== undefined && !input.block)
    throw new GwgError('INVALID_INPUT', 'Use runs together with block.')
  let pageHost = new URL(target).hostname
  const reasons: string[] = [],
    findings: Finding[] = [],
    notes: string[] = []

  let google: Observation | undefined
  let visitors: Row | null = null
  const key = pagespeedKey(ctx.env)
  try {
    const q = new URLSearchParams({
      url: target,
      strategy,
      category: 'performance',
    })
    if (key) q.set('key', key)
    const data = await providerJson({
      provider: 'PageSpeed Insights',
      url: `https://www.googleapis.com/pagespeedonline/v5/runPagespeed?${q}`,
      fetch: ctx.fetch,
      maxBytes: 20_000_000,
      timeoutMs: 120_000,
    })
    google = fromGoogle(data)
    const final = record(data.lighthouseResult)
      ? data.lighthouseResult.finalDisplayedUrl
      : undefined
    if (typeof final === 'string' && URL.canParse(final))
      pageHost = new URL(final).hostname
    if (!google)
      reasons.push(
        `Google returned no usable request list for ${target}, so its test cannot name the causes.`,
      )
    const { metrics, fallback } = fieldSample(data)
    const p75 = (name: string) => metric(metrics[name]?.percentile)
    const cls = p75('CUMULATIVE_LAYOUT_SHIFT_SCORE')
    const lcpMs = p75('LARGEST_CONTENTFUL_PAINT_MS'),
      inpMs = p75('INTERACTION_TO_NEXT_PAINT')
    if (lcpMs !== null || inpMs !== null || cls !== null)
      visitors = {
        scope: fallback ? 'whole site' : 'this page',
        lcpMs,
        inpMs,
        cls: cls === null ? null : cls / 100,
      }
  } catch (error) {
    reasons.push(
      `Google's speed test did not run: ${failure(error).message}${key ? '' : ' Set GOOGLE_API_KEY (free) for a reliable quota.'}`,
    )
  }

  let comparison: Row | null = null
  let traced: MeasuredLoad | undefined
  if (input.block) {
    const known = new Map(
      (google?.requests ?? []).map((r) => [new URL(r.url).host, r.entity]),
    )
    const custom = input.block.filter((b) => b !== 'trackers')
    const patterns = [
      ...new Set(custom.map((b) => b.replace(/^https?:\/\//i, ''))),
    ]
    if (input.block.includes('trackers')) {
      patterns.push(...TRACKER_HOSTS)
      // Lighthouse recognizes more services than the built-in list.
      for (const r of google?.requests ?? []) {
        const { kind } = serviceFor(r.url, pageHost, r.entity)
        const { hostname } = new URL(r.url)
        if (
          (kind === 'ads and tracking' || kind === 'tag manager') &&
          !patterns.some((p) => matchesBlock(r.url, p))
        )
          patterns.push(hostname)
      }
    }
    try {
      const { normal, without, failed } = await blockTest(
        target,
        patterns,
        runs,
        strategy,
        ctx,
      )
      traced = [...normal].sort(
        (a, b) => b.requests.length - a.requests.length,
      )[0]
      if (traced && URL.canParse(traced.finalUrl))
        pageHost = new URL(traced.finalUrl).hostname
      if (failed)
        reasons.push(
          `${failed} of ${runs * 2} browser loads failed or did not fit the time limit.`,
        )
      const heldBack = Math.max(0, ...without.map((l) => l.heldBack))
      if (without.length && !heldBack)
        reasons.push(
          'The page requested nothing on the block list, so the browser test compares two identical setups.',
        )
      if ([...normal, ...without].some((l) => !l.loadFinished))
        reasons.push(
          `The page was still loading when some runs ended after ${OBSERVE_MS / 1000} seconds. Later work was not measured.`,
        )
      const refused = Math.max(0, ...normal.map((l) => l.refused))
      if (refused)
        reasons.push(
          `The browser refused up to ${refused} requests per load to private addresses or beyond the request limit.`,
        )
      const side = (loads: MeasuredLoad[]) => ({
        loads: loads.length,
        blockingMs: measure(loads, (l) => l.blockingMs),
        lcpMs: measure(loads, (l) => l.lcpMs),
        bytes: measure(loads, (l) =>
          l.requests.reduce((n, r) => n + r.bytes, 0),
        ),
      })
      const before = side(normal),
        after = side(without)
      const results = {
        blockingMs: verdict(before.blockingMs, after.blockingMs),
        lcpMs: verdict(before.lcpMs, after.lcpMs),
      }
      comparison = {
        blocked: input.block,
        blockedServices: [
          ...new Set(
            (traced?.requests ?? [])
              .filter((r) => patterns.some((p) => matchesBlock(r.url, p)))
              .map(
                (r) =>
                  serviceFor(r.url, pageHost, known.get(new URL(r.url).host))
                    .name,
              ),
          ),
        ].sort(),
        requestsHeldBack: heldBack,
        normal: before,
        without: after,
        result: results,
        conditions: {
          browser: traced?.browser ?? '',
          ...PROFILE[strategy],
          secondsWatched: OBSERVE_MS / 1000,
        },
      }
      const from = before.blockingMs.median,
        to = after.blockingMs.median
      if (results.blockingMs === 'faster' && from !== null && to !== null)
        findings.push({
          code: 'faster-without-scripts',
          severity: 'review',
          url: target,
          observation: `Without ${input.block.join(', ').replace('trackers', 'the ad and tracking scripts')}, the page was held up for ${secs(to)} instead of ${secs(from)} (medians of ${after.loads} and ${before.loads} loads, no overlap).`,
          verify:
            'This is the most you could gain. Delay the scripts on a test page, run the same test again, and check that conversions still arrive.',
        })
      notes.push(
        'The browser test is not a Lighthouse score. Compare its two columns with each other only. A difference counts when no run on one side overlaps the other.',
        'Each browser load is a real visit, so the unblocked loads can appear in the site’s analytics.',
        'Blocking a script also stops everything that script would load. Requests inside frames from other sites may be missing.',
      )
    } catch (error) {
      if (
        error instanceof GwgError &&
        error.code === 'RENDERER_MISSING' &&
        !google
      )
        throw error
      reasons.push(`The browser test did not run: ${failure(error).message}`)
    }
  }

  const seen = google ?? (traced ? fromBrowser(traced) : undefined)
  if (!seen) {
    const empty = report(
      'site.slow-causes',
      {
        url: target,
        strategy,
        source: null,
        score: null,
        visitors,
        services: [],
        repeatedTags: [],
        comparison,
      },
      reasons.length ? reasons : ['No page load could be observed.'],
      findings,
      notes,
    )
    empty.coverage.status = 'unavailable'
    return empty
  }

  const table = services(seen, pageHost)
  const bytes = seen.requests.reduce((n, r) => n + r.bytes, 0)
  const blocking = seen.blockingMs ?? 0
  const outside = (s: ServiceRow) =>
    s.kind !== 'this site' && s.kind !== 'website builder'

  if (seen.main?.lazy)
    findings.push({
      code: 'main-image-lazy',
      severity: 'error',
      url: target,
      observation: `The largest item on the first screen is an image set to load late (loading="lazy")${seen.lcpMs === null ? '' : `; it appeared after ${secs(seen.lcpMs)}`}.`,
      verify:
        'Set this one image to load right away and give it fetchpriority="high". Keep lazy loading for images further down. If it comes from a template, check other pages that use it.',
    })
  else if (seen.main?.inHtml === false)
    findings.push({
      code: 'main-image-hidden',
      severity: 'review',
      url: target,
      observation:
        'The largest image on the first screen is not in the page’s HTML, so the browser finds it late.',
      verify:
        'Put the image in the HTML as a normal <img>, or preload it, then measure again.',
    })
  for (const s of table
    .filter((s) => s.blockingMs >= 100 && s.blockingMs >= blocking * 0.05)
    .slice(0, 5))
    findings.push({
      code: 'script-blocks-page',
      severity: 'review',
      url: target,
      observation: `${s.service} held up the page for ${s.blockingMs} ms${blocking ? ` of about ${Math.round(blocking)} ms` : ''}. Taps wait during that time.`,
      verify: outside(s)
        ? 'Ask who uses it. Remove it if nobody does; otherwise start it a few seconds after the page has loaded, then check that its data still arrives.'
        : 'Look for heavy animation, sliders or unused features in the site’s own scripts, and load them only where they are needed.',
    })
  const repeats = repeatedTags(seen, traced, pageHost)
  for (const r of repeats.slice(0, 10)) {
    const sources = r.copies.map((c) => c.loadedBy?.[0]?.service)
    findings.push({
      code: 'tag-loaded-twice',
      severity: 'review',
      url: target,
      observation: `${r.tag}${r.id ? ` ${r.id}` : ''} was downloaded ${r.copies.length} times (at ${r.copies.map((c) => secs(c.startMs)).join(' and ')}), ${size(r.extraBytes)} more than needed.${sources.every(Boolean) ? ` Loaded by: ${sources.join(', then ')}.` : ''}`,
      verify:
        'Find every place that adds it: the website code, the tag manager, and ad settings in tools such as HubSpot. List what each copy reports before removing one, because a conversion may be set up in only one of them.',
    })
  }
  for (const s of table.filter(
    (s) => outside(s) && s.bytes >= 300_000 && s.bytes >= bytes * 0.2,
  ))
    findings.push({
      code: 'heavy-service',
      severity: 'review',
      url: target,
      observation: `${s.service} is ${percent(s.bytes, bytes)} of the download (${size(s.bytes)} of ${size(bytes)}), mostly ${Object.entries(
        s.bytesByType,
      )
        .sort((a, b) => b[1] - a[1])
        .slice(0, 2)
        .map(([type, n]) => `${type.toLowerCase()} ${size(n)}`)
        .join(' and ')}.`,
      verify:
        'Check what loads before a visitor uses it. Load a small first version and the rest when somebody opens it.',
    })
  const videos = seen.requests.filter((r) => r.type === 'Media')
  const videoBytes = videos.reduce((n, r) => n + r.bytes, 0)
  if (videoBytes >= 500_000)
    findings.push({
      code: 'video-downloaded-early',
      severity: 'review',
      url: target,
      observation: `${videos.length} video or audio ${videos.length === 1 ? 'request' : 'requests'} (${size(videoBytes)}) loaded without a click or scroll.`,
      verify:
        'Load a still image first and the video when it is needed. Check phones separately; they may not need every clip.',
    })

  if (google && !input.block && repeats.length)
    notes.push(
      'Google’s test does not say what loaded each copy of a tag. Run again with block set to ["trackers"] to trace it in a local browser.',
    )
  notes.push(
    google
      ? 'One simulated load by Google. Scores move between runs, so read the order of causes, not small differences. Names come from host names and may be incomplete.'
      : 'Google’s test was not available, so the causes come from one load in a local browser. Script times are approximate.',
  )
  return report(
    'site.slow-causes',
    {
      url: target,
      strategy,
      source: seen.source,
      score: seen.score,
      fcpMs: seen.fcpMs,
      lcpMs: seen.lcpMs,
      blockingMs: seen.blockingMs,
      visitors,
      totals: {
        requests: seen.requests.length,
        bytes,
        outsideBytes: table.filter(outside).reduce((n, s) => n + s.bytes, 0),
        videoBytes,
      },
      mainImage: seen.main
        ? { ...seen.main, imageUrl: plainUrl(seen.main.imageUrl) }
        : null,
      services: table.slice(0, 40),
      servicesTotal: table.length,
      largestFiles: [...seen.requests]
        .sort((a, b) => b.bytes - a.bytes || a.url.localeCompare(b.url))
        .slice(0, 15)
        .map((r) => ({
          url: plainUrl(r.url),
          type: r.type,
          bytes: r.bytes,
          startMs: r.startMs,
          service: serviceFor(r.url, pageHost, r.entity).name,
        })),
      repeatedTags: repeats,
      comparison,
    },
    reasons,
    findings,
    notes,
  )
}

export const reports: ReportDefinition[] = [
  define({
    id: 'site.slow-causes',
    category: 'site',
    requires: ['pagespeed'],
    description:
      'Find what makes one page slow: the scripts that hold it up, the heaviest services, tags loaded twice, videos downloaded early and a main image set to load late. Uses one Google PageSpeed test. Optional block list compares loads with and without chosen scripts in a local browser (Playwright, about 80 seconds) and traces what loads each repeated tag.',
    schema: z.strictObject({
      url: url.describe('The page to check.'),
      strategy: z
        .enum(['mobile', 'desktop'])
        .optional()
        .describe('Defaults to mobile.'),
      block: z
        .array(
          z
            .string()
            .max(300)
            .regex(
              /^(trackers|(https?:\/\/)?[a-z0-9-]+(\.[a-z0-9-]+)*(:\d+)?(\/\S*)?)$/i,
            ),
        )
        .min(1)
        .max(20)
        .optional()
        .describe(
          'Loads the page in a local browser with and without these. Use "trackers" for every known ad and tracking script, or host names such as clarity.ms, optionally with a path. These loads count as visits.',
        ),
      runs: z
        .number()
        .int()
        .min(2)
        .max(5)
        .optional()
        .describe('Browser loads per side when block is set. Defaults to 3.'),
    }),
    run: slowCauses,
  }),
]
