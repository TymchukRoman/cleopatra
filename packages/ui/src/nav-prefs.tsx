import {
  createContext, useCallback, useContext, useEffect, useMemo, useState,
  type ReactElement, type ReactNode,
} from 'react';
import { nav as navApi } from './api.js';

/**
 * Which destinations the rail shows (owner-reported).
 *
 * Twenty destinations is more than most people use, and the rail is full at
 * that number — `tests/e2e/rail.test.ts` fails if a twenty-first is added. The
 * previous answer to "the rail is too long" was to argue about which screens
 * everybody needs. This is the better one: the owner says.
 *
 * ## Hidden means off the rail, not gone
 *
 * ⌘K still lists it, `g x` still goes there, a link into it still works, and
 * the creation manager still offers to take you. The rail is a shortcut bar,
 * and this is the owner choosing their shortcuts — not deleting parts of the
 * product. A setting that could make something unreachable is one people are
 * afraid to touch, and the point of this one is that it should feel cheap.
 *
 * Held here rather than fetched per screen so the rail does not flicker on
 * every navigation, and stored on the gateway rather than in this browser so
 * the choice follows the owner to their phone.
 */

interface NavPrefs {
  hidden: string[];
  /** False until the first read lands — the rail shows everything meanwhile. */
  loaded: boolean;
  setHidden: (hidden: string[]) => Promise<void>;
}

const NavContext = createContext<NavPrefs>({
  hidden: [], loaded: false, setHidden: async () => {},
});

export function useHiddenNav(): NavPrefs {
  return useContext(NavContext);
}

export function NavProvider({ children }: { children: ReactNode }): ReactElement {
  const [hidden, setLocal] = useState<string[]>([]);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let live = true;
    void navApi.get()
      .then(({ hidden: list }) => { if (live) setLocal(list); })
      // Showing everything is the right failure: a rail that lost a screen
      // because a request failed would look like the screen was removed.
      .catch(() => {})
      .finally(() => { if (live) setLoaded(true); });
    return () => { live = false; };
  }, []);

  const setHidden = useCallback(async (next: string[]) => {
    // Applied first, then saved. The switch has to move under the finger, and
    // the rail redrawing a beat later is what makes it feel like a setting
    // rather than a request.
    setLocal(next);
    try {
      await navApi.set(next);
    } catch {
      // Put it back rather than leaving the screen disagreeing with the server.
      await navApi.get().then(({ hidden: list }) => setLocal(list)).catch(() => {});
    }
  }, []);

  const value = useMemo(() => ({ hidden, loaded, setHidden }), [hidden, loaded, setHidden]);
  return <NavContext.Provider value={value}>{children}</NavContext.Provider>;
}
