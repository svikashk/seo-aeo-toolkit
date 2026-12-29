# Check whether Google AI features brought clicks to a page

Use `search.ai-features` when you want to know which pages appeared in
Google’s generative Web Search results, which earned clicks and where a
drop warrants a closer look. Start with a verified Search Console property.

```sh
gwg-seo reports run search.ai-features --params '{"site":"sc-domain:shop.example","startDate":"2026-11-07","endDate":"2026-12-04","limit":25}'
```

Use read-only property access. An existing service account is sufficient. For interactive setup see [Google data](../README.md#google-data). Replace the property and dates. For a URL-prefix property, use the exact
registered URL including the protocol and trailing slash. The report makes
read-only Search Console requests. It uses Google API quota and requires no
paid AI or keyword provider. Keep access tokens and sensitive URLs out of
shared prompts and exports.

**Copy this prompt into your agent**

```text
Use @getwickedgrowth/seo to run search.ai-features for [verified Search Console property] for the last 28 settled days. Use only authorized read access. Show both date ranges, missing dates, caps and any failed sources before drawing conclusions. Give me the strongest matched-page decline and one low-CTR page if supported. Show the AI clicks, impressions, CTR and Web impression denominator for each. Explain why either comparison might be unavailable. For each supported finding, propose one check I can repeat next week. Keep any median-based click scenario separate from actual traffic. Do not infer a query, AI Mode alone, a verified citation, a conversion or revenue.
```

## Know what Google counted

The [Search Analytics API](https://developers.google.com/webmaster-tools/v1/searchanalytics/query)
provides a `generativeAi` scope starting May 18, 2026. This report requests
`type: "web"` and finalized data. Google reports AI Overviews and AI Mode
together. You can inspect the page, clicks, impressions and CTR. These rows
cannot identify a prompt, a search query, a cited passage, an individual
feature or an average position. A property with too few impressions can lack
the report. Check [Google’s generative AI report guide](https://support.google.com/webmasters/answer/16984139)
before interpreting an empty response.

Overall Web includes these AI results. If a page had 100 AI impressions out
of 400 Web impressions, its AI share was 25%. Adding 100 to 400 would double
count the AI impressions. The denominator for an aggregate share includes
all supplied Web pages, including pages with no returned AI row.

Search Console counts clicks and impressions on Pacific calendar dates.
[GA4](https://developers.google.com/analytics/devguides/reporting/data/v1/api-schema)
records sessions and events under its own attribution and reporting settings.
A Google AI click alone cannot identify an analytics session. Use
`search.ai-referrals` to inspect recognizable assistant traffic separately.
Use `analytics.conversions` with your chosen event for observed events by
landing page and session source. Compare the exact dates, time zones and
landing paths before investigating differences. A shared page cannot prove
that a Google AI click produced an event.

## Which clicks changed?

```sh
gwg-seo reports run search.ai-features --params '{"site":"sc-domain:shop.example","startDate":"2026-11-07","endDate":"2026-12-04","compareWeb":true}'
```

I tested a page where Web clicks went from 95 to 90. Google AI clicks fell
from 12 to 3. The remaining Web clicks rose from 83 to 87. That gave me a
five-click decline overall, made up of nine fewer AI clicks and four more
elsewhere in Web. I would check whether Google showed the page in AI results
less often before changing the title.

`compareWeb` adds a previous Web page read when the comparison is available.
In `clickChanges`, inspect `matched`, `missing` and `inconsistent` first.
The report checks URLs in either AI window. It needs four matching page rows
and skips a page if its AI clicks or impressions exceed the Web counts.
A missing row stays unknown. Capped lists can hide other pages. The table
sorts by absolute change in Web clicks before applying `limit`. A site total
can move differently. Other Web results can still appear alongside AI answers.

For local exports, give `analyzeAiFeatures` the four page lists
`ai`, `previousAi`, `overall` and `previousOverall`. Supply the corresponding
periods under `periods.current`, `previous`, `overall` and `previousOverall`
with matching dates, property, Web type and filters. Use one row per page
per export. With `exportPages` enabled the CSV keeps the original page
evidence format. Read `clickChanges` in JSON for the split.

## Three worked examples

These examples use synthetic rows in `test/search-ai.test.mjs` and
`test/search-ai-coverage.test.mjs`. They illustrate decisions you can test.

### 1. A pricing page appeared often and drew two clicks

| Page | AI clicks | AI impressions | CTR | Web impressions |
| --- | ---: | ---: | ---: | ---: |
| /guide | 60 | 1,200 | 5% | 9,000 |
| /pricing | 2 | 900 | 0.22% | 5,000 |
| /compare | 3 | 200 | 1.5% | 3,000 |
| /tiny | 0 | 20 | 0% | 200 |

The default `minImpressions` of 50 excluded `/tiny` from the median. The
three remaining rates had a median of 1.5%. The pricing page drew less than
half that rate, 0.75%, and appeared in `shownNotClicked`. It still earned
two clicks. The historical field name includes pages with low positive CTR.

The `missedClicks` scenario multiplies 900 impressions by 1.5%, subtracts
two observed clicks and rounds 11.5 to 12. A pricing page and a guide can
serve very different needs. Compare other pricing pages before setting a
target. Check whether the page offers something useful beyond the short
answer, such as a price calculator or clear plan limits. Record any change
and repeat the same comparison after enough new impressions accumulate.

### 2. A comparison page lost visibility

The previous period recorded 12 AI clicks on 600 impressions for `/compare`.
The current period returned three clicks on 200 impressions. The page lost
nine clicks and 400 impressions, or 75% and 66.7% respectively. Check the
canonical URL, recent redirects and deployment dates. Compare overall Web
impressions for the same URL across both periods before blaming the update.

`declining` requires an exact URL match and at least `minImpressions` in
the **previous** period. A drop of at least 30% in impressions qualifies.
A click decline requires both a drop of at least 30% and at least five
lost clicks. The calculation checks the original counts. A decline from
10,000 to 7,001 impressions can display as 30.0% after rounding, yet misses
the cutoff. A previous click count of zero leaves the percentage change
unknown.

In this fixture `/tiny` appeared only in the current list. The report kept
the matched-page comparison and withheld the total percentage change. An
absent row could reflect the selection of top pages. Verify the URL in the
property before calling it new or lost traffic.

### 3. A plausible total concealed an impossible share

One export showed 100 AI impressions for `/guide` and only 80 overall Web
impressions for the same URL. A second Web page added 920 impressions. The
combined numbers might suggest 100 out of 1,000, but the first URL failed
the inclusion check. The report withheld both its page share and the
aggregate impression share. It evaluated click counts independently.

Re-export the Pages table for the same property, Web Search type, country,
device and dates. Check for overlapping exports and duplicate rows. Confirm
that the Web export includes the AI subset and uses the same URL representation.
Repeat the calculation before using the share.

## Read coverage before acting

| Signal | How to respond |
| --- | --- |
| `coverage.status` is `unavailable` | No current AI pages came back. Check property access, eligibility and dates. Current counts are null. |
| `failedSources` names a secondary request | Use the current page rows. Retry the missing source before relying on comparisons. Request counts cover completed responses. A failed request may consume quota. |
| `coverageDetails.missingDays` is positive | Google omitted dates from the current daily series. The report leaves those dates absent and withholds aggregate period changes. Check the page rows separately. |
| `coverageDetails.capped` is true for a source | The response reached a row limit. Increase `maxRows` or shorten the window. Compare matched rows only. The affected aggregate comparisons stay null. |
| `unmatched` or `coverageDetails.missingWeb` is positive | Verify the missing URL in the other export. Page set differences withhold total changes. A missing Web match withholds aggregate shares. |
| `medianPageAiCtr` is null | No current page met the floor. Extend the period. If eligible pages have a median of zero, the report displays zero and skips low-CTR flags. |
| A CTR or share is null | A required count, matching row or scope is missing, inconsistent or has a zero denominator. Check the source before substituting a value. |

The default window spans 28 days ending three days before the current UTC
date. Google interprets the requested dates in Pacific time. If you choose
a more recent end date, the report withholds period changes because final
data can lag. A start date before May 18, 2026 moves up to that date. The
previous period immediately precedes the adjusted window and spans the same
number of days. The report skips that comparison if it would cross the
availability boundary. Omit both dates for defaults.

The report sums observed page rows. Google can omit rows even below a cap.
The daily series groups by property and can differ from summed page counts.
`maxRows` defaults to 5,000 per page request series and allows up to 10,000.
`limit` controls each displayed ranking, defaults to 25 and allows up to
1,000. `coverageDetails.listed` gives list sizes before display limits.
The 2 MB output safeguard can shorten displayed tables and findings while
preserving totals. Review `coverage.reasons` for the actual limits.

## Download every observed AI page

I tested a fictional list with 70 current pages. Each received 100 impressions. Half had 30 clicks and half had zero. In the previous file every one of those pages had 60 clicks on 200 impressions. One extra page had four clicks on 55 impressions in the previous file alone. Three 25-row tables showed only 50 distinct pages. The complete download contained 71 rows, 70 declines and 35 pages below the CTR threshold. A single URL can satisfy both rules.

The browser reads at most 25,000 data rows per file. It exports every distinct AI page it read, including previous-only pages, and marks whether the parser reached its limit. The Web file supplies denominators. A Web-only URL has no AI observation to export. Check the exact URLs for personal data and sensitive query parameters before sharing. A rank here means a place in a sorted list of supplied pages. It says nothing about a position in Google.

For a connected report, choose the property and two settled dates. Request the full page list explicitly to keep routine responses compact.

```sh
gwg-seo reports run search.ai-features --format csv --params '{"site":"sc-domain:shop.example","startDate":"2026-11-11","endDate":"2026-12-08","exportPages":true}' > pages-1.csv
```

1. Check the first row for `totalRows`, `returned`, `offset`, `nextCursor` and `digest`. The same fields are in `pageExport` in JSON, with `total` in place of `totalRows`. Each batch holds up to 1,000 URLs. Long addresses reduce that number. No observed page rows gives a coverage record with a blank page and zero returned.
2. If `nextCursor` has a value, pass it unchanged as `pageCursor` alongside the original parameters. Save the next result separately. Each continuation repeats Search Console reads and consumes API quota. Use a local file instead when available.
3. Combine batches only if the digests agree, offsets are consecutive, the final cursor is empty and the distinct page count matches the total. A changed scope or changed page evidence stops the comparison. Restart from the first batch. A finished export cannot recover data missing from the underlying Search Console response.
4. Check source caps and failures. A URL marked `previous-only` has no current row. Its blank current click count cannot support a loss. A measured zero is numeric. If the earlier source is unavailable or incompatible, the status is `current` and no decline is inferred. Review `flag` before summing different lists.

With local MCP use `seo_run` and the same parameters. In a small context ask for the brief view first and inspect `pageExport` and `coverageDetails.capped`. Avoid posting a batch of private URLs into chat. On a local checkout, `scripts/verify-ai-pages.mjs` compares the exported counts for every available URL in memory. It prints only counts and check results.

## Compare local exports in Node.js

```js
import { analyzeAiFeatures } from '@getwickedgrowth/seo'

const current = {
  site: 'sc-domain:shop.example',
  searchType: 'web',
  filters: 'mobile-US',
  startDate: '2026-11-07',
  endDate: '2026-11-08',
}
const page = 'https://shop.example/guide'
const result = analyzeAiFeatures({
  exportPages: true,
  ai: [{ page, clicks: 5, impressions: 100 }],
  previousAi: [{ page, clicks: 10, impressions: 200 }],
  overall: [{ page, clicks: 25, impressions: 400 }],
  periods: {
    current,
    previous: { ...current, startDate: '2026-11-05', endDate: '2026-11-06' },
    overall: current,
  },
  capped: { ai: false, previousAi: false, overall: false },
})
console.log(result.warnings, result.totals, result.pageEvidence)
```

Use the same `filters` label only for identical filters. Dates are inclusive.
The previous export must end before the current export starts and have the
same duration. The overall export must cover exactly the current dates.
If you provide `periods` but omit a comparison window, the analysis withholds
that comparison. Older callers without any `periods` metadata still receive
calculations with an explicit warning to verify those assumptions manually.

Supply whole, nonnegative counts for each exact page URL. The helper sums
duplicate page rows, so only combine disjoint slices. Supply at most one
daily row per date. A missing date and an observed day with zero clicks are
different observations. Rates such as `0.25` represent 25%. Change fields
ending in `Pct` already use percentage units.

After a local build, run `node --test test/search-ai*.mjs` to reproduce
the fixture checks. With an authorized service account, set GSC_SITE and GOOGLE_APPLICATION_CREDENTIALS and run `node scripts/verify-ai-pages.mjs`. It spends Search Console quota, keeps page rows in memory and prints counts and status only. A cap, missing daily coverage, ambiguous response or failed secondary input prevents a verified comparison.

## Compare the same URLs

On December 13, 2026 I checked a live authorized property for November 11 to December 8 and the preceding 28 days. Search Console returned 106 current AI page rows, 104 prior AI page rows and 270 current Web page rows. No row limit was reached. All current days were present. Of the returned URLs, 63 appeared in both AI lists. I independently summed clicks and impressions from the in-memory responses for those URLs and verified that the report agreed. The remaining 43 current-only and 41 previous-only URLs cannot establish gains or losses on their own. The whole-list percentage change stayed unavailable.

Use `matchedPages.pages`, `previous`, `current`, `clicksChangePct` and `impressionsChangePct` to inspect the intersection. The two impression shares show how much of each period’s observed AI exposure these pages represent. The comparison includes all matching pages before the display limit. Selecting only URLs seen twice can bias the result toward established pages. The scope combines Google AI features. It cannot verify individual citations, identify search prompts or show revenue.

## Which topics and properties should I review?

These commands use GWG SEO 0.11.0. The ranges come from the [Search Console
Insights card](https://support.google.com/webmasters/answer/16308503?hl=en).
Google's [Search Analytics API](https://developers.google.com/webmaster-tools/v1/searchanalytics/query)
supplies page and traffic data separately.

### Compare the share of answers linking to a property

Copy total impressions and the displayed range for each group. Leave an
unreported range null. Use the same property, filters and duration for both
periods. If you give your agent screenshots, have it read back uncertain
counts and labels. The following rows are fictional.

```sh
gwg-seo reports run search.ai-insights --params '{"groups":[{"group":"Lead routing","impressions":1200,"share":"20–40%"}],"previous":[{"group":"Lead routing","impressions":940,"share":"40–60%"}],"pages":[{"page":"https://example.com/guide/lead-routing","answer":true,"proof":false}]}'
```

The example gained 260 impressions and dropped one range. The group label
must match across periods after ignoring case and spacing. A different
range shows the direction of change. The size of that change remains
unknown. A missing row does not imply lost exposure. Review the two lowest
ranges and declines first. The report sorts those groups by current impressions.

A query group measures how often Google linked to the property across all AI
responses for that group. The existing page metric `aiShareOfImpressions`
uses AI impressions divided by the page’s Web impressions. The denominators
differ.

Use the pages and labels from `search.topic-map` for candidates. Pass a page,
title and optional Web query. The matcher checks shared words against the
URL path, title and query. Ties stay unresolved. Check the suggested page
with `ai.answerability` and `ai.citation-readiness`. Only supply answer and
proof flags after reading the page. The checker cannot identify which URL
appeared for the group. Keep a copy of both periods, then check the same
page in `search.ai-features` after the edit.

### Compare traffic by section, country and device

```sh
gwg-seo reports run search.ai-features --params '{"site":"sc-domain:example.com","searchType":"web","breakdowns":["section","country","device"],"weeklyAlerts":true}'
```

Run each surface separately. The choices are `web`, `webMultimodal` and
`discover`. Only Web on a website supports `compareWeb`. Sections group
observed URLs by host and first path segment. Each view overlaps the others.
For the two country or device windows, the report makes additional reads.
A missing label or capped period withholds the corresponding change.

### Weekly visibility alerts

Use the command above in your existing weekly job. For a smaller check,
omit breakdowns. The JSON field `data.weekly` compares the final seven
dates with the preceding seven. By default the last date is three days
ago. Missing days suppress the alert. The earlier week needs 50 impressions
by default. Adjust that floor with `minImpressions`. Check the findings for
`ai-weekly-decline` or `ai-weekly-growth` when impressions move by at least
30%. The report runs on demand and does not send messages or install a job.

Example for an agent with a weekly schedule

```text
Run search.ai-features with weeklyAlerts enabled for [property]. Use the default settled dates. Show both weeks and any gaps. For a decline or growth alert, compare the largest changes by country, device and section. Keep the views separate. Report the exact counts and one check for next week.
```

### Compare a website and verified profiles

```sh
gwg-seo reports run google.sites
gwg-seo reports run search.ai-properties --params '{"sites":["sc-domain:example.com","sc-creator-profile:tiktok.com/user/xyz"],"searchType":"web"}'
```

Use the exact siteUrl values returned for your own properties by the
[Google Sites API](https://developers.google.com/webmaster-tools/v1/sites).
Choose up to ten. Avoid combining clients. Each allowed property gets
one daily read for the same window. The table includes platform and
handle when supplied, days observed, clicks, impressions and weighted CTR.
Missing and inaccessible properties retain null counts. Platform history
begins at verification. Overlapping properties can count the same exposure.
The table keeps them separate. The selected list is independent of
Google’s automatic grouping.
