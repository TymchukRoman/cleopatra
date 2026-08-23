import type { ReactElement } from 'react';

/**
 * The presence orb (Design §2).
 *
 * The one piece of decoration that does real work: its appearance encodes
 * Cleopatra's actual state, readable from across the room. Because it is
 * decorative *and* informational, the state is always written beside it — nothing
 * here is conveyed by colour or motion alone (Design §6).
 */
export function Orb({ state, label, detail }: {
  state: 'idle' | 'thinking' | 'waiting' | 'failed' | 'paused';
  label: string;
  detail: string;
}): ReactElement {
  return (
    <div className="orb-row">
      <div className="orb" data-state={state} aria-hidden="true" />
      <div>
        <div className="orb-state">{label}</div>
        <p className="orb-detail">{detail}</p>
      </div>
    </div>
  );
}
