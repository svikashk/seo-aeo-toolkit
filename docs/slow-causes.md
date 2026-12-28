# What is slowing this page down?

A speed score says that a page is slow. `site.slow-causes` says why: which scripts hold it up, which service is heaviest, which tags load twice, and whether the main image is set to load late.

## Start with the causes

```sh
gwg-seo reports run site.slow-causes --params '{"url":"https://www.example.com/"}'
```

This runs one PageSpeed Insights test, on mobile unless you set `strategy` to `desktop`. It takes about 30 seconds. Set `GOOGLE_API_KEY` or `PAGESPEED_API_KEY`, because Google often refuses requests without a key.

| Field | What it tells you |
| --- | --- |
| `services[].blockingMs` | How long that service kept the page from responding, counting only the part of each long task beyond 50 ms. Start here. |
| `services[].shareOfDownload` | Its part of everything downloaded. A service can be heavy and still not hold up the page. |
| `repeatedTags` | The same tag and ID downloaded more than once, with the time of each copy. |
| `mainImage.lazy` | True when the largest first-screen image waits because of `loading="lazy"`. |
| `visitors` | What real Chrome users experienced over 28 days, for this page or the whole site. |

Services are named from their host names. An unknown host keeps its host name, so nothing is guessed.

## Then test your suspects

```sh
gwg-seo reports run site.slow-causes --params '{"url":"https://www.example.com/","block":["trackers"]}'
```

`block` loads the page in a [local browser](../README.md#browser-rendering-optional) with and without the scripts you name. Use `trackers` for every known ad and tracking script, or host names such as `clarity.ms`. Add a path to be more exact. Known forms and chat tools stay on the page.

The report runs three loads per side, one at a time, and swaps the order each round. Every load gets a fresh profile and is watched for 12 seconds on a slowed-down processor and connection. That takes about 80 seconds. Raise `runs` to 5 for a noisy page.

| Result | Meaning |
| --- | --- |
| `faster` | Every load without the scripts beat every normal load. |
| `no clear difference` | The two sides overlap. Do not claim an improvement. |
| `slower` | Every load without the scripts was worse. Something may depend on them. |

The same runs trace what loaded each copy of a repeated tag. `loadedBy` lists the nearest script first.

## Before you change a tag

- **The comparison shows the most you could gain.** Delaying a script keeps part of its cost.
- **Blocking a tag manager blocks everything inside it**, including anything that is not a tracker.
- **A second copy may be there on purpose.** List the conversions each copy reports before you remove one. A second download does not prove double counting.
- **Unblocked loads are real visits** and can appear in the site’s analytics.
- **These times are not a Lighthouse score.** Compare the two columns with each other and nothing else.

The browser test follows robots.txt and refuses private addresses unless you allow them. It does not click, scroll or accept a cookie banner, so scripts that wait for those are not measured. Requests inside frames from other sites may be missing.
