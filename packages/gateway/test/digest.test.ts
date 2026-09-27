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

/**
 * The morning is the only surface that reaches anybody on the day a passport
 * expires — every other one has to be opened first, and nobody opens a list of
 * appliances on a Tuesday. So the phrasing matters more here than anywhere:
 * "expires in 12 days" and "expired 12 days ago" are the same number and
 * opposite situations.
 */
describe('a year ago today', () => {
  it('says how long ago, worked out from the entry rather than assumed', () => {
    const d = composeDigest({
      ...base(),
      onThisDay: [{ kind: 'link', at: '2024-08-24T10:00:00.000Z', what: 'That article on caching' }],
    });
    const line = d.items.find((i) => /caching/.test(i.text))!.text;
    expect(line).toMatch(/^2 years ago today/);
  });

  it('takes one, never a list — it is the thing you read if still reading', () => {
    const d = composeDigest({
      ...base(),
      onThisDay: [
        { kind: 'link', at: '2025-08-24T10:00:00.000Z', what: 'One' },
        { kind: 'link', at: '2025-08-24T11:00:00.000Z', what: 'Two' },
      ],
    });
    expect(d.items.filter((i) => /^1 year ago/.test(i.text))).toHaveLength(1);
    expect(d.items.some((i) => /Two/.test(i.text))).toBe(false);
  });

  it('is not on its own a reason to send a morning', () => {
    // A digest whose only content is a nice memory is a daily message that is
    // usually furniture, and that is how the one that matters gets missed.
    const d = composeDigest({
      ...base(),
      onThisDay: [{ kind: 'link', at: '2025-08-24T10:00:00.000Z', what: 'A memory' }],
    });
    expect(d.quiet).toBe(true);
  });

  it('can be turned off like any other topic', () => {
    const d = composeDigest({
      ...base(),
      onThisDay: [{ kind: 'link', at: '2025-08-24T10:00:00.000Z', what: 'A memory' }],
      suppressed: ['onthisday'],
    });
    expect(d.items.some((i) => /A memory/.test(i.text))).toBe(false);
  });
});
