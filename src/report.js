import { appendFileSync } from 'node:fs';
import { styleText } from 'node:util';

const COLORS = { error: 'red', warning: 'yellow', notice: 'blue' };
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
// Page text ends up in terminals: drop control characters, escape codes included.
// eslint-disable-next-line no-control-regex
const safe = (text) => String(text).replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ');
const place = (finding) => safe(finding.file ? finding.file + (finding.line ? `:${finding.line}` : '') : (finding.url ?? ''));

function groupByRule(findings) {
  const groups = new Map();
  for (const finding of findings) groups.set(finding.rule, [...(groups.get(finding.rule) ?? []), finding]);
  return [...groups.values()];
}

function notes(summary) {
  return [
    summary.truncated && `${plural(summary.truncated, 'more page')} in the sitemap not checked. Raise --max-pages to include them.`,
    summary.disallowed && `${plural(summary.disallowed, 'page')} skipped because robots.txt disallows them. Use --ignore-robots on your own site.`,
    summary.skipped && `${plural(summary.skipped, 'file')} skipped: not a full HTML page.`,
    summary.robotsError && `robots.txt could not be read (${safe(summary.robotsError)}), so its rules were not checked.`,
  ].filter(Boolean);
}

const totals = (summary) =>
  `${plural(summary.pages, 'page')} checked: ${plural(summary.errors, 'error')}, ${plural(summary.warnings, 'warning')}, ${plural(summary.notices, 'notice')}`;

export function formatPretty({ findings, summary }, { color = false, limit = 5 } = {}) {
  const paint = (style, text) => (color ? styleText(style, text, { validateStream: false }) : text);
  const lines = [];
  for (const group of groupByRule(findings)) {
    const [{ rule, severity }] = group;
    lines.push(`${paint(COLORS[severity], severity)}  ${paint('bold', rule)}${group.length > 1 ? `  (${group.length})` : ''}`);
    for (const finding of group.slice(0, limit)) {
      lines.push(`  ${paint('dim', place(finding))}`, `    ${safe(finding.message)}`);
      const related = finding.related ?? [];
      for (const other of related.slice(0, limit)) lines.push(`    ${paint('dim', `also: ${safe(other)}`)}`);
      if (related.length > limit) lines.push(`    ${paint('dim', `and ${related.length - limit} more`)}`);
    }
    if (group.length > limit) lines.push(`  ${paint('dim', `and ${group.length - limit} more. Use --all to list them.`)}`);
    lines.push('');
  }
  lines.push(...notes(summary), totals(summary));
  return lines.join('\n');
}

const cell = (text) => safe(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/([|`*_[\]\\])/g, '\\$1');

export function formatMarkdown({ findings, summary }, { limit = 5 } = {}) {
  const lines = ['## SEO lint', '', totals(summary), ''];
  if (findings.length > 0) {
    lines.push('| Severity | Rule | Where | Problem |', '| --- | --- | --- | --- |');
    for (const group of groupByRule(findings)) {
      for (const f of group.slice(0, limit)) lines.push(`| ${f.severity} | \`${f.rule}\` | ${cell(place(f))} | ${cell(f.message)} |`);
      if (group.length > limit) lines.push(`| ${group[0].severity} | \`${group[0].rule}\` | | and ${group.length - limit} more |`);
    }
    lines.push('');
  }
  lines.push(...notes(summary));
  return `${lines.join('\n').trimEnd()}\n`;
}

const escapeData = (text) => String(text).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
const escapeProperty = (text) => escapeData(text).replace(/:/g, '%3A').replace(/,/g, '%2C');

/** Workflow annotations, plus a job summary when GitHub provides the file. */
export function formatGithub(result, options) {
  const perSeverity = {};
  const annotations = result.findings
    // GitHub shows ten annotations per type and step.
    .filter((f) => (perSeverity[f.severity] = (perSeverity[f.severity] ?? 0) + 1) <= 10)
    .map((f) => {
      const props = [f.file && `file=${escapeProperty(f.file)}`, f.file && f.line && `line=${f.line}`, `title=${escapeProperty(f.rule)}`];
      const text = f.file ? f.message : `${f.message} (${f.url})`;
      return `::${f.severity} ${props.filter(Boolean).join(',')}::${escapeData(safe(text))}`;
    });
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, formatMarkdown(result, options));
  return [...annotations, formatPretty(result, options)].join('\n');
}

export const FORMATS = {
  pretty: formatPretty,
  json: (result) => JSON.stringify(result, null, 2),
  markdown: formatMarkdown,
  github: formatGithub,
};
