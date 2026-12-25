/**
 * robots.txt parsing and matching per RFC 9309.
 *
 * - A group is one or more consecutive `User-agent` lines followed by rules.
 *   Blank lines, comments and unknown keys (Crawl-delay, Host) never end it.
 * - Every group naming the crawler is merged. The `*` groups apply only when
 *   no group names it.
 * - The longest matching pattern wins, and Allow wins a tie.
 * - Matching is linear in the pattern and path, with no regular expressions,
 *   so a hostile pattern such as `/*a*a*a*a*b` cannot stall the process.
 */

const MAX_BYTES = 500 * 1024; // RFC 9309, section 2.5

// Common misspellings that large search engines also accept.
const KEYS = {
  'user-agent': 'user-agent',
  useragent: 'user-agent',
  'user agent': 'user-agent',
  allow: 'allow',
  disallow: 'disallow',
  dissallow: 'disallow',
  dissalow: 'disallow',
  disalow: 'disallow',
  diasllow: 'disallow',
  disallaw: 'disallow',
  sitemap: 'sitemap',
  'site-map': 'sitemap',
};

const UNRESERVED = /[A-Za-z0-9\-._~]/;

/** Put patterns and paths into the same percent-encoded form. */
export function normalizeEncoding(value) {
  const input = String(value ?? '');
  let out = '';
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (ch === '%' && /^[0-9A-Fa-f]{2}$/.test(input.slice(i + 1, i + 3))) {
      const hex = input.slice(i + 1, i + 3).toUpperCase();
      const decoded = String.fromCharCode(parseInt(hex, 16));
      out += UNRESERVED.test(decoded) ? decoded : `%${hex}`;
      i += 2;
      continue;
    }
    const code = ch.charCodeAt(0);
    if (code <= 0x20 || code >= 0x7f) {
      const char = String.fromCodePoint(input.codePointAt(i));
      for (const byte of Buffer.from(char, 'utf8')) {
        out += `%${byte.toString(16).toUpperCase().padStart(2, '0')}`;
      }
      i += char.length - 1;
      continue;
    }
    out += ch;
  }
  return out;
}

function compileRule(type, rawPath) {
  let path = normalizeEncoding(rawPath).replace(/\*+/g, '*');
  if (!path.startsWith('/') && !path.startsWith('*')) path = `/${path}`;
  const anchored = path.endsWith('$');
  return { type, path, anchored, parts: (anchored ? path.slice(0, -1) : path).split('*') };
}

function matches({ parts, anchored }, target) {
  if (!target.startsWith(parts[0])) return false;
  let pos = parts[0].length;
  if (parts.length === 1) return !anchored || pos === target.length;
  const last = parts.length - 1;
  for (let i = 1; i < parts.length; i++) {
    if (i === last && anchored) {
      return target.length - parts[i].length >= pos && target.endsWith(parts[i]);
    }
    const at = target.indexOf(parts[i], pos);
    if (at === -1) return false;
    pos = at + parts[i].length;
  }
  return true;
}

const productToken = (value) => (String(value ?? '').trim().split(/[\s/]/)[0] || '').toLowerCase();

/**
 * @param {string} text robots.txt content
 * @returns {{ groups: Array<{ agents: string[], rules: object[] }>, sitemaps: string[] }}
 */
export function parseRobots(text) {
  let body = typeof text === 'string' ? text : '';
  if (body.charCodeAt(0) === 0xfeff) body = body.slice(1);
  if (Buffer.byteLength(body, 'utf8') > MAX_BYTES) {
    body = Buffer.from(body, 'utf8').subarray(0, MAX_BYTES).toString('utf8');
  }

  const groups = [];
  const sitemaps = new Set();
  let current = null;
  let lastWasAgent = false;

  for (const rawLine of body.split(/\r\n|\r|\n/)) {
    const line = rawLine.split('#', 1)[0].trim();
    const colon = line.indexOf(':');
    if (colon <= 0) continue;
    const key = KEYS[line.slice(0, colon).trim().toLowerCase()];
    const value = line.slice(colon + 1).trim();
    if (!key) continue;

    if (key === 'sitemap') {
      if (value) sitemaps.add(value);
    } else if (key === 'user-agent') {
      if (!current || !lastWasAgent) {
        current = { agents: [], rules: [] };
        groups.push(current);
      }
      const agent = productToken(value);
      if (agent) current.agents.push(agent);
      lastWasAgent = true;
    } else {
      lastWasAgent = false;
      // An empty value ("Disallow:") and a rule outside any group do nothing.
      if (current && value) current.rules.push(compileRule(key, value));
    }
  }
  return { groups, sitemaps: [...sitemaps] };
}

function pathOf(urlOrPath) {
  let target = String(urlOrPath ?? '');
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(target)) {
    const url = new URL(target);
    target = url.pathname + url.search;
  }
  return normalizeEncoding(target.startsWith('/') ? target : `/${target}`);
}

/**
 * Decide whether a crawler may fetch a URL.
 *
 * @param {string|ReturnType<typeof parseRobots>} robots robots.txt text, or the result of parseRobots
 * @param {string} userAgent product token, for example "Googlebot"
 * @param {string} urlOrPath
 * @returns {{ allowed: boolean, rule: string|null, group: 'specific'|'wildcard'|'none' }}
 */
export function checkRobots(robots, userAgent, urlOrPath = '/') {
  const { groups } = typeof robots === 'string' ? parseRobots(robots) : robots;
  const token = productToken(userAgent);
  let group = 'specific';
  let selected = groups.filter((g) => g.agents.includes(token));
  if (selected.length === 0) {
    group = 'wildcard';
    selected = groups.filter((g) => g.agents.includes('*'));
  }
  if (selected.length === 0) group = 'none';

  const target = pathOf(urlOrPath);
  if (target === '/robots.txt') return { allowed: true, rule: null, group };

  let best = null;
  for (const rule of selected.flatMap((g) => g.rules)) {
    if (!matches(rule, target)) continue;
    const longer = !best || rule.path.length > best.path.length;
    const tie = best && rule.path.length === best.path.length && rule.type === 'allow';
    if (longer || tie) best = rule;
  }
  return {
    allowed: !best || best.type === 'allow',
    rule: best ? `${best.type === 'allow' ? 'Allow' : 'Disallow'}: ${best.path}` : null,
    group,
  };
}

/**
 * Crawlers used by AI products, by what blocking them costs:
 * - search:   builds the index an AI search product answers from
 * - user:     fetches a page live when a person asks the assistant about it
 * - training: collects content for model training
 *
 * Google AI Overviews and AI Mode use Googlebot, not Google-Extended.
 */
export const AI_CRAWLERS = Object.freeze([
  { token: 'OAI-SearchBot', owner: 'OpenAI', purpose: 'search' },
  { token: 'Claude-SearchBot', owner: 'Anthropic', purpose: 'search' },
  { token: 'PerplexityBot', owner: 'Perplexity', purpose: 'search' },
  { token: 'ChatGPT-User', owner: 'OpenAI', purpose: 'user' },
  { token: 'Claude-User', owner: 'Anthropic', purpose: 'user' },
  { token: 'Perplexity-User', owner: 'Perplexity', purpose: 'user' },
  { token: 'GPTBot', owner: 'OpenAI', purpose: 'training' },
  { token: 'ClaudeBot', owner: 'Anthropic', purpose: 'training' },
  { token: 'Google-Extended', owner: 'Google', purpose: 'training' },
  { token: 'Applebot-Extended', owner: 'Apple', purpose: 'training' },
  { token: 'meta-externalagent', owner: 'Meta', purpose: 'training' },
  { token: 'CCBot', owner: 'Common Crawl', purpose: 'training' },
  { token: 'Bytespider', owner: 'ByteDance', purpose: 'training' },
]);

/** What robots.txt says to every AI crawler about one URL. */
export function checkAiCrawlers(robots, urlOrPath = '/') {
  const parsed = typeof robots === 'string' ? parseRobots(robots) : robots;
  return AI_CRAWLERS.map((bot) => ({ ...bot, ...checkRobots(parsed, bot.token, urlOrPath) }));
}
