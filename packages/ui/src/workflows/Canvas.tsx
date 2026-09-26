import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import {
  ReactFlow, Handle, Position, BaseEdge, getBezierPath, applyNodeChanges, applyEdgeChanges, addEdge,
  Background, BackgroundVariant, Controls, MiniMap, useReactFlow, useStore,
  type NodeProps, type EdgeProps, type NodeChange, type NodeDimensionChange, type EdgeChange, type Connection,
  type Node as RFNode, type Edge as RFEdge,
} from '@xyflow/react';
import '@xyflow/react/dist/base.css';
import { portsOf, type Workflow, type Node, type Port } from '@cleo/shared';
import { Icon } from '../design/icons.js';
import { KIND_INFO, summaryOf, toFlow, fromFlow, type FlowNode, type FlowEdge } from './model.js';
import type { NodeResultView } from '../api.js';

/**
 * The canvas (spec §9.2): React Flow with our own node and edge, restyled
 * completely in `workflows.css`. Nothing model-authored is rendered as markup —
 * a summary is text in a span.
 */

export type NodeState = 'idle' | 'running' | 'done' | 'failed' | 'skipped' | 'awaiting';

interface CleoNodeData extends Record<string, unknown> { node: Node; problems: string[]; state: NodeState; untrusted: boolean }
type CleoRFNode = RFNode<CleoNodeData, 'cleo'>;

function glyph(name: string): ReactElement {
  const icon = (Icon as Record<string, ((p?: { size?: number }) => ReactElement) | undefined>)[name];
  return icon ? icon({ size: 14 }) : Icon.tools({ size: 14 });
}

function CleoNode({ data }: NodeProps<CleoRFNode>): ReactElement {
  const { node, problems, state, untrusted } = data;
  const ports = portsOf(node.kind);
  return (
    <div className={`wf-node wf-node--${node.kind} wf-node--${state}${problems.length ? ' wf-node--invalid' : ''}`}
         role="group" aria-label={`${KIND_INFO[node.kind].label}: ${node.label}`}>
      {node.kind !== 'start' && <Handle type="target" position={Position.Left} id="in" className="wf-port wf-port--in" />}
      <div className="wf-node__head">
        <span className="wf-node__glyph">{glyph(KIND_INFO[node.kind].glyph)}</span>
        <span className="wf-node__label">{node.label}</span>
        {state === 'done' && <span className="wf-node__state" aria-label="done">{Icon.check({ size: 12 })}</span>}
        {state === 'failed' && <span className="wf-node__state wf-node__state--bad" aria-label="failed">{Icon.alert({ size: 12 })}</span>}
        {untrusted && <span className="wf-node__untrusted" title="This result came from outside">untrusted</span>}
      </div>
      <div className="wf-node__summary">{summaryOf(node)}</div>
      {problems.length > 0 && <div className="wf-node__problem">{problems[0]}</div>}
      {ports.map((port, i) => (
        <Handle key={port} type="source" position={Position.Right} id={port}
                className={`wf-port wf-port--out wf-port--${port}`}
                style={{ top: `${((i + 1) / (ports.length + 1)) * 100}%` }}>
          {ports.length > 1 && <span className="wf-port__label">{port}</span>}
        </Handle>
      ))}
    </div>
  );
}

function CleoEdge({ id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, data }: EdgeProps): ReactElement {
  const [path] = getBezierPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition });
  const live = (data as { live?: boolean } | undefined)?.live;
  return <BaseEdge id={id} path={path} className={`wf-edge${live ? ' wf-edge--live' : ''}`} />;
}

const NODE_TYPES = { cleo: CleoNode };
const EDGE_TYPES = { cleo: CleoEdge };
/**
 * Fit, but never past life size (owner report, 2026-09-26): a new workflow is
 * one Start node, and fitting it to the canvas drew it at 160%.
 */
const FIT = { maxZoom: 1, padding: 0.25 };

/**
 * Fits the graph again when the canvas's space changes: the runs opening
 * under it, a window resized. Without it the graph stayed where the taller
 * canvas had centred it, and most of it sat below the edge (workflow test,
 * 2026-09-26). The first size is fitted by fitView itself.
 */
function RefitOnResize(): null {
  const width = useStore((s) => s.width);
  const height = useStore((s) => s.height);
  const { fitView } = useReactFlow();
  const seen = useRef<{ width: number; height: number } | null>(null);
  useEffect(() => {
    if (width === 0 || height === 0) return;
    const was = seen.current;
    seen.current = { width, height };
    if (was === null || (was.width === width && was.height === height)) return;
    // Once the size settles: a drawer filling up resizes it several times.
    const t = setTimeout(() => { void fitView({ ...FIT, duration: 150 }); }, 80);
    return () => clearTimeout(t);
  }, [width, height, fitView]);
  return null;
}

export function stateOf(result: NodeResultView | undefined, awaiting: string | null, id: string): NodeState {
  if (awaiting === id) return 'awaiting';
  if (!result) return 'idle';
  if (result.skipped) return 'skipped';
  return result.ok ? 'done' : 'failed';
}

export function Canvas({ workflow, problems, results, runningNode, awaitingNode, selected, onSelect, onChange }: {
  workflow: Workflow;
  problems: Record<string, string[]>;
  results: Record<string, NodeResultView>;
  runningNode: string | null;
  awaitingNode: string | null;
  selected: string | null;
  onSelect: (id: string | null) => void;
  onChange: (next: Workflow) => void;
}): ReactElement {
  const flow = useMemo(() => toFlow(workflow, problems), [workflow, problems]);
  // Sizes React Flow measured; the minimap draws only nodes it knows the size of.
  const [sizes, setSizes] = useState<Record<string, { width: number; height: number }>>({});

  const nodes: CleoRFNode[] = useMemo(() => flow.nodes.map((n): CleoRFNode => ({
    id: n.id,
    type: 'cleo',
    position: n.position,
    selected: n.id === selected,
    deletable: n.data.node.kind !== 'start',
    ...(sizes[n.id] ? { measured: sizes[n.id] } : {}),
    data: {
      node: n.data.node,
      problems: n.data.problems,
      state: runningNode === n.id ? 'running' : stateOf(results[n.id], awaitingNode, n.id),
      untrusted: results[n.id]?.untrusted ?? false,
    },
  })), [flow, selected, results, runningNode, awaitingNode, sizes]);

  const edges: RFEdge[] = useMemo(() => flow.edges.map((e): RFEdge => ({ ...e, data: { live: runningNode === e.target } })), [flow, runningNode]);

  const commit = useCallback((nextNodes: CleoRFNode[], nextEdges: RFEdge[]) => {
    onChange(fromFlow(workflow,
      nextNodes.map((n): FlowNode => ({ id: n.id, type: 'cleo', position: n.position, data: { node: n.data.node, problems: [] } })),
      nextEdges.map((e): FlowEdge => ({ id: e.id, source: e.source, sourceHandle: (e.sourceHandle ?? 'out') as Port, target: e.target, targetHandle: 'in', type: 'cleo' })),
    ));
  }, [workflow, onChange]);

  const onNodesChange = useCallback((changes: NodeChange<CleoRFNode>[]) => {
    const measured = changes.filter((c): c is NodeDimensionChange => c.type === 'dimensions' && c.dimensions !== undefined);
    if (measured.length > 0) {
      setSizes((s) => {
        const out = { ...s };
        for (const c of measured) out[c.id] = { width: c.dimensions!.width, height: c.dimensions!.height };
        return out;
      });
    }
    const next = applyNodeChanges(changes, nodes);
    // Selection is ours to hold; positions and removals are the spec's.
    const sel = changes.find((c) => c.type === 'select' && c.selected);
    if (sel && 'id' in sel) onSelect(sel.id);
    if (changes.some((c) => c.type === 'position' || c.type === 'remove')) commit(next, edges);
  }, [nodes, edges, commit, onSelect]);

  const onEdgesChange = useCallback((changes: EdgeChange<RFEdge>[]) => {
    if (changes.some((c) => c.type === 'remove')) commit(nodes, applyEdgeChanges(changes, edges));
  }, [nodes, edges, commit]);

  const onConnect = useCallback((c: Connection) => {
    if (!c.source || !c.target || c.target === c.source) return;
    commit(nodes, addEdge({ ...c, id: `${c.source}:${c.sourceHandle ?? 'out'}->${c.target}`, type: 'cleo' }, edges));
  }, [nodes, edges, commit]);

  return (
    <div className="wf-canvas" data-testid="workflow-canvas">
      <ReactFlow
        nodes={nodes} edges={edges} nodeTypes={NODE_TYPES} edgeTypes={EDGE_TYPES}
        onNodesChange={onNodesChange} onEdgesChange={onEdgesChange} onConnect={onConnect}
        onPaneClick={() => onSelect(null)}
        fitView fitViewOptions={FIT} deleteKeyCode={['Backspace', 'Delete']} proOptions={{ hideAttribution: true }}
        minZoom={0.3} maxZoom={1.6}
      >
        {/* A lapis dot field, zoom and fit, and a map of a large graph (round 2). */}
        <Background variant={BackgroundVariant.Dots} gap={22} size={1.2} className="wf-canvas__grid" />
        <Controls showInteractive={false} position="bottom-left" fitViewOptions={FIT} />
        <RefitOnResize />
        <MiniMap pannable zoomable position="bottom-right" style={{ width: 168, height: 112 }} nodeClassName={(n) => `wf-minimap-node wf-minimap-node--${(n.data as CleoNodeData).state}`} />
      </ReactFlow>
    </div>
  );
}
