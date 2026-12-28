type Counts = { clicks: number; impressions: number }
type Pages = Map<string, Counts>

function split(web: Counts, ai: Counts) {
  if (ai.clicks > web.clicks || ai.impressions > web.impressions) return null
  return {
    web: web.clicks,
    ai: ai.clicks,
    remainingWeb: web.clicks - ai.clicks,
  }
}

// Search Console counts Google AI features within Web. Match exact page keys
// across all four lists before limiting. Never impute a missing row as zero.
export function clickSplit(
  ai: Pages,
  previousAi: Pages,
  web: Pages,
  previousWeb: Pages,
  limit: number,
) {
  let missing = 0
  let inconsistent = 0
  const changes = []
  for (const page of new Set([...ai.keys(), ...previousAi.keys()])) {
    const a = ai.get(page)
    const b = previousAi.get(page)
    const w = web.get(page)
    const p = previousWeb.get(page)
    if (!a || !b || !w || !p) {
      missing++
      continue
    }
    const current = split(w, a)
    const previous = split(p, b)
    if (!current || !previous) {
      inconsistent++
      continue
    }
    const change = {
      web: current.web - previous.web,
      ai: current.ai - previous.ai,
      remainingWeb: current.remainingWeb - previous.remainingWeb,
    }
    changes.push({ page, previous, current, change })
  }
  changes.sort(
    (a, b) =>
      Math.abs(b.change.web) - Math.abs(a.change.web) ||
      Math.abs(b.change.ai) - Math.abs(a.change.ai) ||
      a.page.localeCompare(b.page),
  )
  return {
    scope:
      'URLs in either AI list. Each displayed URL has both AI and Web rows in both windows. Remaining Web is Web minus reported AI clicks. Changes describe counts only. They cannot establish why clicks moved or whether an AI answer appeared without a link.',
    matched: changes.length,
    missing,
    inconsistent,
    pages: changes.slice(0, limit),
  }
}
