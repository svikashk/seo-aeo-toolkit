import { GwgError } from './model.js'

/** One request seen while a page loaded. */
export type LoadRequest = {
  url: string
  /** Script, Image, Media, Font and so on. */
  type: string
  status: number
  /** Bytes over the network, headers included. */
  bytes: number
  startMs: number
  /** Scripts that led to this request, nearest first. */
  loadedBy: string[]
}
export type MainElement = {
  /** Lower-case tag name, or an empty string when unknown. */
  tag: string
  imageUrl: string
  lazy: boolean
  highPriority: boolean
  snippet: string
}
/** What one load of a page looked like in a local browser. */
export type MeasuredLoad = {
  finalUrl: string
  status: number
  browser: string
  /** False when the page was still loading at the end of the window. */
  loadFinished: boolean
  fcpMs: number | null
  lcpMs: number | null
  /** Main-thread time beyond 50 ms per long task, after first paint. */
  blockingMs: number | null
  main: MainElement | null
  tasks: { url: string; ms: number }[]
  requests: LoadRequest[]
  /** Requests the caller asked to hold back. */
  heldBack: number
  /** Requests refused by the address or request limit. */
  refused: number
}
export type MeasureOptions = {
  mobile: boolean
  /** Host names, each with an optional path prefix, to hold back. */
  block: string[]
  allowPrivate: boolean
  timeoutMs: number
  /** Every load is watched for the same time, counted from navigation. */
  observeMs: number
  maxRequests: number
}

/** The device and connection each browser load imitates. */
export const PROFILE = {
  mobile: {
    width: 412,
    height: 823,
    scale: 1.75,
    cpuSlowdown: 4,
    latencyMs: 165,
    downMbps: 8.1,
    upMbps: 1.35,
  },
  desktop: {
    width: 1350,
    height: 940,
    scale: 1,
    cpuSlowdown: 1,
    latencyMs: 40,
    downMbps: 10,
    upMbps: 10,
  },
} as const

/** True when a request matches `host` or `host/path-prefix`, subdomains included. */
export function matchesBlock(target: string, pattern: string): boolean {
  let u: URL
  try {
    u = new URL(target)
  } catch {
    return false
  }
  const slash = pattern.indexOf('/')
  const host = (slash < 0 ? pattern : pattern.slice(0, slash)).toLowerCase()
  const actual = host.includes(':') ? u.host : u.hostname
  if (actual !== host && !actual.endsWith(`.${host}`)) return false
  return (
    slash < 0 || `${u.pathname}${u.search}`.startsWith(pattern.slice(slash))
  )
}

type Initiator = {
  url?: string
  stack?: Stack
}
type Stack = { callFrames?: { url?: string }[]; parent?: Stack }

function initiatorUrl(initiator: Initiator | undefined): string {
  for (let s = initiator?.stack; s; s = s.parent)
    for (const frame of s.callFrames ?? [])
      if (frame.url?.startsWith('http')) return frame.url
  return initiator?.url?.startsWith('http') ? initiator.url : ''
}

/** Runs inside the page before its own scripts. */
function observePage() {
  // biome-ignore lint/suspicious/noExplicitAny: runs in the browser
  const w = globalThis as any
  const seen = {
    fcp: null as number | null,
    lcp: null as number | null,
    main: null as unknown,
    long: [] as [number, number][],
    frames: [] as [number, number, [string, number][]][],
  }
  w.__gwgSpeed = seen
  // biome-ignore lint/suspicious/noExplicitAny: browser entry types
  const watch = (type: string, each: (entry: any) => void) => {
    try {
      new w.PerformanceObserver(
        // biome-ignore lint/suspicious/noExplicitAny: browser entry types
        (list: any) => {
          for (const entry of list.getEntries()) each(entry)
        },
      ).observe({ type, buffered: true })
    } catch {}
  }
  watch('paint', (e) => {
    if (e.name === 'first-contentful-paint') seen.fcp = e.startTime
  })
  watch('largest-contentful-paint', (e) => {
    seen.lcp = e.startTime
    const el = e.element
    seen.main = {
      tag: el ? String(el.tagName).toLowerCase() : '',
      imageUrl: String(e.url ?? '').slice(0, 2000),
      lazy: el?.getAttribute?.('loading')?.toLowerCase() === 'lazy',
      highPriority:
        el?.getAttribute?.('fetchpriority')?.toLowerCase() === 'high',
      snippet: el ? String(el.cloneNode(false).outerHTML).slice(0, 300) : '',
    }
  })
  watch('longtask', (e) => {
    if (seen.long.length < 2000) seen.long.push([e.startTime, e.duration])
  })
  watch('long-animation-frame', (e) => {
    if (seen.frames.length < 2000)
      seen.frames.push([
        e.startTime,
        e.blockingDuration,
        (e.scripts ?? [])
          .slice(0, 50)
          .map((s: { sourceURL?: string; duration?: number }) => [
            String(s.sourceURL ?? '').slice(0, 2000),
            Number(s.duration) || 0,
          ]),
      ])
  })
}

const num = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null

/** Load one page in a fresh profile and record what it did. */
export async function measureLoad(
  // biome-ignore lint/suspicious/noExplicitAny: optional dependency without types
  browser: any,
  url: string,
  options: MeasureOptions,
  isPublicHost: (host: string) => Promise<boolean>,
): Promise<MeasuredLoad> {
  const p = options.mobile ? PROFILE.mobile : PROFILE.desktop
  const version = String(browser.version())
  const context = await browser.newContext({
    userAgent: `Mozilla/5.0 (${options.mobile ? 'Linux; Android 11; moto g power' : 'X11; Linux x86_64'}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${version}${options.mobile ? ' Mobile' : ''} Safari/537.36 (compatible; GWG-SEO; +https://www.getwickedgrowth.com/seo)`,
    viewport: { width: p.width, height: p.height },
    deviceScaleFactor: p.scale,
    isMobile: options.mobile,
    hasTouch: options.mobile,
    serviceWorkers: 'block',
    acceptDownloads: false,
  })
  const started = Date.now()
  let heldBack = 0,
    refused = 0,
    count = 0
  const permitted = async (target: string) => {
    if (options.allowPrivate) return true
    try {
      return await isPublicHost(new URL(target).hostname)
    } catch {
      return false
    }
  }
  const held = (target: string) =>
    options.block.some((pattern) => matchesBlock(target, pattern))
  try {
    // biome-ignore lint/suspicious/noExplicitAny: Playwright route type
    await context.route('**/*', async (route: any) => {
      const request = route.request()
      const target = request.url() as string
      if (!/^https?:/i.test(target)) return route.continue().catch(() => {})
      const document =
        request.isNavigationRequest() && !request.frame().parentFrame()
      if (!document && held(target)) {
        heldBack++
        return route.abort('blockedbyclient').catch(() => {})
      }
      count++
      if (count > options.maxRequests || !(await permitted(target))) {
        refused++
        return route.abort('blockedbyclient').catch(() => {})
      }
      return route.continue().catch(() => {})
    })
    if (typeof context.routeWebSocket === 'function')
      // biome-ignore lint/suspicious/noExplicitAny: Playwright socket type
      await context.routeWebSocket('**/*', async (ws: any) => {
        const target = String(ws.url()).replace(/^ws/i, 'http')
        if (held(target)) heldBack++
        else if (await permitted(target)) return void ws.connectToServer()
        else refused++
        await ws.close().catch(() => {})
      })
    const page = await context.newPage()
    page.setDefaultTimeout(options.timeoutMs)
    const cdp = await context.newCDPSession(page)
    const seen = new Map<string, LoadRequest & { parent: string }>()
    const all: (LoadRequest & { parent: string })[] = []
    let first = 0
    // biome-ignore-start lint/suspicious/noExplicitAny: DevTools event payloads
    cdp.on('Network.requestWillBeSent', (e: any) => {
      const target = String(e.request?.url ?? '')
      if (!/^https?:/i.test(target) || all.length >= 5000) return
      first ||= e.timestamp
      // A redirect reuses the request ID. Keep the hop as its own row.
      const before = seen.get(e.requestId)
      if (before && e.redirectResponse) {
        before.status = Number(e.redirectResponse.status) || 0
        before.bytes = Number(e.redirectResponse.encodedDataLength) || 0
      }
      const row = {
        url: target,
        type: String(e.type ?? 'Other'),
        status: 0,
        bytes: 0,
        startMs: Math.max(0, Math.round((e.timestamp - first) * 1000)),
        loadedBy: [],
        parent: before ? before.parent : initiatorUrl(e.initiator),
      }
      seen.set(e.requestId, row)
      all.push(row)
    })
    cdp.on('Network.responseReceived', (e: any) => {
      const row = seen.get(e.requestId)
      if (row) row.status = Number(e.response?.status) || 0
    })
    cdp.on('Network.dataReceived', (e: any) => {
      const row = seen.get(e.requestId)
      if (row) row.bytes += Number(e.encodedDataLength) || 0
    })
    cdp.on('Network.loadingFinished', (e: any) => {
      const row = seen.get(e.requestId)
      if (row) row.bytes = Number(e.encodedDataLength) || row.bytes
    })
    // biome-ignore-end lint/suspicious/noExplicitAny: DevTools event payloads
    await cdp.send('Network.enable')
    await cdp.send('Network.emulateNetworkConditions', {
      offline: false,
      latency: p.latencyMs,
      downloadThroughput: (p.downMbps * 1e6) / 8,
      uploadThroughput: (p.upMbps * 1e6) / 8,
    })
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: p.cpuSlowdown })
    await page.addInitScript(observePage)
    const opened = Date.now()
    const response = await page.goto(url, {
      waitUntil: 'commit',
      timeout: options.timeoutMs,
    })
    const left = options.observeMs - (Date.now() - opened)
    if (left > 0) await page.waitForTimeout(left)
    const raw = await page.evaluate(() => {
      // biome-ignore lint/suspicious/noExplicitAny: runs in the browser
      const w = globalThis as any
      return {
        ...(w.__gwgSpeed ?? {}),
        done: w.document.readyState === 'complete',
      }
    })
    const fcp = num(raw.fcp)
    const tasks = new Map<string, number>()
    if (fcp !== null)
      for (const [start, blocking, scripts] of (raw.frames ?? []) as [
        number,
        number,
        [string, number][],
      ][]) {
        if (start < fcp || !(blocking > 0)) continue
        const total = scripts.reduce((n, s) => n + s[1], 0)
        if (total > 0)
          for (const [source, ms] of scripts)
            tasks.set(
              source,
              (tasks.get(source) ?? 0) + (blocking * ms) / total,
            )
      }
    const parents = new Map<string, string>()
    for (const r of all) if (!parents.has(r.url)) parents.set(r.url, r.parent)
    const finalUrl = page.url() as string
    return {
      finalUrl,
      status: (response?.status() as number | undefined) ?? 0,
      browser: `Chromium ${version}`,
      loadFinished: raw.done === true,
      fcpMs: fcp === null ? null : Math.round(fcp),
      lcpMs: num(raw.lcp) === null ? null : Math.round(raw.lcp),
      blockingMs:
        fcp === null
          ? null
          : Math.round(
              ((raw.long ?? []) as [number, number][])
                .filter(([start]) => start >= fcp)
                .reduce((n, [, ms]) => n + Math.max(0, ms - 50), 0),
            ),
      main: (raw.main as MainElement | null) ?? null,
      tasks: [...tasks].map(([source, ms]) => ({
        url: source,
        ms: Math.round(ms),
      })),
      requests: all.map(({ parent, ...r }) => {
        const loadedBy: string[] = []
        for (
          let at = parent;
          at && loadedBy.length < 8 && !loadedBy.includes(at);
          at = parents.get(at) ?? ''
        )
          loadedBy.push(at)
        return { ...r, loadedBy }
      }),
      heldBack,
      refused,
    }
  } catch (error) {
    if (error instanceof GwgError) throw error
    throw new GwgError(
      'RENDER_FAILED',
      `The browser could not measure the page within its time limit (${Math.round((Date.now() - started) / 1000)} seconds).`,
    )
  } finally {
    await context.close().catch(() => {})
  }
}
