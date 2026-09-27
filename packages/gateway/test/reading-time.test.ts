import { describe, it, expect } from 'vitest';
import { readingMinutes } from '../src/library/reading-time.js';

/**
 * How long it takes to read (D-143).
 *
 * A kept link says nothing about its length, so a list could not say which of
 * them fits the twenty minutes somebody actually has.
 */
describe('how long it takes to read', () => {
  it('turns a word count into minutes', () => {
    expect(readingMinutes(2000)).toBe(9);
  });

  it('never rounds a real article down to nothing', () => {
    // "0 min read" on a page with words in it reads as broken.
    expect(readingMinutes(20)).toBe(1);
  });

  it('has no answer when the length is unknown, rather than guessing', () => {
    /**
     * The refusal. A made-up "5 min read" is the kind of small confident lie
     * that makes everything beside it less believable.
     */
    expect(readingMinutes(null)).toBeNull();
    expect(readingMinutes(0)).toBeNull();
  });
});
