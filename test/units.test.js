import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { checkAiCrawlers, checkRobots, titlePixelWidth, validateHreflang, validateJsonLd } from '../src/index.js';
import { extractPage } from '../src/index.js';
import { parseSitemap } from '../src/sources.js';
import { renderRules } from '../scripts/build-docs.js';

const allowed = (body, path, agent = 'examplebot') => checkRobots(body, agent, path).allowed;

test('robots.txt matching follows RFC 9309', () => {
  const cases = [
    ['longer Allow beats Disallow: /', 'User-agent: *\nDisallow: /\nAllow: /blog/', '/blog/post', true],
    ['Disallow: / blocks other paths', 'User-agent: *\nDisallow: /\nAllow: /blog/', '/about', false],
    ['Allow wins a tie', 'User-agent: *\nAllow: /folder\nDisallow: /folder', '/folder/page', true],
    ['longer wildcard wins', 'User-agent: *\nAllow: /page\nDisallow: /*.htm', '/page.htm', false],
    ['/$ is the home page only', 'User-agent: *\nAllow: /$\nDisallow: /', '/', true],
    ['/$ does not cover others', 'User-agent: *\nAllow: /$\nDisallow: /', '/page', false],
    ['*.pdf$ blocks a pdf', 'User-agent: *\nDisallow: /*.pdf$', '/docs/a.pdf', false],
    ['*.pdf$ backtracks to the last match', 'User-agent: *\nDisallow: /*.pdf$', '/a.pdf/b.pdf', false],
    ['*.pdf$ ignores pdf?query', 'User-agent: *\nDisallow: /*.pdf$', '/docs/a.pdf?x=1', true],
    ['/*? blocks query URLs', 'User-agent: *\nDisallow: /*?', '/shop?color=red', false],
    ['wildcard in the middle', 'User-agent: *\nDisallow: /private*/data', '/private-area/data/x', false],
    ['prefix, not substring', 'User-agent: *\nDisallow: /admin', '/en/admin', true],
    ['an anchored tail may not overlap', 'User-agent: *\nDisallow: /ab*bc$', '/abc', true],
    ['empty Disallow allows', 'User-agent: *\nDisallow:', '/anything', true],
    ['no matching group allows', 'User-agent: otherbot\nDisallow: /', '/x', true],
    ['/robots.txt is always allowed', 'User-agent: *\nDisallow: /', '/robots.txt', true],
    ['blank lines and comments keep the group open', 'User-agent: *\n\n# note\nDisallow: /x', '/x/y', false],
    ['unknown keys keep the group open', 'User-agent: *\nCrawl-delay: 5\nDisallow: /x', '/x', false],
    ['rules before any group are ignored', 'Disallow: /\nUser-agent: *\nDisallow: /x', '/page', true],
    ['BOM and CRLF', '\uFEFFUser-agent: * # all\r\nDisallow: /secret # keep out\r\n', '/secret/1', false],
    ['percent-encoding, both sides', 'User-agent: *\nDisallow: /caf%C3%A9', 'https://x.test/café', false],
    ['agent version and case are ignored', 'User-agent: *\nDisallow: /\nUser-agent: ExampleBot/2.0\nDisallow:', '/x', true],
  ];
  for (const [name, body, path, expected] of cases) assert.equal(allowed(body, path), expected, name);
});

test('consecutive user-agent lines share a group, and groups for one agent merge', () => {
  const body = 'User-agent: a\nUser-agent: b\nDisallow: /1\nUser-agent: c\nDisallow: /3\nUser-agent: a\nDisallow: /2';
  assert.deepEqual(['/1', '/2', '/3'].map((p) => allowed(body, p, 'a')), [false, false, true]);
  assert.deepEqual(['/1', '/2', '/3'].map((p) => allowed(body, p, 'b')), [false, true, true]);
});

test('a hostile wildcard pattern stays fast', () => {
  const body = `User-agent: *\nDisallow: /${'*a'.repeat(2000)}*b`;
  const start = performance.now();
  assert.equal(allowed(body, `/${'a'.repeat(20000)}`), true);
  assert.ok(performance.now() - start < 1000);
});

test('AI crawlers are judged by their own group', () => {
  const result = checkAiCrawlers('User-agent: *\nDisallow: /\nUser-agent: OAI-SearchBot\nAllow: /');
  const status = Object.fromEntries(result.map((bot) => [bot.token, bot.allowed]));
  assert.equal(status['OAI-SearchBot'], true);
  assert.equal(status.GPTBot, false);
});

test('hreflang values', () => {
  for (const code of ['en', 'en-GB', 'EN-gb', 'zh-Hant', 'zh-Hant-TW', 'x-default', 'pt-BR', 'he']) {
    assert.equal(validateHreflang(code).valid, true, code);
  }
  const invalid = {
    'en-UK': ['deprecated_code', 'en-GB'],
    en_US: ['underscore', 'en-US'],
    en_UK: ['underscore', 'en-GB'],
    iw: ['deprecated_code', 'he'],
    eng: ['invalid_language', null],
    english: ['malformed', null],
    'en-EU': ['invalid_region', null],
    'es-419': ['invalid_region', null],
    xx: ['invalid_language', null],
    '': ['empty', null],
  };
  for (const [code, [reason, suggestion]] of Object.entries(invalid)) {
    const result = validateHreflang(code);
    assert.deepEqual([result.valid, result.reason, result.suggestion], [false, reason, suggestion], code);
  }
});

test('title width depends on the letters, not the count', () => {
  const narrow = 'illicit little filling tilt '.repeat(2);
  const wide = 'WWW MMM '.repeat(6);
  assert.ok(narrow.length > wide.length);
  assert.ok(titlePixelWidth(narrow) < titlePixelWidth(wide));
  assert.equal(titlePixelWidth('Café'), titlePixelWidth('Cafe'));
  assert.equal(titlePixelWidth('日本'), 40);
});

test('JSON-LD required properties', () => {
  const missing = (data) => validateJsonLd(JSON.stringify(data)).issues.map((i) => [i.type, i.required, i.recommended]);
  assert.deepEqual(missing({ '@type': 'Product', name: 'A' }), [['Product', ['offers, review or aggregateRating'], []]]);
  assert.deepEqual(missing({ '@type': 'Product', name: 'A', offers: { '@type': 'Offer', price: 1 } }), []);
  assert.deepEqual(missing({ '@type': 'https://schema.org/Bakery', name: 'B' }), [['Bakery', ['address'], []]]);
  assert.deepEqual(missing({ '@graph': [{ '@type': 'BlogPosting', headline: 'H', image: 'i', author: 'a' }] }), [
    ['BlogPosting', [], ['datePublished']],
  ]);
  // A review inside a product already has its subject.
  const review = { '@type': 'Review', author: 'x', reviewRating: { ratingValue: 5 } };
  assert.deepEqual(missing({ '@type': 'Product', name: 'A', review }), []);
  assert.deepEqual(missing(review), [['Review', ['itemReviewed'], []]]);
  // A reference to a node defined elsewhere is not an incomplete node.
  assert.deepEqual(missing({ '@type': 'Product', '@id': '#p' }), []);
  assert.match(validateJsonLd('{"a": 1,}').error, /JSON/);
  assert.equal(validateJsonLd('  ').error, null);
  assert.equal(validateJsonLd('null').error, null);
});

test('sitemaps: entities, CDATA, comments and image entries', () => {
  const xml = `<urlset><!-- <url><loc>https://x.test/old</loc></url> -->
    <url><loc>https://x.test/?a=1&amp;b=2</loc><image:image><image:loc>https://x.test/i.png</image:loc></image:image></url>
    <url><loc>\n https://x.test/b \n</loc></url><url><loc><![CDATA[https://x.test/c]]></loc></url></urlset>`;
  assert.deepEqual(parseSitemap(xml), { urls: ['https://x.test/?a=1&b=2', 'https://x.test/b', 'https://x.test/c'], sitemaps: [] });
  assert.deepEqual(parseSitemap('<sitemapindex><sitemap><loc>https://x.test/s.xml</loc></sitemap></sitemapindex>').sitemaps, ['https://x.test/s.xml']);
});

test('X-Robots-Tag applies only to the crawler it names', () => {
  const noindex = (value) => extractPage({ html: '', url: 'https://x.test/', headers: new Headers({ 'x-robots-tag': value }) }).noindex;
  assert.equal(noindex('noindex'), true);
  assert.equal(noindex('nofollow, noindex'), true);
  assert.equal(noindex('googlebot: noindex'), true);
  assert.equal(noindex('otherbot: nofollow, noindex'), false);
  assert.equal(noindex('unavailable_after: 25 Jun 2030, noindex'), true);
});

test('deeply nested HTML does not overflow the stack', () => {
  const page = extractPage({ html: `${'<div>'.repeat(50000)}<h1>Deep</h1>`, url: 'https://x.test/' });
  assert.equal(page.h1[0].text, 'Deep');
});

test('docs/rules.md is up to date', () => {
  const file = readFileSync(new URL('../docs/rules.md', import.meta.url), 'utf8');
  assert.equal(file.replace(/\r\n/g, '\n'), renderRules(), 'run: npm run docs');
});
