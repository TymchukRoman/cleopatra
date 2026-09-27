import { Cron } from 'croner';

/**
 * Scheduling primitives (Blueprint §3, Concerns §12).
 *
 * Timezone discipline is the whole job here. Store UTC, render local, and be
 * explicit about the zone in every cron definition — DST bugs in a *proactive*
 * agent do not produce a silent wrong answer, they produce a 5 a.m. wake-up
 * message. croner is used rather than node-cron precisely because it is
 * DST-correct by design.
 */

export interface QuietHours {
  /** "HH:MM" local to `timezone`. */
  start: string;
  end: string;
  timezone: string;
}

/**
 * Minutes past midnight, in a named zone.
 *
 * Exported so the watch window resolves hours the same way quiet hours does
 * (D-64). Two readers of "until six" that disagree is worse than either.
 */
export function minutesInZone(date: Date, timezone: string): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone, hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(date);
  const hour = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
  const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
  return hour * 60 + minute;
}

function parseHhMm(value: string): number {
  const [h = '0', m = '0'] = value.split(':');
  return Number(h) * 60 + Number(m);
}

/**
 * Start is inclusive, end exclusive — so a 22:00–08:00 window is quiet *at* 22:00
 * and awake *at* 08:00, with no minute belonging to both or neither.
 */
export function inQuietHours(at: Date, quiet: QuietHours): boolean {
  const now = minutesInZone(at, quiet.timezone);
  const start = parseHhMm(quiet.start);
  const end = parseHhMm(quiet.end);

  // Overnight windows wrap midnight, so the comparison flips.
  return start <= end ? now >= start && now < end : now >= start || now < end;
}

/** Next occurrence, or null for an expression that will never fire. */
export function nextFireTime(expression: string, timezone: string, from: Date = new Date()): Date | null {
  try {
    // A bad cron in one job definition must not take the whole scheduler down.
    const cron = new Cron(expression, { timezone, paused: true });
    return cron.nextRun(from) ?? null;
  } catch {
    return null;
  }
}

/** Owner-facing description. Never leaks cron syntax into the interface. */
export function describeSchedule(expression: string, timezone: string): string {
  const next = nextFireTime(expression, timezone);
  if (!next) return 'Never — this schedule is not valid.';

  const time = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone, hour: '2-digit', minute: '2-digit', hour12: false,
  }).format(next);
  const day = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone, weekday: 'long', day: 'numeric', month: 'long',
  }).format(next);

  return `Next at ${time} on ${day}`;
}
