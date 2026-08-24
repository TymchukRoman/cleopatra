import { describe, it, expect } from 'vitest';
import { Store } from '../src/store/store.js';
import {
  readPreferences, writePreferences, digestExpression, DEFAULT_PREFERENCES,
} from '../src/store/preferences.js';

/**
 * Quiet hours, timezone and digest time.
 *
 * `cleopatra-decisions.md` carried these as "[open] … confirm at onboarding
 * rather than guess in code" from the beginning. The guess was made in code
 * anyway and there was no way to change any of it without editing a source file.
 */

describe('preferences', () => {
  it('starts at the values that used to be hardcoded', () => {
    // Deliberately unchanged. The point is that they are now *defaults*, not
    // that they were wrong.
    const store = Store.open(':memory:');
    expect(readPreferences(store)).toEqual(DEFAULT_PREFERENCES);
  });

  it('round-trips a change', () => {
    const store = Store.open(':memory:');
    writePreferences(store, {
      ...DEFAULT_PREFERENCES, timezone: 'Europe/Lisbon', quietStart: '23:30', digestHour: 6,
    });

    const read = readPreferences(store);
    expect(read.timezone).toBe('Europe/Lisbon');
    expect(read.quietStart).toBe('23:30');
    expect(read.digestHour).toBe(6);
  });

  it('refuses a time that is not a time, rather than writing half of it', () => {
    // All or nothing: a rejected quiet-hour must not leave a new timezone
    // applied and the pair inconsistent.
    const store = Store.open(':memory:');
    expect(() => writePreferences(store, {
      ...DEFAULT_PREFERENCES, timezone: 'Europe/Lisbon', quietEnd: '25:00',
    })).toThrow();
    expect(readPreferences(store).timezone).toBe(DEFAULT_PREFERENCES.timezone);
  });

  it('falls back one field at a time when a row is corrupt', () => {
    /**
     * A bad value written by hand must not take the others down with it, and
     * must never throw during boot: absence — and nonsense — is a state, not an
     * exception (D-36).
     */
    const store = Store.open(':memory:');
    store.setSetting('timezone', 'Europe/Lisbon');
    store.setSetting('quiet.start', 'nonsense');

    const read = readPreferences(store);
    expect(read.timezone).toBe('Europe/Lisbon');
    expect(read.quietStart).toBe(DEFAULT_PREFERENCES.quietStart);
  });

  it('builds the digest cron from the time, so there is one source of truth', () => {
    expect(digestExpression({ ...DEFAULT_PREFERENCES, digestHour: 6, digestMinute: 5 }))
      .toBe('5 6 * * *');
    // The default is exactly the literal it replaced.
    expect(digestExpression(DEFAULT_PREFERENCES)).toBe('30 7 * * *');
  });
});
