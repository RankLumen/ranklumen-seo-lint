import { parseRobots } from './robots.js';
import { RULES } from './rules.js';
import { bareHost, loadSource, UsageError } from './sources.js';

const SEVERITIES = ['error', 'warning', 'notice'];

/** Match a path against a pattern in which `*` stands for any characters. */
export function matchesPattern(pattern, pathname) {
  const parts = pattern.split('*');
  if (parts.length === 1) return pathname === pattern;
  if (!pathname.startsWith(parts[0])) return false;
  let pos = parts[0].length;
  for (const part of parts.slice(1, -1)) {
    const at = pathname.indexOf(part, pos);
    if (at === -1) return false;
    pos = at + part.length;
  }
  const tail = parts.at(-1);
  return pathname.length - tail.length >= pos && pathname.endsWith(tail);
}

function decodePath(pathname) {
  try {
    return decodeURIComponent(pathname);
  } catch {
    return pathname;
  }
}

/** The view of a loaded source that rules work with. */
function createSite(source, ignoreLinks) {
  const local = source.mode === 'directory';
  const base = new URL(source.base);
  const basePath = base.pathname.endsWith('/') ? base.pathname : `${base.pathname}/`;

  const key = (url) => {
    const parsed = new URL(url);
    let pathname = decodePath(parsed.pathname);
    // One file answers /about, /about/, /about.html and /about/index.html.
    if (local) pathname = pathname.replace(/(^|\/)index\.html?$/i, '$1').replace(/\.html?$/i, '');
    return bareHost(parsed.host) + pathname.replace(/\/+$/, '') + (local ? '' : parsed.search);
  };
  const isOwn = (url) => bareHost(new URL(url).host) === bareHost(base.host);

  const byKey = new Map();
  for (const page of source.pages) {
    for (const url of [page.url, page.requestedUrl]) if (url && !byKey.has(key(url))) byKey.set(key(url), page);
  }
  const canonicalElsewhere = (page) => Boolean(page.canonicals[0]?.url) && key(page.canonicals[0].url) !== key(page.url);

  return {
    ...source,
    robots: source.robots === null ? null : parseRobots(source.robots),
    key,
    isOwn,
    canonicalElsewhere,
    isHome: (page) => key(page.url) === key(source.base),
    find: (url) => byKey.get(key(url)) ?? null,
    /** False only when it is certain that nothing answers this URL. */
    exists(url) {
      if (!local || !isOwn(url) || byKey.has(key(url))) return true;
      const pathname = decodePath(new URL(url).pathname);
      if (!`${pathname}/`.startsWith(basePath)) return true;
      if (source.files.has(pathname.slice(basePath.length))) return true;
      return [...source.redirects, ...ignoreLinks].some(
        (pattern) => matchesPattern(pattern, pathname) || matchesPattern(pattern, pathname.replace(/\/$/, '')),
      );
    },
    indexable: source.pages.filter((page) => page.status === 200 && !page.redirect && !page.noindex && !page.errorPage),
  };
}

function resolveSeverities(overrides = {}) {
  const known = new Set(RULES.map((rule) => rule.id));
  for (const [id, value] of Object.entries(overrides)) {
    if (!known.has(id)) throw new UsageError(`Unknown rule: ${id}`);
    if (value !== 'off' && !SEVERITIES.includes(value)) {
      throw new UsageError(`Rule ${id}: use "off", "error", "warning" or "notice", not ${JSON.stringify(value)}.`);
    }
  }
  return (rule) => overrides[rule.id] ?? rule.severity;
}

/**
 * Run the rules over an already loaded source.
 * @returns {{ findings: object[], summary: object }}
 */
export function runRules(source, { rules = {}, ignore = [], ignoreLinks = [] } = {}) {
  const severityOf = resolveSeverities(rules);
  const site = createSite(source, ignoreLinks);
  const ignored = (url) => {
    const { pathname } = new URL(url, source.base);
    return ignore.some((pattern) => matchesPattern(pattern, decodePath(pathname)));
  };

  const findings = [];
  const add = (rule, severity, { page = null, url = null, message, line = null, related = [] }) => {
    const where = page?.url ?? url;
    if (where && ignored(where)) return;
    findings.push({
      rule: rule.id,
      severity,
      message,
      url: where ? new URL(where, source.base).href : null,
      file: page?.file ?? null,
      line: line ?? null,
      ...(related.length ? { related } : {}),
    });
  };

  const indexable = new Set(site.indexable);
  for (const rule of RULES) {
    const severity = severityOf(rule);
    if (severity === 'off') continue;
    if (rule.scope === 'site') {
      for (const finding of rule.check(site)) add(rule, severity, finding);
      continue;
    }
    for (const page of site.pages) {
      const applies =
        rule.when === 'always' || (rule.when === 'any' ? page.status === 200 && !page.redirect : indexable.has(page));
      if (!applies) continue;
      for (const finding of rule.check(page, site)) add(rule, severity, { ...finding, page });
    }
  }

  const count = (severity) => findings.filter((finding) => finding.severity === severity).length;
  findings.sort((a, b) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity));
  return {
    findings,
    summary: {
      pages: source.pages.length,
      site: source.siteUrl,
      errors: count('error'),
      warnings: count('warning'),
      notices: count('notice'),
      skipped: source.skipped ?? 0,
      disallowed: source.disallowed ?? 0,
      truncated: source.truncated ?? 0,
      robotsError: source.robotsError ?? null,
    },
  };
}

/**
 * Lint a build folder or a live URL.
 *
 * @param {string} target folder path or http(s) URL
 * @param {object} [options]
 * @param {string} [options.site] public URL of the site
 * @param {Record<string, 'off'|'error'|'warning'|'notice'>} [options.rules]
 * @param {string[]} [options.ignore] page paths to leave out, `*` allowed
 * @param {string[]} [options.ignoreLinks] link paths to treat as valid, `*` allowed
 * @param {boolean} [options.sitemap] URL mode: check every page in the sitemap
 * @param {number} [options.maxPages] URL mode: page limit with `sitemap` (default 100)
 */
export async function lint(target, options = {}) {
  let { site = null } = options;
  if (site) {
    if (!/^https?:\/\//i.test(site) || !URL.canParse(site)) throw new UsageError(`site must be an absolute URL, not "${site}".`);
    const url = new URL(site);
    site = url.origin + (url.pathname.endsWith('/') ? url.pathname : `${url.pathname}/`);
  }
  resolveSeverities(options.rules); // reject a bad config before any work
  return runRules(await loadSource(target, { ...options, site }), options);
}
