# Plan internal links toward a money page

A money page in the menu gets a link from every page on the site. That says nothing about which articles support it. `site.link-tiers` counts links in the body text separately, sorts related pages into tiers and lists the links that are missing.

## Run it

Name the pages that earn customers. Add the phrases you want each one to be known for.

```sh
gwg-seo reports run site.link-tiers --params-stdin < tiers.json
```

```json
{
  "moneyPages": ["https://kiln.example/pricing/"],
  "site": "sc-domain:kiln.example",
  "audience": "human",
  "exclude": ["/careers/*"],
  "pageData": [
    {"url": "https://kiln.example/pricing/", "phrases": ["kiln rental prices"]},
    {"url": "https://kiln.example/guides/firing/", "value": 12}
  ]
}
```

Everything except `moneyPages` is optional. Without `site`, the report makes no Google request. `value` can be conversions or pipeline, for example from `crm.organic-pipeline`. Use one unit for every page. No page is edited.

## How a page gets its tier

1. **Tier 1** is the list you supply.
2. A page inside a money page's folder belongs to it. Any other page goes to the money page with the closest topic, if the match reaches `minSimilarity`. When half of a section already belongs to one money page, near misses in that section follow into tier 3.
3. Pages in each group are ranked by search demand (40%), value (30%) and topic match (30%). A signal without data is left out and the others are rescaled.
4. The top quarter becomes **tier 2**, from 2 to 10 pages. The rest is **tier 3**. Set `tier2Pages` or `tier2PerMoneyPage` to override this.

A popular page on another topic stays in `unplaced`. In my first test the threshold was too low, and pages about ChatGPT pricing were proposed as support for an SEO tool because they had impressions. Read that list before raising or lowering `minSimilarity`.

## Read the plan

| Field | What I check |
| --- | --- |
| `groups[].bodyLinksIn` | Pages with a followed body link to the money page. Compare it with `menuLinksIn` and `bodyLinksInAfterPlan`. |
| `suggestions[].anchorFound` | True means the words are already on the page, unlinked, in `passage`. False means the anchor needs a new or edited sentence. |
| `suggestions[].note` | An existing nofollow link, a page with more than 400 links, or no natural place for the link. |
| `downLinks[].sectionIndex` | Directories exist to link down. They are listed without a finding. |
| `downLinks[].links[].onlyBodyLink` | The only body link to that page among the fetched pages. Keep it. |
| `repeatedLinks` | Links on at least half of eight or more pages. They count as menu links. |

`--format csv` exports the suggestions as a work list. Page tiers stay in the JSON.

An anchor phrase belongs to one page. If the words already link somewhere else, the report looks for others.

## Links down are normal

Some versions of this method ban links from a money page to its supporting pages. I would not. Readers use them, and a page with no other body link becomes hard to reach. The report flags a page only above `maxDownLinks`, which is 10 by default.

## Limits

- One run reads at most 500 pages of HTML. Links added by JavaScript are missed. On a partial crawl, every link count is a minimum.
- `exclude` keeps pages from being read, so their links are not counted either.
- Topic match compares shared words. Two pages that use different words for one topic can be missed.
- Tiers are an editorial plan. They are not a Google rule, and adding the links does not guarantee a ranking.

## Check the counts yourself

On December 27, 2026 I compared the report's link parser with a separate one on a copy of getwickedgrowth.com. I counted the pages with a body link to each of three money pages, across the whole sitemap of 647 pages. Both named the same pages: 192, 166 and 1. A report run on that site stops at 500 pages, so its counts can be lower.

Run `npm run build` and `node --test test/link-tiers.test.mjs` for the fixtures. They cover menus, redirects, canonical copies, nofollow links, reused anchors and a failed Search Console read. They make no live requests.
