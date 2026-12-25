import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { lint, RULES } from '../src/index.js';

const SITE = 'https://example.com';
const root = mkdtempSync(path.join(tmpdir(), 'seo-lint-'));
after(() => rmSync(root, { recursive: true, force: true }));

let folders = 0;
function folder(files) {
  const dir = path.join(root, String(folders++));
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    writeFileSync(path.join(dir, name), content);
  }
  return dir;
}

/** A page with nothing to report. `head` and `body` add to it; other keys replace parts. */
function html(url, { title = `A clear title for the page at ${url}`, canonical = SITE + url, head = '', body = '', robots = '' } = {}) {
  return `<!doctype html>
<html lang="en">
<head>
<meta name="viewport" content="width=device-width">
${title === null ? '' : `<title>${title}</title>`}
<meta name="description" content="A description of the page at ${url} that is long enough to be useful in a search result.">
${canonical === null ? '' : `<link rel="canonical" href="${canonical}">`}
<meta property="og:title" content="t"><meta property="og:image" content="${SITE}/og.png">
${robots && `<meta name="robots" content="${robots}">`}
${head}
</head>
<body><h1>Heading</h1>${body}</body>
</html>`;
}

const run = async (files, options) => (await lint(folder(files), { site: SITE, ...options })).findings;
const ids = (findings) => [...new Set(findings.map((f) => f.rule))].sort();
const alternate = (code, href) => `<link rel="alternate" hreflang="${code}" href="${href}">`;

test('a clean site has no findings', async () => {
  const pair = alternate('en', `${SITE}/`) + alternate('de', `${SITE}/de/`);
  const findings = await run({
    'index.html': html('/', {
      title: 'Acme',
      head: pair,
      body: `<a href="about">1</a><a href="/about.html">2</a><a href="/about/">3</a><a href="https://www.example.com/de">4</a>
        <a href="/file%20a.pdf">5</a><a href="mailto:a@b.c">6</a><a href="#top">7</a><a href="https://other.test/x">8</a>
        <a href="/old/thing">9</a><a href="/about?ref=1#x">10</a>
        <img src="a.png" alt=""><img src="b.gif" width="1" height="1">
        <svg><title>Icon</title></svg>`,
    }),
    'about.html': html('/about'),
    'de/index.html': html('/de/', { head: pair }),
    // The pages below are ones that a stricter reading would report.
    '404.html': '<!doctype html><html lang="en"><head><meta name="viewport" content="x"></head><body>Not found</body></html>',
    'moved.html': `<!doctype html><html><head><meta http-equiv="refresh" content="0; url=/about"></head></html>`,
    'thanks.html': html('/thanks', { robots: 'noindex', title: 'Thanks', canonical: null }),
    'google123.html': 'google-site-verification: google123.html',
    'file a.pdf': '',
    'og.png': '',
    _redirects: '# moved\n/old/:slug /about 301\n',
    'robots.txt': 'User-agent: *\nDisallow: /admin\nUser-agent: GPTBot\nDisallow: /',
    'sitemap.xml': `<urlset><url><loc>${SITE}/</loc></url><url><loc>${SITE}/about</loc></url></urlset>`,
  });
  assert.deepEqual(findings, []);
});

test('page rules', async () => {
  const cases = [
    ['title-missing', { title: null }],
    ['title-missing', { title: ' ' }],
    ['title-multiple', { head: '<title>Another one</title>' }],
    ['title-too-long', { title: 'WIDE CAPITAL LETTERS TAKE MUCH MORE ROOM THAN NARROW ONES' }],
    ['title-too-short', { title: 'Products' }],
    ['canonical-missing', { canonical: null }],
    ['canonical-invalid', { canonical: 'http://' }],
    ['canonical-invalid', { canonical: '' }],
    ['canonical-multiple', { head: `<link rel="canonical" href="${SITE}/other">` }],
    ['canonical-other-domain', { canonical: 'https://other.test/p' }],
    ['canonical-target', { canonical: `${SITE}/gone` }],
    ['hreflang-invalid', { head: alternate('en-UK', `${SITE}/p`) }],
    ['hreflang-invalid', { head: alternate('en', '/p') }],
    ['hreflang-no-self', { head: alternate('de', 'https://example.de/p') }],
    ['jsonld-invalid', { head: '<script type="application/ld+json">{"a":1,}</script>' }],
    ['jsonld-required', { head: '<script type="application/ld+json">{"@type":"Hotel","name":"x"}</script>' }],
    ['jsonld-recommended', { head: '<script type="application/ld+json">{"@type":"Article","headline":"x"}</script>' }],
    ['h1-multiple', { body: '<h1>Two</h1>' }],
    ['image-alt', { body: '<img src="x.png">' }],
    ['link-broken', { body: '<a href="/gone">x</a>' }],
    ['link-broken', { body: '<a href="/P">wrong case</a>' }],
    ['mixed-content', { body: '<script src="http://cdn.test/a.js"></script>' }],
  ];
  await Promise.all(
    cases.map(async ([rule, page]) => {
      const findings = await run({ 'p.html': html('/p', page), 'other.html': html('/other') });
      assert.deepEqual(ids(findings), [rule], `${rule} ${JSON.stringify(page)}`);
    }),
  );
});

test('missing elements', async () => {
  const findings = await run({ 'p.html': '<html><head><title>A page with nothing else on it</title></head><body></body></html>' });
  assert.deepEqual(ids(findings), ['canonical-missing', 'description-missing', 'h1-missing', 'lang-missing', 'og-missing', 'viewport-missing']);
});

test('remaining page rules', async () => {
  const page = html('/p')
    .replace(/<meta name="description".*>/, '<meta name="description" content="Short."><meta name="description" content="Two.">')
    .replace(`${SITE}/og.png`, '/og.png');
  assert.deepEqual(ids(await run({ 'p.html': page })), ['description-length', 'description-multiple', 'og-image-relative']);
});

test('findings carry the file and line', async () => {
  const [finding] = await run({ 'p.html': html('/p', { body: '\n<img src="x.png">' }) });
  assert.equal(finding.line, 13);
  assert.match(finding.file, /\/p\.html$/);
  assert.equal(finding.url, `${SITE}/p.html`);
});

test('duplicates ignore language versions, copies with a canonical and noindex pages', async () => {
  const title = 'The same title on every page';
  const pair = alternate('en-US', `${SITE}/a`) + alternate('en-GB', `${SITE}/b`);
  const files = {
    'a.html': html('/a', { title, head: pair }),
    'b.html': html('/b', { title, head: pair }),
    'c.html': html('/c', { title, canonical: `${SITE}/a` }),
    'd.html': html('/d', { title, robots: 'noindex' }),
    'blog/index.html': html('/blog/', { title: 'All posts on the Acme blog' }),
    'blog/2/index.html': html('/blog/2/', { title: 'All posts on the Acme blog' }),
    'blog/page/3.html': html('/blog/page/3', { title: 'All posts on the Acme blog' }),
  };
  assert.deepEqual(ids(await run(files)), []);
  const findings = await run({ ...files, 'e.html': html('/e', { title }) });
  assert.deepEqual(ids(findings), ['title-duplicate']);
  assert.equal(findings[0].related.length, 1);
});

test('hreflang must be returned', async () => {
  const pair = alternate('en', `${SITE}/a`) + alternate('de', `${SITE}/b`);
  const findings = await run({ 'a.html': html('/a', { head: pair }), 'b.html': html('/b') });
  assert.deepEqual(ids(findings), ['hreflang-no-return']);
});

test('robots.txt, sitemap and noindex rules', async () => {
  const loc = (p) => `<url><loc>${SITE}${p}</loc></url>`;
  const findings = await run({
    'index.html': html('/', { robots: 'noindex, follow' }),
    'copy.html': html('/copy', { canonical: `${SITE}/a` }),
    'a.html': html('/a'),
    'robots.txt': 'User-agent: *\nDisallow: /',
    'sitemap.xml': `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${loc('/')}${loc('/gone')}${loc('/copy')}</urlset>`,
  });
  assert.deepEqual(ids(findings), [
    'noindex-home',
    'robots-blocks-ai-search',
    'robots-blocks-site',
    'sitemap-blocked',
    'sitemap-broken',
    'sitemap-not-indexable',
  ]);
});

test('config: severity, off, ignore and ignoreLinks', async () => {
  const files = { 'p.html': html('/p', { body: '<img src="x.png"><a href="/api/go">x</a>' }), 'drafts/x.html': '<html></html>' };
  const findings = await run(files, { rules: { 'image-alt': 'notice' }, ignore: ['/drafts/*'], ignoreLinks: ['/api/*'] });
  assert.deepEqual(findings.map((f) => [f.rule, f.severity]), [['image-alt', 'notice']]);
  await assert.rejects(run(files, { rules: { nope: 'off' } }), /Unknown rule: nope/);
  await assert.rejects(run(files, { rules: { 'image-alt': 'warn' } }), /use "off"/);
});

test('the site is inferred from canonicals, and a base path is respected', async () => {
  const dir = folder({
    'index.html': html('/', { canonical: `${SITE}/`, body: '<a href="/gone">x</a>' }),
    'a.html': html('/a', { canonical: 'https://other.test/' }),
    'b.html': html('/b'),
  });
  const result = await lint(dir);
  assert.equal(result.summary.site, `${SITE}/`);
  assert.deepEqual(ids(result.findings), ['canonical-other-domain', 'link-broken']);

  const project = await run(
    { 'index.html': html('/docs/', { body: '<a href="/">main site</a><a href="/docs/a">ok</a><a href="/docs/gone">x</a>' }), 'a.html': html('/docs/a') },
    { site: `${SITE}/docs` },
  );
  assert.deepEqual(project.map((f) => f.message), ['The link leads to a page that does not exist: "/docs/gone"']);
});

test('live mode: sitemap, HTTP errors, headers, redirects and a preview origin', async () => {
  const pages = {
    '/': html('/', { title: 'Acme' }),
    '/a': html('/a'),
    '/hidden': html('/hidden'),
    '/new': html('/new'),
    '/private': html('/private'),
  };
  const server = http.createServer((req, res) => {
    if (req.url === '/robots.txt') return res.end(`User-agent: ranklumen-seo-lint\nDisallow: /private\nSitemap: ${SITE}/map.xml`);
    if (req.url === '/map.xml') return res.end(`<sitemapindex><sitemap><loc>${SITE}/pages.xml</loc></sitemap></sitemapindex>`);
    if (req.url === '/pages.xml') {
      const urls = ['/', '/a', '/hidden', '/old', '/gone', '/private'].map((p) => `<url><loc>${SITE}${p}</loc></url>`);
      return res.end(`<urlset>${urls.join('')}</urlset>`);
    }
    if (req.url === '/old') return res.writeHead(301, { location: '/new' }).end();
    if (!pages[req.url]) return res.writeHead(404, { 'content-type': 'text/html' }).end('no');
    const headers = { 'content-type': 'text/html' };
    if (req.url === '/hidden') headers['x-robots-tag'] = 'otherbot: nofollow, noindex';
    return res.writeHead(200, headers).end(pages[req.url]);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  try {
    // --site names the production origin, so header noindex (a preview habit) is ignored.
    const preview = await lint(origin, { site: SITE, sitemap: true });
    assert.equal(preview.summary.disallowed, 1);
    assert.deepEqual(preview.findings.map((f) => [f.rule, new URL(f.url).pathname]), [
      ['page-error', '/gone'],
      ['sitemap-broken', '/gone'],
      ['sitemap-not-indexable', '/old'],
    ]);

    const single = await lint(`${origin}/gone`);
    assert.deepEqual(ids(single.findings), ['page-error']);

    const live = await lint(`${origin}/hidden`, { rules: { 'canonical-other-domain': 'off' } });
    assert.deepEqual(live.findings, [], 'a noindex page skips the content rules');

    const limited = await lint(origin, { site: SITE, sitemap: true, maxPages: 2 });
    assert.equal(limited.summary.pages, 2);
    assert.equal(limited.summary.truncated, 3);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

const cli = (args, env = {}) =>
  new Promise((resolve) => {
    const file = fileURLToPath(new URL('../src/cli.js', import.meta.url));
    execFile(process.execPath, [file, ...args], { cwd: root, env: { ...process.env, GITHUB_STEP_SUMMARY: '', ...env } }, (error, stdout, stderr) =>
      resolve({ code: error?.code ?? 0, stdout, stderr }),
    );
  });

test('CLI exit codes and formats', async () => {
  const dir = folder({ 'p.html': html('/p', { body: '<img src="a%0A\u001b[31m,b.png">' }) });
  const args = [dir, '--site', SITE];
  const [ok, warned, off, json, github, markdown, badDir, badFlag, badRule] = await Promise.all([
    cli(args),
    cli([...args, '--fail-on', 'warning']),
    cli([...args, '--fail-on', 'warning', '--off', 'image-alt']),
    cli([...args, '--format', 'json']),
    cli([...args, '--format', 'github']),
    cli([...args, '--format', 'markdown']),
    cli(['./missing']),
    cli([dir, '--nope']),
    cli([dir, '--off', 'nope']),
  ]);
  assert.deepEqual([ok, warned, off, badDir, badFlag, badRule].map((r) => r.code), [0, 1, 0, 2, 2, 2]);
  assert.ok(!ok.stdout.includes('\u001b'), 'escape codes from the page must not reach the terminal');
  assert.equal(JSON.parse(json.stdout).summary.warnings, 1);
  assert.match(github.stdout, /^::warning file=.*p\.html,line=\d+,title=image-alt::The image has no alt attribute/);
  assert.match(github.stdout, /a%250A/, 'percent signs must be escaped in workflow commands');
  assert.match(markdown.stdout, /\| warning \| `image-alt` \|/);
  assert.match(badDir.stderr, /^seo-lint: Folder not found/);
});

test('rule ids are unique', () => {
  assert.equal(new Set(RULES.map((rule) => rule.id)).size, RULES.length);
});
