import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/store/store.js';
import { CheckinBook, streakOf, reflect } from '../src/jobs/checkin.js';

/**
 * Noticing how the owner is doing (ledger #147, #148, #149, #150).
 *
 * She tracked jobs, links, endpoints and watches — everything about herself and
 * nothing about the person she works for. Every proactive message reported;
 * none of them asked. So there was no "how did that go", no week-over-week
 * anything, and no way to notice that something kept up for six weeks had been
 * dropped three times.
 *
 * One store, because they are one thing: a short daily record with a mood, an
 * energy level and a note. Streaks and the weekly reflection are both read out
 * of it rather than tracked separately, so they cannot disagree with it.
 */

const DAY = 86_400_000;
const NOW = Date.parse('2026-08-26T19:00:00Z');
const dayOf = (offset: number) =>
  new Date(NOW + offset * DAY).toISOString().slice(0, 10);

let dir: string;
let store: Store;
let book: CheckinBook;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'cleo-checkin-'));
  store = Store.open(join(dir, 'cleopatra.sqlite'));
  book = new CheckinBook(store, () => NOW);
});
afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('a check-in', () => {
  it('records a mood, an energy level and a note for a day', () => {
    const entry = book.record({ day: dayOf(0), mood: 4, energy: 2, note: 'long day' });
    expect(entry.mood).toBe(4);
    expect(entry.energy).toBe(2);
    expect(book.forDay(dayOf(0))?.note).toBe('long day');
  });

  it('keeps one entry per day, so answering twice corrects rather than duplicates', () => {
    book.record({ day: dayOf(0), mood: 2 });
    book.record({ day: dayOf(0), mood: 4 });
    expect(book.recent(30)).toHaveLength(1);
    expect(book.forDay(dayOf(0))?.mood).toBe(4);
  });

  it('accepts a note with no numbers, because some days are only words', () => {
    const entry = book.record({ day: dayOf(0), note: 'nothing to report' });
    expect(entry.mood).toBeNull();
    expect(entry.note).toBe('nothing to report');
  });

  it('refuses a scale value outside one to five', () => {
    expect(() => book.record({ day: dayOf(0), mood: 9 })).toThrow();
    expect(() => book.record({ day: dayOf(0), energy: 0 })).toThrow();
  });

  it('refuses an entry that says nothing at all', () => {
    expect(() => book.record({ day: dayOf(0) })).toThrow();
  });

  it('says whether today has been answered, which is what stops it asking twice', () => {
    expect(book.answeredOn(dayOf(0))).toBe(false);
    book.record({ day: dayOf(0), mood: 3 });
    expect(book.answeredOn(dayOf(0))).toBe(true);
  });
});

describe('a streak', () => {
  it('counts consecutive days back from today', () => {
    for (const offset of [0, -1, -2]) book.record({ day: dayOf(offset), mood: 3 });
    expect(streakOf(book.recent(30).map((e) => e.day), dayOf(0))).toBe(3);
  });

  it('is not broken by today being unanswered yet', () => {
    /**
     * Asked in the evening, so most of the day it has not happened. A streak
     * that resets at midnight and only recovers after you answer would report
     * zero every morning, which is the opposite of encouraging.
     */
    for (const offset of [-1, -2, -3]) book.record({ day: dayOf(offset), mood: 3 });
    expect(streakOf(book.recent(30).map((e) => e.day), dayOf(0))).toBe(3);
  });

  it('breaks on a missed day', () => {
    for (const offset of [0, -1, -3, -4]) book.record({ day: dayOf(offset), mood: 3 });
    expect(streakOf(book.recent(30).map((e) => e.day), dayOf(0))).toBe(2);
  });

  it('is zero with nothing recorded', () => {
    expect(streakOf([], dayOf(0))).toBe(0);
  });

  it('is unbothered by days arriving out of order or twice', () => {
    expect(streakOf([dayOf(-1), dayOf(0), dayOf(-1), dayOf(-2)], dayOf(0))).toBe(3);
  });
});

describe('the weekly look back', () => {
  it('says nothing useful about a week with almost no entries', () => {
    // Two data points is not a pattern, and claiming one from them is how a
    // reflection becomes something the owner learns to disbelieve.
    book.record({ day: dayOf(-1), mood: 2 });
    expect(reflect(book.recent(30), dayOf(0)).enough).toBe(false);
  });

  it('reports the average mood and energy once there is enough to average', () => {
    for (let d = 0; d < 5; d += 1) book.record({ day: dayOf(-d), mood: 4, energy: 2 });
    const out = reflect(book.recent(30), dayOf(0));
    expect(out.enough).toBe(true);
    expect(out.mood).toBeCloseTo(4);
    expect(out.energy).toBeCloseTo(2);
  });

  it('names the best and worst day, which is the part worth reading', () => {
    book.record({ day: dayOf(-4), mood: 1 });
    book.record({ day: dayOf(-3), mood: 3 });
    book.record({ day: dayOf(-2), mood: 5 });
    book.record({ day: dayOf(-1), mood: 3 });
    book.record({ day: dayOf(0), mood: 3 });

    const out = reflect(book.recent(30), dayOf(0));
    expect(out.best).toBe(dayOf(-2));
    expect(out.worst).toBe(dayOf(-4));
  });

  it('compares against the week before, when there is one', () => {
    for (let d = 7; d < 12; d += 1) book.record({ day: dayOf(-d), mood: 2 });
    for (let d = 0; d < 5; d += 1) book.record({ day: dayOf(-d), mood: 4 });
    expect(reflect(book.recent(30), dayOf(0)).change).toBeCloseTo(2);
  });

  it('reports no change rather than a fake one with no previous week', () => {
    for (let d = 0; d < 5; d += 1) book.record({ day: dayOf(-d), mood: 4 });
    expect(reflect(book.recent(30), dayOf(0)).change).toBeNull();
  });

  it('ignores entries that carried only a note', () => {
    for (let d = 0; d < 5; d += 1) book.record({ day: dayOf(-d), mood: 4 });
    book.record({ day: dayOf(-6), note: 'just words' });
    expect(reflect(book.recent(30), dayOf(0)).mood).toBeCloseTo(4);
  });
});
