/**
 * hreflang value validation.
 *
 * Search engines accept `x-default`, or an ISO 639-1 language with an optional
 * ISO 15924 script and an optional ISO 3166-1 alpha-2 region: `en`, `en-GB`,
 * `zh-Hant`, `zh-Hant-TW`. Codes are checked against the runtime's own ICU
 * data, so there is no table in this package to go out of date.
 */

const SHAPE = /^([a-z]{2,3})(?:-([a-z]{4}))?(?:-([a-z]{2}|\d{3}))?$/i;
// Codes ICU knows that are not countries.
const NOT_COUNTRIES = new Set(['EU', 'EZ', 'UN', 'ZZ', 'QO', 'AA', 'XA', 'XB']);

const languages = new Intl.DisplayNames(['en'], { type: 'language', fallback: 'none' });
const regions = new Intl.DisplayNames(['en'], { type: 'region', fallback: 'none' });

const REASONS = {
  empty: 'the value is empty',
  underscore: 'it uses an underscore',
  malformed: 'it is not a language-region code',
  invalid_language: 'the language is not a two-letter ISO 639-1 code',
  invalid_region: 'the region is not a two-letter ISO 3166-1 country code',
  deprecated_code: 'the code is outdated or not the official one',
};

const fail = (reason, suggestion = null) => ({
  valid: false,
  reason,
  message: REASONS[reason],
  suggestion,
});

/**
 * @param {string} value the hreflang attribute
 * @returns {{ valid: boolean, reason: string|null, message: string|null, suggestion: string|null }}
 */
export function validateHreflang(value) {
  const raw = String(value ?? '').trim();
  const ok = { valid: true, reason: null, message: null, suggestion: null };
  if (!raw) return fail('empty');
  if (raw.toLowerCase() === 'x-default') return ok;
  if (raw.includes('_')) {
    const fixed = raw.replace(/_/g, '-');
    const retry = validateHreflang(fixed);
    return fail('underscore', retry.valid ? fixed : retry.suggestion);
  }

  const match = SHAPE.exec(raw);
  if (!match) return fail('malformed');
  const [, language, , region] = match;
  if (language.length !== 2) return fail('invalid_language');
  if (region && region.length !== 2) return fail('invalid_region');

  let canonical;
  try {
    [canonical] = Intl.getCanonicalLocales(raw);
  } catch {
    return fail('malformed');
  }
  const parts = canonical.split('-');
  // Intl maps retired codes to current ones: iw -> he, en-UK -> en-GB.
  if (parts[0].toLowerCase() !== language.toLowerCase()) return fail('deprecated_code', canonical);
  if (!languages.of(language.toLowerCase())) return fail('invalid_language');
  if (region) {
    const upper = region.toUpperCase();
    const current = parts.slice(1).find((part) => /^[A-Z]{2}$/.test(part));
    if (current && current !== upper) return fail('deprecated_code', canonical);
    if (NOT_COUNTRIES.has(upper) || !regions.of(upper)) return fail('invalid_region');
  }
  return ok;
}
