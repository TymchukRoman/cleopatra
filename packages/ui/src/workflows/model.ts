import {
  ancestorsOf, bodyOf, nodeMap, portsOf, repeatBodies,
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
  artifact: { label: 'Keep a file', sentence: 'Writes text, or copies a file an earlier node produced, into the Library.', glyph: 'book' },
  extract: { label: 'Read a value', sentence: 'Takes one value out of an earlier output by JSON path or pattern. Nothing runs; it is as trusted as what it reads.', glyph: 'filter' },
  wait: { label: 'Wait', sentence: 'Pauses for a number of seconds.', glyph: 'clock' },
  repeat: { label: 'Repeat', sentence: 'Runs the nodes on its each port N times or for a while, then continues from done with what it collected.', glyph: 'refresh' },
  if: { label: 'If', sentence: 'One typed check; true or false continues.', glyph: 'branch' },
};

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
    case 'artifact': return { path: '', content: '' };
    case 'extract': return { from: '', json: 'value', group: 0, onError: 'stop' };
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
    case 'artifact': return node.params.path;
    case 'extract': return `${node.params.from} · ${node.params.json ?? node.params.regex ?? ''}`;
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

const RUN_FACTS = ['run.id', 'run.startedAt', 'workflow.name', 'now'];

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
