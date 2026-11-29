/**
 * signedNumbers.js
 * ----------------
 * Splits model-written text so explicitly signed numbers (+3.96%, -0.22%, -2033.74)
 * can be coloured like the Breadth tab (emerald up, red down). Only explicit signs
 * count: unsigned levels, ranges (0.5-1%), dates and hyphenated words (50-day) are left alone.
 *
 * Pure and import-free so backend/test/signedNumbers.test.js can cover it with `node --test`.
 */

// A sign (+, -, or U+2212) not glued to a preceding word/number, then the number.
const SIGNED_NUMBER = /(?<![\w.])([+\-−]\d[\d,]*(?:\.\d+)?%?)/g

/** → [{ text, sign: '+' | '-' | null }]; joining every `text` gives back the input. */
export function splitSigned(text) {
  if (typeof text !== 'string' || text === '') return []
  // split() with one capture group alternates plain, match, plain, … so odd indices are the numbers.
  return text.split(SIGNED_NUMBER)
    .map((part, i) => ({ text: part, sign: i % 2 === 1 ? (part[0] === '+' ? '+' : '-') : null }))
    .filter((p) => p.text !== '')
}
