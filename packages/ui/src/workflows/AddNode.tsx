import { useState, type ReactElement } from 'react';
import type { NodeKind } from '@cleo/shared';
import { Icon } from '../design/icons.js';
import { KIND_INFO } from './model.js';

/**
 * Adding a node: one small form (owner report, round 3). A button per kind
 * took the whole side of the page, thirteen of them, above the list of what
 * the workflow already holds.
 */
const GROUPS: { label: string; kinds: NodeKind[] }[] = [
  { label: 'Do something', kinds: ['shell', 'script', 'tool', 'prompt', 'http'] },
  { label: 'Tell or keep', kinds: ['notify', 'overlay', 'artifact'] },
  { label: 'Shape the run', kinds: ['extract', 'workflow', 'wait', 'repeat', 'if'] },
];

export function AddNode({ afterLabel, onAdd }: {
  /** The node selected, which a new one runs after. */
  afterLabel: string | null;
  onAdd: (kind: NodeKind, label: string) => void;
}): ReactElement {
  const [kind, setKind] = useState<NodeKind>('shell');
  const [label, setLabel] = useState('');
  return (
    <form className="wf-add" aria-label="Add a node"
          onSubmit={(e) => { e.preventDefault(); onAdd(kind, label); setLabel(''); }}>
      <select className="clp-input clp-input--sm" aria-label="Node type" value={kind}
              onChange={(e) => setKind(e.target.value as NodeKind)}>
        {GROUPS.map((g) => (
          <optgroup key={g.label} label={g.label}>
            {g.kinds.map((k) => <option key={k} value={k}>{KIND_INFO[k].label}</option>)}
          </optgroup>
        ))}
      </select>
      <p className="wf-add__about">{KIND_INFO[kind].sentence}</p>
      <input className="clp-input clp-input--sm" aria-label="Node name" placeholder={`Called… (${KIND_INFO[kind].label})`}
             value={label} maxLength={60} onChange={(e) => setLabel(e.target.value)} />
      <button type="submit" className="clp-btn clp-btn--secondary clp-btn--sm wf-add__go">
        {Icon.plus({ size: 13 })}<span>{afterLabel ? `Add after ${afterLabel}` : 'Add'}</span>
      </button>
    </form>
  );
}
