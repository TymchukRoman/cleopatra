import { INTERVALS } from './highlights.js';

/**
 * Being asked, rather than being shown (D-112, ledger #276).
 *
 * **Amends the reasoning in `highlights.ts`.** That file argues against a graded
 * scheduler because "it needs the owner to grade a recall they were not
 * attempting" — which is exactly right about a *review*, and is an argument for
 * attempting one rather than against grading. As it stands the Leitner box
 * advances on having been looked at, so a passage the owner has forgotten
 * completely climbs to the sixty-day interval by being scrolled past six times.
 * The passages they know best and the ones they have never retained end up on
 * the same schedule, which is the failure the boxes exist to prevent.
 *
 * ## It only hides something worth guessing at
 *
 * Blanking "the" teaches nothing. Blanking half a short passage leaves a
 * sentence nobody could reconstruct, and a question with no fair answer is one
 * the owner stops attempting — which costs the review queue itself, not just
 * this feature. So when there is nothing good to hide, `cloze` returns null and
 * the passage is simply shown, exactly as it was before.
 *
 * Recall stays **optional**. Keeping and retiring are untouched: the owner who
 * wants a review still has one.
 */

/** Words too ordinary to be worth recalling. */
const DULL = new Set([
  'the', 'and', 'but', 'for', 'not', 'with', 'that', 'this', 'from', 'they',
  'have', 'been', 'were', 'what', 'when', 'which', 'their', 'there', 'would',
  'could', 'should', 'about', 'into', 'than', 'them', 'then', 'some', 'more',
  'over', 'after', 'before', 'because', 'while', 'where',
  // Long and empty. "something" is nine letters and blanking it asks the owner
  // to recall a word that carries none of the passage's meaning.
  'something', 'anything', 'everything', 'nothing', 'someone', 'anyone',
  'however', 'therefore', 'although', 'through', 'without', 'another',
]);

export interface Asked {
  /** The passage with every occurrence of the answer replaced. */
  shown: string;
  /** What was taken out. */
  hidden: string;
}

const BLANK = '_____';

/** Words with their position, punctuation stripped for judging but not for use. */
function words(text: string): { word: string; bare: string; first: boolean }[] {
  const found = text.match(/\S+/g) ?? [];
  return found.map((word, i) => ({
    word,
    bare: word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''),
    first: i === 0,
  }));
}

/**
 * A passage with one thing taken out of it.
 *
 * Ordered by what a person actually forgets: a figure first, then a name, then
 * the longest ordinary word. The first word is never taken — a passage
 * beginning with a blank gives the reader no anchor at all, which makes it a
 * different and much harder puzzle than the one intended.
 */
export function cloze(text: string): Asked | null {
  const all = words(text);
  // Three words with one blanked is not a recall, it is a coin toss.
  if (all.length < 5) return null;

  const usable = all.filter((w) => !w.first && w.bare.length >= 3);

  const number = usable.find((w) => /^\d[\d,.]*$/.test(w.bare));
  const name = usable.find((w) => /^\p{Lu}/u.test(w.bare) && w.bare.length >= 3);
  const longest = usable
    .filter((w) => w.bare.length >= 6 && !DULL.has(w.bare.toLowerCase()))
    .sort((a, b) => b.bare.length - a.bare.length)[0];

  const pick = number ?? name ?? longest;
  if (!pick) return null;

  /**
   * Every occurrence, or the answer is still on the page.
   *
   * Escaped for the regex: a chosen word can contain `.` or `(`, and an
   * unescaped one would either fail to match or match the wrong thing.
   */
  const escaped = pick.bare.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const shown = text.replace(new RegExp(escaped, 'g'), BLANK);

  return { shown, hidden: pick.bare };
}

/**
 * Where a passage goes after the owner has actually tried to remember it.
 *
 * Up when they knew it, **down when they did not** — which is the whole point.
 * Bounded at both ends: below zero is not a box, and past the last interval a
 * passage stops coming back on its own, so overshooting would silently retire
 * something the owner has just told her they still want.
 */
export function afterRecall(box: number, knew: boolean): number {
  const next = knew ? box + 1 : box - 1;
  return Math.max(0, Math.min(INTERVALS.length, next));
}
