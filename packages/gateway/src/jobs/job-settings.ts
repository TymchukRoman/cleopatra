import { Cron } from 'croner';

import { MIN_INTERVAL_MS, InvalidSchedule } from './job-book.js';
import type { Store } from '../store/store.js';

/**
 * Per-job control over the built-ins (D-49).
 *
 * Pausing was all-or-nothing: one `paused` setting that stopped every scheduled
 * thing at once. So an owner who wanted the nightly backup to stop asking about
 * a remote they had not configured had to silence the reminders and the watches
 * as well — and the only alternative was editing source.
 *
 * The owner's own automations already had `enabled` per job. This gives the
 * six built-ins the same, plus a schedule they can change, without turning them
 * into rows in `custom_jobs` — they are code, not data, and a "delete" that a
 * restart undoes is worse than a refusal.
 *
 * ## Two of them cannot be turned off
 *
 * `approval-expiry` ages pending tier-3 requests (D-15); with it off, an
 * approval raised at midnight waits forever and the run behind it never
 * resumes. `heartbeat` is what fires reminders and follow-ups at all — off, the
 * whole *monitor* pillar silently stops.
 *
 * Both would fail *quietly*, which is the reason they are refused rather than
 * merely discouraged: the owner would not find out until they needed the thing
 * that no longer worked. Everything else pauses freely.
 */

/** Jobs whose absence breaks a promise made elsewhere. */
export const ESSENTIAL_JOBS = ['approval-expiry', 'heartbeat'] as const;

export function isEssential(name: string): boolean {
  return (ESSENTIAL_JOBS as readonly string[]).includes(name);
}

export class EssentialJob extends Error {
  constructor(name: string) {
    super(
      name === 'approval-expiry'
        ? 'Approval expiry cannot be paused — pending requests would wait forever and '
          + 'the runs behind them would never resume.'
        : 'The heartbeat cannot be paused — it is what raises reminders and follow-ups. '
          + 'Pause everything from the top of this page instead, which is reversible in one click.',
    );
    this.name = 'EssentialJob';
  }
}

/** Whether a built-in job should run. Absent means yes. */
export function jobEnabled(store: Store, name: string): boolean {
  if (isEssential(name)) return true;
  return store.getSetting(`job.enabled.${name}`) !== 'false';
}

export function setJobEnabled(store: Store, name: string, enabled: boolean): void {
  if (isEssential(name) && !enabled) throw new EssentialJob(name);
  store.setSetting(`job.enabled.${name}`, enabled ? 'true' : 'false');
}

/**
 * The schedule a built-in actually runs on.
 *
 * The override is stored rather than the default, so a job whose built-in
 * schedule changes in a later version picks that up for anyone who never
 * touched it — which is the point of having a default at all.
 */
export function jobExpression(store: Store, name: string, fallback: string): string {
  const override = store.getSetting(`job.expression.${name}`);
  if (!override) return fallback;
  // Validated on the way in, and re-checked here: a settings row edited by hand
  // must not stop the scheduler from starting.
  try {
    new Cron(override, { paused: true });
    return override;
  } catch {
    return fallback;
  }
}

/**
 * Validates and stores a new schedule for a built-in.
 *
 * The same floor as an owner-written automation, and for the same reason:
 * anything firing faster than every fifteen minutes spends a week of quota
 * overnight with nobody watching. `approval-expiry` is the deliberate
 * exception — it runs every minute, does no model work at all, and its whole
 * job is to notice a deadline promptly.
 */
export function setJobExpression(store: Store, name: string, expression: string, timezone?: string): void {
  let cron: Cron;
  try {
    cron = new Cron(expression, { timezone: timezone ?? 'UTC', paused: true });
  } catch {
    throw new InvalidSchedule(`"${expression}" is not a schedule I can read.`);
  }

  const first = cron.nextRun();
  const second = first ? cron.nextRun(first) : null;
  if (!first || !second) throw new InvalidSchedule(`"${expression}" never comes round again.`);

  if (!isEssential(name)) {
    const gap = second.getTime() - first.getTime();
    if (gap < MIN_INTERVAL_MS) {
      const minutes = Math.max(1, Math.round(gap / 60_000));
      throw new InvalidSchedule(
        `That would run every ${minutes === 1 ? 'minute' : `${minutes} minutes`}. `
        + 'The floor is every 15 — anything faster spends a week of quota overnight.',
      );
    }
  }

  store.setSetting(`job.expression.${name}`, expression.trim());
}

/** Puts a built-in back on its own schedule. */
export function clearJobExpression(store: Store, name: string): void {
  store.setSetting(`job.expression.${name}`, '');
}
