import { describe, it, expect } from 'vitest';
import { composeDigest, shouldReport, type DigestInput } from '../src/jobs/digest.js';

const base = (): DigestInput => ({
  date: new Date('2026-08-24T07:00:00+03:00'),
  timezone: 'Europe/Kyiv',
  calendar: { status: 'unconfigured' },
  followUpsDue: [],
  watchChanges: [],
  activity: { tasksRun: 0, failures: 0, tokensUsed: 0, approvalsPending: 0 },
});

describe('composeDigest', () => {
  it('leads with what needs a decision', () => {
    const d = composeDigest({
      ...base(),
      followUpsDue: [{ what: 'Chase the invoice', due: 'today' }],
      activity: { tasksRun: 14, failures: 1, tokensUsed: 92_000, approvalsPending: 2 },
    });
    expect(d.items[0]?.text).toMatch(/approval/i);
  });

  it('always ends with the ops footer', () => {
    const d = composeDigest({ ...base(), activity: { tasksRun: 14, failures: 1, tokensUsed: 92_000, approvalsPending: 0 } });
    expect(d.footer).toMatch(/14/);
    expect(d.footer).toMatch(/1 failure/);
  });

  it('caps at six items — a front page, not a log', () => {
    const d = composeDigest({
      ...base(),
      watchChanges: Array.from({ length: 20 }, (_, i) => ({ what: `Page ${i}`, detail: 'changed' })),
    });
    expect(d.items.length).toBeLessThanOrEqual(6);
  });

  it('says calendar is not set up without treating it as an error', () => {
    const d = composeDigest(base());
    expect(JSON.stringify(d)).not.toMatch(/error|fail(ed)?\b/i);
  });

  it('is honest when there is nothing to say', () => {
    const d = composeDigest(base());
    expect(d.items.length).toBe(0);
    expect(d.quiet).toBe(true);
  });
});

describe('shouldReport — monitoring is silent by default (Blueprint §3)', () => {
  it('says nothing when the value has not changed', () => {
    expect(shouldReport({ previous: 'abc', current: 'abc' }).report).toBe(false);
  });

  it('reports a change', () => {
    expect(shouldReport({ previous: 'abc', current: 'xyz' }).report).toBe(true);
  });

  it('does not report the first observation — there is no change yet', () => {
    // Otherwise every new monitor fires once for no reason, which is exactly the
    // noise that makes people stop reading them.
    expect(shouldReport({ previous: null, current: 'abc' }).report).toBe(false);
  });

  it('does not report a change below the threshold', () => {
    expect(shouldReport({ previous: '100', current: '101', numericThreshold: 5 }).report).toBe(false);
  });

  it('reports a numeric change above the threshold', () => {
    expect(shouldReport({ previous: '100', current: '140', numericThreshold: 5 }).report).toBe(true);
  });

  it('explains what changed, not just that it did', () => {
    const r = shouldReport({ previous: '100', current: '140', numericThreshold: 5 });
    expect(r.summary).toContain('100');
    expect(r.summary).toContain('140');
  });
});
