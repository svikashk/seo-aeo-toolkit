import type { Page } from '../html.js'
import { tokens } from './deep-site-lib.js'

export type Doc = { page: Page; weights: Map<string, number>; norm: number }

/**
 * TF-IDF vectors with field weights: title x3, headings x2, body x1. Terms on
 * every page are dropped with three or more pages, because they are navigation.
 */
export function vectorize(
  pages: Page[],
  body: (page: Page) => string = (page) => page.text ?? '',
): Doc[] {
  const raw = pages.map((page) => {
    const tf = new Map<string, number>()
    const add = (text: string, weight: number) => {
      for (const t of tokens(text)) tf.set(t, (tf.get(t) ?? 0) + weight)
    }
    add(page.title, 3)
    add(page.headings.join(' '), 2)
    add(page.extras?.subheadings.join(' ') ?? '', 2)
    add(body(page).slice(0, 50000), 1)
    return { page, tf }
  })
  const df = new Map<string, number>()
  for (const r of raw)
    for (const t of r.tf.keys()) df.set(t, (df.get(t) ?? 0) + 1)
  const n = raw.length
  return raw.map(({ page, tf }) => {
    const weights = new Map<string, number>()
    let sum = 0
    for (const [t, f] of tf) {
      const d = df.get(t) ?? 1
      if (d === n && n > 2) continue
      const w = Math.log(1 + f) * Math.log(1 + n / d)
      weights.set(t, w)
      sum += w * w
    }
    return { page, weights, norm: Math.sqrt(sum) }
  })
}

/** Cosine similarity from 0 to 1, with each shared term's contribution. */
export function compareDocs(a: Doc, b: Doc) {
  let dot = 0
  const shared: [string, number][] = []
  if (a.norm && b.norm)
    for (const [t, w] of b.weights) {
      const x = a.weights.get(t)
      if (x) {
        dot += x * w
        shared.push([t, x * w])
      }
    }
  return {
    similarity: dot ? Math.min(1, dot / (a.norm * b.norm)) : 0,
    shared,
  }
}

/** The terms that contribute most to a comparison. */
export const topTerms = (shared: [string, number][], limit: number) =>
  shared
    .sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]))
    .slice(0, limit)
    .map(([t]) => t)
