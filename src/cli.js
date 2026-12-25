#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { AI_CRAWLERS, checkAiCrawlers, FORMATS, lint, RULES, TITLE_MAX_PX, titlePixelWidth, UsageError } from './index.js';

const CONFIG_FILE = 'seo-lint.config.json';
const CONFIG_KEYS = new Set(['$schema', 'site', 'rules', 'ignore', 'ignoreLinks', 'failOn', 'sitemap', 'maxPages']);

const HELP = `Usage
  seo-lint <folder>            check a built site, for example ./dist
  seo-lint <url>               check one live page
  seo-lint <url> --sitemap     check every page in the site's sitemap
  seo-lint robots <url>        show which AI crawlers robots.txt allows
  seo-lint title "<text>"      measure a title in pixels
  seo-lint rules               list the rules

Options
  --site <url>         public URL of the site, for a folder or a preview deployment
  --off <ids>          turn rules off, comma separated
  --fail-on <level>    exit 1 on: error (default), warning, notice, never
  --format <name>      pretty (default), json, markdown, github
  --all                list every finding instead of five per rule
  --sitemap            URL only: read the pages from the sitemap
  --max-pages <n>      page limit with --sitemap (default 100)
  --ignore-robots      check pages that robots.txt disallows
  --config <file>      default: ${CONFIG_FILE}
  --version, --help

Exit codes: 0 passed, 1 findings at or above --fail-on, 2 could not run`;

const OPTIONS = {
  site: { type: 'string' },
  off: { type: 'string' },
  'fail-on': { type: 'string' },
  format: { type: 'string', default: 'pretty' },
  all: { type: 'boolean' },
  sitemap: { type: 'boolean' },
  'max-pages': { type: 'string' },
  'ignore-robots': { type: 'boolean' },
  config: { type: 'string' },
  version: { type: 'boolean', short: 'v' },
  help: { type: 'boolean', short: 'h' },
};

function readConfig(file) {
  if (!file && !existsSync(CONFIG_FILE)) return {};
  const name = file ?? CONFIG_FILE;
  let config;
  try {
    config = JSON.parse(readFileSync(name, 'utf8'));
  } catch (error) {
    throw new UsageError(`Cannot read ${name}: ${error.message}`);
  }
  const unknown = Object.keys(config).filter((key) => !CONFIG_KEYS.has(key));
  if (unknown.length) throw new UsageError(`${name}: unknown setting ${unknown.join(', ')}`);
  return config;
}

async function robotsCommand(target, json) {
  if (!target) throw new UsageError('Pass a URL: seo-lint robots https://example.com');
  const url = new URL(/^https?:\/\//i.test(target) ? target : `https://${target}`);
  let response;
  try {
    response = await fetch(`${url.origin}/robots.txt`, { signal: AbortSignal.timeout(20000) });
  } catch (error) {
    throw new UsageError(`Cannot load ${url.origin}/robots.txt: ${error.cause?.code ?? error.message}`);
  }
  // 404 and 410 mean there is no file, so everything is allowed. Any other
  // failure says nothing about the rules.
  if (!response.ok && ![404, 410].includes(response.status)) {
    throw new UsageError(`${url.origin}/robots.txt returned HTTP ${response.status}, so its rules are unknown.`);
  }
  const results = checkAiCrawlers(response.ok ? await response.text() : '', url.pathname + url.search);
  if (json) return JSON.stringify(results, null, 2);
  const width = Math.max(...AI_CRAWLERS.map((bot) => bot.token.length));
  const row = (bot) => `  ${bot.allowed ? 'allowed' : 'BLOCKED'}  ${bot.token.padEnd(width)}  ${bot.owner}${bot.allowed ? '' : `  (${bot.rule})`}`;
  const section = (title, purpose) => [title, ...results.filter((bot) => bot.purpose === purpose).map(row), ''];
  return [
    response.ok ? '' : 'No robots.txt, so every crawler is allowed.\n',
    ...section('AI search index', 'search'),
    ...section('Pages opened for a user', 'user'),
    ...section('Model training', 'training'),
    'This is what robots.txt says. A firewall or CDN can still block a crawler.',
  ]
    .join('\n')
    .trimStart();
}

async function main() {
  let args;
  try {
    args = parseArgs({ options: OPTIONS, allowPositionals: true });
  } catch (error) {
    throw new UsageError(error.message);
  }
  const { values, positionals } = args;
  const [target, extra] = positionals;

  if (values.version) {
    console.log(JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version);
    return 0;
  }
  if (values.help || !target) {
    console.log(HELP);
    return values.help ? 0 : 2;
  }
  if (target === 'rules') {
    const width = Math.max(...RULES.map((rule) => rule.id.length));
    console.log(RULES.map((rule) => `${rule.severity.padEnd(8)} ${rule.id.padEnd(width)}  ${rule.fix.replace(/`/g, '')}`).join('\n'));
    return 0;
  }
  if (target === 'title') {
    if (!extra) throw new UsageError('Pass a title: seo-lint title "My page title"');
    const width = titlePixelWidth(extra);
    console.log(`${width} px of about ${TITLE_MAX_PX} px, ${width > TITLE_MAX_PX ? 'too long' : 'fits'} (${[...extra].length} characters)`);
    return width > TITLE_MAX_PX ? 1 : 0;
  }
  if (target === 'robots') {
    console.log(await robotsCommand(extra, values.format === 'json'));
    return 0;
  }
  if (extra) throw new UsageError(`Pass one folder or URL. Unexpected: ${extra}`);

  const format = Object.hasOwn(FORMATS, values.format) ? FORMATS[values.format] : null;
  if (!format) throw new UsageError(`Unknown format: ${values.format}`);
  const config = readConfig(values.config);
  const failOn = values['fail-on'] ?? config.failOn ?? 'error';
  const levels = ['error', 'warning', 'notice'];
  if (failOn !== 'never' && !levels.includes(failOn)) throw new UsageError(`Unknown --fail-on level: ${failOn}`);
  const maxPages = Number(values['max-pages'] ?? config.maxPages ?? 100);
  if (!Number.isInteger(maxPages) || maxPages < 1) throw new UsageError('--max-pages must be a whole number of 1 or more.');
  const off = (values.off ?? '').split(',').map((id) => id.trim()).filter(Boolean);

  const result = await lint(target, {
    site: values.site ?? config.site,
    rules: { ...config.rules, ...Object.fromEntries(off.map((id) => [id, 'off'])) },
    ignore: config.ignore,
    ignoreLinks: config.ignoreLinks,
    sitemap: values.sitemap ?? config.sitemap,
    ignoreRobots: values['ignore-robots'],
    maxPages,
  });
  const color = !process.env.NO_COLOR && (process.stdout.isTTY || Boolean(process.env.FORCE_COLOR));
  console.log(format(result, { color, limit: values.all ? Infinity : 5 }));
  const failing = levels.slice(0, levels.indexOf(failOn) + 1);
  return result.findings.some((finding) => failing.includes(finding.severity)) ? 1 : 0;
}

try {
  // Setting exitCode instead of calling exit() lets a piped stdout drain.
  process.exitCode = await main();
} catch (error) {
  console.error(error instanceof UsageError ? `seo-lint: ${error.message}` : error);
  process.exitCode = 2;
}
