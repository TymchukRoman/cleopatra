import { describe, it, expect, beforeEach } from 'vitest';
import { QuotaGovernor } from '../src/quota/governor.js';

let gov: QuotaGovernor;
const now = 1_787_500_000_000;
beforeEach(() => { gov = new QuotaGovernor({ reserveFraction: 0.3, now: () => now }); });

describe('QuotaGovernor (D-09)', () => {
  it('admits owner-initiated work with no window data yet', () => {
    expect(gov.admit({ background: false }).admit).toBe(true);
  });

  it('admits background work with no window data yet', () => {
    expect(gov.admit({ background: true }).admit).toBe(true);
  });

  it('reads window state from the CLI rather than inferring it', () => {
    gov.observe({ status: 'allowed', resetsAt: now / 1000 + 3600, rateLimitType: 'five_hour', isUsingOverage: false });
    expect(gov.window()?.rateLimitType).toBe('five_hour');
  });

  it('treats allowed_warning as pressure, not as permission', () => {
    // Live runs return allowed_warning, a third value between allowed and
    // rejected. Testing status === 'allowed' would miss the early signal entirely.
    gov.observe({ status: 'allowed_warning', resetsAt: now / 1000 + 3600, rateLimitType: 'five_hour', isUsingOverage: false });
    expect(gov.admit({ background: true }).admit).toBe(false);
    expect(gov.admit({ background: false }).admit).toBe(true);
  });

  it('defers background work when the window is rejected, but never fails it', () => {
    gov.observe({ status: 'rejected', resetsAt: now / 1000 + 600, rateLimitType: 'five_hour', isUsingOverage: false });
    const d = gov.admit({ background: true });
    expect(d.admit).toBe(false);
    expect(d.reason).toMatch(/quota|window|reserve/i);
  });

  it('still refuses owner chat when the window is genuinely exhausted', () => {
    gov.observe({ status: 'rejected', resetsAt: now / 1000 + 600, rateLimitType: 'five_hour', isUsingOverage: false });
    expect(gov.admit({ background: false }).admit).toBe(false);
  });

  it('reopens once the window reset time has passed', () => {
    let clock = now;
    const g = new QuotaGovernor({ reserveFraction: 0.3, now: () => clock });
    g.observe({ status: 'rejected', resetsAt: now / 1000 + 60, rateLimitType: 'five_hour', isUsingOverage: false });
    expect(g.admit({ background: true }).admit).toBe(false);
    clock = now + 120_000;
    expect(g.admit({ background: true }).admit).toBe(true);
  });

  it('says something when it defers — silence is indistinguishable from a bug', () => {
    gov.observe({ status: 'rejected', resetsAt: now / 1000 + 600, rateLimitType: 'five_hour', isUsingOverage: false });
    expect(gov.admit({ background: true }).reason).toBeTruthy();
  });
});
