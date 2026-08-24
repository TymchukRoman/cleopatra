import { useEffect, useRef, useState } from 'react';

/**
 * Driving the dashboard from the keyboard (D-49).
 *
 * ⌘K proved the appetite: it is how the palette gets used, and nobody reaches
 * for the mouse to open it. Everything else on the dashboard was mouse-only,
 * which makes the fast path an island.
 *
 * ## Never steal a key from someone who is typing
 *
 * The rule this whole file is built around. A single-key shortcut that fires
 * inside a text field is not a shortcut, it is a bug that eats your sentence —
 * and it is the reason most apps give up on them. So every handler checks what
 * has focus first, and an editable element wins every time.
 *
 * ## `g` then a letter, rather than a modifier
 *
 * Modifier combinations collide with the browser's and the OS's, and the ones
 * that do not are already taken by something. A two-key sequence collides with
 * nothing, is what people who use keyboards already expect from Gmail and
 * GitHub, and needs no chord.
 */

/** Is the thing with focus something the owner is typing into? */
export function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

/**
 * How long a `g` stays armed.
 *
 * Long enough not to require a chord, short enough that a `g` typed and
 * abandoned does not turn the next unrelated keystroke into a navigation. A
 * second is about the gap at which a sequence stops feeling like one.
 */
const SEQUENCE_MS = 1000;

export interface GlobalKeyHandlers {
  /** `g` then this letter goes there. */
  destinations: Record<string, string>;
  onGo: (id: string) => void;
  onPalette: () => void;
  onHelp: () => void;
}

export function useGlobalKeys(handlers: GlobalKeyHandlers): void {
  // Held in a ref so re-registering the listener on every render is unnecessary
  // and a pending `g` survives a re-render that would otherwise cancel it.
  const armed = useRef<number | null>(null);
  const latest = useRef(handlers);
  latest.current = handlers;

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent): void {
      const { destinations, onGo, onPalette, onHelp } = latest.current;

      // ⌘K / Ctrl-K works while typing, deliberately: it is a chord, it collides
      // with nothing, and wanting the palette mid-sentence is common.
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        onPalette();
        return;
      }

      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (isTyping(e.target)) return;

      if (armed.current !== null && Date.now() - armed.current < SEQUENCE_MS) {
        armed.current = null;
        const destination = destinations[e.key.toLowerCase()];
        if (destination) {
          e.preventDefault();
          onGo(destination);
        }
        return;
      }
      armed.current = null;

      switch (e.key) {
        case 'g':
          armed.current = Date.now();
          break;
        case '/':
          // The search key everywhere on the web. Opening the palette rather
          // than a box on this page keeps one search affordance rather than two.
          e.preventDefault();
          onPalette();
          break;
        case '?':
          e.preventDefault();
          onHelp();
          break;
        default:
          break;
      }
    }

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
}

/**
 * `j` / `k` through a list, `Enter` to open the one you are on.
 *
 * Returns the active index and the props a row needs. The list owns its own
 * data, so this deliberately knows only how many rows there are — a hook that
 * also held the items would have to be told about every list's shape.
 *
 * `-1` means nothing is active, which is the state on arrival: pre-selecting the
 * first row means `Enter` does something before the owner has aimed at anything.
 */
export function useListKeys(count: number, onOpen?: (index: number) => void): {
  active: number;
  setActive: (index: number) => void;
} {
  const [active, setActive] = useState(-1);
  const latest = useRef({ count, onOpen, active });
  latest.current = { count, onOpen, active };

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent): void {
      const current = latest.current;
      if (isTyping(e.target)) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (current.count === 0) return;

      if (e.key === 'j' || e.key === 'ArrowDown') {
        e.preventDefault();
        setActive((a) => Math.min(a + 1, current.count - 1));
      } else if (e.key === 'k' || e.key === 'ArrowUp') {
        e.preventDefault();
        // Back past the top clears the selection rather than sticking at zero,
        // so there is a way out of the list without reaching for the mouse.
        setActive((a) => Math.max(a - 1, -1));
      } else if (e.key === 'Enter' && current.active >= 0) {
        e.preventDefault();
        current.onOpen?.(current.active);
      } else if (e.key === 'Escape') {
        setActive(-1);
      }
    }

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // A list that shrank under the cursor — a filter narrowing — must not leave
  // the selection pointing past the end.
  useEffect(() => {
    setActive((a) => (a >= count ? count - 1 : a));
  }, [count]);

  return { active, setActive };
}

/**
 * The shortcuts, as data.
 *
 * Rendered by the help sheet and used as the source for the `g` table, so the
 * two cannot disagree — a help screen that lists a key which does nothing is
 * worse than no help screen.
 */
export const SHORTCUTS: { keys: string; what: string }[] = [
  { keys: '⌘K', what: 'Open the palette — capture, ask, or go' },
  { keys: '/', what: 'The same, from the keyboard' },
  { keys: 'g h', what: 'Home' },
  { keys: 'g c', what: 'Chat' },
  { keys: 'g s', what: 'Search' },
  { keys: 'g a', what: 'Approvals' },
  { keys: 'g w', what: 'Watches' },
  { keys: 'g j', what: 'Jobs' },
  { keys: 'g l', what: 'Links' },
  { keys: 'g m', what: 'Memory' },
  { keys: 'g ,', what: 'Settings' },
  { keys: 'j / k', what: 'Move down and up a list' },
  { keys: 'Enter', what: 'Open what is selected' },
  { keys: 'Esc', what: 'Close, or clear the selection' },
  { keys: '?', what: 'This list' },
];

/** The `g`-sequence table, derived from the same source the help sheet renders. */
export const GO_KEYS: Record<string, string> = {
  h: 'home',
  c: 'chat',
  s: 'search',
  a: 'approvals',
  w: 'watches',
  j: 'jobs',
  l: 'links',
  m: 'memory',
  ',': 'settings',
};
