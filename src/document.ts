import { parseHTML } from 'linkedom'

/**
 * Parse a fetched page. Attribute names in HTML ignore case, but linkedom keeps
 * them as written. React and Next.js write hrefLang, dateTime and itemProp, which
 * `[hreflang]` would never match, so give every attribute its lower-case name.
 * When a page repeats an attribute, the first one counts, as in browsers.
 */
export function parseDocument(html: string) {
  const parsed = parseHTML(html)
  for (const el of parsed.document.querySelectorAll('*')) {
    const names = Array.from(el.getAttributeNames())
    if (names.every((name) => name === name.toLowerCase())) continue
    const seen = new Set<string>()
    for (const name of names) {
      const lower = name.toLowerCase()
      const first = !seen.has(lower)
      seen.add(lower)
      if (name === lower) continue
      const value = el.getAttribute(name) ?? ''
      el.removeAttribute(name)
      if (first) el.setAttribute(lower, value)
    }
  }
  return parsed
}
