import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { extractPage } from './page.js';
import { checkRobots, parseRobots } from './robots.js';

export const USER_AGENT = 'ranklumen-seo-lint';
const UA_HEADER = `Mozilla/5.0 (compatible; ${USER_AGENT}/0.1; +https://github.com/manoharsbst/ranklumen-seo-lint)`;
const PLACEHOLDER = 'https://site.invalid/';
const MAX_BODY_BYTES = 50 * 1024 * 1024;
const SKIPPED_DIRS = new Set(['node_modules', '.git']);

export class UsageError extends Error {}

export const bareHost = (host) => host.toLowerCase().replace(/^www\./, '');

const XML_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function withoutComments(xml) {
  let out = '';
  let pos = 0;
  for (;;) {
    const start = xml.indexOf('<!--', pos);
    if (start === -1) return out + xml.slice(pos);
    out += xml.slice(pos, start);
    const end = xml.indexOf('-->', start + 4);
    if (end === -1) return out;
    pos = end + 3;
  }
}

/**
 * The URLs of a sitemap, or the child sitemaps of a sitemap index.
 * <image:loc> and <video:...> carry a prefix, so they do not match.
 */
export function parseSitemap(xml) {
  const source = withoutComments(xml);
  const locs = [...source.matchAll(/<loc>(\s*<!\[CDATA\[[^<]*|[^<]*)</gi)]
    .map((match) => match[1].replace(/<!\[CDATA\[|\]\]>/g, '').trim())
    .map((loc) => loc.replace(/&(amp|lt|gt|quot|apos);/g, (_, name) => XML_ENTITIES[name]))
    .filter(Boolean);
  return /<sitemapindex[\s>]/i.test(source) ? { urls: [], sitemaps: locs } : { urls: locs, sitemaps: [] };
}

async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await fn(items[index], index);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

/* ------------------------------- directory ------------------------------- */

async function walk(root) {
  const entries = await readdir(root, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => path.relative(root, path.join(entry.parentPath ?? entry.path, entry.name)).split(path.sep).join('/'))
    .filter((file) => !file.split('/').some((part) => SKIPPED_DIRS.has(part)))
    .sort();
}

const isErrorPage = (file) => /(^|\/)(404|500|_error|offline)(\/index)?\.html?$/i.test(file);

function urlForFile(file, base) {
  const pathname = file.replace(/(^|\/)index\.html?$/i, '$1');
  return new URL(pathname.split('/').map(encodeURIComponent).join('/'), base).href;
}

/** The origin most pages name in their canonical, when --site is not given. */
function inferSite(pages) {
  const counts = new Map();
  for (const page of pages) {
    const raw = page.canonicals[0]?.raw;
    if (!/^https?:\/\//i.test(raw ?? '') || !URL.canParse(raw)) continue;
    const { origin } = new URL(raw);
    counts.set(origin, (counts.get(origin) ?? 0) + 1);
  }
  const [top] = [...counts].sort((a, b) => b[1] - a[1]);
  return top ? `${top[0]}/` : null;
}

/** Netlify and Cloudflare Pages style `_redirects`: the source paths only. */
function parseRedirects(text) {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.startsWith('/'))
    .map((line) => line.split(/\s+/)[0].replace(/:[A-Za-z_]\w*/g, '*'));
}

export async function loadDirectory(dir, { site = null } = {}) {
  const root = path.resolve(dir);
  const files = await walk(root);
  const read = (file) => readFile(path.join(root, file), 'utf8');
  const htmlFiles = files.filter((file) => /\.html?$/i.test(file));
  if (htmlFiles.length === 0) throw new UsageError(`No .html files found in ${dir}. Build the site first, then lint the output folder.`);

  // Files without a document element are fragments or verification files.
  const documents = (await mapLimit(htmlFiles, 16, async (file) => ({ file, html: await read(file) }))).filter(({ html }) =>
    /<(!doctype|html|head|body)[\s>]/i.test(html),
  );
  const build = (base) =>
    documents.map(({ file, html }) => ({
      ...extractPage({ html, url: urlForFile(file, base), file: path.posix.join(dir.split(path.sep).join('/'), file) }),
      errorPage: isErrorPage(file),
    }));

  let pages = build(site ?? PLACEHOLDER);
  let siteUrl = site;
  if (!siteUrl) {
    siteUrl = inferSite(pages);
    if (siteUrl) pages = build(siteUrl);
  }

  const sitemaps = await Promise.all(
    files.filter((file) => /(^|\/)sitemap[^/]*\.xml$/i.test(file)).map(async (file) => ({ name: file, ...parseSitemap(await read(file)) })),
  );
  return {
    mode: 'directory',
    base: siteUrl ?? PLACEHOLDER,
    siteUrl,
    pages,
    files: new Set(files),
    robots: files.includes('robots.txt') ? await read('robots.txt') : null,
    sitemapUrls: sitemaps.flatMap((s) => s.urls),
    redirects: files.includes('_redirects') ? parseRedirects(await read('_redirects')) : [],
    skipped: htmlFiles.length - documents.length,
  };
}

/* ---------------------------------- URL ---------------------------------- */

async function request(url, timeoutMs) {
  const response = await fetch(url, {
    headers: { 'user-agent': UA_HEADER, accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' },
    signal: AbortSignal.timeout(timeoutMs),
  });
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body ?? []) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new Error('the response is larger than 50 MB');
    chunks.push(chunk);
  }
  return { status: response.status, headers: response.headers, url: response.url, body: Buffer.concat(chunks) };
}

const reasonOf = (error) =>
  error.name === 'TimeoutError' ? 'the request timed out' : (error.cause?.code ?? error.cause?.message ?? error.message);

export async function loadUrl(target, options = {}) {
  const { site = null, sitemap = false, maxPages = 100, concurrency = 5, timeoutMs = 20000, ignoreRobots = false } = options;
  const start = new URL(target);
  const siteUrl = site ?? `${start.origin}/`;
  const siteOrigin = new URL(siteUrl).origin;
  // --site with another origin means a preview deployment of that site.
  const preview = siteOrigin !== start.origin;
  const swapOrigin = (url, from, to) => {
    const parsed = new URL(url);
    return parsed.origin === from ? to + parsed.pathname + parsed.search : parsed.href;
  };
  const toFetch = (url) => (preview ? swapOrigin(url, siteOrigin, start.origin) : url);
  const toSite = (url) => (preview ? swapOrigin(url, start.origin, siteOrigin) : url);

  let robots = null;
  let robotsError = null;
  try {
    const response = await request(`${start.origin}/robots.txt`, timeoutMs);
    if (response.status >= 200 && response.status < 300) robots = response.body.toString('utf8');
    else if (response.status >= 500) robotsError = `HTTP ${response.status}`;
  } catch (error) {
    robotsError = reasonOf(error);
  }

  let sitemapUrls = [];
  let targets = [start.href];
  let truncated = 0;
  let disallowed = 0;
  if (sitemap) {
    const queue = robots ? parseRobots(robots).sitemaps.filter((url) => URL.canParse(url)) : [];
    if (queue.length === 0) queue.push(`${start.origin}/sitemap.xml`);
    const seen = new Set();
    const errors = [];
    while (queue.length > 0 && seen.size < 50) {
      const url = toFetch(queue.shift());
      if (seen.has(url)) continue;
      seen.add(url);
      try {
        const response = await request(url, timeoutMs);
        if (response.status !== 200) throw new Error(`HTTP ${response.status}`);
        const { body } = response;
        const gzipped = body[0] === 0x1f && body[1] === 0x8b;
        const parsed = parseSitemap((gzipped ? gunzipSync(body, { maxOutputLength: MAX_BODY_BYTES }) : body).toString('utf8'));
        sitemapUrls.push(...parsed.urls.filter((loc) => URL.canParse(loc)));
        queue.push(...parsed.sitemaps.filter((loc) => URL.canParse(loc)));
      } catch (error) {
        errors.push(`${url}: ${reasonOf(error)}`);
      }
    }
    sitemapUrls = [...new Set(sitemapUrls)];
    if (sitemapUrls.length === 0) {
      throw new UsageError(`No URLs found in the sitemap.${errors.length ? ` ${errors.join('; ')}` : ''}`);
    }
    targets = [...new Set(sitemapUrls.map(toFetch))];
    if (robots && !ignoreRobots) {
      const rules = parseRobots(robots);
      const allowed = targets.filter((url) => checkRobots(rules, USER_AGENT, url).allowed);
      disallowed = targets.length - allowed.length;
      targets = allowed;
    }
    truncated = Math.max(0, targets.length - maxPages);
    targets = targets.slice(0, maxPages);
  }

  let skipped = 0;
  const pages = (
    await mapLimit(targets, concurrency, async (url) => {
      try {
        const response = await request(url, timeoutMs);
        const type = response.headers.get('content-type') ?? '';
        if (response.status < 400 && type && !/html/i.test(type)) {
          skipped++;
          return null;
        }
        const page = extractPage({
          html: response.body.toString('utf8'),
          url: toSite(response.url),
          status: response.status,
          // Preview hosts send noindex for every page. That is not the site's own setting.
          headers: preview ? null : response.headers,
        });
        return { ...page, requestedUrl: toSite(url) };
      } catch (error) {
        const page = extractPage({ html: '', url: toSite(url), status: 0 });
        return { ...page, requestedUrl: toSite(url), fetchError: reasonOf(error) };
      }
    })
  ).filter(Boolean);

  return {
    mode: 'url',
    base: siteUrl,
    siteUrl,
    pages,
    files: null,
    robots,
    robotsError,
    sitemapUrls,
    redirects: [],
    skipped,
    disallowed,
    truncated,
  };
}

export async function loadSource(target, options = {}) {
  if (/^https?:\/\//i.test(target)) {
    if (!URL.canParse(target)) throw new UsageError(`Not a valid URL: ${target}`);
    return loadUrl(target, options);
  }
  const info = await stat(target).catch(() => null);
  if (!info) throw new UsageError(`Folder not found: ${target}`);
  if (!info.isDirectory()) throw new UsageError(`Not a folder: ${target}. Pass the build output folder or a URL.`);
  return loadDirectory(target, options);
}
