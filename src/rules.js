import { validateHreflang } from './hreflang.js';
import { TITLE_MAX_PX, titlePixelWidth } from './pixel-width.js';
import { checkAiCrawlers, checkRobots } from './robots.js';
import { validateJsonLd } from './structured-data.js';

const TITLE_MIN = 15;
const DESCRIPTION_MIN = 70;
const DESCRIPTION_MAX = 160;

const quote = (text, max = 80) => `"${text.length > max ? `${text.slice(0, max - 1)}…` : text}"`;
const firstText = (items) => items.find((item) => item.text)?.text ?? '';

/**
 * Page rules receive (page, site) and return findings: { message, line? }.
 * Site rules receive (site) and return findings: { page?, url?, message, line?, related? }.
 *
 * `when` limits a page rule: "indexable" pages only, or "any" page that loaded.
 */
const page = (rule) => ({ scope: 'page', when: 'indexable', ...rule });
const site = (rule) => ({ scope: 'site', ...rule });

export const RULES = [
  /* ------------------------------ title and description ------------------------------ */
  page({
    id: 'title-missing',
    severity: 'error',
    why: 'Without a title, search engines invent the headline shown in results.',
    fix: 'Add one descriptive `<title>` to the `<head>`.',
    check: (p) => (firstText(p.titles) ? [] : [{ message: 'The page has no title.', line: p.titles[0]?.line }]),
  }),
  page({
    id: 'title-multiple',
    severity: 'warning',
    why: 'With two titles, search engines may choose the wrong one. It usually means a layout and a page both set one.',
    fix: 'Keep a single `<title>`.',
    check: (p) => (p.titles.length > 1 ? [{ message: `The page has ${p.titles.length} title elements.`, line: p.titles[1].line }] : []),
  }),
  page({
    id: 'title-too-long',
    severity: 'warning',
    why: `Search results cut titles by rendered width, not by character count. This rule measures pixels: ${TITLE_MAX_PX} px at desktop size.`,
    fix: 'Shorten the title, and put the most important words first.',
    check: (p) => {
      const text = firstText(p.titles);
      const width = titlePixelWidth(text);
      return width > TITLE_MAX_PX
        ? [{ message: `The title is about ${width} px wide and is cut at about ${TITLE_MAX_PX} px: ${quote(text)}`, line: p.titles[0].line }]
        : [];
    },
  }),
  page({
    id: 'title-too-short',
    severity: 'notice',
    why: 'A title of one or two words rarely says what the page is about.',
    fix: `Describe the page in at least ${TITLE_MIN} characters.`,
    check: (p, s) => {
      const text = firstText(p.titles);
      // A home page titled with just the brand name is a normal choice.
      return text && [...text].length < TITLE_MIN && !s.isHome(p) && !/[\u2e80-\u9fff\uac00-\ud7af]/.test(text)
        ? [{ message: `The title has only ${[...text].length} characters: ${quote(text)}`, line: p.titles[0].line }]
        : [];
    },
  }),
  page({
    id: 'description-missing',
    severity: 'warning',
    why: 'Search engines use the description as the snippet when it fits the query. Without it they pick text from the page.',
    fix: 'Add a unique `<meta name="description">`.',
    check: (p) => (firstText(p.descriptions) ? [] : [{ message: 'The page has no meta description.', line: p.descriptions[0]?.line }]),
  }),
  page({
    id: 'description-multiple',
    severity: 'warning',
    why: 'Search engines may use either description, or join them.',
    fix: 'Keep a single `<meta name="description">`.',
    check: (p) =>
      p.descriptions.length > 1
        ? [{ message: `The page has ${p.descriptions.length} meta descriptions.`, line: p.descriptions[1].line }]
        : [],
  }),
  page({
    id: 'description-length',
    severity: 'notice',
    why: 'Long descriptions are cut in results, and very short ones are often replaced.',
    fix: `Aim for ${DESCRIPTION_MIN} to ${DESCRIPTION_MAX} characters.`,
    check: (p) => {
      const text = firstText(p.descriptions);
      const length = [...text].length;
      const cjk = /[\u2e80-\u9fff\uac00-\ud7af]/.test(text);
      if (!text || cjk || (length >= DESCRIPTION_MIN && length <= DESCRIPTION_MAX)) return [];
      return [
        {
          message: `The meta description has ${length} characters (recommended: ${DESCRIPTION_MIN} to ${DESCRIPTION_MAX}).`,
          line: p.descriptions[0].line,
        },
      ];
    },
  }),
  site({
    id: 'title-duplicate',
    severity: 'warning',
    why: 'Pages with the same title compete with each other and look identical in results.',
    fix: 'Give each page its own title. If the pages are copies, point their canonical at one of them.',
    check: (s) => duplicates(s, (p) => firstText(p.titles), 'title'),
  }),
  site({
    id: 'description-duplicate',
    severity: 'notice',
    why: 'A description shared by many pages describes none of them.',
    fix: 'Write a description for each page, or leave it out where you cannot.',
    check: (s) => duplicates(s, (p) => firstText(p.descriptions), 'meta description'),
  }),

  /* ------------------------------------ indexing ------------------------------------ */
  page({
    id: 'page-error',
    severity: 'error',
    when: 'always',
    why: 'Search engines drop pages that do not load.',
    fix: 'Return HTTP 200 for the page. A 403 or 429 can also mean that the host blocks automated requests.',
    check: (p) => {
      if (p.fetchError) return [{ message: `The page could not be loaded: ${p.fetchError}.` }];
      return p.status >= 400 ? [{ message: `The page returns HTTP ${p.status}.` }] : [];
    },
  }),
  page({
    id: 'noindex-home',
    severity: 'error',
    when: 'any',
    why: 'A noindex on the home page is almost always a staging setting that reached production.',
    fix: 'Remove `noindex` from the robots meta tag and from the X-Robots-Tag header.',
    check: (p, s) => (p.noindex && s.isHome(p) ? [{ message: 'The home page is set to noindex.' }] : []),
  }),
  page({
    id: 'canonical-missing',
    severity: 'notice',
    why: 'A canonical tells search engines which URL to index when tracking parameters or copies exist.',
    fix: 'Add `<link rel="canonical">` with the page\'s own absolute URL.',
    check: (p) => (p.canonicals.length === 0 ? [{ message: 'The page has no canonical link.' }] : []),
  }),
  page({
    id: 'canonical-invalid',
    severity: 'error',
    why: 'Search engines ignore a canonical that is not a web address.',
    fix: 'Use an absolute http(s) URL.',
    check: (p) =>
      p.canonicals
        .filter((c) => !c.url)
        .map((c) => ({ message: c.raw ? `The canonical is not a valid URL: ${quote(c.raw)}` : 'The canonical link is empty.', line: c.line })),
  }),
  page({
    id: 'canonical-multiple',
    severity: 'error',
    why: 'When canonicals disagree, search engines ignore all of them.',
    fix: 'Keep a single canonical link.',
    check: (p) => {
      const targets = new Set(p.canonicals.map((c) => c.url));
      return targets.size > 1 ? [{ message: `The page has ${targets.size} canonical links that disagree.`, line: p.canonicals[1].line }] : [];
    },
  }),
  page({
    id: 'canonical-other-domain',
    severity: 'warning',
    why: 'The page asks to be left out of the index in favour of another site. Right for syndicated copies, costly by accident.',
    fix: 'Point the canonical at your own domain, or turn this rule off for syndicated pages.',
    check: (p, s) => {
      const c = p.canonicals[0];
      return s.siteUrl && c?.url && !s.isOwn(c.url) ? [{ message: `The canonical points to another domain: ${c.url}`, line: c.line }] : [];
    },
  }),
  site({
    id: 'canonical-target',
    severity: 'error',
    why: 'A canonical must lead to a page that can be indexed. Otherwise neither page may appear.',
    fix: 'Point the canonical at the final, indexable URL.',
    check: (s) =>
      s.indexable.flatMap((p) => {
        const c = p.canonicals[0];
        if (!c?.url || !s.isOwn(c.url) || s.key(c.url) === s.key(p.url)) return [];
        const target = s.find(c.url);
        if (!target) return s.exists(c.url) ? [] : [{ page: p, line: c.line, message: `The canonical points to a page that does not exist: ${c.url}` }];
        const problem =
          target.status >= 400 ? `returns HTTP ${target.status}`
          : target.redirect ? 'is a redirect'
          : target.noindex ? 'is set to noindex'
          : s.canonicalElsewhere(target) ? 'has a different canonical itself'
          : null;
        return problem ? [{ page: p, line: c.line, message: `The canonical points to a page that ${problem}: ${c.url}` }] : [];
      }),
  }),

  /* ------------------------------- robots.txt and sitemap ------------------------------- */
  site({
    id: 'robots-blocks-site',
    severity: 'error',
    why: 'A robots.txt that blocks the whole site stops search engines from crawling it. It is often left over from staging.',
    fix: 'Remove `Disallow: /`, or allow the search crawlers by name.',
    check: (s) =>
      ['Googlebot', 'Bingbot'].flatMap((bot) => {
        const result = s.robots ? checkRobots(s.robots, bot, new URL(s.base).pathname) : null;
        return result && !result.allowed ? [{ url: '/robots.txt', message: `robots.txt blocks ${bot} from the home page (${result.rule}).` }] : [];
      }),
  }),
  site({
    id: 'robots-blocks-ai-search',
    severity: 'notice',
    why: 'These crawlers feed AI answers, such as ChatGPT search. Blocking them removes the site from those answers. Blocking training crawlers does not, so this rule ignores those.',
    fix: 'If that is not intended, allow these crawlers by name in robots.txt.',
    check: (s) => {
      if (!s.robots) return [];
      const blocked = checkAiCrawlers(s.robots, new URL(s.base).pathname).filter((bot) => !bot.allowed && bot.purpose !== 'training');
      return blocked.length ? [{ url: '/robots.txt', message: `robots.txt blocks AI answer crawlers: ${blocked.map((b) => b.token).join(', ')}.` }] : [];
    },
  }),
  site({
    id: 'sitemap-blocked',
    severity: 'warning',
    why: 'The sitemap asks for a crawl that robots.txt refuses.',
    fix: 'Take the URL out of the sitemap, or allow it in robots.txt.',
    check: (s) =>
      s.robots
        ? s.sitemapUrls.flatMap((url) => {
            const result = checkRobots(s.robots, 'Googlebot', url);
            return s.isOwn(url) && !result.allowed ? [{ url, message: `The URL is in the sitemap, but robots.txt blocks it (${result.rule}).` }] : [];
          })
        : [],
  }),
  site({
    id: 'sitemap-broken',
    severity: 'error',
    why: 'Broken URLs in a sitemap waste crawls and make search engines trust it less.',
    fix: 'Generate the sitemap from the pages that exist.',
    check: (s) =>
      s.sitemapUrls.flatMap((url) => {
        if (!s.isOwn(url)) return [];
        const target = s.find(url);
        if (target?.status >= 400) return [{ url, message: `The sitemap lists a URL that returns HTTP ${target.status}.` }];
        return !target && !s.exists(url) ? [{ url, message: 'The sitemap lists a page that does not exist.' }] : [];
      }),
  }),
  site({
    id: 'sitemap-not-indexable',
    severity: 'warning',
    why: 'A sitemap should list only the URLs you want in search results.',
    fix: 'List the final, canonical, indexable URLs only.',
    check: (s) =>
      s.sitemapUrls.flatMap((url) => {
        const target = s.isOwn(url) ? s.find(url) : null;
        if (!target || target.status >= 400) return [];
        const problem =
          target.noindex ? 'is set to noindex'
          : target.redirect || s.key(target.url) !== s.key(url) ? 'redirects'
          : s.canonicalElsewhere(target) ? `has another canonical (${target.canonicals[0].url})`
          : null;
        return problem ? [{ url, message: `The sitemap lists a page that ${problem}.` }] : [];
      }),
  }),

  /* ------------------------------------- hreflang ------------------------------------- */
  page({
    id: 'hreflang-invalid',
    severity: 'error',
    why: 'Search engines ignore entries with a wrong code or a relative URL. `en-UK` and `en_US` are the classic mistakes.',
    fix: 'Use `language` or `language-COUNTRY` (en, en-GB, zh-Hant-TW) or `x-default`, with an absolute URL.',
    check: (p) => {
      const byCode = new Map();
      return p.hreflang.flatMap((entry) => {
        const result = validateHreflang(entry.code);
        const { line } = entry;
        if (!result.valid) {
          const hint = result.suggestion ? ` Use "${result.suggestion}".` : '';
          return [{ message: `hreflang ${quote(entry.code)} is not valid: ${result.message}.${hint}`, line }];
        }
        if (!entry.absolute || !entry.url) return [{ message: `hreflang "${entry.code}" needs an absolute URL, not ${quote(entry.raw)}.`, line }];
        const code = entry.code.toLowerCase();
        const previous = byCode.get(code);
        byCode.set(code, previous ?? entry.url);
        return previous && previous !== entry.url ? [{ message: `hreflang "${entry.code}" points to two different pages.`, line }] : [];
      });
    },
  }),
  page({
    id: 'hreflang-no-self',
    severity: 'warning',
    why: 'Each page in a language set must list every version, including itself.',
    fix: "Add an entry for the page's own URL and language.",
    check: (p, s) =>
      p.hreflang.some((e) => e.url) && !s.canonicalElsewhere(p) && !p.hreflang.some((e) => e.url && s.key(e.url) === s.key(p.url))
        ? [{ message: 'The hreflang set does not include this page.', line: p.hreflang[0].line }]
        : [],
  }),
  site({
    id: 'hreflang-no-return',
    severity: 'error',
    why: 'hreflang counts only when both pages link to each other. A one-way link is ignored.',
    fix: 'Output the same full set of entries on every language version.',
    check: (s) =>
      s.indexable.flatMap((p) =>
        s.canonicalElsewhere(p)
          ? []
          : p.hreflang.flatMap((entry) => {
              if (!entry.url || !s.isOwn(entry.url) || s.key(entry.url) === s.key(p.url)) return [];
              const target = s.find(entry.url);
              if (!target) {
                return s.exists(entry.url) ? [] : [{ page: p, line: entry.line, message: `hreflang "${entry.code}" points to a page that does not exist: ${entry.url}` }];
              }
              if (target.status !== 200 || target.hreflang.some((e) => e.url && s.key(e.url) === s.key(p.url))) return [];
              return [{ page: p, line: entry.line, message: `hreflang "${entry.code}" points to ${entry.url}, which does not link back.` }];
            }),
      ),
  }),

  /* --------------------------------- structured data --------------------------------- */
  page({
    id: 'jsonld-invalid',
    severity: 'error',
    when: 'any',
    why: 'One syntax error makes search engines drop the whole block.',
    fix: 'Generate JSON-LD with a JSON serializer instead of writing it into a template.',
    check: (p) =>
      p.jsonLd.flatMap((block) => {
        const { error } = validateJsonLd(block.text);
        return error ? [{ message: `The JSON-LD does not parse: ${error}`, line: block.line }] : [];
      }),
  }),
  page({
    id: 'jsonld-required',
    severity: 'warning',
    why: 'Without its required properties, a page is not eligible for that rich result.',
    fix: 'Add the missing properties. They must match what the page shows.',
    check: (p) => jsonLdIssues(p, 'required'),
  }),
  page({
    id: 'jsonld-recommended',
    severity: 'notice',
    why: 'Article types have no required properties, but these are the ones Google uses.',
    fix: 'Add the properties that apply to the page.',
    check: (p) => jsonLdIssues(p, 'recommended'),
  }),

  /* ----------------------------------- content ----------------------------------- */
  page({
    id: 'h1-missing',
    severity: 'warning',
    why: 'The main heading tells readers, screen readers and search engines what the page is about.',
    fix: 'Add one `<h1>`.',
    check: (p) => (p.h1.some((h) => h.text) ? [] : [{ message: p.h1.length ? 'The h1 is empty.' : 'The page has no h1.', line: p.h1[0]?.line }]),
  }),
  page({
    id: 'h1-multiple',
    severity: 'notice',
    why: 'Search engines handle several h1 elements, but it often means that a logo or a widget uses one by mistake.',
    fix: 'Use `<h2>` to `<h6>` below the main heading.',
    check: (p) => (p.h1.length > 1 ? [{ message: `The page has ${p.h1.length} h1 elements.`, line: p.h1[1].line }] : []),
  }),
  page({
    id: 'image-alt',
    severity: 'warning',
    when: 'any',
    why: 'Alt text describes an image to screen readers and to image search.',
    fix: 'Add `alt` text, or `alt=""` when the image is decorative.',
    check: (p) => p.images.map((image) => ({ message: `The image has no alt attribute: ${quote(image.src || '(no src)')}`, line: image.line })),
  }),
  page({
    id: 'lang-missing',
    severity: 'warning',
    when: 'any',
    why: 'Browsers and screen readers need the page language for translation and pronunciation.',
    fix: 'Add `lang` to the `<html>` element.',
    check: (p) => (p.lang ? [] : [{ message: 'The html element has no lang attribute.' }]),
  }),
  page({
    id: 'viewport-missing',
    severity: 'warning',
    when: 'any',
    why: 'Phones show the page as a zoomed-out desktop page. Google indexes the mobile version.',
    fix: 'Add `<meta name="viewport" content="width=device-width, initial-scale=1">`.',
    check: (p) => (p.viewport ? [] : [{ message: 'The page has no viewport meta tag.' }]),
  }),
  page({
    id: 'og-missing',
    severity: 'notice',
    why: 'Without Open Graph tags, a shared link shows a poor preview or none.',
    fix: 'Add `og:title` and `og:image`.',
    check: (p) => {
      const missing = ['title', 'image'].filter((name) => !p.og[name]?.content).map((name) => `og:${name}`);
      return missing.length ? [{ message: `Missing for link previews: ${missing.join(' and ')}.` }] : [];
    },
  }),
  page({
    id: 'og-image-relative',
    severity: 'warning',
    why: 'Most apps do not resolve a relative image URL, so the preview has no image.',
    fix: 'Use an absolute https URL.',
    check: (p) =>
      p.og.image?.content && !/^https?:\/\//i.test(p.og.image.content)
        ? [{ message: `og:image is not an absolute URL: ${quote(p.og.image.content)}`, line: p.og.image.line }]
        : [],
  }),

  /* ------------------------------------- links ------------------------------------- */
  site({
    id: 'link-broken',
    severity: 'error',
    why: 'Broken links lose visitors and stop crawlers. Checked in folder mode, where every file is known.',
    fix: 'Correct the link, or add the missing page. Paths handled by the server can go in `ignoreLinks`.',
    check: (s) =>
      s.pages.flatMap((p) => {
        const seen = new Set();
        return p.anchors.flatMap((a) => {
          const key = s.key(a.url);
          if (seen.has(key) || !s.isOwn(a.url) || s.exists(a.url)) return [];
          seen.add(key);
          return [{ page: p, line: a.line, message: `The link leads to a page that does not exist: ${quote(a.raw, 120)}` }];
        });
      }),
  }),
  page({
    id: 'mixed-content',
    severity: 'warning',
    when: 'any',
    why: 'Browsers block or upgrade http:// files on an https:// page, so they may not load.',
    fix: 'Load the file over https.',
    check: (p) => p.insecure.map((item) => ({ message: `The page loads a file over http: ${item.url}`, line: item.line })),
  }),
];

function jsonLdIssues(p, kind) {
  return p.jsonLd.flatMap((block) =>
    validateJsonLd(block.text)
      .issues.filter((issue) => issue[kind].length > 0)
      .map((issue) => ({ message: `${issue.type} is missing: ${issue[kind].join(', ')}.`, line: block.line })),
  );
}

/** Page 2 and up of an archive, such as /blog/2, /blog/page/2 or /blog?page=2. */
function isLaterPage(s, p) {
  const url = new URL(p.url);
  if (/^\d+$/.test(url.searchParams.get('page') ?? '')) return true;
  const first = url.pathname.replace(/\/(?:page\/)?\d+(?:\/|\.html|\/index\.html)?$/, '/');
  return first !== url.pathname && s.find(new URL(first, url).href) !== null;
}

function duplicates(s, read, label) {
  const groups = new Map();
  for (const p of s.indexable) {
    const text = read(p);
    if (!text || s.canonicalElsewhere(p) || isLaterPage(s, p)) continue;
    const key = text.toLowerCase();
    groups.set(key, [...(groups.get(key) ?? []), p]);
  }
  return [...groups.values()].flatMap((group) => {
    // Language versions of one page may share a title (en-US and en-GB).
    const alternates = new Set(group[0].hreflang.filter((e) => e.url).map((e) => s.key(e.url)));
    const others = group.slice(1).filter((p) => !alternates.has(s.key(p.url)));
    if (others.length === 0) return [];
    return [{ page: group[0], related: others.map((p) => p.file ?? p.url), message: `${others.length + 1} pages share the ${label} ${quote(read(group[0]))}` }];
  });
}
