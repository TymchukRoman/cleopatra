import { describe, it, expect } from 'vitest';
import { patterns, type DayFacts } from '../src/jobs/patterns.js';
import type { Checkin } from '../src/jobs/checkin.js';

/**
 * A pattern nobody can check is a horoscope.
 *
 * `reflect` already refuses to average a week it barely has, and the reasoning
 * there is the reasoning here: a number stated confidently over three data
 * points is worse than no number, because it will be believed. These tests are
 * mostly about the refusals — the arithmetic is a mean of two groups and is the
 * easy half.
 */

const day = (n: number): string => {
  const d = new Date(Date.UTC(2026, 7, 1) + n * 86_400_000);
  return d.toISOString().slice(0, 10);
};

function checkins(spec: { d: number; mood?: number; energy?: number }[]): Checkin[] {
  return spec.map((s) => ({
    day: day(s.d),
    mood: s.mood ?? null,
    energy: s.energy ?? null,
    note: '',
    at: `${day(s.d)}T20:00:00.000Z`,
  }));
}

function facts(spec: { d: number; late?: boolean; failed?: number; closed?: number }[]): DayFacts[] {
  return spec.map((s) => ({
    day: day(s.d),
    runs: 3,
    failed: s.failed ?? 0,
    lateFinish: s.late ?? false,
    todosClosed: s.closed ?? 0,
  }));
}

describe('what the record says about the owner', () => {
  it('says nothing at all from a handful of days', () => {
    const found = patterns(
      checkins([{ d: 1, energy: 4 }, { d: 2, energy: 2 }, { d: 3, energy: 4 }]),
      facts([{ d: 1 }, { d: 2, late: true }, { d: 3 }]),
      day(4),
    );
    expect(found).toEqual([]);
  });

  it('needs enough days on both sides, not just enough days', () => {
    // Nine days of data, but only one late finish. The average of one is that
    // one, and calling it a pattern is the mistake this whole module is about.
    const c = checkins(Array.from({ length: 9 }, (_, i) => ({ d: i, energy: i === 1 ? 1 : 4 })));
    const f = facts(Array.from({ length: 9 }, (_, i) => ({ d: i, late: i === 0 })));
    expect(patterns(c, f, day(10))).toEqual([]);
  });

  it('reports a real gap, and says how much it is standing on', () => {
    // Six late finishes, six not; energy the day after is plainly lower.
    const c = checkins(Array.from({ length: 12 }, (_, i) => ({ d: i, energy: i % 2 === 1 ? 2 : 4 })));
    const f = facts(Array.from({ length: 12 }, (_, i) => ({ d: i, late: i % 2 === 0 })));

    const found = patterns(c, f, day(13));
    const late = found.find((p) => /late/i.test(p.text));

    expect(late, 'the late-finish pattern was not found').toBeTruthy();
    expect(late!.support.with).toBeGreaterThanOrEqual(3);
    expect(late!.support.without).toBeGreaterThanOrEqual(3);
    expect(late!.gap).toBeGreaterThan(0.5);
  });

  it('stays quiet when the two groups agree', () => {
    // Plenty of days, plenty on each side, and no difference to report.
    const c = checkins(Array.from({ length: 14 }, (_, i) => ({ d: i, energy: 3, mood: 3 })));
    const f = facts(Array.from({ length: 14 }, (_, i) => ({ d: i, late: i % 2 === 0 })));
    expect(patterns(c, f, day(15))).toEqual([]);
  });

  it('never claims one thing caused another', () => {
    const c = checkins(Array.from({ length: 12 }, (_, i) => ({ d: i, mood: i % 2 === 0 ? 2 : 4 })));
    const f = facts(Array.from({ length: 12 }, (_, i) => ({ d: i, failed: i % 2 === 0 ? 2 : 0 })));

    for (const p of patterns(c, f, day(13))) {
      expect(p.text).not.toMatch(/because|caused|due to|makes you/i);
      // The hedge is the point: these are two averages, not a finding.
      expect(p.text).toMatch(/tend|usually|often/i);
    }
  });

  it('ignores a day with no check-in rather than scoring it zero', () => {
    // Missing days must not read as bad days — that is how an absence turns
    // into a trend nobody lived.
    const c = checkins([
      { d: 0, energy: 4 }, { d: 2, energy: 4 }, { d: 4, energy: 4 },
      { d: 6, energy: 4 }, { d: 8, energy: 4 }, { d: 10, energy: 4 },
    ]);
    const f = facts(Array.from({ length: 12 }, (_, i) => ({ d: i, late: i % 2 === 1 })));
    // Every recorded day follows a late finish and they are all 4s; there is no
    // second group, so there is nothing to compare and nothing to say.
    expect(patterns(c, f, day(13))).toEqual([]);
  });
});
