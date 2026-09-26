import type { ReactElement } from 'react';
import { Icon } from '../design/icons.js';
import { topologicalOrder, bodyOf, nodeMap, type Workflow } from '@cleo/shared';
import { KIND_INFO, summaryOf } from './model.js';

/**
 * The canvas as a list (spec §9.3): every node in walk order, Tab-reachable,
 * Enter opening its panel. What the keyboard needs and what a screen reader
 * gets; the connections are edited in the panel's "Then" field.
 *
 * Each entry leads with an icon of its kind and the node's own name, with
 * the kind and what it does on a quieter line under it (owner report, round
 * 3): it led with the kind in capitals, so the eye met "SHOW ON AN OVERLAY"
 * before "Display charts".
 */
function glyph(name: string): ReactElement {
  const icon = (Icon as Record<string, ((p?: { size?: number }) => ReactElement) | undefined>)[name];
  return icon ? icon({ size: 13 }) : Icon.tools({ size: 13 });
}
export function Outline({ workflow, selected, onSelect }: {
  workflow: Workflow; selected: string | null; onSelect: (id: string) => void;
}): ReactElement {
  const order = topologicalOrder(workflow) ?? workflow.nodes.map((n) => n.id);
  const nodes = nodeMap(workflow);
  const enclosing = bodyOf(workflow);
  return (
    <nav className="wf-outline" aria-label="Nodes, in the order they run">
      <ol className="wf-outline__list">
        {order.map((id) => {
          const node = nodes.get(id);
          if (!node) return null;
          const body = enclosing.has(id);
          return (
            <li key={id} className={`wf-outline__item${body ? ' wf-outline__item--body' : ''}`}>
              <button type="button" className="wf-outline__button" data-node={id}
                      aria-current={selected === id ? 'true' : undefined} onClick={() => onSelect(id)}>
                <span className={`wf-outline__chip wf-outline__chip--${node.kind}`} aria-hidden="true" title={KIND_INFO[node.kind].label}>{glyph(KIND_INFO[node.kind].glyph)}</span>
                <span className="wf-outline__text">
                  <span className="wf-outline__label">{node.label}</span>
                  {/* What it does, under its name; the kind is the icon, and
                      said to a screen reader. With no summary, the kind. */}
                  <span className="wf-outline__meta">
                    <span className={summaryOf(node) ? 'wf-outline__kind wf-outline__kind--unseen' : 'wf-outline__kind'}>{KIND_INFO[node.kind].label}</span>
                    {summaryOf(node) && <span className="wf-outline__summary">{summaryOf(node)}</span>}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
