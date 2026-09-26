import { z } from 'zod';
import { OVERLAY_KINDS } from './overlay.js';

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
export const MAX_CONCURRENCY = 4;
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
  /** The node's output differs from its output in the last run where it worked; true on the first (round 3). */
  z.object({ check: z.literal('changed'), node: NodeRef }),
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
/**
 * A node that talks to the world may try again (round 2). A flaky endpoint or
 * a sensor that answers late is the ordinary case, and failing a whole run on
 * the first try made every such workflow brittle. Five at most; the delay is
 * clamped to the wall clock like any other wait.
 */
const Retries = {
  retries: z.number().int().min(0).max(5).default(0),
  retryDelaySeconds: z.number().int().min(0).max(600).default(10),
};
/** A repeat bound may be a number or read a number input: {{ inputs.minutes }}. */
const InputBound = z.string().regex(/^\{\{\s*inputs\.[a-z][a-z0-9_]{0,39}\s*\}\}$/, 'a number, or {{ inputs.name }} naming a number input');

export const Node = z.discriminatedUnion('kind', [
  z.object({ ...base, kind: z.literal('start'), params: z.object({ trigger: Trigger }) }),
  z.object({ ...base, kind: z.literal('shell'), params: z.object({
    language: z.enum(['powershell', 'cmd']),
    script: Template.min(1),
    timeoutSeconds: z.number().int().min(1).max(3600).default(60),
    why: z.string().min(1).max(400).optional(),
    onError: OnError,
    ...Retries,
  }) }),
  z.object({ ...base, kind: z.literal('script'), params: z.object({
    language: z.enum(['python', 'node']),
    code: z.string().min(1).max(50_000),
    files: z.record(z.string().regex(FIELD_NAME), Template).default({}),
    produces: z.enum(['text', 'file']).default('text'),
    onError: OnError,
    ...Retries,
  }) }),
  z.object({ ...base, kind: z.literal('tool'), params: z.object({
    tool: z.string().regex(/^[a-z][a-z0-9_]{2,39}$/),
    values: z.record(z.string().regex(FIELD_NAME), Template).default({}),
    onError: OnError,
    ...Retries,
  }) }),
  z.object({ ...base, kind: z.literal('prompt'), params: z.object({
    profile: z.enum(['host', 'web', 'sandbox']),
    prompt: Template.min(1),
    tools: z.array(z.string().max(120)).max(60).optional(),
    effort: z.enum(EFFORTS).optional(),
    onError: OnError,
    ...Retries,
  }) }),
  z.object({ ...base, kind: z.literal('http'), params: z.object({
    endpoint: z.string().regex(/^[a-z][a-z0-9-]{1,39}$/),
    /**
     * Continues the endpoint address (round 2): history/{{ nodes.q.output }}.
     * The host is always the endpoint host; a path cannot climb out of it or
     * name another one, and a value put into it is encoded, so it cannot either.
     */
    path: Template.max(500).optional(),
    query: z.record(z.string().regex(/^[A-Za-z0-9_.-]{1,40}$/), Template).optional(),
    body: z.string().max(20_000).optional(),
    saveAs: z.enum(['text', 'file']).default('text'),
    timeoutSeconds: z.number().int().min(1).max(300).default(30),
    onError: OnError,
    ...Retries,
  }) }),
  z.object({ ...base, kind: z.literal('notify'), params: z.object({
    text: Template.min(1),
    channel: z.enum(['telegram', 'discord']).optional(),
  }) }),
  /**
   * Keeps an overlay up to date (D-150): lines rendered from earlier nodes,
   * written to the panel with this title, which is made the first time as
   * `overlayKind`. Replaced each run, or added to. It shows text and runs
   * nothing, so outside content may reach it, as it may a notification.
   */
  z.object({ ...base, kind: z.literal('overlay'), params: z.object({
    overlay: z.string().trim().min(1).max(80),
    overlayKind: z.enum(OVERLAY_KINDS).default('metrics'),
    text: Template.min(1),
    mode: z.enum(['replace', 'append']).default('replace'),
  }) }),
  z.object({ ...base, kind: z.literal('artifact'), params: z.object({
    path: Template.min(1).max(200),
    content: Template.optional(),
    from: NodeRef.optional(),
    /**
     * Save to the Library, run after run (owner report, round 3): each run
     * replaces the file, adds to it, or keeps a new one named for the day
     * and the time.
     */
    mode: z.enum(['replace', 'append', 'new']).default('replace'),
  }) }),
  /**
   * Reads one value out of an earlier node output without running anything
   * (round 2): a JSON path (sensors[0].celsius) or a pattern with a group.
   * An http answer becomes a number a condition can test, or a word a later
   * node can use. It is as trusted as what it reads.
   */
  z.object({ ...base, kind: z.literal('extract'), params: z.object({
    from: NodeRef,
    json: z.string().min(1).max(200).optional(),
    regex: z.string().min(1).max(200).optional(),
    group: z.number().int().min(0).max(9).default(0),
    /**
     * With a JSON path that reads a list: each item as a line, rendered from
     * this pattern — {#} its position, {.} the item, {a.b} a field (workflow
     * author, 2026-09-26). A chart's top ten into "1. Song — Artist" without
     * a script, so without Docker. Nothing runs.
     */
    each: z.string().min(1).max(400).optional(),
    onError: OnError,
  }) }),
  /**
   * Runs another of the owner's workflows as one step (round 2): its inputs
   * filled from templates, its result as this node's output. It is how a
   * workflow is built from workflows instead of copied into each one.
   */
  z.object({ ...base, kind: z.literal('workflow'), params: z.object({
    workflow: z.string().regex(WORKFLOW_NAME),
    args: z.record(z.string().regex(FIELD_NAME), Template).default({}),
    onError: OnError,
  }) }),
  z.object({ ...base, kind: z.literal('wait'), params: z.object({
    seconds: z.number().int().min(1).max(3600),
  }) }),
  z.object({ ...base, kind: z.literal('repeat'), params: z.object({
    times: z.union([z.number().int().min(1).max(MAX_ITERATIONS), InputBound]).optional(),
    forSeconds: z.union([z.number().int().min(1).max(86_400), InputBound]).optional(),
    everySeconds: z.union([z.number().int().min(1).max(3600), InputBound]).optional(),
    until: Condition.optional(),
    collect: NodeRef.optional(),
  }) }),
  z.object({ ...base, kind: z.literal('if'), params: z.object({ when: Condition }) }),
]);
export type Node = z.infer<typeof Node>;
export type NodeKind = Node['kind'];
export const NODE_KINDS: NodeKind[] = [
  'start', 'shell', 'script', 'tool', 'prompt', 'http', 'notify', 'overlay', 'artifact', 'extract', 'workflow', 'wait', 'repeat', 'if',
];

/** How deep workflows may call workflows: a call inside a call inside a call. */
export const MAX_CALL_DEPTH = 3;

/** The upper bound of each repeat field, for a value that arrives from an input. */
export const REPEAT_BOUNDS = { times: MAX_ITERATIONS, forSeconds: 86_400, everySeconds: 3600 } as const;

/** The input a repeat bound reads, or null when it is a plain number. */
export function boundInput(value: number | string | undefined): string | null {
  if (typeof value !== 'string') return null;
  return /inputs\.([a-z][a-z0-9_]*)/.exec(value)?.[1] ?? null;
}

/**
 * `items[0].name` into ['items', 0, 'name'], or null when it is not a path.
 * Names and indexes only (a negative index counts from the end); no filters,
 * no wildcards: one value comes out, or none.
 */
export function parseJsonPath(path: string): (string | number)[] | null {
  if (!/^(?:[A-Za-z_$][\w$-]*|\[-?\d+\])(?:\.[A-Za-z_$][\w$-]*|\[-?\d+\])*$/.test(path)) return null;
  const out: (string | number)[] = [];
  for (const m of path.matchAll(/([A-Za-z_$][\w$-]*)|\[(-?\d+)\]/g)) out.push(m[1] !== undefined ? m[1] : Number(m[2]));
  return out;
}

/** What an extract's `each` pattern reads from each item: the text inside every {…}. */
export function eachFields(pattern: string): string[] {
  return [...pattern.matchAll(/\{([^{}]*)\}/g)].map((m) => m[1]!);
}

/** At most this many items of a list become lines. */
export const MAX_EACH_ITEMS = 50;

/** One item of a list as a line: {#} its position (from 1), {.} the item, {a.b} a field; missing is empty. */
export function renderEach(pattern: string, item: unknown, index: number): string {
  const text = (v: unknown): string => (v === undefined || v === null ? '' : typeof v === 'string' ? v : JSON.stringify(v));
  return pattern.replace(/\{([^{}]*)\}/g, (whole, field: string) => {
    if (field === '#') return String(index + 1);
    if (field === '.') return text(item);
    const path = parseJsonPath(field);
    return path === null ? whole : text(readJsonPath(item, path));
  });
}

/** The value at `path`, or undefined. */
export function readJsonPath(value: unknown, path: (string | number)[]): unknown {
  let at: unknown = value;
  for (const step of path) {
    if (typeof step === 'number') {
      if (!Array.isArray(at)) return undefined;
      at = at[step < 0 ? at.length + step : step];
    } else {
      if (at === null || typeof at !== 'object' || Array.isArray(at)) return undefined;
      at = (at as Record<string, unknown>)[step];
    }
    if (at === undefined) return undefined;
  }
  return at;
}

/**
 * The endpoint address continued by `path` and `query`, or null when the
 * result would leave it. `path` must be relative (no leading slash, no
 * scheme, no `..`, no `?` or `#`); the result must keep the endpoint origin
 * and start with its path. Values from templates are encoded by the caller
 * before they get here, so they cannot add a slash or a dot-dot of their own.
 */
export function composeEndpointUrl(base: string, path?: string, query?: Record<string, string>): string | null {
  let root: URL;
  try { root = new URL(base); } catch { return null; }
  let target = new URL(root.href);
  if (path !== undefined && path !== '') {
    if (/^[\\/]|:\/\/|[\\?#]/.test(path)) return null;
    if (path.split('/').some((seg) => seg === '..' || seg === '.')) return null;
    const stem = root.pathname.replace(/\/+$/, '');
    try { target = new URL(`${root.origin}${stem}/${path}${root.search}`); } catch { return null; }
    if (target.origin !== root.origin || !target.pathname.startsWith(stem)) return null;
  }
  for (const [k, v] of Object.entries(query ?? {})) target.searchParams.set(k, v);
  return target.href;
}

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
    /**
     * How many independent nodes may run at once (round 2). One is the walk
     * as it always was; up to four lets branches that do not depend on each
     * other (three endpoints to read, two sensors) overlap.
     */
    concurrency: z.number().int().min(1).max(MAX_CONCURRENCY).default(1),
  }).default({ wallClockMinutes: DEFAULT_WALL_CLOCK_MINUTES, concurrency: 1 }),
  /**
   * What the workflow hands back: to a workflow that calls it, to a scheduled
   * run's delivery, to `cleo run`. Rendered once the run has ended. Absent,
   * it is the last node in order that said something, which in a workflow
   * that branches is not always the one that matters (workflow test,
   * 2026-09-26: a called pc-health handed back an if's "false").
   */
  result: Template.optional(),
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

  for (const node of w.nodes) {
    if (node.kind === 'workflow' && node.params.workflow === w.name) {
      problems.push(problem(node.id, 'params.workflow', 'A workflow cannot call itself.'));
    }
    if (node.kind === 'extract') {
      const { json, regex } = node.params;
      if (json !== undefined && regex !== undefined) problems.push(problem(node.id, null, 'An extract takes a JSON path or a pattern, not both.'));
      else if (json === undefined && regex === undefined) problems.push(problem(node.id, null, 'An extract needs a JSON path or a pattern.'));
      if (json !== undefined && parseJsonPath(json) === null) {
        problems.push(problem(node.id, 'params.json', `"${json}" is not a JSON path. Write it like items[0].name.`));
      }
      if (regex !== undefined) {
        try { new RegExp(regex, 'm'); }
        catch (err) { problems.push(problem(node.id, 'params.regex', `"${regex}" is not a pattern: ${err instanceof Error ? err.message : String(err)}.`)); }
      }
      const { each } = node.params;
      if (each !== undefined) {
        if (json === undefined) problems.push(problem(node.id, 'params.each', '"Each item as" goes with a JSON path, not a pattern.'));
        for (const field of eachFields(each)) {
          if (field !== '#' && field !== '.' && parseJsonPath(field) === null) {
            problems.push(problem(node.id, 'params.each', `"{${field}}" is not a field of an item. Write it like {name} or {album.title}.`));
          }
        }
      }
    }
    if (node.kind === 'http' && node.params.path !== undefined) {
      // Templates stand in as a plain word here; at run time their values are
      // encoded, so only the fixed text can make the path leave the endpoint.
      const fixed = node.params.path.replace(/\{\{[^}]*\}\}/g, 'x');
      if (composeEndpointUrl('https://endpoint.invalid/base', fixed) === null) {
        problems.push(problem(node.id, 'params.path',
          `"${node.params.path}" leaves the endpoint. A path continues its address: no leading slash, no scheme, no "..", and no ? or #; use "query" for parameters.`));
      }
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

/* ── templates (§1.6) ───────────────────────────────────────────────────── */

const REFERENCE = /\{\{\s*([a-z][a-z0-9_]*(?:\.[a-z][a-zA-Z0-9_]*)*)\s*\}\}/g;
const NODE_FIELDS = ['output', 'number', 'exitCode', 'file'] as const;
const REPEAT_FIELDS = ['outputs', 'numbers', 'count'] as const;
const RUN_FACTS = ['run.id', 'run.startedAt', 'workflow.name', 'now', 'today', 'time'] as const;

/**
 * The day and the time as the owner reads them (round 3): `{{ now }}` is an
 * ISO instant in UTC, right for a file name a machine sorts and wrong for
 * "Top 10 today" in a message. Local to the machine that runs her, which is
 * the owner's.
 */
export function localDay(at: Date): string {
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
}

export function localTime(at: Date): string {
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${pad(at.getHours())}:${pad(at.getMinutes())}`;
}

/**
 * A fresh regex per call. REFERENCE is global, and a global regex carries
 * `lastIndex` between calls: `hasTemplates` used `.test()` on it, and
 * `matchAll` starts from the source's lastIndex, so after any workflow with a
 * template was validated, the next validation could start mid-string and miss
 * a reference, including an untrusted one reaching a script (round 2).
 */
const references = (): RegExp => new RegExp(REFERENCE.source, 'g');

export function templateReferences(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(references())) {
    const ref = m[1]!;
    if (!out.includes(ref)) out.push(ref);
  }
  return out;
}

/**
 * A {{ … }} that starts like a reference and is not one — "nodes.re-ad.output",
 * "inputs.My Name" (measured on qwen3, 2026-09-26). It is not a reference, so
 * nothing else looks at it, and a run prints the braces. Braces that are not
 * trying to read anything are left alone.
 */
const ATTEMPT = /\{\{\s*((?:nodes|inputs|run|workflow|now)\b[^{}]*?)\s*\}\}/g;
const WHOLE_REFERENCE = new RegExp(`^${REFERENCE.source}$`);

export function malformedReferences(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(new RegExp(ATTEMPT.source, 'g'))) {
    if (WHOLE_REFERENCE.test(m[0])) continue;
    const ref = m[1]!.trim();
    if (!out.includes(ref)) out.push(ref);
  }
  return out;
}

const malformedMessage = (ref: string): string => `"{{ ${ref} }}" is not something a template can read. Write it like {{ nodes.read.output }}.`;

export function hasTemplates(text: string): boolean {
  return references().test(text);
}

/** Substitutes what the resolver knows; leaves the rest in place and names it. */
export function renderTemplate(
  text: string, resolve: (ref: string) => string | null,
): { text: string; missing: string[] } {
  const missing: string[] = [];
  const rendered = text.replace(references(), (whole, ref: string) => {
    const value = resolve(ref);
    if (value === null) { if (!missing.includes(ref)) missing.push(ref); return whole; }
    return value;
  });
  return { text: rendered, missing };
}

/** Every field of a node that may carry a template, with its text (§1.6). */
export function templatedFields(node: Node): { field: string; text: string }[] {
  switch (node.kind) {
    case 'shell': return [{ field: 'params.script', text: node.params.script }];
    case 'script': return Object.entries(node.params.files).map(([k, v]) => ({ field: `params.files.${k}`, text: v }));
    case 'tool': return Object.entries(node.params.values).map(([k, v]) => ({ field: `params.values.${k}`, text: v }));
    case 'prompt': return [{ field: 'params.prompt', text: node.params.prompt }];
    case 'http': return [
      ...(node.params.path === undefined ? [] : [{ field: 'params.path', text: node.params.path }]),
      ...Object.entries(node.params.query ?? {}).map(([k, v]) => ({ field: `params.query.${k}`, text: v })),
      ...(node.params.body === undefined ? [] : [{ field: 'params.body', text: node.params.body }]),
    ];
    case 'notify': return [{ field: 'params.text', text: node.params.text }];
    case 'overlay': return [{ field: 'params.text', text: node.params.text }];
    case 'workflow': return Object.entries(node.params.args).map(([k, v]) => ({ field: `params.args.${k}`, text: v }));
    case 'artifact': return [
      { field: 'params.path', text: node.params.path },
      ...(node.params.content === undefined ? [] : [{ field: 'params.content', text: node.params.content }]),
    ];
    case 'if': return 'phrase' in node.params.when ? [{ field: 'params.when.phrase', text: node.params.when.phrase }] : [];
    case 'repeat': return node.params.until && 'phrase' in node.params.until
      ? [{ field: 'params.until.phrase', text: node.params.until.phrase }] : [];
    default: return [];
  }
}

/** The node a reference reads, or null for inputs and run facts. */
function referencedNode(ref: string): string | null {
  const parts = ref.split('.');
  return parts[0] === 'nodes' && parts.length === 3 ? parts[1]! : null;
}

export function referenceProblems(w: Workflow): Problem[] {
  const problems: Problem[] = [];
  const nodes = nodeMap(w);
  const inputs = new Set(w.inputs.map((i) => i.name));
  const ancestors = ancestorsOf(w);
  const enclosing = bodyOf(w);

  for (const node of w.nodes) {
    for (const { field, text } of templatedFields(node)) {
      for (const ref of malformedReferences(text)) problems.push(problem(node.id, field, malformedMessage(ref)));
      for (const ref of templateReferences(text)) {
        const parts = ref.split('.');
        const quoted = `"{{ ${ref} }}"`;

        if ((RUN_FACTS as readonly string[]).includes(ref)) continue;

        if (parts[0] === 'inputs' && parts.length === 2) {
          if (!inputs.has(parts[1]!)) problems.push(problem(node.id, field, `${quoted} names an input this workflow does not declare.`));
          continue;
        }

        if (parts[0] === 'nodes' && parts.length === 3) {
          const [, targetId, prop] = parts as [string, string, string];
          const target = nodes.get(targetId);
          if (!target) { problems.push(problem(node.id, field, `${quoted} refers to "${targetId}", which is not a node.`)); continue; }

          const fields: readonly string[] = target.kind === 'repeat' ? REPEAT_FIELDS : NODE_FIELDS;
          if (!fields.includes(prop)) {
            problems.push(problem(node.id, field, target.kind === 'repeat'
              ? `${quoted} asks for "${prop}"; a repeat offers outputs, numbers or count.`
              : `${quoted} asks for "${prop}"; a node offers output, number, exitCode or file.`));
            continue;
          }

          const targetBody = enclosing.get(targetId);
          const ownBody = enclosing.get(node.id);
          if (targetBody !== undefined && targetBody !== ownBody) {
            problems.push(problem(node.id, field,
              `${quoted} refers to "${targetId}", which runs inside a repeat; read "{{ nodes.${targetBody}.outputs }}" instead.`));
            continue;
          }

          if (!(ancestors.get(node.id)?.has(targetId))) {
            problems.push(problem(node.id, field, `${quoted} refers to "${targetId}", which does not run before "${node.id}".`));
          }
          continue;
        }

        problems.push(problem(node.id, field, `${quoted} is not something a template can read.`));
      }
    }

    // A condition's node or input and an artifact's source are named in a
    // field, not in `{{ }}`, and answer to the same rules — otherwise an `if`
    // on a node that is not there saves cleanly and is false forever.
    for (const named of namedReferences(node)) {
      const verb = named.word === 'from' ? 'names' : 'looks at';
      if (named.input !== undefined) {
        if (!inputs.has(named.input)) {
          problems.push(problem(node.id, named.field, `"${named.word}" names an input this workflow does not declare: "${named.input}".`));
        }
        continue;
      }
      const targetId = named.node!;
      if (!nodes.has(targetId)) { problems.push(problem(node.id, named.field, `"${named.word}" ${verb} "${targetId}", which is not a node.`)); continue; }
      // A repeat's until reads its own body, and graphProblems keeps it there.
      if (node.kind === 'repeat') continue;
      const targetBody = enclosing.get(targetId);
      if (targetBody !== undefined && targetBody !== enclosing.get(node.id)) {
        problems.push(problem(node.id, named.field, `"${named.word}" ${verb} "${targetId}", which runs inside a repeat; look at "${targetBody}" instead.`));
        continue;
      }
      if (!(ancestors.get(node.id)?.has(targetId))) {
        problems.push(problem(node.id, named.field, `"${named.word}" ${verb} "${targetId}", which does not run before "${node.id}".`));
      }
    }

    // A repeat bound that reads an input must read a number input that exists.
    if (node.kind === 'repeat') {
      for (const field of ['times', 'forSeconds', 'everySeconds'] as const) {
        const name = boundInput(node.params[field]);
        if (name === null) continue;
        const input = w.inputs.find((i) => i.name === name);
        if (!input) problems.push(problem(node.id, `params.${field}`, `"${field}" reads "${name}", which this workflow does not declare.`));
        else if (input.kind !== 'number') problems.push(problem(node.id, `params.${field}`, `"${field}" reads "${name}", which is not a number input.`));
      }
    }
  }
  problems.push(...resultProblems(w, nodes, inputs, enclosing));
  return problems;
}

/**
 * The result is read after the run, so it may name any node; not one inside
 * a repeat, whose last pass is not a result, and not one that is not there.
 */
function resultProblems(w: Workflow, nodes: Map<string, Node>, inputs: Set<string>, enclosing: Map<string, string>): Problem[] {
  if (w.result === undefined) return [];
  const problems: Problem[] = malformedReferences(w.result).map((ref) => problem(null, 'result', malformedMessage(ref)));
  for (const ref of templateReferences(w.result)) {
    const parts = ref.split('.');
    const quoted = `"{{ ${ref} }}"`;
    if ((RUN_FACTS as readonly string[]).includes(ref)) continue;
    if (parts[0] === 'inputs' && parts.length === 2) {
      if (!inputs.has(parts[1]!)) problems.push(problem(null, 'result', `${quoted} names an input this workflow does not declare.`));
      continue;
    }
    if (parts[0] === 'nodes' && parts.length === 3) {
      const [, targetId, prop] = parts as [string, string, string];
      const target = nodes.get(targetId);
      if (!target) { problems.push(problem(null, 'result', `${quoted} refers to "${targetId}", which is not a node.`)); continue; }
      const fields: readonly string[] = target.kind === 'repeat' ? REPEAT_FIELDS : NODE_FIELDS;
      if (!fields.includes(prop)) {
        problems.push(problem(null, 'result', target.kind === 'repeat'
          ? `${quoted} asks for "${prop}"; a repeat offers outputs, numbers or count.`
          : `${quoted} asks for "${prop}"; a node offers output, number, exitCode or file.`));
        continue;
      }
      const body = enclosing.get(targetId);
      if (body !== undefined) {
        problems.push(problem(null, 'result', `${quoted} refers to "${targetId}", which runs inside a repeat; read "{{ nodes.${body}.outputs }}" instead.`));
      }
      continue;
    }
    problems.push(problem(null, 'result', `${quoted} is not something a template can read.`));
  }
  return problems;
}

/** Fields that name a node or an input without a template: conditions, and an artifact's source. */
function namedReferences(node: Node): { field: string; word: string; node?: string; input?: string }[] {
  const ofCondition = (field: string, c: Condition): { field: string; word: string; node?: string; input?: string }[] =>
    c.check === 'input' ? [{ field: `params.${field}.name`, word: field, input: c.name }] : [{ field: `params.${field}.node`, word: field, node: c.node }];
  switch (node.kind) {
    case 'if': return ofCondition('when', node.params.when);
    case 'repeat': return node.params.until ? ofCondition('until', node.params.until) : [];
    case 'artifact': return node.params.from === undefined ? [] : [{ field: 'params.from', word: 'from', node: node.params.from }];
    case 'extract': return [{ field: 'params.from', word: 'from', node: node.params.from }];
    case 'workflow': return [];
    default: return [];
  }
}

/* ── taint (§2.1) ───────────────────────────────────────────────────────── */

/** Whether a kind's own work stays inside the owner's machine. */
export function isTrusted(node: Node): boolean {
  if (node.kind === 'http') return false;
  if (node.kind === 'prompt') return node.params.profile === 'host';
  return true;
}

/**
 * What the taint analysis cannot see in the spec itself (round 2): which
 * inputs a caller filled from outside, and whether a called workflow can
 * return outside content. Without it, a call is outside content and every
 * input is the owner's own, which is the safe reading of what it cannot know.
 */
export interface TaintContext {
  untrustedInputs?: ReadonlySet<string>;
  /** Whether workflow `name`, called with those inputs filled from outside, can return outside content. */
  childOutputTrusted?: (name: string, untrustedInputs: ReadonlySet<string>) => boolean;
}

function inputOf(ref: string): string | null {
  const parts = ref.split('.');
  return parts[0] === 'inputs' && parts.length === 2 ? parts[1]! : null;
}

/** Nodes whose result came from outside, or was shaped by one that did. */
export function untrustedNodes(w: Workflow, ctx: TaintContext = {}): Set<string> {
  const untrusted = new Set<string>();
  const nodes = nodeMap(w);
  const order = topologicalOrder(w) ?? w.nodes.map((n) => n.id);
  const bodies = repeatBodies(w);
  const outsideInputs = ctx.untrustedInputs ?? new Set<string>();

  const refIsUntrusted = (ref: string): boolean => {
    const id = referencedNode(ref);
    if (id !== null) return untrusted.has(id);
    const input = inputOf(ref);
    return input !== null && outsideInputs.has(input);
  };
  const readsUntrusted = (node: Node): boolean =>
    templatedFields(node).some(({ text }) => templateReferences(text).some(refIsUntrusted));
  /** A call's result: outside content unless the context says the child cannot return any. */
  const callIsTrusted = (node: Node & { kind: 'workflow' }): boolean => {
    if (!ctx.childOutputTrusted) return false;
    const filled = new Set(Object.entries(node.params.args)
      .filter(([, text]) => templateReferences(text).some(refIsUntrusted)).map(([k]) => k));
    return ctx.childOutputTrusted(node.params.workflow, filled);
  };
  const shaped = (node: Node): boolean =>
    (node.kind === 'script' || node.kind === 'tool' || node.kind === 'notify' || node.kind === 'overlay' || node.kind === 'artifact') && readsUntrusted(node);
  const ownUntrusted = (node: Node): boolean =>
    !isTrusted(node) || (node.kind === 'workflow' && !callIsTrusted(node));

  for (const id of order) {
    const node = nodes.get(id);
    if (!node) continue;
    if (ownUntrusted(node)) { untrusted.add(id); continue; }
    if (node.kind === 'repeat') {
      const body = bodies.get(id) ?? new Set<string>();
      const collected = node.params.collect ?? [...body].find((b) => outgoing(w, b).length === 0);
      // Body nodes come later in the order than the repeat itself; settle them
      // first so the repeat's own taint is known when `done` continues.
      for (const b of body) { const bn = nodes.get(b); if (bn && (ownUntrusted(bn) || shaped(bn))) untrusted.add(b); }
      if (collected && untrusted.has(collected)) untrusted.add(id);
      continue;
    }
    if (shaped(node)) untrusted.add(id);
    // A kept file is the file it copies: an artifact `from` an untrusted node
    // carries the mark, or the drawer would show a downloaded file as trusted.
    if (node.kind === 'artifact' && node.params.from !== undefined && untrusted.has(node.params.from)) untrusted.add(id);
    // A value read out of an untrusted output is still that output.
    if (node.kind === 'extract' && untrusted.has(node.params.from)) untrusted.add(id);
  }
  return untrusted;
}

/** The arguments of call `nodeId` whose values carry outside content. */
export function untrustedArgs(w: Workflow, nodeId: string, ctx: TaintContext = {}): Set<string> {
  const node = w.nodes.find((n) => n.id === nodeId);
  if (!node || node.kind !== 'workflow') return new Set();
  const untrusted = untrustedNodes(w, ctx);
  const outsideInputs = ctx.untrustedInputs ?? new Set<string>();
  return new Set(Object.entries(node.params.args).filter(([, text]) => templateReferences(text).some((ref) => {
    const id = referencedNode(ref);
    if (id !== null) return untrusted.has(id);
    const input = inputOf(ref);
    return input !== null && outsideInputs.has(input);
  })).map(([k]) => k));
}

export function taintProblems(w: Workflow, ctx: TaintContext = {}): Problem[] {
  const problems: Problem[] = [];
  const untrusted = untrustedNodes(w, ctx);
  const outsideInputs = ctx.untrustedInputs ?? new Set<string>();
  for (const node of w.nodes) {
    const hostBound = node.kind === 'shell' || (node.kind === 'prompt' && node.params.profile === 'host');
    if (!hostBound) continue;
    const what = node.kind === 'shell' ? 'a script on this PC' : 'a prompt with host tools';
    for (const { field, text } of templatedFields(node)) {
      for (const ref of templateReferences(text)) {
        const id = referencedNode(ref);
        if (id !== null && untrusted.has(id)) {
          problems.push(problem(node.id, field, `"{{ ${ref} }}" came from outside (${id}); ${what} may only use trusted values.`));
        }
        const input = inputOf(ref);
        if (input !== null && outsideInputs.has(input)) {
          problems.push(problem(node.id, field, `"{{ ${ref} }}" was filled from outside by the workflow that called this one; ${what} may only use trusted values.`));
        }
      }
    }
  }
  return problems;
}

/* ── static payloads (§2.2) ─────────────────────────────────────────────── */

export interface StaticPayload { node: string; kind: 'shell' | 'http'; text: string }

/** Nodes whose payload is fixed text and can therefore be approved on save. */
export function staticPayloads(w: Workflow): StaticPayload[] {
  const out: StaticPayload[] = [];
  for (const node of w.nodes) {
    if (node.kind === 'shell' && !hasTemplates(node.params.script)) out.push({ node: node.id, kind: 'shell', text: node.params.script });
    // Fixed only when the body, the path and every query value are: a
    // template anywhere makes the request a run-time question.
    if (node.kind === 'http' && templatedFields(node).every(({ text }) => !hasTemplates(text))) {
      out.push({ node: node.id, kind: 'http', text: node.params.body ?? '' });
    }
  }
  return out;
}

/* ── validation, whole (§1.7) ───────────────────────────────────────────── */

export interface Validation {
  ok: boolean;
  workflow: Workflow | null;
  problems: Problem[];
  staticPayloads: StaticPayload[];
}

export function validateWorkflow(raw: unknown, ctx: TaintContext = {}): Validation {
  const parsed = Workflow.safeParse(raw);
  if (!parsed.success) {
    const draft = (raw ?? {}) as { nodes?: { id?: unknown }[] };
    const problems = parsed.error.issues.map((issue) => {
      const path = issue.path.map(String);
      let node: string | null = null;
      let field: string | null = path.join('.') || null;
      if (path[0] === 'nodes' && path[1] !== undefined) {
        const id = draft.nodes?.[Number(path[1])]?.id;
        node = typeof id === 'string' ? id : `nodes[${path[1]}]`;
        field = path.slice(2).join('.') || null;
      }
      return problem(node, field, issue.message.endsWith('.') ? issue.message : `${issue.message}.`);
    });
    return { ok: false, workflow: null, problems, staticPayloads: [] };
  }

  const w = parsed.data;
  const problems = [...graphProblems(w)];
  if (topologicalOrder(w) !== null) problems.push(...referenceProblems(w), ...taintProblems(w, ctx));
  if (problems.length > 0) return { ok: false, workflow: null, problems, staticPayloads: [] };
  return { ok: true, workflow: w, problems: [], staticPayloads: staticPayloads(w) };
}

/* ── runs (§3) ──────────────────────────────────────────────────────────── */

export interface NodeResult {
  ok: boolean;
  skipped: boolean;
  output: string;
  number: number | null;
  exitCode: number | null;
  file: string | null;
  untrusted: boolean;
  /** Which port fired. Null when the node was skipped or failed the run. */
  port: Port | null;
  error: string | null;
  startedAt: string;
  endedAt: string;
  /** Repeat only. */
  count?: number;
  outputs?: string[];
  numbers?: number[];
  lastIteration?: Record<string, NodeResult>;
  /** How many tries a node with retries took, when it took more than one. */
  attempts?: number;
}

export type RunStatus = 'running' | 'done' | 'failed' | 'blocked' | 'awaiting-approval' | 'stopped';
export type RunTrigger = 'ui' | 'cli' | 'schedule' | 'chat' | 'workflow';

export interface WorkflowRun {
  id: string;
  name: string;
  version: number;
  trigger: RunTrigger;
  args: Record<string, string>;
  status: RunStatus;
  nodes: Record<string, NodeResult>;
  error: string | null;
  awaitingNode: string | null;
  awaitingApprovalId: string | null;
  /** Time spent parked on an approval; the wall clock excludes it. */
  pausedMs: number;
  startedAt: string;
  endedAt: string | null;
  /** Up to a node, or again from one (round 2); absent for an ordinary run. */
  plan?: RunPlan | null;
}

/** What a run was asked to do beyond "everything, from the start". */
export interface RunPlan {
  /** Run this node and what it needs, nothing after (n8n's "execute step"). */
  stopAfter?: string;
  /** Run again from this node, keeping every earlier result of `rerunOf`. */
  from?: string;
  rerunOf?: string;
  /** Called by another run (round 2): its id, how deep, the chain of names, and inputs it filled from outside. */
  calledBy?: string;
  depth?: number;
  chain?: string[];
  untrustedInputs?: string[];
}

export function firstNumber(text: string): number | null {
  const m = /-?\d+(?:\.\d+)?/.exec(text);
  return m ? Number(m[0]) : null;
}

/** One field of one node's result, as a template reads it; null when the node offers no such field. */
export function nodeField(r: NodeResult, field: string): string | null {
  switch (field) {
    case 'output': return r.output;
    case 'number': return r.number === null ? '' : String(r.number);
    case 'exitCode': return r.exitCode === null ? '' : String(r.exitCode);
    case 'file': return r.file ?? '';
    case 'outputs': return (r.outputs ?? []).join('\n');
    case 'numbers': return (r.numbers ?? []).join(', ');
    case 'count': return String(r.count ?? 0);
    default: return null;
  }
}

/**
 * What a run hands back (§8): the workflow's `result`, rendered, when it
 * says one; otherwise the output of the last node in walk order that
 * produced one, never an if's yes-or-no.
 */
export function resultText(run: WorkflowRun, w: Workflow): string {
  if (w.result !== undefined && w.result.trim() !== '') {
    return renderTemplate(w.result, (ref) => {
      if (ref === 'now') return run.endedAt ?? run.startedAt;
      if (ref === 'today') return localDay(new Date(run.endedAt ?? run.startedAt));
      if (ref === 'time') return localTime(new Date(run.endedAt ?? run.startedAt));
      if (ref === 'run.id') return run.id;
      if (ref === 'run.startedAt') return run.startedAt;
      if (ref === 'workflow.name') return w.name;
      const [head, name, field] = ref.split('.');
      if (head === 'inputs' && name !== undefined) return run.args[name] ?? '';
      // A node that did not run, or was skipped, reads as nothing.
      if (head === 'nodes' && name !== undefined && field !== undefined) {
        const r = run.nodes[name];
        return r ? nodeField(r, field) ?? '' : '';
      }
      return '';
    }).text;
  }
  const kinds = new Map(w.nodes.map((n) => [n.id, n.kind]));
  const order = topologicalOrder(w) ?? w.nodes.map((n) => n.id);
  for (const id of [...order].reverse()) {
    if (kinds.get(id) === 'if') continue;
    const r = run.nodes[id];
    if (r && !r.skipped && r.output.trim()) return r.output;
  }
  return '';
}
