import { describe, it, expect } from 'vitest';
import {
  CIVIL_MONTHS, SEASONS, GODS_OF_THE_FIVE, civilDate, decanOfYear,
  numeral, NUMERAL_MARKS, floodLevel, FLOOD, gloss, sunForm,
} from '../src/ui/egypt.js';
import { GLYPHS } from '../src/design/glyphs.js';

/**
 * The borrowed facts, checked against the sources they were borrowed from.
 *
 * Everything in `egypt.ts` is a claim about the ancient world, and a claim is
 * exactly the kind of thing that is charming while it is right and embarrassing
 * the moment it is not. A decorative flourish nobody can check is one thing; a
 * date in the topbar that says the wrong month every day is a bug with a
 * costume on.
 *
 * The calendar is the part that could silently rot, because it is arithmetic
 * that only misbehaves on particular days — a leap-year boundary, or the five
 * days that belong to no month at all. So it is pinned to dates that can be
 * looked up rather than to whatever the implementation happens to return.
 */

describe('the civil calendar', () => {
  /**
   * The anchors are Coptic New Year (Nayrouz), which is the same 12×30+5
   * calendar the Ptolemies administered Egypt with, and the only version of it
   * with a fixed epoch. See the note in `egypt.ts` on why this and not the
   * wandering year.
   */
  it('starts a year on 11 September, counting from the Era of the Martyrs', () => {
    const d = civilDate(new Date(Date.UTC(2024, 8, 11)));
    expect(d.month).toBe('Thoth');
    expect(d.day).toBe(1);
    // 283 + 1741 = 2024. The epoch is 29 August 284, Julian reckoning.
    expect(d.year).toBe(1741);
  });

  it('slips to 12 September in the year before a Gregorian leap year', () => {
    // 2028 is a leap year, so the year that precedes it starts a day later.
    expect(civilDate(new Date(Date.UTC(2027, 8, 12)))).toMatchObject({
      month: 'Thoth', day: 1, year: 1744,
    });
    // …and 11 September 2027 is therefore still the old year's last spare day.
    expect(civilDate(new Date(Date.UTC(2027, 8, 11)).valueOf()).epagomenal).not.toBeNull();
  });

  it('names the five days that belong to no month', () => {
    // The days upon the year, before 1 Thoth 1743.
    const days = [6, 7, 8, 9, 10].map((day) =>
      civilDate(new Date(Date.UTC(2026, 8, day))));

    expect(days.map((d) => d.epagomenal)).toEqual(GODS_OF_THE_FIVE);
    // They are outside the twelve months, and must not claim to be in one.
    expect(days.every((d) => d.month === null)).toBe(true);
    expect(days.every((d) => d.season === null)).toBe(true);
  });

  it('puts every ordinary day in one of the three seasons', () => {
    const seen = new Set<string>();
    // A whole year, day by day: no gaps, no month outside its season.
    for (let i = 0; i < 365; i += 1) {
      const at = civilDate(new Date(Date.UTC(2026, 8, 11) + i * 86_400_000));
      if (at.epagomenal !== null) continue;
      expect(at.month).not.toBeNull();
      expect(SEASONS).toContain(at.season);
      expect(at.day).toBeGreaterThanOrEqual(1);
      expect(at.day).toBeLessThanOrEqual(30);
      seen.add(`${at.month}/${at.day}`);
    }
    // Twelve months of thirty days, each seen exactly once.
    expect(seen.size).toBe(360);
    expect(CIVIL_MONTHS).toHaveLength(12);
  });

  it('divides the year into thirty-six ten-day decans', () => {
    expect(decanOfYear(civilDate(new Date(Date.UTC(2026, 8, 11))))).toBe(1);
    expect(decanOfYear(civilDate(new Date(Date.UTC(2026, 8, 21))))).toBe(2);
    // The last day of the twelfth month is the thirty-sixth.
    const last = civilDate(new Date(Date.UTC(2026, 8, 11) + 359 * 86_400_000));
    expect(decanOfYear(last)).toBe(36);
    // The spare days are in no decan — they are outside the year, which is the
    // whole reason they were added.
    expect(decanOfYear(civilDate(new Date(Date.UTC(2026, 8, 7))))).toBeNull();
  });
});

describe('Egyptian numerals', () => {
  it('writes a number as repeated marks, largest first', () => {
    expect(numeral(1)).toEqual([{ value: 1, count: 1 }]);
    expect(numeral(10)).toEqual([{ value: 10, count: 1 }]);
    expect(numeral(1996)).toEqual([
      { value: 1000, count: 1 },
      { value: 100, count: 9 },
      { value: 10, count: 9 },
      { value: 1, count: 6 },
    ]);
  });

  it('has a mark for every power it will ever emit', () => {
    for (const part of numeral(9_999_999)) {
      expect(NUMERAL_MARKS[part.value]).toBeTruthy();
    }
  });

  it('has no way of writing nothing, because the system had none', () => {
    // There is no zero here, and inventing one would be the sort of tidy
    // falsehood this whole module exists to avoid.
    expect(numeral(0)).toEqual([]);
    expect(numeral(-4)).toEqual([]);
  });
});

describe('the nilometer', () => {
  it('reads a full window as a good flood and an empty one as none', () => {
    expect(floodLevel(1).cubits).toBe(FLOOD.at(-1)!.cubits);
    expect(floodLevel(0).cubits).toBe(FLOOD[0]!.cubits);
  });

  it('never goes down as more is left', () => {
    let last = -1;
    for (let i = 0; i <= 20; i += 1) {
      const here = floodLevel(i / 20).cubits;
      expect(here).toBeGreaterThanOrEqual(last);
      last = here;
    }
  });

  it('names every step, because an unlabelled gauge is a decoration', () => {
    for (const step of FLOOD) {
      expect(step.name).toMatch(/\S/);
      expect(step.cubits).toBeGreaterThan(0);
    }
  });
});

describe('the glyphs', () => {
  /**
   * Eleven marks scattered through Home's brain, each one a real sign with a
   * real meaning — and until now, nothing anywhere said which was which. A
   * gloss is what turns a decoration into an easter egg.
   */
  it('can name and explain every glyph it draws', () => {
    for (const glyph of GLYPHS) {
      const said = gloss(glyph.name);
      expect(said, `no gloss for ${glyph.name}`).toBeTruthy();
      expect(said!.name).toMatch(/\S/);
      expect(said!.means).toMatch(/\S/);
    }
  });

  it('says what each one has to do with this product, not just with Egypt', () => {
    // The rule the whole exercise is held to: a borrowed thing has to name
    // something the app already does, or it is a costume.
    for (const glyph of GLYPHS) {
      expect(gloss(glyph.name)!.here.length, `${glyph.name} has no reason to be here`)
        .toBeGreaterThan(0);
    }
  });
});

describe("the sun's three names", () => {
  it('matches the three parts of the day the greeting already uses', () => {
    // Same boundaries as `Greeting` in Shell: 5 and 12 and 18.
    expect(sunForm(4).name).toBe('Atum');
    expect(sunForm(5).name).toBe('Khepri');
    expect(sunForm(11).name).toBe('Khepri');
    expect(sunForm(12).name).toBe('Ra');
    expect(sunForm(17).name).toBe('Ra');
    expect(sunForm(18).name).toBe('Atum');
    expect(sunForm(23).name).toBe('Atum');
  });

  it('says something about every hour of the clock', () => {
    for (let h = 0; h < 24; h += 1) {
      expect(sunForm(h).means).toMatch(/\S/);
    }
  });
});
