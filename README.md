# ranklumen-seo-lint

An SEO linter for built sites and live pages. It finds the mistakes that quietly cost search traffic, such as a leftover `noindex`, one-way hreflang links and canonicals that lead nowhere, and points to the file and line.

Use it from the command line, in CI, or as a library. It runs locally, needs no account, and sends no telemetry.

```console
$ npx github:RankLumen/ranklumen-seo-lint ./dist --site https://example.com

error  hreflang-invalid
  dist/index.html:8
    hreflang "en-UK" is not valid: the code is outdated or not the official one. Use "en-GB".

error  hreflang-no-return
  dist/index.html:9
    hreflang "de" points to https://example.com/de/, which does not link back.

error  link-broken
  dist/index.html:18
    The link leads to a page that does not exist: "/shipping"

warning  jsonld-required
  dist/index.html:12
    Product is missing: offers, review or aggregateRating.

warning  og-image-relative
  dist/index.html:11
    og:image is not an absolute URL: "/mug.jpg"

2 pages checked: 3 errors, 2 warnings, 0 notices
```

## What it checks

There are 36 rules. [docs/rules.md](docs/rules.md) explains why each one matters and how to fix it.

| Area | Examples |
| --- | --- |
| Titles and descriptions | missing, duplicated, or too wide for search results, measured in pixels |
| Indexing | `noindex` on the home page, conflicting canonicals, canonicals to missing or noindexed pages |
| robots.txt and sitemaps | search engines blocked, sitemap URLs that are broken, blocked or redirected |
| hreflang | wrong codes, missing self-reference, missing return links |
| Structured data | JSON-LD that does not parse, or lacks properties required for rich results |
| Content and links | broken internal links, missing alt text, relative `og:image`, mixed content |

It tries not to report things that are fine. An `alt=""` image is decorative, an SVG `<title>` is not a page title, page 2 of an archive may share its title, and `en-US` and `en-GB` versions may too.

## Usage

Node.js 20.19 or later.

```sh
# A build folder: every page, plus the links between them
npx github:RankLumen/ranklumen-seo-lint ./dist --site https://example.com

# One live page
npx github:RankLumen/ranklumen-seo-lint https://example.com/pricing

# Every page in the sitemap
npx github:RankLumen/ranklumen-seo-lint https://example.com --sitemap --max-pages 200

# A preview deployment, checked as if it were the real site
npx github:RankLumen/ranklumen-seo-lint https://my-branch.preview.example.com --site https://example.com
```

The examples below use `seo-lint`, the name of the installed command.

### Which AI crawlers can read your site?

```console
$ seo-lint robots https://example.com

AI search index
  allowed  OAI-SearchBot       OpenAI
  BLOCKED  PerplexityBot       Perplexity  (Disallow: /)
...
```

The list separates crawlers that build AI search indexes, crawlers that open a page for a user, and crawlers that collect training data. Blocking the last group does not remove you from AI answers.

### Will this title be cut off?

```console
$ seo-lint title "Handmade Ceramic Mugs, Bowls and Plates | Example Pottery"
560 px of about 580 px, fits (57 characters)
```

## GitHub Action

Findings appear as annotations on the pull request and in the job summary.

```yaml
- run: npm run build
- uses: RankLumen/ranklumen-seo-lint@v0
  with:
    target: ./dist
    site: https://example.com
```

Other inputs: `fail-on` (`error`, `warning`, `notice`, `never`), `sitemap`, and `config`.

## Configuration

Add `seo-lint.config.json` to the folder you run the command from. Every setting is optional.

```json
{
  "site": "https://example.com",
  "failOn": "error",
  "rules": {
    "title-too-short": "off",
    "image-alt": "error"
  },
  "ignore": ["/drafts/*"],
  "ignoreLinks": ["/api/*"]
}
```

`ignore` leaves pages out of the report. `ignoreLinks` lists paths that your server handles, so links to them are not broken. A `_redirects` file in the build folder is read automatically.

## Library

```js
import { checkRobots, lint, titlePixelWidth, validateHreflang, validateJsonLd } from 'ranklumen-seo-lint';

const { findings, summary } = await lint('./dist', { site: 'https://example.com' });

checkRobots('User-agent: *\nDisallow: /*.pdf$', 'Googlebot', '/file.pdf');
// { allowed: false, rule: 'Disallow: /*.pdf$', group: 'wildcard' }

validateHreflang('en-UK').suggestion; // 'en-GB'
```

`checkRobots` follows RFC 9309. It matches in linear time, so a hostile robots.txt cannot stall it.

## Limits

- It reads HTML and does not run JavaScript. For a client-rendered app, lint the prerendered output.
- Pixel widths are estimates for desktop results. Search engines also rewrite titles.
- Passing every rule does not mean a page will rank. It means nothing obvious is in the way.

## Contributing

Bug reports are welcome, above all about false positives. Include the smallest HTML that shows the problem. To add a rule, edit `src/rules.js`, add a test, and run `npm run docs && npm test`.

## About

Built by [RankLumen](https://ranklumen.com), an SEO platform. The rules come from the site audit we run there, rewritten to work on their own.

This linter reads your HTML. For a quick look at a live site's SEO and AI visibility, there is a [free snapshot](https://app.ranklumen.com/free-insights) that needs no account.

[MIT licence](LICENSE)
