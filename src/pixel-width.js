/**
 * How wide a title renders in desktop search results.
 *
 * Results cut titles by width, not by character count: 65 narrow letters can
 * fit where 45 capitals do not. Titles render in Arial at 20 px and are cut at
 * about 600 px, so the limit here leaves room for the ellipsis.
 */

// Arial advance widths (1/1000 em) for code points 32 to 126.
const ASCII = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, // space .. /
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, // 0 .. ?
  1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, // @ .. O
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, // P .. _
  333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, // ` .. o
  556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584, // p .. ~
];
const EXTRA = {
  '–': 556, '—': 1000, '’': 222, '‘': 222, '“': 333, '”': 333, '…': 1000, '·': 278, '•': 350, '«': 556, '»': 556,
};
const FONT_PX = 20;
const FALLBACK = 556;

export const TITLE_MAX_PX = 580;

function widthOf(char) {
  const code = char.codePointAt(0);
  if (code >= 32 && code <= 126) return ASCII[code - 32];
  if (EXTRA[char]) return EXTRA[char];
  const fullWidth =
    (code >= 0x2e80 && code <= 0x9fff) || (code >= 0xac00 && code <= 0xd7af) || (code >= 0xff00 && code <= 0xffef);
  if (fullWidth) return 1000;
  // Accented Latin letters are as wide as their base letter.
  const base = char.normalize('NFD').codePointAt(0);
  return base >= 32 && base <= 126 ? ASCII[base - 32] : FALLBACK;
}

/** @returns {number} estimated width in pixels */
export function titlePixelWidth(text) {
  let units = 0;
  for (const char of String(text ?? '').replace(/\s+/g, ' ').trim()) units += widthOf(char);
  return Math.round((units * FONT_PX) / 1000);
}
