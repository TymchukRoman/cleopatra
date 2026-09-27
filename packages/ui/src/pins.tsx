import {
  createContext, useCallback, useContext, useEffect, useMemo, useState,
  type ReactElement, type ReactNode,
} from 'react';
import { pins as pinsApi, type Pin } from './api.js';
import { Icon } from './design/icons.js';
import { IconAction, type MenuItem } from './ui/controls.js';

/**
 * Pins to Home (D-49), read once and shared.
 *
 * Home shows what is happening, which is the right default and is nobody's
 * choice. Pins are the one control that lets the owner say what belongs there.
 *
 * ## Two things were wrong with the old button
 *
 * **It did not know whether it was pinned.** State started at `idle` on every
 * mount and only became `pinned` if you pressed it, so a pinned watch showed a
 * button reading "Pin" and pressing it un-pinned the thing — the one control
 * whose entire job is to show a state, showing the wrong one. It read the list
 * on click and threw the answer away.
 *
 * **It was a text button in a row that had no room for one.** "Pin" / "Pinned"
 * / "Home is full" is three different widths in a list whose rows are already
 * full, and the widest of them is a sentence.
 *
 * So the list is fetched once, here, and every pin control reads it. That also
 * makes the cap honest: with the list in hand a full Home can say so before you
 * press anything rather than after.
 */

const MAX_PINS = 6;

interface PinsApi {
  pins: Pin[];
  isPinned: (href: string) => boolean;
  /** True when Home is full *and* this one is not already on it. */
  isFull: (href: string) => boolean;
  toggle: (pin: Pin) => Promise<void>;
  busy: boolean;
}

const PinsContext = createContext<PinsApi>({
  pins: [], isPinned: () => false, isFull: () => false, toggle: async () => {}, busy: false,
});

export function usePins(): PinsApi {
  return useContext(PinsContext);
}

export function PinsProvider({ children }: { children: ReactNode }): ReactElement {
  const [pins, setPins] = useState<Pin[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    void pinsApi.list()
      .then(({ pins: list }) => { if (live) setPins(list); })
      // A pin list that will not load is not worth an error state on every
      // screen that has a pin control. It reads as "nothing pinned".
      .catch(() => {});
    return () => { live = false; };
  }, []);

  const isPinned = useCallback(
    (href: string) => pins.some((p) => p.href === href),
    [pins],
  );

  const isFull = useCallback(
    (href: string) => pins.length >= MAX_PINS && !pins.some((p) => p.href === href),
    [pins],
  );

  const toggle = useCallback(async (pin: Pin) => {
    setBusy(true);
    try {
      const already = pins.some((p) => p.href === pin.href);
      const next = already ? pins.filter((p) => p.href !== pin.href) : [...pins, pin];
      // Said rather than silently dropping the oldest. A cap that quietly
      // evicts something is one that loses whatever you pinned first.
      if (next.length > MAX_PINS) return;
      await pinsApi.set(next);
      setPins(next);
    } catch {
      // Left as it was. The control still reflects the server's last known
      // answer, which is better than showing a change that did not happen.
    } finally {
      setBusy(false);
    }
  }, [pins]);

  const api = useMemo(
    () => ({ pins, isPinned, isFull, toggle, busy }),
    [pins, isPinned, isFull, toggle, busy],
  );

  return <PinsContext.Provider value={api}>{children}</PinsContext.Provider>;
}

/** The inline control: an icon that is lit when the thing is on Home. */
export function PinButton({ pin }: { pin: Pin }): ReactElement {
  const { isPinned, isFull, toggle, busy } = usePins();
  const on = isPinned(pin.href);
  const full = isFull(pin.href);

  return (
    <IconAction
      label={full ? `Home holds ${MAX_PINS} pins — unpin one first`
        : on ? 'Pinned to Home' : 'Pin to Home'}
      icon={Icon.pin({ size: 15 })}
      on={on}
      disabled={busy || full}
      onSelect={() => void toggle(pin)}
    />
  );
}

/**
 * The same thing as a menu item, for a row that has no space for another icon.
 *
 * The chat list is the case: its rows are 260px wide and already carry a title
 * that needs every pixel. The pin moves into `⋯` there, and the row itself
 * carries the state instead — see `.chat-list__item.is-pinned`.
 */
export function pinMenuItem(pin: Pin, api: PinsApi): MenuItem {
  const on = api.isPinned(pin.href);
  const full = api.isFull(pin.href);
  return {
    label: full ? `Home is full — unpin something first`
      : on ? 'Unpin from Home' : 'Pin to Home',
    icon: Icon.pin({ size: 15 }),
    disabled: api.busy || full,
    onSelect: () => void api.toggle(pin),
  };
}
