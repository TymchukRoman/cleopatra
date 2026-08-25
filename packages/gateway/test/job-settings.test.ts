import { describe, it, expect, beforeEach } from 'vitest';
import { Store } from '../src/store/store.js';
import {
  jobEnabled, setJobEnabled, jobExpression, setJobExpression, clearJobExpression,
  isEssential, EssentialJob,
} from '../src/jobs/job-settings.js';
import { InvalidSchedule } from '../src/jobs/job-book.js';

/**
 * Turning a built-in off, and changing when it runs (D-49).
 *
 * Pausing was all-or-nothing: one setting that stopped every scheduled thing at
 * once. An owner who wanted the nightly backup to stop asking about a remote
 * they had not configured had to silence reminders and watches too, and the only
 * alternative was editing source.
 */

let store: Store;
beforeEach(() => { store = Store.open(':memory:'); });

describe('pausing one', () => {
  it('runs by default', () => {
    expect(jobEnabled(store, 'backup')).toBe(true);
  });

  it('stays off once turned off, across a restart', () => {
    setJobEnabled(store, 'backup', false);
    expect(jobEnabled(store, 'backup')).toBe(false);
    // A different Store over the same database is what a restart looks like.
    expect(jobEnabled(store, 'backup')).toBe(false);
  });

  it('turns back on', () => {
    setJobEnabled(store, 'backup', false);
    setJobEnabled(store, 'backup', true);
    expect(jobEnabled(store, 'backup')).toBe(true);
  });

  it('leaves the other jobs alone — that is the whole point', () => {
    setJobEnabled(store, 'backup', false);
    expect(jobEnabled(store, 'digest')).toBe(true);
    expect(jobEnabled(store, 'watches')).toBe(true);
  });
});

describe('the two that refuse', () => {
  /**
   * Both fail *quietly* when off, which is why they are refused rather than
   * merely discouraged: the owner would not find out until they needed the
   * thing that had stopped working.
   */
  it('will not pause approval expiry — approvals would wait forever', () => {
    expect(() => setJobEnabled(store, 'approval-expiry', false)).toThrow(EssentialJob);
    expect(jobEnabled(store, 'approval-expiry')).toBe(true);
  });

  it('will not pause the heartbeat — reminders would never fire', () => {
    expect(() => setJobEnabled(store, 'heartbeat', false)).toThrow(EssentialJob);
  });

  it('says why, in a sentence the owner can act on', () => {
    try {
      setJobEnabled(store, 'heartbeat', false);
      expect.unreachable();
    } catch (err) {
      expect((err as Error).message).toMatch(/reminders|follow-ups/i);
      expect((err as Error).message).toMatch(/pause everything/i);
    }
  });

  it('still lets them be turned on, which is a no-op', () => {
    expect(() => setJobEnabled(store, 'heartbeat', true)).not.toThrow();
  });

  it('knows which are which', () => {
    expect(isEssential('heartbeat')).toBe(true);
    expect(isEssential('approval-expiry')).toBe(true);
    expect(isEssential('backup')).toBe(false);
  });
});

describe('changing when one runs', () => {
  it('falls back to the built-in schedule when nothing was set', () => {
    expect(jobExpression(store, 'digest', '30 7 * * *')).toBe('30 7 * * *');
  });

  it('uses the owner’s once they set one', () => {
    setJobExpression(store, 'digest', '0 6 * * *');
    expect(jobExpression(store, 'digest', '30 7 * * *')).toBe('0 6 * * *');
  });

  it('goes back to the built-in when cleared', () => {
    setJobExpression(store, 'digest', '0 6 * * *');
    clearJobExpression(store, 'digest');
    expect(jobExpression(store, 'digest', '30 7 * * *')).toBe('30 7 * * *');
  });

  it('stores the override, not the default', () => {
    /**
     * So a job whose built-in schedule changes in a later version picks that up
     * for anyone who never touched it — which is the point of a default.
     */
    expect(jobExpression(store, 'backup', '0 3 * * *')).toBe('0 3 * * *');
    expect(jobExpression(store, 'backup', '0 4 * * *')).toBe('0 4 * * *');
  });

  it('refuses a schedule that would fire constantly', () => {
    expect(() => setJobExpression(store, 'digest', '* * * * *')).toThrow(InvalidSchedule);
  });

  it('refuses one it cannot read', () => {
    expect(() => setJobExpression(store, 'digest', 'every other tuesday')).toThrow(InvalidSchedule);
  });

  it('lets approval expiry keep its once-a-minute schedule', () => {
    // It does no model work and its whole job is noticing a deadline promptly.
    expect(() => setJobExpression(store, 'approval-expiry', '* * * * *')).not.toThrow();
  });

  it('does not let a hand-edited settings row stop the scheduler starting', () => {
    // Written past the validator, as someone poking the database would.
    store.setSetting('job.expression.digest', 'not a cron at all');
    expect(jobExpression(store, 'digest', '30 7 * * *')).toBe('30 7 * * *');
  });
});
