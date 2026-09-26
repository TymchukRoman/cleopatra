import {
  ancestorsOf, bodyOf, nodeMap, portsOf, repeatBodies, Workflow as WorkflowSchema,
  type Workflow, type Node, type Edge, type NodeKind, type Port,
} from '@cleo/shared';

/**
 * The canvas's view of a workflow (spec §9.2, §9.3).
 *
 * Ids never change here: a label is what the owner sees and edits, the id is
 * what templates reference, and renaming a node must not break the templates
 * that name it (Review Focus 3).
 */

/** What the canvas holds per node: the spec node itself, plus its problems. */
export interface FlowNode { id: string; type: 'cleo'; position: { x: number; y: number }; data: { node: Node; problems: string[] } }
export interface FlowEdge { id: string; source: string; sourceHandle: Port; target: string; targetHandle: 'in'; type: 'cleo' }

export const KIND_INFO: Record<NodeKind, { label: string; sentence: string; glyph: string }> = {
  start: { label: 'Start', sentence: 'Where the run begins. Holds the inputs and the trigger.', glyph: 'sun' },
  shell: { label: 'Run a script on this PC', sentence: 'PowerShell or cmd, through the same gate as every host command. Dangerous scripts are approved once when saved.', glyph: 'tools' },
  script: { label: 'Compute in a sandbox', sentence: 'Python or Node in a container with no network. Earlier results arrive as files.', glyph: 'code' },
  tool: { label: 'Use a tool', sentence: 'One of the tools you have had made, with values from earlier nodes.', glyph: 'wand' },
  prompt: { label: 'Ask Cleo', sentence: 'One Claude run with a fixed profile: host, web or sandbox. Web and sandbox answers are untrusted.', glyph: 'chat' },
  http: { label: 'Call an endpoint', sentence: 'A registered endpoint by name. Reads happen; writes are approved. The answer is untrusted.', glyph: 'globe' },
  notify: { label: 'Notify me', sentence: 'A message to your channels, with values from earlier nodes.', glyph: 'send' },
  overlay: { label: 'Show on an overlay', sentence: 'Writes lines to a panel over your other windows, made the first time: numbers, a list, to-dos or a note. Each run replaces them or adds to them.', glyph: 'overlay' },
  artifact: { label: 'Save to the Library', sentence: 'Writes what earlier nodes made into a file you find in the Library: text you give, or a file a node produced. Each run replaces it, adds to it, or keeps a new one.', glyph: 'book' },
  extract: { label: 'Read a value', sentence: 'Takes one value out of an earlier output by JSON path or pattern. Nothing runs; it is as trusted as what it reads.', glyph: 'filter' },
  workflow: { label: 'Run a workflow', sentence: 'Runs another of your workflows with values from this one; its result becomes this node output. It is as trusted as what it can return.', glyph: 'flow' },
  wait: { label: 'Wait', sentence: 'Pauses for a number of seconds.', glyph: 'clock' },
  repeat: { label: 'Repeat', sentence: 'Runs the nodes on its each port N times or for a while, then continues from done with what it collected.', glyph: 'refresh' },
  if: { label: 'If', sentence: 'One typed check; true or false continues.', glyph: 'branch' },
};

export { freeName } from './names.js';

/**
 * A new node, named, placed and joined (owner report, round 3): beside the
 * node selected, below it when that place is taken, and run after it when
 * it has an `out` port. With nothing selected it goes after the last node,
 * unjoined, as adding always did.
 */
export function addNodeAfter(w: Workflow, kind: NodeKind, label: string, after: string | null): { workflow: Workflow; id: string } {
  const name = label.trim() || KIND_INFO[kind].label;
  const id = idFromLabel(name, new Set(w.nodes.map((n) => n.id)));
  const selected = after ? w.nodes.find((n) => n.id === after) : undefined;
  const anchor = selected ?? w.nodes.at(-1)!;
  const at = { x: anchor.position.x + 260, y: anchor.position.y };
  const taken = (p: { x: number; y: number }): boolean =>
    w.nodes.some((n) => Math.abs(n.position.x - p.x) < 120 && Math.abs(n.position.y - p.y) < 70);
  while (taken(at)) at.y += 140;
  const params = defaultParams(kind);
  // Saved to the Library after a node: what that node made (round 3).
  if (kind === 'artifact' && selected && selected.kind !== 'start') Object.assign(params, { content: `{{ nodes.${selected.id}.output }}` });
  const fresh = { id, kind, label: name, position: at, params } as Node;
  const joins: Edge[] = selected && portsOf(selected.kind).includes('out') ? [{ from: selected.id, port: 'out', to: id }] : [];
  return { workflow: { ...w, nodes: [...w.nodes, fresh], edges: [...w.edges, ...joins] }, id };
}

export function idFromLabel(label: string, taken: Set<string>): string {
  let base = label.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 36);
  if (!base) base = 'node';
  if (!/^[a-z]/.test(base)) base = `n${base}`;
  if (!taken.has(base)) return base;
  for (let n = 2; ; n += 1) { const candidate = `${base}_${n}`; if (!taken.has(candidate)) return candidate; }
}

const NO_RETRIES = { retries: 0, retryDelaySeconds: 10 };

export function defaultParams(kind: NodeKind): Node['params'] {
  switch (kind) {
    case 'start': return { trigger: { kind: 'manual' } };
    case 'shell': return { language: 'powershell', script: '', timeoutSeconds: 60, onError: 'stop', ...NO_RETRIES };
    case 'script': return { language: 'python', code: '', files: {}, produces: 'text', onError: 'stop', ...NO_RETRIES };
    case 'tool': return { tool: '', values: {}, onError: 'stop', ...NO_RETRIES };
    case 'prompt': return { profile: 'host', prompt: '', onError: 'stop', ...NO_RETRIES };
    case 'http': return { endpoint: '', saveAs: 'text', timeoutSeconds: 30, onError: 'stop', ...NO_RETRIES };
    case 'notify': return { text: '' };
    case 'overlay': return { overlay: '', overlayKind: 'metrics', text: '', mode: 'replace' };
    case 'artifact': return { path: '{{ workflow.name }}.md', content: '', mode: 'new' };
    case 'extract': return { from: '', json: 'value', group: 0, onError: 'stop' };
    case 'workflow': return { workflow: '', args: {}, onError: 'stop' };
    case 'wait': return { seconds: 5 };
    case 'repeat': return { times: 3 };
    case 'if': return { when: { check: 'ok', node: '' } };
  }
}

export function summaryOf(node: Node): string {
  switch (node.kind) {
    case 'start': return node.params.trigger.kind === 'schedule' ? node.params.trigger.expression : 'manual';
    case 'shell': return node.params.script.split('\n')[0] ?? '';
    case 'script': return `${node.params.language} · ${node.params.code.split('\n')[0] ?? ''}`;
    case 'tool': return node.params.tool;
    case 'prompt': return `${node.params.profile} · ${node.params.prompt.split('\n')[0] ?? ''}`;
    case 'http': return node.params.path ? `${node.params.endpoint} / ${node.params.path}` : node.params.endpoint;
    case 'notify': return node.params.text.split('\n')[0] ?? '';
    case 'overlay': return `${node.params.overlay} · ${node.params.mode === 'append' ? 'adds' : 'replaces'}`;
    case 'artifact': return `${node.params.path}${node.params.mode === 'new' ? ' · new each run' : node.params.mode === 'append' ? ' · added to' : ''}`;
    case 'extract': return `${node.params.from} · ${node.params.json ?? node.params.regex ?? ''}`;
    case 'workflow': return node.params.workflow;
    case 'wait': return `${node.params.seconds}s`;
    case 'repeat': return node.params.times !== undefined ? `${node.params.times} times` : `for ${node.params.forSeconds}s`;
    case 'if': return `${node.params.when.check}${'node' in node.params.when ? ` ${node.params.when.node}` : ''}`;
  }
}

export function toFlow(w: Workflow, problems: Record<string, string[]> = {}): { nodes: FlowNode[]; edges: FlowEdge[] } {
  return {
    nodes: w.nodes.map((node) => ({ id: node.id, type: 'cleo', position: node.position, data: { node, problems: problems[node.id] ?? [] } })),
    edges: w.edges.map((e) => ({ id: `${e.from}:${e.port}->${e.to}`, source: e.from, sourceHandle: e.port, target: e.to, targetHandle: 'in', type: 'cleo' })),
  };
}

/** Positions and labels come back from the canvas; ids never change here (Review Focus 3). */
export function fromFlow(base: Workflow, nodes: FlowNode[], edges: FlowEdge[]): Workflow {
  return {
    ...base,
    nodes: nodes.map((n) => ({ ...n.data.node, id: n.id, position: { x: Math.round(n.position.x), y: Math.round(n.position.y) } })) as Node[],
    edges: edges.map((e): Edge => ({ from: e.source, port: e.sourceHandle, to: e.target })),
  };
}

const RUN_FACTS = ['run.id', 'run.startedAt', 'workflow.name', 'now', 'today', 'time'];

/** Every reference that is valid for this node, in the order the picker shows them. */
export function referencesFor(w: Workflow, nodeId: string): string[] {
  const out = w.inputs.map((i) => `inputs.${i.name}`);
  const nodes = nodeMap(w);
  const ancestors = ancestorsOf(w).get(nodeId) ?? new Set<string>();
  const enclosing = bodyOf(w);
  const ownBody = enclosing.get(nodeId);
  for (const id of w.nodes.map((n) => n.id)) {
    if (!ancestors.has(id) && id !== ownBody) continue;
    const node = nodes.get(id);
    if (!node || node.kind === 'start') continue;
    if (node.kind === 'repeat') { out.push(`nodes.${id}.outputs`, `nodes.${id}.numbers`, `nodes.${id}.count`); continue; }
    if (enclosing.get(id) !== undefined && enclosing.get(id) !== ownBody) continue;   // a body node, seen from outside
    out.push(`nodes.${id}.output`, `nodes.${id}.number`, `nodes.${id}.exitCode`, `nodes.${id}.file`);
  }
  return [...out, ...RUN_FACTS];
}

export { portsOf, repeatBodies };

/* ── canvas conveniences (round 2) ─────────────────────────────────────── */

const COLUMN = 280;
const ROW = 150;

/**
 * Columns by distance from Start (the longest path to each node), rows in
 * declaration order. Ids, params and edges are untouched: only positions move.
 */
export function autoLayout(w: Workflow): Workflow {
  const depth = new Map<string, number>();
  const start = w.nodes.find((n) => n.kind === 'start')?.id;
  if (start) depth.set(start, 0);
  // Longest-path depth; a bounded number of passes is enough for a DAG of 40 nodes.
  for (let pass = 0; pass < w.nodes.length; pass += 1) {
    let moved = false;
    for (const e of w.edges) {
      const from = depth.get(e.from);
      if (from === undefined) continue;
      if ((depth.get(e.to) ?? -1) < from + 1) { depth.set(e.to, from + 1); moved = true; }
    }
    if (!moved) break;
  }
  const rows = new Map<number, number>();
  return {
    ...w,
    nodes: w.nodes.map((n) => {
      const col = depth.get(n.id) ?? 0;
      const row = rows.get(col) ?? 0;
      rows.set(col, row + 1);
      return { ...n, position: { x: col * COLUMN, y: row * ROW } };
    }),
  };
}

/** A copy of a node beside it, with a fresh id and no edges; null for Start or an unknown id. */
export function duplicateNode(w: Workflow, id: string): { workflow: Workflow; id: string } | null {
  const original = w.nodes.find((n) => n.id === id);
  if (!original || original.kind === 'start') return null;
  const taken = new Set(w.nodes.map((n) => n.id));
  const fresh = idFromLabel(`${original.label} copy`, taken);
  const copy = {
    ...original, id: fresh, label: `${original.label} copy`.slice(0, 60),
    position: { x: original.position.x + 40, y: original.position.y + 60 },
    params: JSON.parse(JSON.stringify(original.params)) as typeof original.params,
  } as Node;
  return { workflow: { ...w, nodes: [...w.nodes, copy] }, id: fresh };
}

/** Undo and redo over whole values; fifty steps back is plenty for one sitting. */
export interface History<T> { past: T[]; present: T; future: T[] }
/** `replace` changes the present without a step: the rest of one drag gesture. */
export type HistoryAction<T> =
  | { type: 'push'; value: T } | { type: 'replace'; value: T } | { type: 'undo' } | { type: 'redo' } | { type: 'reset'; value: T };
const HISTORY_DEPTH = 50;

export function historyReducer<T>(h: History<T>, action: HistoryAction<T>): History<T> {
  switch (action.type) {
    case 'push': return { past: [...h.past, h.present].slice(-HISTORY_DEPTH), present: action.value, future: [] };
    case 'undo': {
      const prev = h.past.at(-1);
      return prev === undefined ? h : { past: h.past.slice(0, -1), present: prev, future: [h.present, ...h.future] };
    }
    case 'redo': {
      const [next, ...rest] = h.future;
      return next === undefined ? h : { past: [...h.past, h.present].slice(-HISTORY_DEPTH), present: next, future: rest };
    }
    case 'replace': return { ...h, present: action.value };
    case 'reset': return { past: [], present: action.value, future: [] };
  }
}

/**
 * Whether the runs open with the page: when the address asks, or when the
 * last run is still going (workflow test, 2026-09-26). A run started from a
 * terminal was invisible on a workflow opened while it ran.
 */
export function opensRuns(query: string | null, lastRun: { status: string } | null | undefined): boolean {
  return query === '1' || lastRun?.status === 'running' || lastRun?.status === 'awaiting-approval';
}

/** The workflow with its result set, or without one when the text is blank. */
export function withResult(w: Workflow, text: string): Workflow {
  const { result: _old, ...rest } = w;
  return text.trim() === '' ? rest : { ...rest, result: text };
}

/**
 * A draft from the workflow author (D-151), as the editor can take it: the
 * workflow when the schema accepts it, and what the gateway still found,
 * one line each. A draft the schema refuses cannot be drawn; its problems
 * are all there is to show.
 */
export function draftWorkflow(result: { workflow: unknown; problems: { node: string | null; message: string }[] } | null): { workflow: Workflow | null; problems: string[] } {
  if (!result) return { workflow: null, problems: [] };
  const problems = result.problems.map((p) => (p.node ? `${p.node}: ${p.message}` : p.message));
  const parsed = WorkflowSchema.safeParse(result.workflow);
  return { workflow: parsed.success ? parsed.data : null, problems };
}

/**
 * What Save registers of the endpoints a draft proposed (review, 2026-09-26):
 * those a node uses, less those already registered at the same address, which
 * a Save that registered them and then failed on the workflow had left
 * behind. The same name at another address is refused with a sentence.
 */
export function endpointsToRegister<E extends { name: string; url: string }>(
  proposals: E[], registered: { name: string; url: string }[], nodes: Workflow['nodes'],
): { add: E[]; problem: string | null } {
  const same = (a: string, b: string): boolean => { try { return new URL(a).href === new URL(b).href; } catch { return a === b; } };
  const used = new Set(nodes.flatMap((n) => (n.kind === 'http' ? [n.params.endpoint] : [])));
  const add: E[] = [];
  for (const p of proposals) {
    if (!used.has(p.name)) continue;
    const there = registered.find((r) => r.name === p.name);
    if (!there) { add.push(p); continue; }
    if (!same(there.url, p.url)) {
      return { add: [], problem: `There is already an endpoint called "${p.name}" at ${there.url}. Point the node at it, or delete it on the Tools screen, then save again.` };
    }
  }
  return { add, problem: null };
}
