/**
 * Has this job actually been running? (D-52)
 *
 * The question the Jobs badge asks, the catch-up sweep asks at boot, and the
 * attention band on Home asks on every render. It used to be answered from
 * `Cron.previousRun()`, which is the last time *that object* fired — `null` for
 * one constructed at boot and not yet come round. So:
 *
 *   - every job read as healthy for one interval after every restart;
 *   - a weekly job read as healthy for a week after every restart;
 *   - and a sweep that ran at boot, when every cron is freshly constructed,
 *     found nothing wrong no matter what had been missed.
 *
 * The schedule is the source of truth, not the object's firing history. Two
 * future occurrences give the interval; the interval gives the occurrences that
 * have already gone by, whether or not this process was alive for them.
 */

/** Only what is needed, so a test can pass a real `Cron` or a fake. */
export interface ScheduleLike {
  nextRun(from?: Date): Date | null;
}

/**
 * The gap between occurrences, from the schedule itself.
 *
 * Two consecutive future runs rather than one past and one future, because the
 * past one is the thing that is not reliably available. Irregular schedules —
 * weekdays only, the last day of a month — have no single interval, and this
 * takes the next gap as representative. That is an approximation, and the
 * lenience below is what makes it safe: being wrong by one interval costs a
 * badge that appears a turn late, not a false alarm.
 */
function interval(schedule: ScheduleLike, now: number): { next: number; gap: number } | null {
  // Anchored to the caller's clock, not the wall clock. Reading `Date.now()`
  // inside here would make this a function of the time it happens to run at,
  // and its tests would pass today and rot tomorrow.
  const next = schedule.nextRun(new Date(now));
  if (!next) return null;
  const following = schedule.nextRun(next);
  if (!following) return null;

  const gap = following.getTime() - next.getTime();
  return gap > 0 ? { next: next.getTime(), gap } : null;
}

/**
 * Have the last two scheduled times passed without this job running?
 *
 * Two rather than one on purpose: a job whose turn came round while the process
 * was restarting is not broken, and a check that flagged it would produce a
 * warning after every restart — which is how a warning becomes something the
 * owner clicks past without reading.
 *
 * A job that has never run is never overdue. "Never ran because it is new" and
 * "never ran because it is broken" are indistinguishable from here, and a fresh
 * install that greets its owner with five warnings has chosen the wrong one.
 * `lastError` is what reports a job that is genuinely failing from the start.
 */
export function isOverdue(
  schedule: ScheduleLike,
  lastRun: string | null,
  now: number = Date.now(),
): boolean {
  if (!lastRun) return false;

  const ran = Date.parse(lastRun);
  if (Number.isNaN(ran)) return false;

  const window = interval(schedule, now);
  if (!window) return false;

  /**
   * The most recent occurrence that has already passed, then one before it.
   *
   * `ran < deadline` is the whole test. An explicit `now > previous` guard was
   * tried and removed: it is implied — `previous` is derived from the next run
   * *after now* — and on an exact boundary it read as false and let an hour of
   * missed quarter-hourly turns pass for healthy.
   */
  const previous = window.next - window.gap;
  const deadline = previous - window.gap;
  return ran < deadline;
}
