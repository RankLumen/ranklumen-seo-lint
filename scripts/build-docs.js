// Writes docs/rules.md from the rule definitions. A test fails when it is out of date.
import { writeFileSync } from 'node:fs';
import { RULES } from '../src/rules.js';

export function renderRules() {
  const sections = RULES.map((rule) => `## ${rule.id}\n\n**Default:** ${rule.severity}\n\n${rule.why}\n\n**Fix:** ${rule.fix}\n`);
  return `# Rules\n\nThis file is generated from \`src/rules.js\` by \`npm run docs\`.\n\n${sections.join('\n')}`;
}

if (process.argv[1]?.endsWith('build-docs.js')) {
  writeFileSync(new URL('../docs/rules.md', import.meta.url), renderRules());
}
