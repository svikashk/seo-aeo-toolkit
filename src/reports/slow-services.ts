export type ServiceKind =
  | 'this site'
  | 'tag manager'
  | 'ads and tracking'
  | 'chat'
  | 'cookie banner'
  | 'website builder'
  | 'fonts and libraries'
  | 'video'
  | 'other'

/** Public host names of common website services. Longest match wins. */
const HOSTS: [string, string, ServiceKind][] = [
  ['googletagmanager.com', 'Google Tag Manager', 'tag manager'],
  ['tags.tiqcdn.com', 'Tealium', 'tag manager'],
  ['assets.adobedtm.com', 'Adobe tags', 'tag manager'],
  ['google-analytics.com', 'Google Analytics', 'ads and tracking'],
  ['analytics.google.com', 'Google Analytics', 'ads and tracking'],
  ['doubleclick.net', 'Google Ads', 'ads and tracking'],
  ['googleadservices.com', 'Google Ads', 'ads and tracking'],
  ['googlesyndication.com', 'Google Ads', 'ads and tracking'],
  ['connect.facebook.net', 'Meta pixel', 'ads and tracking'],
  ['facebook.com', 'Meta pixel', 'ads and tracking'],
  ['licdn.com', 'LinkedIn Insight Tag', 'ads and tracking'],
  ['linkedin.com', 'LinkedIn Insight Tag', 'ads and tracking'],
  ['bat.bing.com', 'Microsoft Ads', 'ads and tracking'],
  ['c.bing.com', 'Microsoft Ads', 'ads and tracking'],
  ['clarity.ms', 'Microsoft Clarity', 'ads and tracking'],
  ['redditstatic.com', 'Reddit pixel', 'ads and tracking'],
  ['alb.reddit.com', 'Reddit pixel', 'ads and tracking'],
  ['bzrcdn.openai.com', 'OpenAI pixel', 'ads and tracking'],
  ['bzr.openai.com', 'OpenAI pixel', 'ads and tracking'],
  ['analytics.tiktok.com', 'TikTok pixel', 'ads and tracking'],
  ['ads-twitter.com', 'X pixel', 'ads and tracking'],
  ['hotjar.com', 'Hotjar', 'ads and tracking'],
  ['hotjar.io', 'Hotjar', 'ads and tracking'],
  ['fullstory.com', 'Fullstory', 'ads and tracking'],
  ['segment.com', 'Segment', 'ads and tracking'],
  ['segment.io', 'Segment', 'ads and tracking'],
  ['mixpanel.com', 'Mixpanel', 'ads and tracking'],
  ['mxpnl.com', 'Mixpanel', 'ads and tracking'],
  ['amplitude.com', 'Amplitude', 'ads and tracking'],
  ['heapanalytics.com', 'Heap', 'ads and tracking'],
  ['posthog.com', 'PostHog', 'ads and tracking'],
  ['plausible.io', 'Plausible', 'ads and tracking'],
  ['vector.co', 'Vector', 'ads and tracking'],
  ['factors.ai', 'Factors', 'ads and tracking'],
  ['rb2b.com', 'RB2B', 'ads and tracking'],
  ['6sc.co', '6sense', 'ads and tracking'],
  ['demandbase.com', 'Demandbase', 'ads and tracking'],
  ['claydar.com', 'Claydar', 'ads and tracking'],
  ['zi-scripts.com', 'ZoomInfo', 'ads and tracking'],
  ['clearbitjs.com', 'Clearbit', 'ads and tracking'],
  ['clearbitscripts.com', 'Clearbit', 'ads and tracking'],
  ['getkoala.com', 'Koala', 'ads and tracking'],
  ['lfeeder.com', 'Leadfeeder', 'ads and tracking'],
  ['g2crowd.com', 'G2 tracking', 'ads and tracking'],
  ['marketo.net', 'Marketo', 'ads and tracking'],
  ['pardot.com', 'Pardot', 'ads and tracking'],
  ['hs-scripts.com', 'HubSpot', 'ads and tracking'],
  ['hs-analytics.net', 'HubSpot', 'ads and tracking'],
  ['hsadspixel.net', 'HubSpot ads', 'ads and tracking'],
  ['hscollectedforms.net', 'HubSpot', 'ads and tracking'],
  // Forms and popups are part of the page, so the trackers shortcut keeps them.
  ['hubspot.com', 'HubSpot forms and popups', 'other'],
  ['hsforms.com', 'HubSpot forms and popups', 'other'],
  ['hsforms.net', 'HubSpot forms and popups', 'other'],
  ['hubapi.com', 'HubSpot', 'ads and tracking'],
  ['hs-banner.com', 'HubSpot cookie banner', 'cookie banner'],
  ['cookielaw.org', 'OneTrust', 'cookie banner'],
  ['cookiebot.com', 'Cookiebot', 'cookie banner'],
  ['cookieyes.com', 'CookieYes', 'cookie banner'],
  ['intercom.io', 'Intercom', 'chat'],
  ['intercomcdn.com', 'Intercom', 'chat'],
  ['drift.com', 'Drift', 'chat'],
  ['driftt.com', 'Drift', 'chat'],
  ['qualified.com', 'Qualified', 'chat'],
  ['zdassets.com', 'Zendesk', 'chat'],
  ['crisp.chat', 'Crisp', 'chat'],
  ['tawk.to', 'Tawk', 'chat'],
  ['usemessages.com', 'HubSpot chat', 'chat'],
  ['website-files.com', 'Webflow', 'website builder'],
  ['cdn.shopify.com', 'Shopify', 'website builder'],
  ['squarespace-cdn.com', 'Squarespace', 'website builder'],
  ['wixstatic.com', 'Wix', 'website builder'],
  ['parastorage.com', 'Wix', 'website builder'],
  ['framerusercontent.com', 'Framer', 'website builder'],
  ['hubspotusercontent-na1.net', 'HubSpot pages', 'website builder'],
  ['fonts.googleapis.com', 'Google Fonts', 'fonts and libraries'],
  ['fonts.gstatic.com', 'Google Fonts', 'fonts and libraries'],
  ['use.typekit.net', 'Adobe Fonts', 'fonts and libraries'],
  ['ajax.googleapis.com', 'Google libraries', 'fonts and libraries'],
  ['cdn.jsdelivr.net', 'jsDelivr', 'fonts and libraries'],
  ['cdnjs.cloudflare.com', 'cdnjs', 'fonts and libraries'],
  ['unpkg.com', 'unpkg', 'fonts and libraries'],
  ['code.jquery.com', 'jQuery', 'fonts and libraries'],
  ['youtube.com', 'YouTube', 'video'],
  ['ytimg.com', 'YouTube', 'video'],
  ['vimeo.com', 'Vimeo', 'video'],
  ['vimeocdn.com', 'Vimeo', 'video'],
  ['wistia.com', 'Wistia', 'video'],
  ['wistia.net', 'Wistia', 'video'],
]

/** Lighthouse groups names by company. These categories map onto ours. */
const CATEGORY: Record<string, ServiceKind> = {
  ad: 'ads and tracking',
  analytics: 'ads and tracking',
  marketing: 'ads and tracking',
  social: 'ads and tracking',
  'tag-manager': 'tag manager',
  'customer-success': 'chat',
  'consent-provider': 'cookie banner',
  video: 'video',
  cdn: 'fonts and libraries',
}

const under = (host: string, base: string) =>
  host === base || host.endsWith(`.${base}`)

export type Service = { name: string; kind: ServiceKind }
export type Entity = { name: string; category: string }

/** Hosts to hold back for the `trackers` shortcut. */
export const TRACKER_HOSTS = HOSTS.filter(
  ([, , kind]) => kind === 'ads and tracking' || kind === 'tag manager',
).map(([host]) => host)

export function serviceFor(
  target: string,
  pageHost: string,
  entity?: Entity,
): Service {
  let u: URL
  try {
    u = new URL(target)
  } catch {
    return { name: 'Unknown', kind: 'other' }
  }
  if (under(u.hostname, pageHost.replace(/^www\./, '')))
    return { name: 'This site', kind: 'this site' }
  if (
    under(u.hostname, 'googletagmanager.com') &&
    u.pathname.startsWith('/gtag/')
  )
    return {
      name: /^(AW|DC)-/i.test(u.searchParams.get('id') ?? '')
        ? 'Google Ads'
        : 'Google Analytics',
      kind: 'ads and tracking',
    }
  let best: (typeof HOSTS)[number] | undefined
  for (const row of HOSTS)
    if (under(u.hostname, row[0]) && row[0].length > (best?.[0].length ?? 0))
      best = row
  if (best) return { name: best[1], kind: best[2] }
  const kind = CATEGORY[entity?.category ?? '']
  // Shared hosting names (for example cloudfront.net) say nothing about the
  // service, so an uncategorized host keeps its own full name.
  return kind && entity
    ? { name: entity.name, kind }
    : { name: u.hostname, kind: 'other' }
}

const CACHE_BUSTERS = new Set(
  'ts t v _ cb cache cachebust cachebuster rnd rand random timestamp time'.split(
    ' ',
  ),
)

/** A stable name for a tag, so two copies with different URLs still match. */
export function tagIdentity(
  target: string,
): { tag: string; id: string } | undefined {
  let u: URL
  try {
    u = new URL(target)
  } catch {
    return undefined
  }
  const host = u.hostname,
    path = u.pathname
  const id = (u.searchParams.get('id') ?? '').slice(0, 60)
  if (under(host, 'googletagmanager.com')) {
    if (path === '/gtm.js') return { tag: 'Google Tag Manager', id }
    if (path === '/gtag/js')
      return {
        tag: /^(AW|DC)-/i.test(id) ? 'Google Ads tag' : 'Google Analytics tag',
        id,
      }
  }
  const part = (pattern: RegExp) => path.match(pattern)?.[1]
  if (under(host, 'connect.facebook.net')) {
    const pixel = part(/^\/signals\/config\/(\d+)/)
    if (pixel) return { tag: 'Meta pixel', id: pixel }
  }
  if (under(host, 'clarity.ms')) {
    const project = part(/^\/tag\/([\w-]+)/)
    if (project) return { tag: 'Microsoft Clarity', id: project }
  }
  if (under(host, 'hs-scripts.com')) {
    const portal = part(/^\/(\d+)\.js$/)
    if (portal) return { tag: 'HubSpot tracking code', id: portal }
  }
  if (under(host, 'licdn.com') && /\/insight(\.min)?\.js$/.test(path))
    return { tag: 'LinkedIn Insight Tag', id: '' }
  const rest = [...u.searchParams]
    .filter(([key]) => !CACHE_BUSTERS.has(key.toLowerCase()))
    .map(([key, value]) => `${key}=${value}`)
    .sort()
    .join('&')
  return {
    tag: `${host}${path}`.slice(0, 200),
    // Different settings can mean a different script, so keep them apart.
    id: rest.slice(0, 300),
  }
}

/** Host, path and `id` only. Tracking URLs can carry visitor identifiers. */
export function plainUrl(target: string): string {
  try {
    const u = new URL(target)
    const id = u.searchParams.get('id')
    return `${u.origin}${u.pathname}${id && /^[\w-]{1,40}$/.test(id) ? `?id=${id}` : ''}`.slice(
      0,
      300,
    )
  } catch {
    return target.slice(0, 100)
  }
}
