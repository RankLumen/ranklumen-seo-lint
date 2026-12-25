# Rules

This file is generated from `src/rules.js` by `npm run docs`.

## title-missing

**Default:** error

Without a title, search engines invent the headline shown in results.

**Fix:** Add one descriptive `<title>` to the `<head>`.

## title-multiple

**Default:** warning

With two titles, search engines may choose the wrong one. It usually means a layout and a page both set one.

**Fix:** Keep a single `<title>`.

## title-too-long

**Default:** warning

Search results cut titles by rendered width, not by character count. This rule measures pixels: 580 px at desktop size.

**Fix:** Shorten the title, and put the most important words first.

## title-too-short

**Default:** notice

A title of one or two words rarely says what the page is about.

**Fix:** Describe the page in at least 15 characters.

## description-missing

**Default:** warning

Search engines use the description as the snippet when it fits the query. Without it they pick text from the page.

**Fix:** Add a unique `<meta name="description">`.

## description-multiple

**Default:** warning

Search engines may use either description, or join them.

**Fix:** Keep a single `<meta name="description">`.

## description-length

**Default:** notice

Long descriptions are cut in results, and very short ones are often replaced.

**Fix:** Aim for 70 to 160 characters.

## title-duplicate

**Default:** warning

Pages with the same title compete with each other and look identical in results.

**Fix:** Give each page its own title. If the pages are copies, point their canonical at one of them.

## description-duplicate

**Default:** notice

A description shared by many pages describes none of them.

**Fix:** Write a description for each page, or leave it out where you cannot.

## page-error

**Default:** error

Search engines drop pages that do not load.

**Fix:** Return HTTP 200 for the page. A 403 or 429 can also mean that the host blocks automated requests.

## noindex-home

**Default:** error

A noindex on the home page is almost always a staging setting that reached production.

**Fix:** Remove `noindex` from the robots meta tag and from the X-Robots-Tag header.

## canonical-missing

**Default:** notice

A canonical tells search engines which URL to index when tracking parameters or copies exist.

**Fix:** Add `<link rel="canonical">` with the page's own absolute URL.

## canonical-invalid

**Default:** error

Search engines ignore a canonical that is not a web address.

**Fix:** Use an absolute http(s) URL.

## canonical-multiple

**Default:** error

When canonicals disagree, search engines ignore all of them.

**Fix:** Keep a single canonical link.

## canonical-other-domain

**Default:** warning

The page asks to be left out of the index in favour of another site. Right for syndicated copies, costly by accident.

**Fix:** Point the canonical at your own domain, or turn this rule off for syndicated pages.

## canonical-target

**Default:** error

A canonical must lead to a page that can be indexed. Otherwise neither page may appear.

**Fix:** Point the canonical at the final, indexable URL.

## robots-blocks-site

**Default:** error

A robots.txt that blocks the whole site stops search engines from crawling it. It is often left over from staging.

**Fix:** Remove `Disallow: /`, or allow the search crawlers by name.

## robots-blocks-ai-search

**Default:** notice

These crawlers feed AI answers, such as ChatGPT search. Blocking them removes the site from those answers. Blocking training crawlers does not, so this rule ignores those.

**Fix:** If that is not intended, allow these crawlers by name in robots.txt.

## sitemap-blocked

**Default:** warning

The sitemap asks for a crawl that robots.txt refuses.

**Fix:** Take the URL out of the sitemap, or allow it in robots.txt.

## sitemap-broken

**Default:** error

Broken URLs in a sitemap waste crawls and make search engines trust it less.

**Fix:** Generate the sitemap from the pages that exist.

## sitemap-not-indexable

**Default:** warning

A sitemap should list only the URLs you want in search results.

**Fix:** List the final, canonical, indexable URLs only.

## hreflang-invalid

**Default:** error

Search engines ignore entries with a wrong code or a relative URL. `en-UK` and `en_US` are the classic mistakes.

**Fix:** Use `language` or `language-COUNTRY` (en, en-GB, zh-Hant-TW) or `x-default`, with an absolute URL.

## hreflang-no-self

**Default:** warning

Each page in a language set must list every version, including itself.

**Fix:** Add an entry for the page's own URL and language.

## hreflang-no-return

**Default:** error

hreflang counts only when both pages link to each other. A one-way link is ignored.

**Fix:** Output the same full set of entries on every language version.

## jsonld-invalid

**Default:** error

One syntax error makes search engines drop the whole block.

**Fix:** Generate JSON-LD with a JSON serializer instead of writing it into a template.

## jsonld-required

**Default:** warning

Without its required properties, a page is not eligible for that rich result.

**Fix:** Add the missing properties. They must match what the page shows.

## jsonld-recommended

**Default:** notice

Article types have no required properties, but these are the ones Google uses.

**Fix:** Add the properties that apply to the page.

## h1-missing

**Default:** warning

The main heading tells readers, screen readers and search engines what the page is about.

**Fix:** Add one `<h1>`.

## h1-multiple

**Default:** notice

Search engines handle several h1 elements, but it often means that a logo or a widget uses one by mistake.

**Fix:** Use `<h2>` to `<h6>` below the main heading.

## image-alt

**Default:** warning

Alt text describes an image to screen readers and to image search.

**Fix:** Add `alt` text, or `alt=""` when the image is decorative.

## lang-missing

**Default:** warning

Browsers and screen readers need the page language for translation and pronunciation.

**Fix:** Add `lang` to the `<html>` element.

## viewport-missing

**Default:** warning

Phones show the page as a zoomed-out desktop page. Google indexes the mobile version.

**Fix:** Add `<meta name="viewport" content="width=device-width, initial-scale=1">`.

## og-missing

**Default:** notice

Without Open Graph tags, a shared link shows a poor preview or none.

**Fix:** Add `og:title` and `og:image`.

## og-image-relative

**Default:** warning

Most apps do not resolve a relative image URL, so the preview has no image.

**Fix:** Use an absolute https URL.

## link-broken

**Default:** error

Broken links lose visitors and stop crawlers. Checked in folder mode, where every file is known.

**Fix:** Correct the link, or add the missing page. Paths handled by the server can go in `ignoreLinks`.

## mixed-content

**Default:** warning

Browsers block or upgrade http:// files on an https:// page, so they may not load.

**Fix:** Load the file over https.
