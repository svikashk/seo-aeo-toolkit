// Standalone analysis shared with the offline Search Console tools.
// All data is supplied by the caller. No credentials or page requests.
export const bands = ['0–20%', '20–40%', '40–60%', '60–80%', '80–100%'] as const
export type AiGroup = {
  group: string
  impressions: number
  share: string | null
}
export type Candidate = {
  page: string
  title?: string
  query?: string
  answer?: boolean
  proof?: boolean
}
type Counts = { clicks: number; impressions: number }
const key = (value: string) =>
  value.normalize('NFC').trim().toLowerCase().replace(/\s+/g, ' ')
function checkCount(n: number) {
  if (!Number.isSafeInteger(n) || n < 0)
    throw Error('Use nonnegative whole counts. Leave missing observations out.')
}
export function shareBand(value: string | null) {
  if (!value || /^(?:n\/a|unknown|unavailable|[-–\u2014])$/i.test(value.trim()))
    return null
  const match = /^(\d+)%?\s*[-–\u2014]\s*(\d+)%?$/.exec(value.trim())
  const band = bands.find((b) => b === `${match?.[1]}–${match?.[2]}%`)
  if (!band)
    throw Error(
      'Use a Google share range such as 20–40% or leave the share blank. Exact percentages are unavailable.',
    )
  return band
}
function indexed(rows: AiGroup[]) {
  if (rows.length > 250) throw Error('Use up to 250 groups in one period.')
  const map = new Map<
    string,
    AiGroup & { share: ReturnType<typeof shareBand> }
  >()
  for (const row of rows) {
    const id = key(row.group)
    if (!id || row.group.length > 240 || map.has(id))
      throw Error(
        'Give each group a distinct label, up to 240 characters per label.',
      )
    checkCount(row.impressions)
    const share = shareBand(row.share)
    if (share && row.impressions < 100)
      throw Error(
        'Check the band on a group with fewer than 100 impressions. Leave unreported bands blank.',
      )
    map.set(id, {
      group: row.group.trim(),
      impressions: row.impressions,
      share,
    })
  }
  return map
}

const stop = new Set(
  'a an and are best by com for from how in is it of on or the to top what when where which who why with www your'.split(
    ' ',
  ),
)
function terms(value: string) {
  return new Set(
    (key(value).match(/[\p{L}\p{N}]+/gu) ?? []).filter((x) => !stop.has(x)),
  )
}

function candidateIndex(pages: Candidate[]) {
  if (pages.length > 3000) throw Error('Use up to 3,000 candidate pages.')
  const seen = new Set<string>()
  return pages.map((p) => {
    let url: URL
    try {
      url = new URL(p.page)
    } catch {
      throw Error('Give each candidate a full website URL.')
    }
    if (
      p.page.length > 2048 ||
      !/^https?:$/.test(url.protocol) ||
      url.username ||
      url.password ||
      url.hash ||
      seen.has(url.href)
    )
      throw Error(
        'Use one unique HTTP or HTTPS URL per candidate, without credentials or fragments.',
      )
    seen.add(url.href)
    let path = url.pathname
    try {
      path = decodeURIComponent(path)
    } catch {
      /* retain literal path */
    }
    return { ...p, words: terms([path, p.title, p.query].join(' ')) }
  })
}

// Match on the words in a URL path, title or supplied Web query. A match
// suggests a page to read. It cannot identify the source Google linked to.
function suggest(group: string, index: ReturnType<typeof candidateIndex>) {
  const words = [...terms(group)]
  let best: (typeof index)[number] | null = null
  let score = 0,
    tie = false
  for (const candidate of index) {
    const hits = words.filter((w) => candidate.words.has(w)).length
    if (!hits || hits < Math.min(2, words.length) || hits * 2 < words.length)
      continue
    const rank = hits / (words.length + candidate.words.size - hits)
    if (rank > score) {
      best = candidate
      score = rank
      tie = false
    } else if (rank === score) tie = true
  }
  if (!best || tie)
    return {
      page: null,
      matchedWords: [],
      action: tie
        ? 'Several pages tied. Compare their intent and choose one before editing.'
        : 'Check the topic map for an existing answer before commissioning a page.',
    }
  const actions = []
  if (best.answer === false)
    actions.push('Write a direct answer below the heading.')
  if (best.proof === false)
    actions.push('Add a worked example or a named source for the claim.')
  if (!actions.length)
    actions.push(
      best.answer && best.proof
        ? 'Check whether the example fits the question. Record a baseline before editing.'
        : 'Check the opening answer and the evidence for it. Verify the match before editing.',
    )
  return {
    page: best.page,
    matchedWords: words.filter((w) => best.words.has(w)),
    action: actions.join(' '),
  }
}

export function analyzeAiInsights(input: {
  groups: AiGroup[]
  previous?: AiGroup[]
  pages?: Candidate[]
}) {
  const now = indexed(input.groups),
    before = indexed(input.previous ?? [])
  if (!now.size) throw Error('Add at least one current group.')
  const index = candidateIndex(input.pages ?? [])
  const groups = [...now]
    .map(([id, row]) => {
      const prev = before.get(id)
      const delta =
        row.share && prev?.share
          ? bands.indexOf(row.share) - bands.indexOf(prev.share)
          : null
      const change =
        delta === null
          ? 'Unknown'
          : delta > 0
            ? 'Up'
            : delta < 0
              ? 'Down'
              : 'Same band'
      const lowShare = row.share === bands[0] || row.share === bands[1]
      const review = lowShare || change === 'Down'
      return {
        ...row,
        previousShare: prev?.share ?? null,
        previousImpressions: prev?.impressions ?? null,
        impressionChange: prev ? row.impressions - prev.impressions : null,
        change,
        lowShare,
        review,
        ...suggest(row.group, index),
      }
    })
    .sort(
      (a, b) =>
        Number(b.review) - Number(a.review) ||
        b.impressions - a.impressions ||
        a.group.localeCompare(b.group),
    )
  return {
    groups,
    earlierOnly: [...before].filter(([id]) => !now.has(id)).map(([, r]) => r),
    reviewCount: groups.filter((r) => r.review).length,
  }
}

export function aiTotals(rows: Counts[]) {
  return rows.length ? total(rows) : null
}
function total(rows: Counts[]) {
  let clicks = 0,
    impressions = 0
  for (const row of rows) {
    checkCount(row.clicks)
    checkCount(row.impressions)
    clicks += row.clicks
    impressions += row.impressions
  }
  checkCount(clicks)
  checkCount(impressions)
  return { clicks, impressions, ctr: impressions ? clicks / impressions : null }
}
export function aiBreakdown(
  rows: (Counts & { key: string })[],
  sections = false,
) {
  const grouped = new Map<string, Counts[]>()
  const seen = new Set<string>()
  for (const row of rows) {
    let label = row.key
    if (!label.trim() || seen.has(label))
      throw Error('Use one row per distinct value in each breakdown.')
    seen.add(label)
    if (sections) {
      const url = new URL(label)
      if (!/^https?:$/.test(url.protocol))
        throw Error('Sections require full HTTP or HTTPS URLs.')
      const part = url.pathname.split('/')[1]
      label = url.host + (part ? `/${part}` : '/')
    }
    const items = grouped.get(label) ?? []
    items.push(row)
    grouped.set(label, items)
  }
  return [...grouped]
    .map(([label, items]) => ({
      label,
      ...total(items),
      rows: items.length,
    }))
    .sort(
      (a, b) =>
        b.impressions - a.impressions ||
        b.clicks - a.clicks ||
        a.label.localeCompare(b.label),
    )
}

export function aiWeek(
  rows: (Counts & { date: string })[],
  endDate: string,
  minimum = 50,
) {
  if (!Number.isSafeInteger(minimum) || minimum < 1)
    throw Error('Use a positive impression threshold.')
  const parsed = Date.parse(endDate)
  if (
    !Number.isFinite(parsed) ||
    new Date(parsed).toISOString().slice(0, 10) !== endDate
  )
    throw Error('Use a valid end date in YYYY-MM-DD format.')
  const byDate = new Map(rows.map((r) => [r.date, r]))
  if (byDate.size !== rows.length) throw Error('Use one row per date.')
  const dates = Array.from({ length: 14 }, (_, i) =>
    new Date(parsed - (13 - i) * 86400000).toISOString().slice(0, 10),
  )
  const missing = dates.filter((d) => !byDate.has(d))
  if (missing.length)
    return {
      endDate,
      status: 'incomplete',
      missing,
      previous: null,
      current: null,
      changePct: null,
    }
  const days = dates.flatMap((d) => byDate.get(d) ?? [])
  const previous = total(days.slice(0, 7)),
    current = total(days.slice(7))
  const change = previous.impressions
    ? (current.impressions - previous.impressions) / previous.impressions
    : null
  const status =
    previous.impressions < minimum || change === null
      ? 'below minimum'
      : change <= -0.3
        ? 'decline'
        : change >= 0.3
          ? 'growth'
          : 'steady'
  return {
    endDate,
    previous,
    current,
    missing,
    changePct: change === null ? null : Math.round(change * 1000) / 10,
    status,
  }
}
