import { describe, it, expect } from 'vitest';
import { languageOf, replyIn } from '../src/agent/language.js';
import { partOfDay, holdUntil } from '../src/jobs/timing.js';

/**
 * Answering in the language you asked in (D-145), and saying it at the right
 * moment (D-146).
 *
 * The `translate` tool translates on request. Nothing ever noticed that a
 * message arrived in Ukrainian, so the answer came back in English — which for
 * anybody who does not think in English is the difference between an assistant
 * and a form.
 *
 * And quiet hours decide *whether* to deliver; the digest decides *what*.
 * Neither decides **when** within the day, so a thing worth knowing before you
 * leave the house and a thing worth knowing at the end of the afternoon both
 * arrive at 07:30, and the second is gone by the time it was useful.
 *
 * The claim under test: **it only claims a language it can actually tell.** A
 * wrong guess makes her answer a Ukrainian speaker in Polish, which is worse
 * than the English she was answering in before.
 */

describe('what language something is in', () => {
  it('knows Cyrillic from Latin', () => {
    expect(languageOf('Скільки коштує ця послуга')).toBe('uk');
  });

  it('tells Ukrainian from Russian by the letters only Ukrainian has', () => {
    // ї, є, ґ and і are not in the Russian alphabet. This is a script test, not
    // a vocabulary one, which is why it can be trusted.
    expect(languageOf('Це моя їжа')).toBe('uk');
    expect(languageOf('Это моя еда сегодня')).toBe('ru');
  });

  it('recognises a few Latin languages by their commonest words', () => {
    expect(languageOf('gdzie jest moja książka')).toBe('pl');
    expect(languageOf('où est mon livre aujourd hui')).toBe('fr');
    expect(languageOf('wo ist mein Buch und was kostet das')).toBe('de');
  });

  it('says nothing for English, which is the default anyway', () => {
    expect(languageOf('where is my book')).toBeNull();
  });

  it('says nothing when it cannot tell', () => {
    /**
     * The refusal. Guessing wrong makes her answer a Ukrainian speaker in
     * Polish, which is worse than the English she was answering in before.
     */
    expect(languageOf('ok')).toBeNull();
    expect(languageOf('')).toBeNull();
    expect(languageOf('asdf qwerty 12345')).toBeNull();
  });

  it('asks for a reply in the language, when it is sure', () => {
    expect(replyIn('Скільки це коштує')).toContain('Ukrainian');
    expect(replyIn('where is my book')).toBeNull();
  });
});

describe('when in the day to say it', () => {
  it('reads a part of the day off the clock', () => {
    expect(partOfDay('2026-08-26T07:30:00.000Z', 'UTC')).toBe('morning');
    expect(partOfDay('2026-08-26T14:00:00.000Z', 'UTC')).toBe('afternoon');
    expect(partOfDay('2026-08-26T20:00:00.000Z', 'UTC')).toBe('evening');
  });

  it('holds an afternoon item back in the morning', () => {
    const held = holdUntil(
      [{ text: 'Bins out tonight', when: 'evening' }, { text: 'Passport lapses', when: undefined }],
      'morning',
    );
    expect(held.now.map((i) => i.text)).toEqual(['Passport lapses']);
    expect(held.later.map((i) => i.text)).toEqual(['Bins out tonight']);
  });

  it('lets an evening item through in the evening', () => {
    const held = holdUntil([{ text: 'Bins out', when: 'evening' }], 'evening');
    expect(held.now).toHaveLength(1);
  });

  it('never holds back something with no time attached', () => {
    /**
     * Absent means "whenever" and must mean it. Anything else would quietly
     * delay every item written before this existed.
     */
    const held = holdUntil([{ text: 'Anything', when: undefined }], 'morning');
    expect(held.now).toHaveLength(1);
  });

  it('lets a morning item through later in the day rather than losing it', () => {
    // Its moment has passed, and dropping it entirely would mean an item
    // nobody read in the morning is one nobody ever reads.
    const held = holdUntil([{ text: 'Leave early', when: 'morning' }], 'evening');
    expect(held.now).toHaveLength(1);
  });

  it('has a defined answer for nothing at all', () => {
    expect(holdUntil([], 'morning')).toEqual({ now: [], later: [] });
  });
});
