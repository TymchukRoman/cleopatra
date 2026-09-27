import { describe, it, expect } from 'vitest';
import { forecastWindow, describeForecast } from '../src/quota/forecast.js';

/**
 * Saying what is left, not what was spent (ledger #154).
 *
 * D-65 gave the owner what the week cost. That is a fact and it changes
 * nothing: by the time you read it the money is gone. The version that changes
 * a decision is "at this rate you run out on Thursday", which is the same data
 * pointed forwards.
 *
 * Never a gate (D-08). This forecasts and reports; nothing consults it to
 * decide whether work may proceed, and the underlying cost is imputed anyway.
 */

const day = 86_400_000;
const NOW = Date.parse('2026-08-26T12:00:00Z');
const resetsAt = NOW + 4 * day;

describe('projecting a window', () => {
  it('projects the run rate forward to the reset', () => {
    // Half used with half the window gone: it lands exactly on the limit.
    const out = forecastWindow({
      usedFraction: 0.5, windowStart: NOW - 3 * day, resetsAt: NOW + 3 * day, now: NOW,
    });
    expect(out.projected).toBeCloseTo(1, 1);
    expect(out.runsOut).toBe(false);
  });

  it('says when it will run out, if it will', () => {
    const out = forecastWindow({
      usedFraction: 0.8, windowStart: NOW - 2 * day, resetsAt: NOW + 6 * day, now: NOW,
    });
    expect(out.runsOut).toBe(true);
    // At 0.4/day from a standing start, 1.0 arrives half a day after now.
    expect(out.runsOutAt).not.toBeNull();
    expect(out.runsOutAt!).toBeGreaterThan(NOW);
    expect(out.runsOutAt!).toBeLessThan(NOW + 6 * day);
  });

  it('does not claim a shortfall when the pace is comfortable', () => {
    const out = forecastWindow({
      usedFraction: 0.1, windowStart: NOW - 3 * day, resetsAt, now: NOW,
    });
    expect(out.runsOut).toBe(false);
    expect(out.runsOutAt).toBeNull();
  });

  it('says nothing at the very start of a window instead of extrapolating from a minute', () => {
    /**
     * The dangerous case. Two minutes into a window, any usage at all
     * extrapolates to a catastrophic rate — "you run out in an hour" every
     * Monday morning is how a forecast gets ignored.
     */
    const out = forecastWindow({
      usedFraction: 0.02, windowStart: NOW - 60_000, resetsAt, now: NOW,
    });
    expect(out.confident).toBe(false);
    expect(out.runsOut).toBe(false);
  });

  it('is confident once enough of the window has passed', () => {
    const out = forecastWindow({
      usedFraction: 0.5, windowStart: NOW - 2 * day, resetsAt, now: NOW,
    });
    expect(out.confident).toBe(true);
  });

  it('handles a window already spent without dividing by nothing', () => {
    const out = forecastWindow({
      usedFraction: 1, windowStart: NOW - 3 * day, resetsAt, now: NOW,
    });
    expect(Number.isFinite(out.projected)).toBe(true);
    expect(out.runsOut).toBe(true);
  });

  it('refuses a window whose clock makes no sense', () => {
    const out = forecastWindow({
      usedFraction: 0.5, windowStart: NOW, resetsAt: NOW - day, now: NOW,
    });
    expect(out.confident).toBe(false);
  });
});

describe('saying it in words', () => {
  it('says nothing at all when the pace is fine', () => {
    // Silence is a feature: a quota line every morning is one nobody reads.
    expect(describeForecast({
      usedFraction: 0.1, windowStart: NOW - 3 * day, resetsAt, now: NOW,
    })).toBeNull();
  });

  it('names the day it runs out', () => {
    const text = describeForecast({
      usedFraction: 0.9, windowStart: NOW - 2 * day, resetsAt: NOW + 6 * day, now: NOW,
    });
    expect(text).toMatch(/runs out/i);
    // And it names when, which is the half that changes a decision.
    expect(text).toMatch(/hour|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday/);
  });

  it('says nothing while it is too early to be sure', () => {
    expect(describeForecast({
      usedFraction: 0.5, windowStart: NOW - 30_000, resetsAt, now: NOW,
    })).toBeNull();
  });
});
