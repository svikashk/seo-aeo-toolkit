import { webUrl } from '../model.js'

/** Hosts that only redirect to the real source (Gemini grounding). */
const REDIRECT_HOSTS = new Set(['vertexaisearch.cloud.google.com'])
export function isRedirectCitation(url: string) {
  try {
    return REDIRECT_HOSTS.has(new URL(url).hostname.toLowerCase())
  } catch {
    return false
  }
}

export function cleanUrl(value: unknown) {
  if (typeof value !== 'string') return ''
  try {
    return webUrl(value)
  } catch {
    return ''
  }
}
/** Compare full HTTP request addresses. The URL parser resolves default
 * ports and normalizes host case. Fragments do not reach the server. */
export function citationAddress(url: string) {
  return cleanUrl(url)
}
