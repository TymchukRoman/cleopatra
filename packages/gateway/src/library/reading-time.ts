/**
 * How long something takes to read (D-143).
 *
 * A kept link carries a title and a source and nothing about length, so a
 * list could not say which of them fits the twenty minutes somebody actually
 * has — which is the only filter anybody uses.
 */

/**
 * Words a minute, reading silently.
 *
 * 220 is the ordinary rate for an adult reading prose on a screen. Slower than
 * the figures publishers quote and closer to what actually happens.
 */
const WORDS_PER_MINUTE = 220;

/**
 * **Null when the length is unknown**, rather than a guess. A made-up "5 min
 * read" is the kind of small confident lie that makes everything beside it less
 * believable.
 */
export function readingMinutes(words: number | null): number | null {
  if (words === null || words <= 0) return null;
  // Never zero: "0 min read" on a page with words in it reads as broken.
  return Math.max(1, Math.round(words / WORDS_PER_MINUTE));
}
