import { z } from 'zod';
import type { Store } from './store.js';

/**
 * The three settings that were hardcoded and shouldn't have been.
 *
 * `cleopatra-decisions.md` has carried "[open] Quiet hours, timezone, digest
 * time — confirm at onboarding rather than guess in code" since the roadmap was
 * written. The guess was made in code anyway: `Europe/Kyiv`, 22:00–08:00, and a
 * `30 7 * * *` cron literal. Sensible defaults, and nowhere to change any of
 * them without editing a source file.
 *
 * The defaults stay exactly as they were. What changes is that they are now
 * defaults rather than the only possible values, which is what the decision
 * asked for.
 */

export const Preferences = z.object({
  /** An IANA zone. Everything scheduled is local to the owner, not to UTC. */
  timezone: z.string().min(1).max(60),
  /** 24-hour `HH:MM`. Approval expiry pauses inside this window (D-15). */
  /**
   * Quiet until a moment, on top of the daily window (D-72).
   *
   * The window is a shape of the day — 22:00 to 08:00, every day. It could not
   * say "not today" or "until Friday", so the only way to go quiet for an
   * afternoon was to move the window and remember to move it back. ISO, or
   * empty for the ordinary case.
   */
  quietUntil: z.string().max(40).default(''),
  quietStart: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  quietEnd: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  /** When the morning digest is composed. */
  digestHour: z.number().int().min(0).max(23),
  digestMinute: z.number().int().min(0).max(59),
});

export type Preferences = z.infer<typeof Preferences>;

export const DEFAULT_PREFERENCES: Preferences = {
  timezone: 'Europe/Kyiv',
  // Empty is the ordinary case: quiet follows the daily window and nothing else.
  quietUntil: '',
  quietStart: '22:00',
  quietEnd: '08:00',
  digestHour: 7,
  digestMinute: 30,
};

/**
 * Reads them, falling back a field at a time.
 *
 * Per field rather than all-or-nothing: a bad `quietStart` written by hand into
 * the database must not take the timezone down with it, and a settings row that
 * cannot be parsed should degrade to the default rather than throw during boot
 * (D-36 — absence is a state, never an exception).
 */
export function readPreferences(store: Store): Preferences {
  const one = <K extends keyof Preferences>(key: K, raw: string | null): Preferences[K] => {
    if (raw === null) return DEFAULT_PREFERENCES[key];
    const value = typeof DEFAULT_PREFERENCES[key] === 'number' ? Number(raw) : raw;
    const parsed = Preferences.shape[key].safeParse(value);
    return parsed.success ? (parsed.data as Preferences[K]) : DEFAULT_PREFERENCES[key];
  };

  return {
    timezone: one('timezone', store.getSetting('timezone')),
    quietUntil: one('quietUntil', store.getSetting('quiet.until')),
    quietStart: one('quietStart', store.getSetting('quiet.start')),
    quietEnd: one('quietEnd', store.getSetting('quiet.end')),
    digestHour: one('digestHour', store.getSetting('digest.hour')),
    digestMinute: one('digestMinute', store.getSetting('digest.minute')),
  };
}

/** Validates the whole object, then writes. A half-applied change is worse. */
export function writePreferences(store: Store, input: unknown): Preferences {
  const prefs = Preferences.parse(input);
  store.setSetting('timezone', prefs.timezone);
  store.setSetting('quiet.until', prefs.quietUntil);
  store.setSetting('quiet.start', prefs.quietStart);
  store.setSetting('quiet.end', prefs.quietEnd);
  store.setSetting('digest.hour', String(prefs.digestHour));
  store.setSetting('digest.minute', String(prefs.digestMinute));
  return prefs;
}

/**
 * The digest's cron expression.
 *
 * Built rather than stored, so there is one representation of the time and it is
 * the one the owner typed. A cron string in the settings table would be a second
 * source of truth and the two would disagree within a week.
 */
export function digestExpression(prefs: Preferences): string {
  return `${prefs.digestMinute} ${prefs.digestHour} * * *`;
}
