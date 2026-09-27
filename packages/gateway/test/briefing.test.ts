import { describe, it, expect } from 'vitest';
import { aloud, listeningMinutes, script } from '../src/channels/briefing.js';

/**
 * Something worth listening to for ten minutes (D-101).
 *
 * `speak.ts` reads a note aloud, capped at 1,200 characters. That is the right
 * shape for a reply and the wrong shape for a briefing, and the difference is
 * not the cap — it is that **prose written to be read is not prose that works
 * aloud**. A URL spoken character by character is unbearable. A wall with no
 * transitions is unfollowable. And a briefing cut off mid-sentence at the
 * budget is worse than one that says what it did not get to.
 */

const part = (title: string, text: string): { title: string; text: string } =>
  ({ title, text });

/** Roughly one minute of speech at the documented rate. */
const minute = Array.from({ length: 150 }, (_, i) => `word${i}`).join(' ');

describe('prose that has to survive being spoken', () => {
  it('says where a link goes instead of reading the address', () => {
    /**
     * The single worst thing a naive reader does. Forty characters of path and
     * query, letter by letter, in the middle of a sentence.
     */
    const said = aloud('The figure is in the report at https://www.example.com/a/b?c=1.');
    expect(said).not.toContain('example.com/a/b');
    expect(said).toContain('example.com');
  });

  it('keeps a markdown link’s words and drops its target', () => {
    expect(aloud('See [the paper](https://a.example/x) for more.'))
      .toBe('See the paper for more.');
  });

  it('turns a bullet into a pause rather than a symbol', () => {
    expect(aloud('- one\n- two')).toBe(', one , two');
  });

  it('does not read a table out', () => {
    // A markdown table spoken aloud is pipes and dashes. There is no good
    // reading of one, so it is named and skipped.
    const said = aloud('Before\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\nAfter');
    expect(said).toContain('Before');
    expect(said).toContain('After');
    expect(said).not.toContain('---');
  });

  it('is not capped, because a briefing is not a note', () => {
    expect(aloud(minute.repeat(20)).length).toBeGreaterThan(10_000);
  });
});

describe('how long it takes to listen to', () => {
  it('counts a minute of speech as a minute', () => {
    expect(listeningMinutes(minute)).toBeCloseTo(1, 1);
  });

  it('has a defined answer for nothing at all', () => {
    expect(listeningMinutes('')).toBe(0);
  });
});

describe('assembling a briefing', () => {
  it('announces each part, so it can be followed without a screen', () => {
    // A briefing with no transitions is a wall. On a walk there is nothing to
    // look at, and "first / then / finally" is the entire structure available.
    const made = script([
      part('The weather', 'Rain later.'),
      part('Your day', 'Two meetings.'),
      part('Watches', 'One price moved.'),
    ], 10);

    expect(made.said).toContain('First, the weather');
    expect(made.said).toContain('Then, your day');
    expect(made.said).toContain('Finally, watches');
  });

  it('does not say "first" when there is only one thing', () => {
    expect(script([part('The weather', 'Rain later.')], 10).said)
      .not.toMatch(/\bFirst\b/);
  });

  it('names what it left out rather than stopping mid-sentence', () => {
    /**
     * The refusal that matters. A briefing that runs out of budget and cuts is
     * a briefing you cannot trust to have told you everything — and you find
     * that out by noticing it stopped oddly, which is worse than being told.
     */
    const made = script([
      part('One', minute), part('Two', minute), part('Three', minute),
    ], 2);

    expect(made.leftOut).toEqual(['Three']);
    expect(made.said).toContain('Three');
    expect(made.said.toLowerCase()).toContain('did not get to');
  });

  it('keeps a part whole rather than half-reading it', () => {
    // Half a section is not a shorter section; it is a section that ends in
    // the middle of a thought.
    const made = script([part('One', minute), part('Two', minute)], 1.5);
    expect(made.leftOut).toEqual(['Two']);
    expect(made.said).not.toContain('word149 word0');
  });

  it('says how long it will take, before it starts', () => {
    const made = script([part('One', minute)], 10);
    expect(made.minutes).toBeGreaterThan(0);
    expect(made.said).toMatch(/about (a|one|\d+) minute/i);
  });

  it('drops a part with nothing in it rather than announcing silence', () => {
    const made = script([part('Empty', '   '), part('Real', 'Something.')], 10);
    expect(made.said).not.toContain('Empty');
    expect(made.leftOut).toEqual([]);
  });

  it('says there is nothing rather than producing four seconds of silence', () => {
    const made = script([], 10);
    expect(made.said).toContain('Nothing to brief');
    expect(made.minutes).toBe(0);
  });

  it('says so when the first part alone is over budget, and still says it', () => {
    // Refusing to speak at all because one section is long would make the
    // briefing useless on exactly the day there is most to say.
    const made = script([part('Long', minute.repeat(20))], 1);
    expect(made.said).toContain('Long');
    expect(made.said.toLowerCase()).toContain('longer than');
  });
});
