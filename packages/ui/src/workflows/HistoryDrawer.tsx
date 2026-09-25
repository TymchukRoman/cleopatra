import type { ReactElement } from 'react';
import { Meta } from '../ui/controls.js';
import { when } from '../views/shared.js';

export interface VersionView { version: number; source: string; savedAt: string }

/**
 * Every save kept (round 2), newest first. "Look" opens a save on the canvas
 * without saving anything; "Restore" saves it again as the newest, through
 * the same door as any save, so a script it brings back asks for approval
 * again if it has to.
 */
export function HistoryDrawer({ versions, current, onLook, onRestore }: {
  versions: VersionView[];
  current: number | null;
  onLook: (version: number) => void;
  onRestore: (version: number) => void;
}): ReactElement {
  return (
    <section className="wf-drawer" aria-label="History">
      <div className="wf-drawer__run">
        {versions.length === 0 && <p className="clp-field__hint">Nothing saved yet.</p>}
        {versions.map((v) => (
          <div key={v.version} className="wf-history__row">
            <span className="clp-num">v{v.version}</span>
            <Meta tone="quiet">{when(v.savedAt)}</Meta>
            <Meta tone="quiet">from {v.source}</Meta>
            {v.version === current ? (
              <Meta tone="ok">the current one</Meta>
            ) : (
              <>
                <button type="button" className="clp-btn clp-btn--ghost clp-btn--sm" onClick={() => onLook(v.version)}>Look</button>
                <button type="button" className="clp-btn clp-btn--secondary clp-btn--sm" onClick={() => onRestore(v.version)}>Restore</button>
              </>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}
