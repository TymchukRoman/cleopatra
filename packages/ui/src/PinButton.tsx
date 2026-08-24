import { useState, type ReactElement } from 'react';
import { pins as pinsApi, type Pin } from './api.js';

/**
 * Pin something to Home (D-49).
 *
 * Home shows what is happening, which is the right default and is nobody's
 * choice. This is the one control that lets the owner say what belongs there —
 * the watch they check daily, the project they are in the middle of.
 *
 * Reads the list before writing rather than holding one in a store: pins are a
 * short list changed rarely from several screens, and a client-side cache would
 * be a synchronisation problem bought for nothing.
 */
export function PinButton({ pin }: { pin: Pin }): ReactElement {
  const [state, setState] = useState<'idle' | 'busy' | 'pinned' | 'full'>('idle');

  async function toggle(): Promise<void> {
    setState('busy');
    try {
      const { pins } = await pinsApi.list();
      const already = pins.some((p) => p.href === pin.href);

      const next = already
        ? pins.filter((p) => p.href !== pin.href)
        : [...pins, pin];

      if (next.length > 6) {
        // Said rather than silently dropping the oldest. A cap that quietly
        // evicts something is one that loses whatever you pinned first.
        setState('full');
        return;
      }

      await pinsApi.set(next);
      setState(already ? 'idle' : 'pinned');
    } catch {
      setState('idle');
    }
  }

  return (
    <button
      type="button"
      className={`clp-btn clp-btn--ghost clp-btn--sm pin-btn${state === 'pinned' ? ' is-pinned' : ''}`}
      disabled={state === 'busy'}
      title={state === 'full' ? 'Home holds six pins. Unpin one first.' : 'Pin to Home'}
      onClick={() => void toggle()}
    >
      {state === 'full' ? 'Home is full' : state === 'pinned' ? 'Pinned' : 'Pin'}
    </button>
  );
}
