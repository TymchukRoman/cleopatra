import { describe, it, expect } from 'vitest';
import { needsCatchUp, CATCH_UP_SKIP } from '../src/jobs/catch-up.js';

/**
 * Work missed while she was off (D-52).
 *
 * croner fires on a timer, so a scheduled time that passes while the process is
 * down is simply never fired. A machine that restarts at 08:00 gets no 07:30
 * digest that day, no watch sweep since the evening, and — worst of the three,
 * because it is silent and cumulative — no nightly backup. Nothing reports this:
 * a job that never ran and a job with nothing to say look identical.
 *
 * `overdue` was already computed for the Jobs screen. This is the same fact,
 * used at boot to do something about it instead of only drawing a badge.
 */

const job = (over: Partial<Parameters<typeof needsCatchUp>[0][number]> = {}) => ({
  name: 'digest', overdue: true, enabled: true, ...over,
});

describe('deciding what to catch up on', () => {
  it('catches up a job whose turn passed while she was down', () => {
    expect(needsCatchUp([job()], false)).toEqual(['digest']);
  });

  it('leaves alone a job that ran when it should have', () => {
    expect(needsCatchUp([job({ overdue: false })], false)).toEqual([]);
  });

  it('does nothing at all while background work is paused', () => {
    // Pause means pause. A restart is not consent to run everything at once.
    expect(needsCatchUp([job()], true)).toEqual([]);
  });

  it('respects a job the owner paused individually', () => {
    expect(needsCatchUp([job({ enabled: false })], false)).toEqual([]);
  });

  it('skips the jobs that fire often enough to fix themselves', () => {
    // The heartbeat runs every five minutes and approval-expiry every minute.
    // Catching either up at boot buys a few minutes and costs a card.
    const jobs = [...CATCH_UP_SKIP].map((name) => job({ name }));
    expect(needsCatchUp(jobs, false)).toEqual([]);
  });

  it('catches up several, in the order they were declared', () => {
    const jobs = [job({ name: 'watches' }), job({ name: 'backup' }), job({ name: 'digest' })];
    expect(needsCatchUp(jobs, false)).toEqual(['watches', 'backup', 'digest']);
  });

  it('runs each missed job once, however many turns it missed', () => {
    // A week off does not mean seven digests. `overdue` is a boolean for
    // exactly this reason: the owner wants today's, not a backlog.
    expect(needsCatchUp([job()], false)).toEqual(['digest']);
  });
});
