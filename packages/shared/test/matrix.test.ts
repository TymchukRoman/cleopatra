import { describe, it, expect } from 'vitest';
import { decide, fragility, type Criterion, type Option } from '../src/matrix.js';

/**
 * A weighted total nobody can inspect is a number that launders a preference
 * into a fact (D-84).
 *
 * Two mistakes make a matrix worse than no matrix, and both look like correct
 * arithmetic from the outside: silently rewarding the most expensive option
 * because nobody said price was a cost, and reporting a coin toss as a clean
 * victory. Most of these tests are about those two.
 */

const criteria = (over: Partial<Criterion>[] = []): Criterion[] => ([
  { key: 'price', label: 'Price', weight: 1, lowerIsBetter: true },
  { key: 'speed', label: 'Speed', weight: 1 },
] as Criterion[]).map((c, i) => ({ ...c, ...(over[i] ?? {}) }));

const option = (id: string, price: number, speed: number): Option =>
  ({ id, label: id.toUpperCase(), scores: { price, speed } });

describe('scoring a comparison', () => {
  it('rewards the cheaper option when price is a cost', () => {
    const v = decide([option('a', 100, 5), option('b', 900, 5)], criteria());
    expect(v.ranked[0]!.id).toBe('a');
  });

  it('rewards the dearer one when nobody said price was a cost', () => {
    // The mistake this flag exists for. The arithmetic is identical and the
    // answer is backwards, which is why it cannot be inferred.
    const noFlag = criteria([{ lowerIsBetter: false }]);
    expect(decide([option('a', 100, 5), option('b', 900, 5)], noFlag).ranked[0]!.id).toBe('b');
  });

  it('normalises each criterion separately, so big numbers do not win by size', () => {
    // Price is in thousands and speed is out of five. Scored on a shared scale,
    // price would be the only criterion that mattered however it was weighted.
    const v = decide(
      [option('cheap-slow', 1000, 1), option('dear-fast', 9000, 5)],
      criteria(),
    );
    // Equal weights, opposite extremes: a dead heat, not a landslide.
    expect(v.ranked[0]!.total).toBeCloseTo(v.ranked[1]!.total, 6);
  });

  it('honours the weights the owner set', () => {
    const speedMatters = criteria([{}, { weight: 9 }]);
    const v = decide([option('cheap', 100, 1), option('fast', 900, 5)], speedMatters);
    expect(v.ranked[0]!.id).toBe('fast');
  });

  it('takes a total apart, so it can be argued with', () => {
    const v = decide([option('a', 100, 5), option('b', 900, 1)], criteria());
    const parts = v.ranked[0]!.parts;
    expect(parts.map((p) => p.key).sort()).toEqual(['price', 'speed']);
    expect(parts.reduce((sum, p) => sum + p.contribution, 0)).toBeCloseTo(v.ranked[0]!.total, 6);
  });
});

describe('saying when it is close', () => {
  it('flags a result the weights are deciding', () => {
    // Genuinely close on both criteria, so the totals land together.
    const v = decide([option('a', 100, 3), option('b', 100, 3)], criteria());
    expect(v.close).toBe(true);
    expect(v.caveats.join(' ')).toMatch(/weights are deciding/i);
  });

  it('says when a criterion barely separates the options', () => {
    /**
     * The subtle one. Min-max normalisation stretches £100–£110 to the full
     * 0–1, so price reads as a landslide — the arithmetic is right and the
     * impression is wrong, which is the exact failure a decision matrix is
     * supposed to prevent rather than commit.
     *
     * It is said, not corrected: the owner may well mean a £10 difference to
     * be decisive, and damping it quietly would be this module deciding.
     */
    const v = decide([option('a', 100, 3), option('b', 110, 3)], criteria());
    expect(v.caveats.join(' ')).toMatch(/barely differs/i);
    expect(v.caveats.join(' ')).toContain('100');
  });

  it('does not flag a clear win', () => {
    const v = decide([option('a', 100, 5), option('b', 900, 1)], criteria());
    expect(v.close).toBe(false);
  });

  it('has no margin to report with one option', () => {
    expect(decide([option('a', 1, 1)], criteria()).margin).toBeNull();
  });
});

describe('what it refuses to guess', () => {
  it('names a missing score rather than treating it as zero', () => {
    // A zero would rank the option last for a criterion nobody measured.
    const v = decide(
      [{ id: 'a', label: 'A', scores: { price: 100 } }, option('b', 900, 5)],
      criteria(),
    );
    expect(v.ranked.find((r) => r.id === 'a')!.missing).toEqual(['Speed']);
    expect(v.caveats.join(' ')).toMatch(/no score for Speed/);
  });

  it('says so when a criterion was scored by nobody', () => {
    const v = decide([option('a', 1, 1)], [
      ...criteria(), { key: 'ghost', label: 'Vibes', weight: 1 },
    ]);
    expect(v.caveats.join(' ')).toMatch(/Nothing was scored for "Vibes"/);
  });

  it('leaves out a criterion with no weight, and says it did', () => {
    const v = decide([option('a', 1, 1)], [...criteria(), { key: 'x', label: 'X', weight: 0 }]);
    expect(v.caveats.join(' ')).toMatch(/no weight/i);
  });

  it('has a defined answer for nothing at all', () => {
    expect(decide([], criteria()).ranked).toEqual([]);
    expect(decide([option('a', 1, 1)], []).ranked).toEqual([]);
  });

  it('does not divide by zero when every option is identical', () => {
    const v = decide([option('a', 100, 5), option('b', 100, 5)], criteria());
    expect(v.ranked.every((r) => Number.isFinite(r.total))).toBe(true);
  });
});

describe('whether the winner survives the weights being wrong', () => {
  it('calls a clear result robust', () => {
    const f = fragility([option('a', 100, 5), option('b', 900, 1)], criteria());
    expect(f.robust).toBe(true);
    expect(f.carriedBy).toEqual([]);
  });

  it('names the criterion carrying a fragile one', () => {
    // A flips to B the moment speed is weighted differently. That is the thing
    // a table cannot show, and it is what decides whether this is advice or
    // just arithmetic.
    const f = fragility([option('a', 100, 1), option('b', 130, 5)], criteria());
    expect(f.robust).toBe(false);
    expect(f.carriedBy.length).toBeGreaterThan(0);
  });

  it('has an answer for an empty comparison', () => {
    expect(fragility([], criteria())).toEqual({ robust: true, carriedBy: [] });
  });
});
