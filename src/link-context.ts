/** Where a link sits on the page. Only content links are editorial. */
export type LinkRegion =
  | 'content'
  | 'navigation'
  | 'header'
  | 'footer'
  | 'aside'
export type LinkContext = {
  /** One region per entry in Page.links, in the same order. */
  regions: LinkRegion[]
  /** Text of the content region, without menus, headers and footers. */
  contentText: string
  /**
   * Prose blocks of at least eight words that could hold a new link. Text that is already linked is
   * replaced by LINKED, so a suggestion never lands inside another link.
   */
  passages: string[]
}
export const LINKED = '\u0000'

const REGIONS: Record<string, Exclude<LinkRegion, 'content'>> = {
  nav: 'navigation',
  navigation: 'navigation',
  header: 'header',
  banner: 'header',
  footer: 'footer',
  contentinfo: 'footer',
  aside: 'aside',
  complementary: 'aside',
}
const named = (el: Element) =>
  REGIONS[(el.getAttribute('role') ?? '').trim().toLowerCase()] ??
  REGIONS[el.localName]

/**
 * Navigation always counts as navigation. A header, footer or aside inside an
 * article belongs to that article, as does a header or footer inside main.
 */
function resolveRegion(ancestors: Element[]): LinkRegion {
  let region: LinkRegion = 'content'
  for (const el of ancestors) {
    const own = named(el)
    if (own === 'navigation') return own
    if (own) region = own
    else if (
      el.localName === 'article' ||
      (el.localName === 'main' && region !== 'aside')
    )
      region = 'content'
  }
  return region
}
export function linkRegion(link: Element): LinkRegion {
  const ancestors: Element[] = []
  for (let el = link.parentElement; el; el = el.parentElement)
    ancestors.push(el)
  return resolveRegion(ancestors)
}

const BLOCK = new Set(
  'address article aside blockquote body br caption dd details dialog div dl dt fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hr li main ol p pre section summary table tbody td tfoot th thead tr ul'.split(
    ' ',
  ),
)
const SKIP = new Set(
  'button canvas iframe input label nav noscript option script select style svg template textarea'.split(
    ' ',
  ),
)
const MAX_TEXT = 200_000
const MAX_PASSAGES = 500

export function linkContext(
  body: Element | null,
  regions: LinkRegion[],
): LinkContext {
  const all: string[] = [],
    passages: string[] = []
  let full = '',
    open = '',
    size = 0,
    headings = 0,
    links = 0
  const flush = () => {
    const text = full.replace(/\s+/g, ' ').trim()
    const free = open.replace(/\s+/g, ' ').trim()
    full = ''
    open = ''
    if (!text || size >= MAX_TEXT) return
    all.push(text)
    size += text.length + 1
    if (
      !headings &&
      passages.length < MAX_PASSAGES &&
      (free.replaceAll(LINKED, ' ').match(/[\p{L}\p{N}]\S*/gu)?.length ?? 0) >=
        8
    )
      passages.push(free.slice(0, 4000))
  }
  // An explicit stack keeps deeply nested markup from exhausting the call stack.
  type Step = { node: Node; path: Element[]; leave?: boolean }
  const stack: Step[] = body ? [{ node: body, path: [] }] : []
  while (stack.length) {
    const step = stack.pop() as Step
    const { node, path } = step
    if (node.nodeType === 3) {
      const value = node.textContent ?? ''
      full += value
      open += links ? LINKED : value
      continue
    }
    if (node.nodeType !== 1) continue
    const el = node as Element,
      tag = el.localName
    const block = BLOCK.has(tag),
      heading = /^h[1-6]$/.test(tag),
      link = tag === 'a' && el.hasAttribute('href')
    if (step.leave) {
      if (block) flush()
      if (heading) headings--
      if (link) links--
      continue
    }
    if (
      SKIP.has(tag) ||
      el.hasAttribute('hidden') ||
      el.getAttribute('aria-hidden') === 'true'
    )
      continue
    // Only region and article ancestors matter, which keeps the path short.
    const next =
      named(el) || tag === 'article' || tag === 'main' ? [el, ...path] : path
    if (next !== path && resolveRegion(next) !== 'content') continue
    if (block) flush()
    if (heading) headings++
    if (link) links++
    stack.push({ node, path, leave: true })
    const children = Array.from(el.childNodes)
    for (let i = children.length - 1; i >= 0; i--)
      stack.push({ node: children[i] as Node, path: next })
  }
  flush()
  return { regions, contentText: all.join('\n').slice(0, MAX_TEXT), passages }
}
