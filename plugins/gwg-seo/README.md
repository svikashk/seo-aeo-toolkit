# GWG SEO for Claude Code and Grok Build

Ask which links on a public page are broken, what blocks a search crawler, or which three fixes to make first. The plugin includes the hosted GWG SEO MCP server and three skills for setup, site checks and AI search.

## Claude Code

```text
/plugin marketplace add svikashk/seo-aeo-toolkit
/plugin install gwg-seo@get-wicked-growth
```

Restart the session. Open `/mcp`, select GWG SEO and sign in by email. Claude uses `https://www.getwickedgrowth.com/mcp/claude`.

## Grok Build

For a team marketplace, import `https://github.com/svikashk/seo-aeo-toolkit` and select `gwg-seo`. The plugin uses `https://www.getwickedgrowth.com/mcp`. For an individual terminal session you can add the server directly.

```sh
grok mcp add --transport http gwg-seo https://www.getwickedgrowth.com/mcp
grok mcp list
```

Choose one connection. Sign in with your email when prompted. The sign-in link lasts 15 minutes. If you use the server alone, ask the questions below in plain language.

## Try it

- Can AI search crawlers read https://example.com/? Show me the rule behind each answer.
- Check my public pricing page for broken links. Separate errors from requests you couldn't complete.
- Audit my site. Give me the first three changes, the evidence for each one and a way to check the result.

The checks read public pages, robots.txt, sitemaps, redirects and structured data. A successful request tells you what the server returned. It can't establish whether Google indexed a page or an AI assistant cited it. See the [Markdown report directory](https://www.getwickedgrowth.com/seo/llms.txt) for limits and local options.

## Privacy and limits

The hosted service receives the public addresses and inputs you submit. Keep private links and customer data out of requests. The default limit is 60 checks per day. If a paid search is offered, review the cost first. These tools cannot edit your site. Use the [local toolkit](https://www.getwickedgrowth.com/seo/installation/) for private files, Search Console and Analytics.

[Privacy policy](https://www.getwickedgrowth.com/seo/privacy-policy/) · [Terms](https://www.getwickedgrowth.com/seo/terms/) · [Support](https://www.getwickedgrowth.com/contact/)
