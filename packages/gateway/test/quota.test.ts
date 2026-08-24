import { describe, it, expect, beforeEach } from 'vitest';
import { QuotaGovernor } from '../src/quota/governor.js';

let gov: QuotaGovernor;
const now = 1_787_500_000_000;
const soon = now / 1000 + 3600;

beforeEach(() => { gov = new QuotaGovernor({ now: () => now }); });

/**
 * The quota governor (D-09, amended).
 *
 * It used to stop **all** background work the moment the API reported anything
 * other than a clean `allowed`, and tell the owner it was "keeping 30% in
 * reserve". Two things were wrong with that, and the owner found both:
 *
 *   **The reserve did not exist.** `reserveFraction` appeared in the interface,
 *   the constructor, and the message string — and in no comparison anywhere. It
 *   could not have: `rate_limit_event` carries a status and a reset time, and no
 *   remaining-quota number to take a fraction of. The percentage was decoration
 *   describing a mechanism that was never built.
 *
 *   **A warning is not an exhaustion.** At 89% of the weekly window there is
 *   real headroom left, and thirteen hours of idling with quota still available
 *   is a worse outcome than the one the governor was protecting against.
 *
 * So the rule is now: **warn while there is headroom, refuse only when there is
 * none.** `rejected` is the only state that stops anything, because it is the
 * only one where the next call would fail regardless.
 */

describe('QuotaGovernor — nothing is blocked while quota remains', () => {
  it('admits owner-initiated work with no window data yet', () => {
    expect(gov.admit({ background: false }).admit).toBe(true);
  });

  it('admits background work with no window data yet', () => {
    expect(gov.admit({ background: true }).admit).toBe(true);
  });

  it('reads window state from the CLI rather than inferring it', () => {
    gov.observe({ status: 'allowed', resetsAt: soon, rateLimitType: 'five_hour', isUsingOverage: false });
    expect(gov.window()?.rateLimitType).toBe('five_hour');
  });

  it('warns on allowed_warning, and lets the work through anyway', () => {
    /**
     * The reported bug, as an assertion. Live runs return `allowed_warning`
     * somewhere around 80–90% of a window — real pressure, and real headroom.
     * Stopping every background run there idled the machine for half a day with
     * a tenth of the week's quota still unspent.
     */
    gov.observe({ status: 'allowed_warning', resetsAt: soon, rateLimitType: 'seven_day', isUsingOverage: false });

    for (const background of [true, false]) {
      const decision = gov.admit({ background });
      expect(decision.admit).toBe(true);
      expect(decision.warning).toMatch(/seven_day/);
    }
  });

  it('never claims to be reserving a share it cannot compute', () => {
    // The event carries no remaining-quota number, so any percentage in this
    // message would be invented. It said "keep 30% in reserve" for months.
    gov.observe({ status: 'allowed_warning', resetsAt: soon, rateLimitType: 'seven_day', isUsingOverage: false });
    expect(gov.admit({ background: true }).warning).not.toMatch(/\d+%/);
  });

  it('says nothing at all while the window is clean', () => {
    // A warning that is always on is furniture, and stops being read.
    gov.observe({ status: 'allowed', resetsAt: soon, rateLimitType: 'seven_day', isUsingOverage: false });
    const decision = gov.admit({ background: true });
    expect(decision.admit).toBe(true);
    expect(decision.warning).toBeUndefined();
  });
});

describe('exhaustion is still a refusal', () => {
  it('refuses background work when a window is rejected', () => {
    gov.observe({ status: 'rejected', resetsAt: now / 1000 + 600, rateLimitType: 'five_hour', isUsingOverage: false });
    const decision = gov.admit({ background: true });
    expect(decision.admit).toBe(false);
    expect(decision.reason).toMatch(/exhausted|quota|window/i);
  });

  it('refuses owner chat too, because the next call would fail regardless', () => {
    // Not a policy choice. `rejected` means the API will refuse it, and
    // pretending otherwise turns a clear message into a confusing error.
    gov.observe({ status: 'rejected', resetsAt: now / 1000 + 600, rateLimitType: 'five_hour', isUsingOverage: false });
    expect(gov.admit({ background: false }).admit).toBe(false);
  });

  it('says when it will come back', () => {
    gov.observe({ status: 'rejected', resetsAt: now / 1000 + 600, rateLimitType: 'five_hour', isUsingOverage: false });
    expect(gov.admit({ background: true }).reason).toMatch(/10 min/);
  });

  it('reopens once the window reset time has passed', () => {
    let clock = now;
    const g = new QuotaGovernor({ now: () => clock });
    g.observe({ status: 'rejected', resetsAt: now / 1000 + 60, rateLimitType: 'five_hour', isUsingOverage: false });
    expect(g.admit({ background: true }).admit).toBe(false);
    clock = now + 120_000;
    expect(g.admit({ background: true }).admit).toBe(true);
  });
});

describe('the windows are tracked separately', () => {
  it('keeps five_hour and seven_day at the same time', () => {
    /**
     * `observe` used to assign to a single `latest`, so the two windows the CLI
     * reports overwrote each other and the governor budgeted against whichever
     * event happened to arrive last. The owner was at 73% of one and 89% of the
     * other; only one of those was ever visible.
     */
    gov.observe({ status: 'allowed', resetsAt: soon, rateLimitType: 'five_hour', isUsingOverage: false });
    gov.observe({ status: 'allowed_warning', resetsAt: soon, rateLimitType: 'seven_day', isUsingOverage: false });

    expect(gov.windows().map((w) => w.rateLimitType).sort()).toEqual(['five_hour', 'seven_day']);
  });

  it('refuses when ANY window is exhausted, not only the newest', () => {
    // The five-hour window resetting does not give back the week.
    gov.observe({ status: 'rejected', resetsAt: now / 1000 + 600, rateLimitType: 'seven_day', isUsingOverage: false });
    gov.observe({ status: 'allowed', resetsAt: soon, rateLimitType: 'five_hour', isUsingOverage: false });

    expect(gov.admit({ background: true }).admit).toBe(false);
  });

  it('warns about the window that is actually under pressure', () => {
    gov.observe({ status: 'allowed', resetsAt: soon, rateLimitType: 'five_hour', isUsingOverage: false });
    gov.observe({ status: 'allowed_warning', resetsAt: soon, rateLimitType: 'seven_day', isUsingOverage: false });

    expect(gov.admit({ background: true }).warning).toMatch(/seven_day/);
  });

  it('forgets a window once it has rolled', () => {
    let clock = now;
    const g = new QuotaGovernor({ now: () => clock });
    g.observe({ status: 'rejected', resetsAt: now / 1000 + 60, rateLimitType: 'five_hour', isUsingOverage: false });
    g.observe({ status: 'allowed', resetsAt: now / 1000 + 99_999, rateLimitType: 'seven_day', isUsingOverage: false });

    clock = now + 120_000;
    expect(g.admit({ background: true }).admit).toBe(true);
    expect(g.windows().map((w) => w.rateLimitType)).toEqual(['seven_day']);
  });

  it('reports overage, because it changes what the numbers mean', () => {
    gov.observe({ status: 'allowed_warning', resetsAt: soon, rateLimitType: 'seven_day', isUsingOverage: true });
    expect(gov.admit({ background: true }).warning).toMatch(/overage/i);
  });
});
