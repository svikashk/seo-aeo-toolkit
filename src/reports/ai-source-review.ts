import {
  citationAddress,
  isRedirectCitation,
} from '../providers/citation-url.js'
import type { Source } from '../providers/llm.js'
import type { Research } from './ai-research.js'
import { hostOwner, mentionOrder } from './entity-mentions.js'
import { disclosedTrace } from './query-trace.js'

function address(source: Source) {
  if (typeof source?.url !== 'string' || isRedirectCitation(source.url))
    return ''
  return citationAddress(source.url)
}

function observations(firstSample: number, sourceIndex: number) {
  return {
    firstSeen: { sample: firstSample, sourceIndex },
    cited: [] as number[],
    otherUrlsOnly: [] as number[],
    unknown: [] as number[],
    otherHosts: new Map<string, number>(),
  }
}

// Use only validated slots in the scorecard. A citation in another sample
// cannot convert this retrieval, even when the question is identical.
export function sourceReview(r: Research) {
  const entities = [r.brand, ...r.competitors]
  const groups = r.providers.flatMap((provider) =>
    r.prompts.map(({ text: prompt, promptScope }) => {
      const answers = r.answers.filter(
        (a) =>
          a.provider === provider &&
          a.prompt === prompt &&
          a.mode === 'search' &&
          a.searchObserved &&
          !a.incomplete,
      )
      const pages = new Map<string, ReturnType<typeof observations>>()
      let disclosed = 0,
        named = 0,
        limited = 0,
        withDirectSources = 0,
        unresolved = 0
      for (const a of answers) {
        const trace = disclosedTrace(a)
        if (trace.limited) limited++
        if (trace.queries.length) {
          disclosed++
          if (
            trace.queries.some(([q]) =>
              mentionOrder(q, entities).some((hit) => hit.e === r.brand),
            )
          )
            named++
        }
        const sources = (a.evidence?.retrievedSources ?? []).map(address)
        if (sources.some(Boolean)) withDirectSources++
        if (sources.includes('')) unresolved++
        const citations = (a.evidence?.citedSources ?? []).map(address)
        const sample = a.sample ?? 1
        for (const url of new Set(sources)) {
          if (!url || hostOwner(new URL(url).hostname, entities) !== r.brand)
            continue
          const row =
            pages.get(url) ?? observations(sample, sources.indexOf(url))
          pages.set(url, row)
          if (citations.includes(url)) row.cited.push(sample)
          else if (!citations.length || citations.includes(''))
            row.unknown.push(sample)
          else {
            row.otherUrlsOnly.push(sample)
            for (const host of new Set(
              citations.map((c) => new URL(c).hostname),
            )) {
              row.otherHosts.set(host, (row.otherHosts.get(host) ?? 0) + 1)
            }
          }
        }
      }
      const rows = [...pages]
        .map(([address, row]) => {
          const url = new URL(address)
          const { cited, otherUrlsOnly, unknown, otherHosts } = row
          const retrieved = cited.length + otherUrlsOnly.length + unknown.length
          return {
            page:
              url.origin +
              url.pathname +
              (address.includes('?') ? '?[redacted]' : ''),
            firstSeen: row.firstSeen,
            retrieved,
            cited: cited.length,
            otherUrlsOnly: otherUrlsOnly.length,
            unknown: unknown.length,
            samples: { cited, otherUrlsOnly, unknown },
            otherHosts: [...otherHosts]
              .sort(([a, x], [b, y]) => y - x || a.localeCompare(b))
              .slice(0, 3)
              .map(([host, answers]) => ({ host, answers })),
          }
        })
        .sort(
          (a, b) =>
            b.otherUrlsOnly - a.otherUrlsOnly ||
            b.retrieved - a.retrieved ||
            a.page.localeCompare(b.page),
        )
      return {
        provider,
        prompt,
        promptScope,
        planned: r.samples ?? 1,
        observed: answers.length,
        queries: { disclosed, named: disclosed ? named : null, limited },
        withDirectSources,
        unresolved,
        distinctBrandPages:
          r.brand.domain && withDirectSources ? rows.length : null,
        pages: rows.slice(0, 3),
      }
    }),
  )
  return {
    method:
      'Counts per answer with observed search. Named counts answers with the brand in any disclosed query. Queries cannot establish search order or prior knowledge. Pages require a configured brand domain and direct source URLs. Compare exact addresses within one answer, ignoring fragments and preserving query strings privately. Missing or unresolved citations without a direct match stay unknown. Inspect the numbered samples and cited passages before editing. Provider source lists do not prove a visit or explain citation decisions.',
    groups,
  }
}
