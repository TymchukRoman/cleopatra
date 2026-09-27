/**
 * Work that runs once, at a time (D-60).
 *
 * Automations were recurring only and `remind_me` merely notifies, so "draft
 * the summary at 5pm today" had nowhere to live. Blueprint §10 names one-off,
 * recurring and monitoring as the three shapes a scheduler needs; this was the
 * missing one.
 *
 * Kept as a decision rather than a timer, because a one-off cannot be trusted
 * to a `Cron` alone. The process restarts, and croner has no memory of a moment
 * that passed while it was down — the same hole `isOverdue` was written to
 * close for recurring jobs. So the state is derived from the row and the clock,
 * and the scheduler consults it rather than relying on having been alive.
 */

export type OneOffState =
  /** Not a one-off at all. */
  | 'recurring'
  /** Its moment has passed and it has not run. Run it now. */
  | 'due'
  /** Its moment is still ahead. */
  | 'waiting'
  /** It has run. It must never arm again. */
  | 'finished';

export function oneOffState(
  job: { runAt: string | null; lastRunAt: string | null },
  now: number = Date.now(),
): OneOffState {
  if (!job.runAt) return 'recurring';

  const at = Date.parse(job.runAt);
  /**
   * An unreadable time is treated as recurring, not as "fire immediately".
   *
   * A row damaged by hand should make the automation behave as it did before
   * one-offs existed, which is the least surprising failure available. Firing
   * on a date nobody can read is the worst one.
   */
  if (Number.isNaN(at)) return 'recurring';

  // Ran already: never again. A one-off that re-arms is a timer nobody asked
  // for, spending quota on a task whose moment has gone.
  if (job.lastRunAt) return 'finished';

  // Late is late, not cancelled — a moment missed while the machine was off is
  // still a moment the owner asked for (the catch-up sweep's own reasoning).
  return now >= at ? 'due' : 'waiting';
}
