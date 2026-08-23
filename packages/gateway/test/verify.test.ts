import { describe, it, expect } from 'vitest';
import { formatVerifyReport, type VerifyResult } from '../src/cli/verify.js';

const r = (gate: string, state: VerifyResult['state'], detail = 'x'): VerifyResult => ({ gate, state, detail });

describe('formatVerifyReport', () => {
  it('never reports skipped as passed', () => {
    // A verifier that returns green because it had nothing to check converts an
    // open question into a false answer.
    const out = formatVerifyReport([r('Telegram', 'skipped'), r('Discord', 'skipped')]);
    expect(out).toMatch(/skipped is not passed/i);
    expect(out).not.toMatch(/every gate verified/i);
  });

  it('only claims everything is verified when nothing was skipped', () => {
    expect(formatVerifyReport([r('Telegram', 'passed'), r('Sandbox', 'passed')]))
      .toMatch(/every gate verified/i);
  });

  it('leads with failures when there are any', () => {
    expect(formatVerifyReport([r('Telegram', 'failed'), r('Sandbox', 'passed')]))
      .toMatch(/1 gate failing/i);
  });

  it('counts plurals correctly', () => {
    expect(formatVerifyReport([r('a', 'failed'), r('b', 'failed')])).toMatch(/2 gates failing/i);
  });

  it('distinguishes the three states visually', () => {
    const out = formatVerifyReport([r('a', 'passed'), r('b', 'failed'), r('c', 'skipped')]);
    expect(out).toContain('✓');
    expect(out).toContain('✗');
    expect(out).toContain('·');
  });

  it('shows the detail for every gate, so a failure is actionable', () => {
    expect(formatVerifyReport([r('Telegram', 'failed', 'token rejected')])).toContain('token rejected');
  });
});
