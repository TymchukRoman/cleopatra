import type { ReactElement } from 'react';
import { topologicalOrder, bodyOf, nodeMap, type Workflow } from '@cleo/shared';
import { KIND_INFO, summaryOf } from './model.js';

/**
 * The canvas as a list (spec §9.3): every node in walk order, Tab-reachable,
 * Enter opening its panel. What the keyboard needs and what a screen reader
 * gets; the connections are edited in the panel's "Then" field.
 */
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
                <span className="wf-outline__kind">{KIND_INFO[node.kind].label}</span>
                <span className="wf-outline__label">{node.label}</span>
                <span className="wf-outline__summary">{summaryOf(node)}</span>
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
