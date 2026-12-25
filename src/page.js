import { parse } from 'parse5';

const clean = (text) => String(text ?? '').replace(/\s+/g, ' ').trim();
const lower = (text) => String(text ?? '').trim().toLowerCase();

/** Every element in document order. A loop, so deep nesting cannot overflow the stack. */
function elementsOf(document) {
  const elements = [];
  const stack = [document];
  while (stack.length > 0) {
    const node = stack.pop();
    if (node.tagName) {
      const attrs = {};
      for (const { prefix, name, value } of node.attrs) attrs[prefix ? `${prefix}:${name}` : name] = value;
      elements.push({ node, tag: node.tagName, attrs, line: node.sourceCodeLocation?.startLine ?? null });
    }
    const children = node.childNodes ?? [];
    for (let i = children.length - 1; i >= 0; i--) stack.push(children[i]);
  }
  return elements;
}

function hasAncestor(node, test) {
  for (let parent = node.parentNode; parent; parent = parent.parentNode) if (parent.tagName && test(parent)) return true;
  return false;
}

function textOf(root) {
  let text = '';
  const stack = [root];
  while (stack.length > 0) {
    const node = stack.pop();
    if (node.nodeName === '#text') text += node.value;
    const children = node.childNodes ?? [];
    for (let i = children.length - 1; i >= 0; i--) stack.push(children[i]);
  }
  return text;
}

function resolve(href, base) {
  try {
    const url = new URL(String(href).trim(), base);
    return /^https?:$/.test(url.protocol) ? url : null;
  } catch {
    return null;
  }
}

/**
 * X-Robots-Tag may address one crawler ("googlebot: noindex"), and that scope
 * lasts until the next name. Only general and Googlebot directives count here.
 */
function headerDirectives(header) {
  let applies = true;
  return String(header ?? '')
    .split(',')
    .map((part) => {
      const scoped = /^\s*([a-z][a-z0-9_-]*)\s*:\s*(.*)$/i.exec(part);
      if (!scoped || /^(unavailable_after|max-)/i.test(scoped[1])) return applies ? part : '';
      applies = scoped[1].toLowerCase() === 'googlebot';
      return applies ? scoped[2] : '';
    });
}

function needsAlt({ node, attrs }) {
  // alt="" is how HTML marks a decorative image, so only a missing one counts.
  if (attrs.alt !== undefined) return false;
  if (/^(presentation|none)$/i.test(attrs.role ?? '')) return false;
  if (['aria-label', 'aria-labelledby', 'title'].some((name) => clean(attrs[name]))) return false;
  const beacon = attrs.width !== undefined && attrs.height !== undefined && Number(attrs.width) <= 2 && Number(attrs.height) <= 2;
  const hidden = (el) => el.attrs.some((a) => a.name === 'aria-hidden' && a.value === 'true');
  return !beacon && !hidden(node) && !hasAncestor(node, hidden);
}

/** The heading's name: its text, or the label of the logo or icon inside it. */
function headingText({ node }) {
  const text = clean(textOf(node));
  if (text) return text;
  return elementsOf(node).map(({ attrs }) => clean(attrs.alt) || clean(attrs['aria-label'])).find(Boolean) ?? '';
}

const LOADS_FILE = new Set(['script', 'img', 'iframe', 'audio', 'video', 'source']);
// Only these link relations load a file. rel=canonical and the like do not.
const LOADING_RELS = ['stylesheet', 'preload', 'modulepreload', 'icon', 'manifest'];

/**
 * Read everything the rules need from one HTML document.
 *
 * @param {object} input
 * @param {string} input.html
 * @param {string} input.url absolute URL the page is (or will be) served from
 * @param {string|null} [input.file] path shown in reports instead of the URL
 * @param {number} [input.status]
 * @param {Headers|null} [input.headers]
 */
export function extractPage({ html, url, file = null, status = 200, headers = null }) {
  const byTag = new Map();
  for (const el of elementsOf(parse(html, { sourceCodeLocationInfo: true }))) {
    if (!byTag.has(el.tag)) byTag.set(el.tag, []);
    byTag.get(el.tag).push(el);
  }
  const all = (tag) => byTag.get(tag) ?? [];

  const base = resolve(all('base').find((el) => el.attrs.href)?.attrs.href ?? url, url)?.href ?? url;
  const metas = all('meta').map(({ attrs, line }) => ({
    name: lower(attrs.name ?? attrs.property),
    equiv: lower(attrs['http-equiv']),
    content: clean(attrs.content),
    line,
  }));
  const meta = (name) => metas.filter((m) => m.name === name);
  const links = all('link').map(({ attrs, line }) => ({
    rel: lower(attrs.rel).split(/\s+/),
    href: (attrs.href ?? '').trim(),
    hreflang: attrs.hreflang,
    line,
  }));

  const robots = new Set(
    [...[...meta('robots'), ...meta('googlebot')].map((m) => m.content), ...headerDirectives(headers?.get('x-robots-tag'))]
      .join(',')
      .toLowerCase()
      .split(',')
      .map((directive) => directive.trim()),
  );

  const insecure = [];
  if (url.startsWith('https:')) {
    for (const [tag, elements] of byTag) {
      if (!LOADS_FILE.has(tag) && tag !== 'link') continue;
      for (const { attrs, line } of elements) {
        if (tag === 'link' && !lower(attrs.rel).split(/\s+/).some((rel) => LOADING_RELS.includes(rel))) continue;
        const value = tag === 'link' ? attrs.href : attrs.src;
        const target = value ? resolve(value, base) : null;
        if (target?.protocol === 'http:') insecure.push({ url: target.href, line });
      }
    }
  }

  const root = all('html')[0]?.attrs ?? {};
  return {
    url,
    file,
    status,
    redirect: metas.some((m) => m.equiv === 'refresh' && /^\d*\s*[;,]?\s*url\s*=/i.test(m.content)),
    noindex: robots.has('noindex') || robots.has('none'),
    lang: clean(root.lang ?? root['xml:lang']),
    // An SVG <title> is a label for the drawing, not the page title.
    titles: all('title')
      .filter(({ node }) => !hasAncestor(node, (parent) => parent.tagName === 'svg'))
      .map(({ node, line }) => ({ text: clean(textOf(node)), line })),
    descriptions: meta('description').map((m) => ({ text: m.content, line: m.line })),
    h1: all('h1').map((el) => ({ text: headingText(el), line: el.line })),
    viewport: meta('viewport').length > 0,
    canonicals: links
      .filter((l) => l.rel.includes('canonical'))
      .map((l) => ({ raw: l.href, url: l.href ? (resolve(l.href, base)?.href ?? null) : null, line: l.line })),
    hreflang: links
      .filter((l) => l.rel.includes('alternate') && l.hreflang !== undefined)
      .map((l) => ({
        code: l.hreflang.trim(),
        raw: l.href,
        absolute: /^https?:\/\//i.test(l.href),
        url: l.href ? (resolve(l.href, base)?.href ?? null) : null,
        line: l.line,
      })),
    og: { title: meta('og:title')[0] ?? null, image: meta('og:image')[0] ?? null },
    images: all('img')
      .filter(needsAlt)
      .map(({ attrs, line }) => ({ src: attrs.src ?? attrs['data-src'] ?? '', line })),
    anchors: all('a')
      .map(({ attrs, line }) => ({ raw: (attrs.href ?? '').trim(), line }))
      .filter((a) => a.raw && !a.raw.startsWith('#'))
      .map((a) => ({ ...a, url: resolve(a.raw, base)?.href ?? null }))
      .filter((a) => a.url),
    jsonLd: all('script')
      .filter(({ attrs }) => /^application\/ld\+json\s*(;|$)/.test(lower(attrs.type)))
      .map(({ node, line }) => ({ text: textOf(node), line })),
    insecure,
  };
}
