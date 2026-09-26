import type { ReactElement } from 'react';
import { Icon } from '../design/icons.js';
import { IconAction, Meta } from '../ui/controls.js';
import { when } from '../views/shared.js';

export interface VersionView { version: number; source: string; savedAt: string }

/**
 * Every save kept (round 2), newest first. "Look" opens a save on the canvas
 * without saving anything; "Restore" saves it again as the newest, through
 * the same door as any save, so a script it brings back asks for approval
 * again if it has to. In the right-hand panel, like the runs (round 3).
 */
export function HistoryDrawer({ versions, current, onLook, onRestore, onClose }: {
  versions: VersionView[];
  current: number | null;
  onLook: (version: number) => void;
  onRestore: (version: number) => void;
  onClose?: () => void;
}): ReactElement {
  return (
    <aside className="wf-panel wf-history" aria-label="History">
      <header className="wf-panel__bar">
        <h3 className="wf-panel__title">History</h3>
        {onClose && <IconAction label="Close history" icon={Icon.close({ size: 15 })} onSelect={onClose} below />}
      </header>
      <div className="wf-history__list">
        {versions.length === 0 && <p className="clp-field__hint">Nothing saved yet.</p>}
        {versions.map((v) => (
          <div key={v.version} className="wf-history__row">
            <div className="wf-history__what">
              <span className="wf-history__v clp-num">v{v.version}</span>
              <Meta tone="quiet">{when(v.savedAt)}</Meta>
              <Meta tone="quiet">from {v.source}</Meta>
            </div>
            {v.version === current ? (
              <Meta tone="ok">the current one</Meta>
            ) : (
              <div className="wf-history__acts">
                <button type="button" className="clp-btn clp-btn--ghost clp-btn--sm" onClick={() => onLook(v.version)}>Look</button>
                <button type="button" className="clp-btn clp-btn--secondary clp-btn--sm" onClick={() => onRestore(v.version)}>Restore</button>
              </div>
            )}
          </div>
        ))}
      </div>
    </aside>
  );
}
