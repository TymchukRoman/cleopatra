import { describe, it, expect } from 'vitest';
import { SHORTCUTS, GO_KEYS } from '../src/keys.js';
import { DESTINATIONS } from '../src/nav.js';

/**
 * The help sheet and the handler are one table (D-57).
 *
 * `keys.ts` claimed for some time that the `g` table was derived from the list
 * the help sheet renders — "so the two cannot disagree". It was not; they were
 * two literals side by side, and they disagreed the moment seven destinations
 * were added to one of them. This is the assertion that makes the claim true.
 */

describe('every advertised shortcut does something', () => {
  it('maps each "g x" in the help sheet to a real key in the table', () => {
    for (const shortcut of SHORTCUTS.filter((s) => s.keys.startsWith('g '))) {
      const key = shortcut.keys.slice(2);
      expect(GO_KEYS[key], `${shortcut.keys} is advertised but unhandled`).toBeDefined();
    }
  });

  it('advertises every key the table handles', () => {
    const advertised = new Set(
      SHORTCUTS.filter((s) => s.keys.startsWith('g ')).map((s) => s.keys.slice(2)),
    );
    for (const key of Object.keys(GO_KEYS)) {
      expect(advertised.has(key), `g ${key} works but is in no help sheet`).toBe(true);
    }
  });

  it('sends every shortcut to a destination that exists', () => {
    const ids = new Set(DESTINATIONS.map((d) => d.id));
    for (const [key, destination] of Object.entries(GO_KEYS)) {
      expect(ids.has(destination as never), `g ${key} → ${destination} is not a screen`).toBe(true);
    }
  });

  it('gives every destination a way in from the keyboard', () => {
    // The gap this closed: seven of sixteen screens needed the mouse, Activity
    // and Library among them.
    const reachable = new Set(Object.values(GO_KEYS));
    for (const destination of DESTINATIONS) {
      expect(reachable.has(destination.id), `${destination.id} has no shortcut`).toBe(true);
    }
  });

  it('binds each key once', () => {
    const keys = SHORTCUTS.filter((s) => s.keys.startsWith('g ')).map((s) => s.keys.slice(2));
    expect(new Set(keys).size).toBe(keys.length);
  });
});
