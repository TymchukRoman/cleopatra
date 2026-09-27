import { describe, it, expect } from 'vitest';
import { cloze, afterRecall } from '../src/library/cloze.js';

/**
 * Being asked, rather than being shown (D-112).
 *
 * `highlights.ts` argues against a graded scheduler: "it needs the owner to
 * grade a recall they were not attempting". That is exactly right about a
 * review — and it is an argument for **attempting one**, not against grading.
 * The Leitner box currently advances on having been looked at, so a passage you
 * have forgotten completely climbs to the sixty-day interval by being scrolled
 * past six times.
 *
 * The claim under test: **it only hides something worth guessing at.** Blanking
 * "the" teaches nothing; blanking half a short passage leaves a sentence nobody
 * can reconstruct. When there is nothing good to hide, it says so and the
 * passage is simply shown — which is the behaviour that already existed.
 */

describe('choosing what to hide', () => {
  it('prefers a number, which is the part you actually forget', () => {
    const asked = cloze('The bridge was finished in 1894 after eight years.');
    expect(asked?.hidden).toBe('1894');
    expect(asked?.shown).toContain('_____');
    expect(asked?.shown).not.toContain('1894');
  });

  it('prefers a name over an ordinary long word', () => {
    const asked = cloze('The design was largely the work of Barry.');
    expect(asked?.hidden).toBe('Barry');
  });

  it('does not hide the first word, which gives the sentence away', () => {
    // A passage starting "_____ was finished in 1894" is a different puzzle:
    // the reader has no anchor at all.
    const asked = cloze('Tower Bridge opened to traffic that summer.');
    expect(asked?.hidden).not.toBe('Tower');
  });

  it('falls back to the longest word when there is no number or name', () => {
    const asked = cloze('the quick brown fox jumped over something enormous');
    expect(asked?.hidden).toBe('enormous');
  });

  it('never hides a short common word', () => {
    const asked = cloze('one two the and but for now');
    expect(asked).toBeNull();
  });

  it('has no question for a passage too short to make one from', () => {
    // Three words with one blanked is not a recall, it is a coin toss.
    expect(cloze('Read this later')).toBeNull();
    expect(cloze('')).toBeNull();
  });

  it('keeps the punctuation around what it hides', () => {
    const asked = cloze('It cost roughly 40,000 pounds, which was a fortune.');
    expect(asked?.shown).toContain(',');
    expect(asked?.hidden).toBe('40,000');
  });

  it('hides every occurrence, or the answer is on the page', () => {
    const asked = cloze('Barry designed it and Barry was paid for it later on.');
    expect(asked?.shown).not.toContain('Barry');
  });
});

describe('what a recall does to the schedule', () => {
  it('moves it up when you knew it', () => {
    expect(afterRecall(2, true)).toBe(3);
  });

  it('drops it back when you did not', () => {
    /**
     * The whole point. Under the old behaviour a forgotten passage still
     * climbed, because looking at it was the only signal — so the things you
     * know best and the things you have never retained end up on the same
     * sixty-day interval.
     */
    expect(afterRecall(4, false)).toBe(3);
  });

  it('does not drop below the first box', () => {
    expect(afterRecall(0, false)).toBe(0);
  });

  it('does not climb past the last interval', () => {
    // Past the last box a passage stops coming back on its own; overshooting
    // would silently retire it.
    expect(afterRecall(5, true)).toBe(6);
    expect(afterRecall(6, true)).toBe(6);
  });
});
