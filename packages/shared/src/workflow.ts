import { z } from 'zod';

/**
 * What a workflow is (D-149; spec §1).
 *
 * One schema for the gateway, the UI, the CLI and the chat tool. Nothing
 * validates a workflow any other way, which is what makes "every problem is a
 * sentence naming the node" true in four places at once.
 *
 * Pure on purpose: no Node imports, so the UI bundles it.
 */

export const WORKFLOW_NAME = /^[a-z][a-z0-9-]{1,39}$/;
export const NODE_ID = /^[a-z][a-z0-9_]{0,39}$/;
export const FIELD_NAME = /^[a-z][a-z0-9_]{0,39}$/;

export const MAX_NODES = 40;
export const MAX_EDGES = 80;
export const MAX_INPUTS = 8;
export const MAX_ITERATIONS = 1000;
export const MAX_WALL_CLOCK_MINUTES = 360;
export const DEFAULT_WALL_CLOCK_MINUTES = 30;
/** More than this fails the node: a result is not a log. */
export const MAX_OUTPUT_BYTES = 200_000;
/** What the run row keeps of each output; the rest lives in the run directory. */
export const KEPT_OUTPUT_BYTES = 8_192;

export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;

const Template = z.string().max(4000);
const NodeRef = z.string().regex(NODE_ID, 'a node id is lowercase letters, digits and underscores');
const Phrase = z.string().min(1).max(200);

export const WorkflowInput = z.object({
  kind: z.enum(['text', 'number', 'select', 'file']),
  name: z.string().regex(FIELD_NAME, 'an input name is lowercase letters, digits and underscores'),
  label: z.string().min(1).max(80),
  optional: z.boolean().optional(),
  default: z.string().max(4000).optional(),
  options: z.array(z.string().min(1).max(40)).min(1).max(20).optional(),
});
export type WorkflowInput = z.infer<typeof WorkflowInput>;

/** Typed checks, never expressions (§1.5). */
export const Condition = z.discriminatedUnion('check', [
  z.object({ check: z.literal('ok'), node: NodeRef }),
  z.object({ check: z.literal('failed'), node: NodeRef }),
  z.object({ check: z.literal('contains'), node: NodeRef, phrase: Phrase }),
  z.object({ check: z.literal('lacks'), node: NodeRef, phrase: Phrase }),
  z.object({ check: z.literal('above'), node: NodeRef, value: z.number() }),
  z.object({ check: z.literal('below'), node: NodeRef, value: z.number() }),
  z.object({ check: z.literal('input'), name: z.string().regex(FIELD_NAME) }),
]);
export type Condition = z.infer<typeof Condition>;

export const Trigger = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('manual') }),
  z.object({
    kind: z.literal('schedule'),
    expression: z.string().min(1).max(120),
    deliver: z.enum(['notify', 'artifact', 'both']).optional(),
  }),
]);
export type Trigger = z.infer<typeof Trigger>;

const Position = z.object({ x: z.number(), y: z.number() });
/** Whether a failed node ends the run (the default) or fires `out` with ok=false. */
const OnError = z.enum(['stop', 'continue']).default('stop');
const base = { id: NodeRef, label: z.string().min(1).max(60), position: Position };

export const Node = z.discriminatedUnion('kind', [
  z.object({ ...base, kind: z.literal('start'), params: z.object({ trigger: Trigger }) }),
  z.object({ ...base, kind: z.literal('shell'), params: z.object({
    language: z.enum(['powershell', 'cmd']),
    script: Template.min(1),
    timeoutSeconds: z.number().int().min(1).max(3600).default(60),
    why: z.string().min(1).max(400).optional(),
    onError: OnError,
  }) }),
  z.object({ ...base, kind: z.literal('script'), params: z.object({
    language: z.enum(['python', 'node']),
    code: z.string().min(1).max(50_000),
    files: z.record(z.string().regex(FIELD_NAME), Template).default({}),
    produces: z.enum(['text', 'file']).default('text'),
    onError: OnError,
  }) }),
  z.object({ ...base, kind: z.literal('tool'), params: z.object({
    tool: z.string().regex(/^[a-z][a-z0-9_]{2,39}$/),
    values: z.record(z.string().regex(FIELD_NAME), Template).default({}),
    onError: OnError,
  }) }),
  z.object({ ...base, kind: z.literal('prompt'), params: z.object({
    profile: z.enum(['host', 'web', 'sandbox']),
    prompt: Template.min(1),
    tools: z.array(z.string().max(120)).max(60).optional(),
    effort: z.enum(EFFORTS).optional(),
    onError: OnError,
  }) }),
  z.object({ ...base, kind: z.literal('http'), params: z.object({
    endpoint: z.string().regex(/^[a-z][a-z0-9-]{1,39}$/),
    body: z.string().max(20_000).optional(),
    saveAs: z.enum(['text', 'file']).default('text'),
    timeoutSeconds: z.number().int().min(1).max(300).default(30),
    onError: OnError,
  }) }),
  z.object({ ...base, kind: z.literal('notify'), params: z.object({
    text: Template.min(1),
    channel: z.enum(['telegram', 'discord']).optional(),
  }) }),
  z.object({ ...base, kind: z.literal('artifact'), params: z.object({
    path: Template.min(1).max(200),
    content: Template.optional(),
    from: NodeRef.optional(),
  }) }),
  z.object({ ...base, kind: z.literal('wait'), params: z.object({
    seconds: z.number().int().min(1).max(3600),
  }) }),
  z.object({ ...base, kind: z.literal('repeat'), params: z.object({
    times: z.number().int().min(1).max(MAX_ITERATIONS).optional(),
    forSeconds: z.number().int().min(1).max(86_400).optional(),
    everySeconds: z.number().int().min(1).max(3600).optional(),
    until: Condition.optional(),
    collect: NodeRef.optional(),
  }) }),
  z.object({ ...base, kind: z.literal('if'), params: z.object({ when: Condition }) }),
]);
export type Node = z.infer<typeof Node>;
export type NodeKind = Node['kind'];
export const NODE_KINDS: NodeKind[] = [
  'start', 'shell', 'script', 'tool', 'prompt', 'http', 'notify', 'artifact', 'wait', 'repeat', 'if',
];

export const PORTS = ['out', 'true', 'false', 'each', 'done'] as const;
export type Port = (typeof PORTS)[number];

export const Edge = z.object({ from: NodeRef, port: z.enum(PORTS), to: NodeRef });
export type Edge = z.infer<typeof Edge>;

export const Workflow = z.object({
  name: z.string().regex(WORKFLOW_NAME, 'a name is lowercase letters, digits and hyphens, 2–40 characters'),
  description: z.string().min(1).max(300),
  inputs: z.array(WorkflowInput).max(MAX_INPUTS).default([]),
  nodes: z.array(Node).min(1).max(MAX_NODES),
  edges: z.array(Edge).max(MAX_EDGES).default([]),
  limits: z.object({
    wallClockMinutes: z.number().int().min(1).max(MAX_WALL_CLOCK_MINUTES).default(DEFAULT_WALL_CLOCK_MINUTES),
  }).default({ wallClockMinutes: DEFAULT_WALL_CLOCK_MINUTES }),
});
export type Workflow = z.infer<typeof Workflow>;
/** What an author writes: defaults may be absent. */
export type WorkflowDraft = z.input<typeof Workflow>;

export interface Problem {
  /** Null when the problem is about the workflow as a whole. */
  node: string | null;
  field: string | null;
  /** A sentence. A model reads it and so does a person. */
  message: string;
}

export function portsOf(kind: NodeKind): Port[] {
  if (kind === 'if') return ['true', 'false'];
  if (kind === 'repeat') return ['each', 'done'];
  return ['out'];
}

export function nodeMap(w: Workflow): Map<string, Node> {
  const map = new Map<string, Node>();
  for (const node of w.nodes) if (!map.has(node.id)) map.set(node.id, node);
  return map;
}

export function outgoing(w: Workflow, id: string): Edge[] {
  return w.edges.filter((e) => e.from === id);
}

export function incoming(w: Workflow, id: string): Edge[] {
  return w.edges.filter((e) => e.to === id);
}

/**
 * Kahn's algorithm, ties broken by declaration order so two runs of the same
 * workflow visit nodes identically. Null when there is a cycle.
 */
export function topologicalOrder(w: Workflow): string[] | null {
  const ids = w.nodes.map((n) => n.id);
  const index = new Map(ids.map((id, i) => [id, i]));
  const degree = new Map<string, number>(ids.map((id) => [id, 0]));
  for (const e of w.edges) {
    if (!degree.has(e.from) || !degree.has(e.to)) continue;
    degree.set(e.to, (degree.get(e.to) ?? 0) + 1);
  }
  const ready = ids.filter((id) => degree.get(id) === 0);
  const out: string[] = [];
  while (ready.length > 0) {
    ready.sort((a, b) => (index.get(a) ?? 0) - (index.get(b) ?? 0));
    const id = ready.shift()!;
    out.push(id);
    for (const e of outgoing(w, id)) {
      if (!degree.has(e.to)) continue;
      const left = (degree.get(e.to) ?? 1) - 1;
      degree.set(e.to, left);
      if (left === 0) ready.push(e.to);
    }
  }
  return out.length === ids.length ? out : null;
}

/** Every node that can run before each node, following edges backwards. */
export function ancestorsOf(w: Workflow): Map<string, Set<string>> {
  const result = new Map<string, Set<string>>();
  const order = topologicalOrder(w) ?? w.nodes.map((n) => n.id);
  for (const id of order) {
    const set = new Set<string>();
    for (const e of incoming(w, id)) {
      set.add(e.from);
      for (const a of result.get(e.from) ?? []) set.add(a);
    }
    result.set(id, set);
  }
  return result;
}

/** Every node reachable from `from` by following edges, never entering `not`. */
function reachable(w: Workflow, from: string[], not: string): Set<string> {
  const seen = new Set<string>();
  const stack = [...from];
  while (stack.length > 0) {
    const id = stack.pop()!;
    if (seen.has(id) || id === not) continue;
    seen.add(id);
    for (const e of outgoing(w, id)) stack.push(e.to);
  }
  return seen;
}

/**
 * Repeat id → its body, in declaration order.
 *
 * Reachable from `each` and not from `done`: a node that both ports lead to
 * is a leak out of the body, and following edges naively would swallow it
 * into the body and never see the leak. `graphProblems` reports the edge.
 */
export function repeatBodies(w: Workflow): Map<string, Set<string>> {
  const bodies = new Map<string, Set<string>>();
  for (const node of w.nodes) {
    if (node.kind !== 'repeat') continue;
    const edges = outgoing(w, node.id);
    const viaEach = reachable(w, edges.filter((e) => e.port === 'each').map((e) => e.to), node.id);
    const viaDone = reachable(w, edges.filter((e) => e.port === 'done').map((e) => e.to), node.id);
    const body = new Set<string>();
    for (const n of w.nodes) if (viaEach.has(n.id) && !viaDone.has(n.id)) body.add(n.id);
    bodies.set(node.id, body);
  }
  return bodies;
}

/** Node id → the repeat whose body it is in. Absent for top-level nodes. */
export function bodyOf(w: Workflow): Map<string, string> {
  const out = new Map<string, string>();
  for (const [repeatId, body] of repeatBodies(w)) for (const id of body) out.set(id, repeatId);
  return out;
}

function problem(node: string | null, field: string | null, message: string): Problem {
  return { node, field, message };
}

/** The rules a parsed workflow must still satisfy (§1.4). Every problem, not the first. */
export function graphProblems(w: Workflow): Problem[] {
  const problems: Problem[] = [];
  const nodes = nodeMap(w);

  if (w.name.startsWith('wf-')) {
    problems.push(problem(null, 'name', 'A name may not start with "wf-": that prefix belongs to the schedule automations.'));
  }

  const seen = new Set<string>();
  for (const node of w.nodes) {
    if (seen.has(node.id)) problems.push(problem(node.id, 'id', `Two nodes share the id "${node.id}".`));
    seen.add(node.id);
  }

  const starts = w.nodes.filter((n) => n.kind === 'start');
  if (starts.length !== 1) {
    problems.push(problem(null, null, `A workflow has exactly one Start node; this one has ${starts.length}.`));
  }
  const startId = starts[0]?.id ?? null;

  for (const e of w.edges) {
    const from = nodes.get(e.from);
    if (!from) { problems.push(problem(null, null, `An edge starts at "${e.from}", which is not a node.`)); continue; }
    if (!nodes.has(e.to)) { problems.push(problem(e.from, null, `An edge points at "${e.to}", which is not a node.`)); continue; }
    if (e.to === startId) problems.push(problem(e.from, null, 'Nothing can lead into Start.'));
    const ports = portsOf(from.kind);
    if (!ports.includes(e.port)) {
      problems.push(problem(e.from, null, `A ${from.kind} node has no "${e.port}" port; it has: ${ports.join(', ')}.`));
    }
  }

  const order = topologicalOrder(w);
  if (order === null) {
    const back = findBackEdge(w);
    problems.push(problem(null, null,
      `The graph loops back on itself${back ? ` (${back.from} → ${back.to})` : ''}. Use a Repeat node for loops.`));
    return problems;   // the checks below assume a DAG
  }

  if (startId) {
    const reachable = new Set<string>([startId]);
    const stack = [startId];
    while (stack.length > 0) {
      for (const e of outgoing(w, stack.pop()!)) if (!reachable.has(e.to)) { reachable.add(e.to); stack.push(e.to); }
    }
    for (const node of w.nodes) {
      if (!reachable.has(node.id)) problems.push(problem(node.id, null, `Nothing leads to "${node.id}" from Start.`));
    }
  }

  const bodies = repeatBodies(w);
  const enclosing = bodyOf(w);
  for (const [repeatId, body] of bodies) {
    const repeat = nodes.get(repeatId);
    if (!repeat || repeat.kind !== 'repeat') continue;

    if (enclosing.has(repeatId)) problems.push(problem(repeatId, null, 'A repeat inside a repeat is not supported.'));

    const p = repeat.params;
    if ((p.times === undefined) === (p.forSeconds === undefined)) {
      problems.push(problem(repeatId, null, p.times === undefined
        ? 'A repeat needs either "times" or "forSeconds".'
        : 'A repeat takes "times" or "forSeconds", not both.'));
    }

    for (const e of w.edges) {
      if (body.has(e.from) && !body.has(e.to)) {
        problems.push(problem(e.from, null,
          `"${e.from}" runs inside the repeat "${repeatId}" and cannot lead outside it; connect from the repeat's done port instead.`));
      }
      if (!body.has(e.from) && body.has(e.to) && e.from !== repeatId) {
        problems.push(problem(e.from, null,
          `"${e.from}" leads into the repeat body of "${repeatId}" from outside; only the each port may.`));
      }
    }

    const leaves = [...body].filter((id) => outgoing(w, id).length === 0);
    if (p.collect !== undefined) {
      if (!body.has(p.collect)) problems.push(problem(repeatId, 'collect', `"collect" names "${p.collect}", which is not inside this repeat.`));
    } else if (body.size > 0 && leaves.length !== 1) {
      problems.push(problem(repeatId, 'collect',
        `The repeat body has more than one last node (${leaves.join(', ')}); set "collect" to the one whose output to keep.`));
    }

    if (p.until && 'node' in p.until && !body.has(p.until.node)) {
      problems.push(problem(repeatId, 'until', `"until" may only look at nodes inside the repeat; "${p.until.node}" is outside.`));
    }
  }

  return problems;
}

function findBackEdge(w: Workflow): Edge | null {
  const state = new Map<string, 'visiting' | 'done'>();
  let found: Edge | null = null;
  const visit = (id: string): void => {
    if (found || state.get(id) === 'done') return;
    state.set(id, 'visiting');
    for (const e of outgoing(w, id)) {
      if (state.get(e.to) === 'visiting') { found = e; return; }
      visit(e.to);
    }
    state.set(id, 'done');
  };
  for (const n of w.nodes) visit(n.id);
  return found;
}
