/**
 * Work missed while she was off (D-52).
 *
 * croner fires on a timer and has no memory: a scheduled time that passes while
 * the process is down is never fired and never mentioned again. A laptop that
 * sleeps overnight and wakes at 09:00 gets no 07:30 digest, no watch sweep since
 * the evening, and no 03:00 backup — and none of the three says so, because a
 * job that never ran looks exactly like a job with nothing to report. That is
 * the failure mode the whole monitoring product cannot afford.
 *
 * `overdue` was already computed, for a badge on the Jobs screen. This decides
 * what to do about it at boot, and is kept separate from the `Scheduler` for
 * one reason: the scheduler needs a dozen collaborators to construct and this
 * needs none, so the rule can be stated as a list of cases instead of a mock.
 */

/**
 * Jobs that are not worth catching up.
 *
 * Both fire on the order of minutes, so being late is self-correcting — the
 * next tick is closer than the catch-up would be useful. They are also the two
 * that already skip narration, and a boot that produced two cards nobody reads
 * would make the ones that matter harder to see.
 */
export const CATCH_UP_SKIP: readonly string[] = ['heartbeat', 'approval-expiry'];

export interface CatchUpCandidate {
  name: string;
  /** The last two scheduled times passed without it running. */
  overdue: boolean;
  /** False when the owner paused this one on its own. */
  enabled: boolean;
}

/**
 * Which jobs should be run once, now, because their turn was missed.
 *
 * Once each, however many turns were missed: a week away does not mean seven
 * digests, and `overdue` is a boolean rather than a count for exactly that
 * reason. The owner wants this morning's, not a backlog of stale ones.
 */
export function needsCatchUp(jobs: CatchUpCandidate[], paused: boolean): string[] {
  // Pause means pause (Concerns §16). A restart is not consent to run
  // everything that was paused through.
  if (paused) return [];

  return jobs
    .filter((j) => j.overdue && j.enabled && !CATCH_UP_SKIP.includes(j.name))
    .map((j) => j.name);
}
