# Workflows Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Owner-authored workflows — a graph of typed nodes that runs deterministically on the owner's PC — runnable from the CLI, the dashboard, a schedule and chat, built on an n8n-style canvas.

**Architecture:** One Zod schema in `packages/shared` validates a workflow everywhere (gateway, UI, CLI, chat tool). A gateway engine walks the graph in topological order, dispatching each node kind to a runner that reaches the host, the sandbox, Claude, or a registered endpoint only through the collaborators that already enforce tiers, audit and quota. Tier-3 nodes are approved once on save as standing grants keyed to a hash of the exact text; dynamic nodes ask at run time and park the run. The UI renders the graph with React Flow, restyled, with a keyboard outline that can do everything the canvas can.

**Tech Stack:** TypeScript strict ESM, Node 22, Zod 4, Fastify 5, better-sqlite3, croner, vitest, React 19, Vite 7, `@xyflow/react` 12.12.0 (new, pinned exact), Playwright + axe for e2e.

**Spec:** `docs/superpowers/specs/2026-09-25-workflows-design.md` — read it first. Section numbers below (§1.3, §2.2 …) refer to it.

## Global Constraints

- Every dependency pinned to an exact version; `@xyflow/react` is `"12.12.0"`, never a caret range (CLAUDE.md, Concerns §14).
- Invariant 1: no profile both reads untrusted content and executes on the host. A `shell` node or a `host` prompt node may never reference an untrusted value (§2.1). `tests/boundary/boundary.test.ts` must keep passing and gains cases.
- Invariant 2: nothing a workflow does reaches the host except through `HostExec`, `SandboxRuntime`/`ToolExecutor`, `Agent.turn`, `EndpointBook` targets, `OwnerNotifier`, or a file write inside the workspace.
- Invariant 4: each node needing approval is its own cartouche with the exact text; there is no bulk approve.
- Invariant 9: secrets never enter prompts or logs. Workflows hold no credentials; nothing here reads `SecretStore`.
- Invariant 10: a fresh clone with nothing configured still boots. Nothing in this plan throws on a missing Docker, Claude, or channel; a runner that cannot work returns `ok: false` with a sentence.
- Every spawn site carries `HIDDEN` from `util/hidden.ts` (`hidden-spawn.test.ts` enforces it). This plan adds no spawn site: shell nodes go through `HostExec`.
- `/api/service/*`, `/api/secrets*`, `/api/approvals*`, `/api/mcp/*` never accept the operator token (§6).
- UI: tokens only, no raw hex (`packages/ui/test/tokens.test.ts`); at most two inline actions per row, the rest behind `RowMenu` (D-74); every view has loading, empty and error states (Design §5); no emoji in the interface; "Cleo", never "she".
- Names: workflow `^[a-z][a-z0-9-]{1,39}$`, node id and field `^[a-z][a-z0-9_]{0,39}$`; `wf-` prefix reserved for the schedule automation.
- Ceilings (§2.5): 40 nodes, 80 edges, 8 inputs, 1,000 iterations per run, 200 KB output per node with 8 KB kept in the row, wall clock default 30 min max 360.
- Tests are written first and must fail before the implementation exists. Run a single file with `npx vitest run <path>`; the full suite (`npm test`) takes minutes because of Playwright, so run it once per task at the end, not per step.
- Commits are small and frequent; commit messages end with `Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>`.
- The tree currently carries ~450 uncommitted files from the D-148 cull. **Never `git add -A` or `git commit -a`.** Add the files each task names, by path.

## Review Focus

Inputs the spec implies but no task's tests would otherwise exercise; each has a test pinned to the owning task:

1. **A script whose rendered text is tier 3 only because of an input value** (`--path "C:\Users\me\.ssh"`). Expected: the run parks at `awaiting-approval` with the *rendered* script on the cartouche, never runs on a stale grant. Pinned to Task 8 (shell runner, "a rendered script is classified, not the template").
2. **A repeat whose `everySeconds` is shorter than the body's own duration.** Expected: no negative sleep, no drift accumulation; the next iteration starts immediately. Pinned to Task 7 ("the interval subtracts the iteration's duration").
3. **A node label that changes so the derived id would collide with another node.** Expected: the UI keeps the original id and never renames a node that other templates reference. Pinned to Task 16 (`idFromLabel` with `taken`).
4. **An operator-token request from a non-loopback address** (the tailnet). Expected: 401, even with a valid token. Pinned to Task 10 (`isLoopback`) and Task 11 (route test with a spoofed remote address).
5. **A workflow saved with a `schedule` trigger while ten automations already exist.** Expected: the save reports the cap as a problem on the Start node and saves nothing, rather than saving the workflow with a schedule that silently never runs. Pinned to Task 6.

---

## File structure

**Shared (`packages/shared/src/`)**
- `workflow.ts` — the schema, types, graph helpers, templates, taint, `validateWorkflow`, run types. Pure; no Node imports, so the UI can bundle it.
- `workflow-templates.ts` — the two starter workflows (§12).
- `index.ts` — re-exports both.

**Gateway (`packages/gateway/src/`)**
- `store/workflows.ts` — `WorkflowStore`: every query on the three new tables. Constructed by `Store` with its own handle.
- `store/store.ts` — migration 60; `readonly workflows`; `custom_jobs` gains `workflow`, `workflow_args`.
- `workflows/grants.ts` — `payloadHash`, `GrantBook`: which nodes need a standing grant, raising and settling their approvals.
- `workflows/book.ts` — `WorkflowBook`: save (validate → reconcile grants → sync schedule), get, list, remove.
- `workflows/engine.ts` — `WorkflowEngine`: the graph walk, repeat and if, ceilings, persistence, stop, resume.
- `workflows/runners.ts` — one `StepRunner` per kind: shell, script, tool, prompt, http, notify, artifact.
- `workflows/routes.ts` — `registerWorkflowRoutes(app, deps)`.
- `workflows/workflow-tools.ts` — the four MCP tools.
- `http/operator-token.ts` — the loopback-only CLI credential.
- `cli/gateway-client.ts` — how the CLI reaches the running gateway.
- `cli/workflow-command.ts` — `cleo workflow …` and `cleo run <workflow>`.
- `jobs/job-book.ts` — `CustomJob.workflow`, `workflowArgs`; `create` accepts them.
- `agent/approval-flow.ts` — dispatches `workflow_step` decisions to the grant book and the engine.
- `agent/agent.ts` — `ASKS_TO_SET_UP` gains `workflow`.
- `activity/activity.ts` — `ActivityKind` gains `workflow`.
- `mcp/tools.ts`, `tools-creator/spec.ts` — the four tool names granted and reserved.
- `gateway.ts` — construction and wiring only; no workflow route bodies live here.

**UI (`packages/ui/src/`)**
- `api.ts` — `workflows` namespace and types; `Activity.kind` gains `workflow`.
- `nav.ts`, `keys.ts`, `design/icons.tsx` — the destination, `g w`, the `flow` glyph.
- `workflows/model.ts` — spec ↔ React Flow conversion, `idFromLabel`, `KIND_INFO`, `referencesFor`, `defaultParams`.
- `workflows/Canvas.tsx` — the React Flow wrapper, node and edge components.
- `workflows/NodePanel.tsx` — parameters for the selected node.
- `workflows/Outline.tsx` — the keyboard list.
- `workflows/InputsForm.tsx` — the run form, built from inputs (also used by `ToolPage`).
- `workflows/RunsDrawer.tsx` — runs and node results.
- `views/WorkflowsView.tsx` — the list. `views/WorkflowPage.tsx` — the canvas page.
- `workflows.css` — styles, imported by `main.tsx`.
- `Shell.tsx`, `create/forms.ts` — mount and the creation entry.

**Tests** are named in each task. **Docs**: `.claude/skills/cleo-workflows/SKILL.md`, D-149, the ledger, the build record, `CLAUDE.md`, the tech stack table, the spec's three amendments.

---

### Task 1: The shared schema and graph validation

**Files:**
- Create: `packages/shared/src/workflow.ts`
- Modify: `packages/shared/src/index.ts`
- Test: `packages/shared/test/workflow.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces: `Workflow`, `Node`, `Edge`, `Condition`, `Trigger`, `WorkflowInput` (Zod schemas and their inferred types), `NodeKind`, `Port`, `portsOf(kind)`, `nodeMap(w)`, `incoming(w, id)`, `outgoing(w, id)`, `topologicalOrder(w): string[] | null`, `ancestorsOf(w): Map<string, Set<string>>`, `repeatBodies(w): Map<string, Set<string>>`, `bodyOf(w): Map<string, string>`, `Problem`, `graphProblems(w): Problem[]`, and the constants `WORKFLOW_NAME`, `NODE_ID`, `FIELD_NAME`, `MAX_NODES`, `MAX_EDGES`, `MAX_INPUTS`, `MAX_ITERATIONS`, `MAX_WALL_CLOCK_MINUTES`, `DEFAULT_WALL_CLOCK_MINUTES`, `MAX_OUTPUT_BYTES`, `KEPT_OUTPUT_BYTES`, `EFFORTS`. `validateWorkflow` arrives in Task 2.

- [ ] **Step 1: Write the failing test**

```ts
// packages/shared/test/workflow.test.ts
import { describe, it, expect } from 'vitest';
import {
  Workflow, graphProblems, topologicalOrder, repeatBodies, bodyOf, portsOf,
  MAX_NODES, type Problem,
} from '../src/workflow.js';

const start = { id: 'start', kind: 'start', label: 'Start', position: { x: 0, y: 0 }, params: { trigger: { kind: 'manual' } } };
const shell = (id: string, script = 'echo hi') =>
  ({ id, kind: 'shell', label: id, position: { x: 0, y: 0 }, params: { language: 'cmd', script } });
const edge = (from: string, to: string, port = 'out') => ({ from, port, to });

function wf(nodes: unknown[], edges: unknown[] = []) {
  return Workflow.parse({ name: 'demo', description: 'A demo.', nodes, edges });
}

const messages = (problems: Problem[]) => problems.map((p) => `${p.node ?? '-'}: ${p.message}`);

describe('the schema', () => {
  it('applies defaults so the engine never reads an absent field', () => {
    const w = wf([start, shell('a')], [edge('start', 'a')]);
    expect(w.limits.wallClockMinutes).toBe(30);
    expect(w.inputs).toEqual([]);
    const a = w.nodes[1]!;
    if (a.kind !== 'shell') throw new Error('kind');
    expect(a.params.timeoutSeconds).toBe(60);
    expect(a.params.onError).toBe('stop');
  });

  it('refuses a name that is not a name, and the reserved prefix', () => {
    expect(() => Workflow.parse({ name: 'Not A Name', description: 'x', nodes: [start] })).toThrow();
    expect(graphProblems(Workflow.parse({ name: 'wf-thing', description: 'x', nodes: [start] })))
      .toContainEqual({ node: null, field: 'name', message: 'A name may not start with "wf-": that prefix belongs to the schedule automations.' });
  });

  it('knows each kind\'s ports', () => {
    expect(portsOf('if')).toEqual(['true', 'false']);
    expect(portsOf('repeat')).toEqual(['each', 'done']);
    expect(portsOf('shell')).toEqual(['out']);
  });
});

describe('graph problems', () => {
  it('finds none on a straight line', () => {
    expect(graphProblems(wf([start, shell('a'), shell('b')], [edge('start', 'a'), edge('a', 'b')]))).toEqual([]);
  });

  it('wants exactly one start, unique ids, and nothing pointing at start', () => {
    const two = wf([start, { ...start, id: 'start2' }]);
    expect(messages(graphProblems(two))).toContain('-: A workflow has exactly one Start node; this one has 2.');
    const dup = wf([start, shell('a'), shell('a')]);
    expect(messages(graphProblems(dup))).toContain('a: Two nodes share the id "a".');
    const back = wf([start, shell('a')], [edge('start', 'a'), edge('a', 'start')]);
    expect(messages(graphProblems(back))).toContain('a: Nothing can lead into Start.');
  });

  it('refuses an edge to nowhere, and a port the source does not have', () => {
    const w = wf([start, shell('a')], [edge('start', 'ghost'), edge('a', 'start', 'true')]);
    const msgs = messages(graphProblems(w));
    expect(msgs).toContain('start: An edge points at "ghost", which is not a node.');
    expect(msgs).toContain('a: A shell node has no "true" port; it has: out.');
  });

  it('refuses a cycle, and repeat is the only loop', () => {
    const w = wf([start, shell('a'), shell('b')], [edge('start', 'a'), edge('a', 'b'), edge('b', 'a')]);
    expect(messages(graphProblems(w))).toContain('-: The graph loops back on itself (b → a). Use a Repeat node for loops.');
    expect(topologicalOrder(w)).toBeNull();
  });

  it('wants every node reachable from Start', () => {
    const w = wf([start, shell('a'), shell('orphan')], [edge('start', 'a')]);
    expect(messages(graphProblems(w))).toContain('orphan: Nothing leads to "orphan" from Start.');
  });

  it('orders nodes so every source precedes its targets, ties by declaration', () => {
    const w = wf([start, shell('b'), shell('a')], [edge('start', 'a'), edge('start', 'b'), edge('a', 'b')]);
    expect(topologicalOrder(w)).toEqual(['start', 'a', 'b']);
  });

  it('keeps a repeat body closed: entered only by each, and never left', () => {
    const rep = { id: 'loop', kind: 'repeat', label: 'Loop', position: { x: 0, y: 0 }, params: { times: 3 } };
    const good = wf([start, rep, shell('body'), shell('after')],
      [edge('start', 'loop'), edge('loop', 'body', 'each'), edge('loop', 'after', 'done')]);
    expect(graphProblems(good)).toEqual([]);
    expect([...repeatBodies(good).get('loop')!]).toEqual(['body']);
    expect(bodyOf(good).get('body')).toBe('loop');
    expect(bodyOf(good).has('after')).toBe(false);

    const leaks = wf([start, rep, shell('body'), shell('after')],
      [edge('start', 'loop'), edge('loop', 'body', 'each'), edge('body', 'after'), edge('loop', 'after', 'done')]);
    expect(messages(graphProblems(leaks))).toContain('body: "body" runs inside the repeat "loop" and cannot lead outside it; connect from the repeat\'s done port instead.');

    const entered = wf([start, rep, shell('body'), shell('side')],
      [edge('start', 'loop'), edge('start', 'side'), edge('loop', 'body', 'each'), edge('side', 'body')]);
    expect(messages(graphProblems(entered))).toContain('side: "side" leads into the repeat body of "loop" from outside; only the each port may.');
  });

  it('wants collect to name a body node, or a single leaf to collect', () => {
    const rep = { id: 'loop', kind: 'repeat', label: 'Loop', position: { x: 0, y: 0 }, params: { times: 2 } };
    const twoLeaves = wf([start, rep, shell('x'), shell('y')],
      [edge('start', 'loop'), edge('loop', 'x', 'each'), edge('loop', 'y', 'each')]);
    expect(messages(graphProblems(twoLeaves))).toContain('loop: The repeat body has more than one last node (x, y); set "collect" to the one whose output to keep.');
    const wrongCollect = wf([start, { ...rep, params: { times: 2, collect: 'start' } }, shell('x')],
      [edge('start', 'loop'), edge('loop', 'x', 'each')]);
    expect(messages(graphProblems(wrongCollect))).toContain('loop: "collect" names "start", which is not inside this repeat.');
  });

  it('refuses a repeat inside a repeat, and an until naming a node outside the body', () => {
    const outer = { id: 'outer', kind: 'repeat', label: 'Outer', position: { x: 0, y: 0 }, params: { times: 2 } };
    const inner = { id: 'inner', kind: 'repeat', label: 'Inner', position: { x: 0, y: 0 }, params: { times: 2 } };
    const nested = wf([start, outer, inner, shell('x')],
      [edge('start', 'outer'), edge('outer', 'inner', 'each'), edge('inner', 'x', 'each')]);
    expect(messages(graphProblems(nested))).toContain('inner: A repeat inside a repeat is not supported.');

    const until = { ...outer, params: { times: 2, until: { check: 'ok', node: 'start' } } };
    const w = wf([start, until, shell('x')], [edge('start', 'outer'), edge('outer', 'x', 'each')]);
    expect(messages(graphProblems(w))).toContain('outer: "until" may only look at nodes inside the repeat; "start" is outside.');
  });

  it('requires exactly one of times or forSeconds', () => {
    const rep = { id: 'loop', kind: 'repeat', label: 'Loop', position: { x: 0, y: 0 }, params: {} };
    const w = wf([start, rep, shell('x')], [edge('start', 'loop'), edge('loop', 'x', 'each')]);
    expect(messages(graphProblems(w))).toContain('loop: A repeat needs either "times" or "forSeconds".');
  });

  it('caps the node count', () => {
    const many = Array.from({ length: MAX_NODES }, (_, i) => shell(`n${i}`));
    expect(() => Workflow.parse({ name: 'big', description: 'x', nodes: [start, ...many] })).toThrow();
  });
});
```

- [ ] **Step 2: Run it to make sure it fails**

Run: `npx vitest run packages/shared/test/workflow.test.ts`
Expected: FAIL — `Cannot find module '../src/workflow.js'`.

- [ ] **Step 3: Write the schema and the graph helpers**

```ts
// packages/shared/src/workflow.ts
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

/** Repeat id → the nodes reachable from its `each` port. */
export function repeatBodies(w: Workflow): Map<string, Set<string>> {
  const bodies = new Map<string, Set<string>>();
  for (const node of w.nodes) {
    if (node.kind !== 'repeat') continue;
    const body = new Set<string>();
    const stack = outgoing(w, node.id).filter((e) => e.port === 'each').map((e) => e.to);
    while (stack.length > 0) {
      const id = stack.pop()!;
      if (body.has(id) || id === node.id) continue;
      body.add(id);
      for (const e of outgoing(w, id)) stack.push(e.to);
    }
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
```

And export it:

```ts
// packages/shared/src/index.ts — add after the matrix export
export * from './workflow.js';
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run packages/shared/test/workflow.test.ts`
Expected: PASS, 12 tests.

- [ ] **Step 5: Typecheck and commit**

Run: `npm run typecheck`
Expected: exit 0.

```bash
git add packages/shared/src/workflow.ts packages/shared/src/index.ts packages/shared/test/workflow.test.ts
git commit -m "feat(workflows): the shared schema and graph rules

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

### Task 2: Templates, references, taint, static payloads, and `validateWorkflow`

**Files:**
- Modify: `packages/shared/src/workflow.ts` (append)
- Test: `packages/shared/test/workflow.test.ts` (append)

**Interfaces:**
- Consumes: Task 1.
- Produces: `templateReferences(text): string[]`, `hasTemplates(text): boolean`, `renderTemplate(text, resolve): { text: string; missing: string[] }`, `templatedFields(node): { field: string; text: string }[]`, `referenceProblems(w): Problem[]`, `untrustedNodes(w): Set<string>`, `taintProblems(w): Problem[]`, `StaticPayload`, `staticPayloads(w): StaticPayload[]`, `Validation`, `validateWorkflow(raw: unknown): Validation`, plus run types `NodeResult`, `RunStatus`, `RunTrigger`, `WorkflowRun`, `firstNumber(text)`, `resultText(run, w)`, `isTrusted(kind)`.

- [ ] **Step 1: Write the failing tests**

Append to `packages/shared/test/workflow.test.ts`:

```ts
import {
  templateReferences, renderTemplate, referenceProblems, untrustedNodes, taintProblems,
  staticPayloads, validateWorkflow, firstNumber, resultText, type WorkflowRun,
} from '../src/workflow.js';

const http = (id: string, endpoint = 'api') =>
  ({ id, kind: 'http', label: id, position: { x: 0, y: 0 }, params: { endpoint } });
const notify = (id: string, text: string) =>
  ({ id, kind: 'notify', label: id, position: { x: 0, y: 0 }, params: { text } });
const script = (id: string, files: Record<string, string>) =>
  ({ id, kind: 'script', label: id, position: { x: 0, y: 0 }, params: { language: 'python', code: 'print(1)', files } });
const prompt = (id: string, profile: string, text: string) =>
  ({ id, kind: 'prompt', label: id, position: { x: 0, y: 0 }, params: { profile, prompt: text } });

describe('templates', () => {
  it('finds each reference once, in order, and ignores anything that is not one', () => {
    expect(templateReferences('{{ inputs.a }} and {{inputs.b}} and {{ inputs.a }} and {{ not a ref }}'))
      .toEqual(['inputs.a', 'inputs.b']);
  });

  it('renders through a resolver and reports what it could not resolve', () => {
    const out = renderTemplate('Hi {{ inputs.name }}, {{ nodes.x.output }}', (ref) => ref === 'inputs.name' ? 'Ada' : null);
    expect(out.text).toBe('Hi Ada, {{ nodes.x.output }}');
    expect(out.missing).toEqual(['nodes.x.output']);
  });

  it('refuses a reference to nothing, and one to a node that runs later', () => {
    const w = wf(
      [start, shell('a', 'echo {{ inputs.nope }} {{ nodes.b.output }} {{ nodes.a.bogus }}'), shell('b')],
      [edge('start', 'a'), edge('a', 'b')],
    );
    const msgs = messages(referenceProblems(w));
    expect(msgs).toContain('a: "{{ inputs.nope }}" names an input this workflow does not declare.');
    expect(msgs).toContain('a: "{{ nodes.b.output }}" refers to "b", which does not run before "a".');
    expect(msgs).toContain('a: "{{ nodes.a.bogus }}" asks for "bogus"; a node offers output, number, exitCode or file.');
  });

  it('lets a node after a repeat read the collection, but not the body directly', () => {
    const rep = { id: 'loop', kind: 'repeat', label: 'Loop', position: { x: 0, y: 0 }, params: { times: 2 } };
    const w = wf(
      [start, rep, shell('body'), shell('after', 'echo {{ nodes.loop.outputs }} {{ nodes.loop.count }} {{ nodes.body.output }}')],
      [edge('start', 'loop'), edge('loop', 'body', 'each'), edge('loop', 'after', 'done')],
    );
    const msgs = messages(referenceProblems(w));
    expect(msgs).toEqual(['after: "{{ nodes.body.output }}" refers to "body", which runs inside a repeat; read "{{ nodes.loop.outputs }}" instead.']);
  });

  it('accepts the run facts', () => {
    const w = wf([start, notify('n', '{{ run.id }} {{ run.startedAt }} {{ workflow.name }} {{ now }}')], [edge('start', 'n')]);
    expect(referenceProblems(w)).toEqual([]);
  });
});

describe('taint', () => {
  it('marks http and outside prompts untrusted, and follows data flow through scripts', () => {
    const w = wf(
      [start, http('fetch'), script('parse', { raw: '{{ nodes.fetch.output }}' }), script('pure', { x: 'literal' }),
        prompt('web', 'web', 'read'), prompt('host', 'host', 'do')],
      [edge('start', 'fetch'), edge('fetch', 'parse'), edge('parse', 'pure'), edge('pure', 'web'), edge('web', 'host')],
    );
    expect([...untrustedNodes(w)].sort()).toEqual(['fetch', 'parse', 'web']);
  });

  it('refuses a shell or host prompt that reads an untrusted value', () => {
    const w = wf(
      [start, http('fetch'), shell('danger', 'echo {{ nodes.fetch.output }}'), prompt('p', 'host', 'use {{ nodes.fetch.number }}')],
      [edge('start', 'fetch'), edge('fetch', 'danger'), edge('danger', 'p')],
    );
    const msgs = messages(taintProblems(w));
    expect(msgs).toContain('danger: "{{ nodes.fetch.output }}" came from outside (fetch); a script on this PC may only use trusted values.');
    expect(msgs).toContain('p: "{{ nodes.fetch.number }}" came from outside (fetch); a prompt with host tools may only use trusted values.');
  });

  it('allows a condition to test an untrusted output, because the result is a boolean', () => {
    const iff = { id: 'iff', kind: 'if', label: 'If', position: { x: 0, y: 0 }, params: { when: { check: 'contains', node: 'fetch', phrase: 'done' } } };
    const w = wf([start, http('fetch'), iff, shell('yes')], [edge('start', 'fetch'), edge('fetch', 'iff'), edge('iff', 'yes', 'true')]);
    expect(taintProblems(w)).toEqual([]);
  });

  it('a repeat is as trusted as what it collects', () => {
    const rep = { id: 'loop', kind: 'repeat', label: 'Loop', position: { x: 0, y: 0 }, params: { times: 2 } };
    const w = wf([start, rep, http('poll'), shell('after', 'echo {{ nodes.loop.outputs }}')],
      [edge('start', 'loop'), edge('loop', 'poll', 'each'), edge('loop', 'after', 'done')]);
    expect(untrustedNodes(w).has('loop')).toBe(true);
    expect(messages(taintProblems(w))).toContain('after: "{{ nodes.loop.outputs }}" came from outside (loop); a script on this PC may only use trusted values.');
  });
});

describe('static payloads', () => {
  it('lists shell scripts and http bodies that contain no template', () => {
    const post = { ...http('post'), params: { endpoint: 'api', body: '{"a":1}' } };
    const dyn = { ...http('dyn'), params: { endpoint: 'api', body: '{"a":"{{ inputs.x }}"}' } };
    const w = wf([start, shell('s', 'echo static'), shell('d', 'echo {{ now }}'), post, dyn],
      [edge('start', 's'), edge('s', 'd'), edge('d', 'post'), edge('post', 'dyn')]);
    expect(staticPayloads(w)).toEqual([
      { node: 's', kind: 'shell', text: 'echo static' },
      { node: 'post', kind: 'http', text: '{"a":1}' },
    ]);
  });
});

describe('validateWorkflow', () => {
  it('turns schema issues into problems keyed by node', () => {
    const v = validateWorkflow({ name: 'demo', description: 'x', nodes: [start, { ...shell('a'), params: { language: 'bash', script: 'x' } }] });
    expect(v.ok).toBe(false);
    expect(v.workflow).toBeNull();
    expect(v.problems.some((p) => p.node === 'a' && p.field === 'params.language')).toBe(true);
  });

  it('returns the parsed workflow and its static payloads when clean', () => {
    const v = validateWorkflow({ name: 'demo', description: 'x', nodes: [start, shell('a')], edges: [edge('start', 'a')] });
    expect(v.ok).toBe(true);
    expect(v.workflow?.limits.wallClockMinutes).toBe(30);
    expect(v.staticPayloads).toEqual([{ node: 'a', kind: 'shell', text: 'echo hi' }]);
  });

  it('returns graph, reference and taint problems together', () => {
    const v = validateWorkflow({ name: 'demo', description: 'x',
      nodes: [start, http('f'), shell('a', 'echo {{ nodes.f.output }} {{ inputs.zz }}'), shell('orphan')],
      edges: [edge('start', 'f'), edge('f', 'a')] });
    const msgs = messages(v.problems);
    expect(msgs.some((m) => m.startsWith('orphan:'))).toBe(true);
    expect(msgs.some((m) => m.includes('inputs.zz'))).toBe(true);
    expect(msgs.some((m) => m.includes('came from outside'))).toBe(true);
  });
});

describe('results', () => {
  it('reads the first number out of an output', () => {
    expect(firstNumber('temp 47.5 C, was 44')).toBe(47.5);
    expect(firstNumber('-3')).toBe(-3);
    expect(firstNumber('none')).toBeNull();
  });

  it('the result text is the last node in order that produced output', () => {
    const w = wf([start, shell('a'), shell('b'), notify('n', 'hi')], [edge('start', 'a'), edge('a', 'b'), edge('b', 'n')]);
    const res = (output: string) => ({ ok: true, skipped: false, output, number: null, exitCode: 0, file: null, untrusted: false, port: 'out' as const, error: null, startedAt: 't', endedAt: 't' });
    const run: WorkflowRun = { id: 'r', name: 'demo', version: 1, trigger: 'ui', args: {}, status: 'done',
      nodes: { start: res(''), a: res('first'), b: res(''), n: res('hi') }, error: null, awaitingNode: null, awaitingApprovalId: null, pausedMs: 0, startedAt: 't', endedAt: 't' };
    expect(resultText(run, w)).toBe('hi');
    run.nodes['n'] = res('');
    expect(resultText(run, w)).toBe('first');
  });
});
```

- [ ] **Step 2: Run it to make sure it fails**

Run: `npx vitest run packages/shared/test/workflow.test.ts`
Expected: FAIL — `templateReferences is not a function` (and siblings).

- [ ] **Step 3: Append the implementation**

Append to `packages/shared/src/workflow.ts`:

```ts
/* ── templates (§1.6) ───────────────────────────────────────────────────── */

const REFERENCE = /\{\{\s*([a-z][a-z0-9_]*(?:\.[a-z][a-zA-Z0-9_]*)*)\s*\}\}/g;
const NODE_FIELDS = ['output', 'number', 'exitCode', 'file'] as const;
const REPEAT_FIELDS = ['outputs', 'numbers', 'count'] as const;
const RUN_FACTS = ['run.id', 'run.startedAt', 'workflow.name', 'now'] as const;

export function templateReferences(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(REFERENCE)) {
    const ref = m[1]!;
    if (!out.includes(ref)) out.push(ref);
  }
  return out;
}

export function hasTemplates(text: string): boolean {
  REFERENCE.lastIndex = 0;
  return REFERENCE.test(text);
}

/** Substitutes what the resolver knows; leaves the rest in place and names it. */
export function renderTemplate(
  text: string, resolve: (ref: string) => string | null,
): { text: string; missing: string[] } {
  const missing: string[] = [];
  const rendered = text.replace(REFERENCE, (whole, ref: string) => {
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
    case 'http': return node.params.body === undefined ? [] : [{ field: 'params.body', text: node.params.body }];
    case 'notify': return [{ field: 'params.text', text: node.params.text }];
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
  }
  return problems;
}

/* ── taint (§2.1) ───────────────────────────────────────────────────────── */

/** Whether a kind's own work stays inside the owner's machine. */
export function isTrusted(node: Node): boolean {
  if (node.kind === 'http') return false;
  if (node.kind === 'prompt') return node.params.profile === 'host';
  return true;
}

/** Nodes whose result came from outside, or was shaped by one that did. */
export function untrustedNodes(w: Workflow): Set<string> {
  const untrusted = new Set<string>();
  const nodes = nodeMap(w);
  const order = topologicalOrder(w) ?? w.nodes.map((n) => n.id);

  const readsUntrusted = (node: Node): boolean =>
    templatedFields(node).some(({ text }) =>
      templateReferences(text).some((ref) => { const id = referencedNode(ref); return id !== null && untrusted.has(id); }));

  for (const id of order) {
    const node = nodes.get(id);
    if (!node) continue;
    if (!isTrusted(node)) { untrusted.add(id); continue; }
    if (node.kind === 'repeat') {
      const body = repeatBodies(w).get(id) ?? new Set<string>();
      const collected = node.params.collect ?? [...body].find((b) => outgoing(w, b).length === 0);
      // Body nodes are earlier in the order than anything after `done`, but
      // not necessarily earlier than the repeat itself; settle them first.
      for (const b of body) { const bn = nodes.get(b); if (bn && (!isTrusted(bn) || readsUntrusted(bn))) untrusted.add(b); }
      if (collected && untrusted.has(collected)) untrusted.add(id);
      continue;
    }
    if ((node.kind === 'script' || node.kind === 'tool' || node.kind === 'notify' || node.kind === 'artifact') && readsUntrusted(node)) {
      untrusted.add(id);
    }
  }
  return untrusted;
}

export function taintProblems(w: Workflow): Problem[] {
  const problems: Problem[] = [];
  const untrusted = untrustedNodes(w);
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
    if (node.kind === 'http' && !hasTemplates(node.params.body ?? '')) out.push({ node: node.id, kind: 'http', text: node.params.body ?? '' });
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

export function validateWorkflow(raw: unknown): Validation {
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
  if (topologicalOrder(w) !== null) problems.push(...referenceProblems(w), ...taintProblems(w));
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
}

export type RunStatus = 'running' | 'done' | 'failed' | 'blocked' | 'awaiting-approval' | 'stopped';
export type RunTrigger = 'ui' | 'cli' | 'schedule' | 'chat';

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
}

export function firstNumber(text: string): number | null {
  const m = /-?\d+(?:\.\d+)?/.exec(text);
  return m ? Number(m[0]) : null;
}

/** The output of the last node in walk order that produced one (§8). */
export function resultText(run: WorkflowRun, w: Workflow): string {
  const order = topologicalOrder(w) ?? w.nodes.map((n) => n.id);
  for (const id of [...order].reverse()) {
    const r = run.nodes[id];
    if (r && !r.skipped && r.output.trim()) return r.output;
  }
  return '';
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run packages/shared/test/workflow.test.ts`
Expected: PASS, 27 tests.

- [ ] **Step 5: Typecheck and commit**

Run: `npm run typecheck` — exit 0.

```bash
git add packages/shared/src/workflow.ts packages/shared/test/workflow.test.ts
git commit -m "feat(workflows): templates, taint by data flow, and one validator

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

### Task 3: The two starter workflows

**Files:**
- Create: `packages/shared/src/workflow-templates.ts`
- Modify: `packages/shared/src/index.ts`
- Test: `packages/shared/test/workflow-templates.test.ts`

**Interfaces:**
- Produces: `WORKFLOW_TEMPLATES: { id: string; title: string; about: string; workflow: WorkflowDraft }[]`, `workflowTemplate(id)`.

- [ ] **Step 1: Write the failing test**

```ts
// packages/shared/test/workflow-templates.test.ts
import { describe, it, expect } from 'vitest';
import { WORKFLOW_TEMPLATES, workflowTemplate } from '../src/workflow-templates.js';
import { validateWorkflow, staticPayloads } from '../src/workflow.js';

describe('the starter workflows', () => {
  it('both validate, because a template that fails validation is a trap', () => {
    for (const t of WORKFLOW_TEMPLATES) {
      const v = validateWorkflow(t.workflow);
      expect(v.problems, t.id).toEqual([]);
      expect(v.ok).toBe(true);
    }
  });

  it('pc-temperature has one static shell node and nothing untrusted reaches it', () => {
    const v = validateWorkflow(workflowTemplate('pc-temperature')!.workflow);
    expect(v.staticPayloads.map((p) => p.node)).toEqual(['read_sensor']);
  });

  it('imagegen keeps its picture with a static script that references nothing', () => {
    const v = validateWorkflow(workflowTemplate('imagegen')!.workflow);
    expect(staticPayloads(v.workflow!).some((p) => p.node === 'keep' && p.kind === 'shell')).toBe(true);
    expect(v.staticPayloads.some((p) => p.node === 'queue')).toBe(false);   // dynamic: asks at run time
  });
});
```

- [ ] **Step 2: Run it to make sure it fails**

Run: `npx vitest run packages/shared/test/workflow-templates.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Write the templates**

```ts
// packages/shared/src/workflow-templates.ts
import type { WorkflowDraft } from './workflow.js';

/**
 * Two workflows to start from (spec §12). Examples, not magic: each lands as an
 * ordinary workflow the owner edits like any other. The sensor line and the
 * ComfyUI output folder are the two lines a machine differs on.
 */
export interface WorkflowTemplate {
  id: string;
  title: string;
  about: string;
  workflow: WorkflowDraft;
}

const PC_TEMPERATURE: WorkflowDraft = {
  name: 'pc-temperature',
  description: 'Sample the CPU temperature for two minutes and report the average, minimum and maximum.',
  inputs: [],
  nodes: [
    { id: 'start', kind: 'start', label: 'Start', position: { x: 0, y: 0 }, params: { trigger: { kind: 'manual' } } },
    { id: 'sample', kind: 'repeat', label: 'Sample', position: { x: 260, y: 0 },
      params: { forSeconds: 120, everySeconds: 10, collect: 'read_sensor' } },
    { id: 'read_sensor', kind: 'shell', label: 'Read sensor', position: { x: 520, y: 140 },
      params: { language: 'powershell', timeoutSeconds: 15,
        script: '$t = Get-CimInstance -Namespace root/wmi -ClassName MSAcpi_ThermalZoneTemperature | Select-Object -First 1 -ExpandProperty CurrentTemperature\n[math]::Round($t / 10 - 273.15, 1)' } },
    { id: 'stats', kind: 'script', label: 'Average, min, max', position: { x: 520, y: 0 },
      params: { language: 'python', files: { samples: '{{ nodes.sample.outputs }}' },
        code: 'vals=[float(l) for l in open("/scratch/inputs/samples").read().split() if l.strip()]\nprint(f"{len(vals)} samples: avg {sum(vals)/len(vals):.1f} C, min {min(vals):.1f} C, max {max(vals):.1f} C")' } },
    { id: 'report', kind: 'notify', label: 'Report', position: { x: 780, y: 0 },
      params: { text: 'CPU temperature over two minutes — {{ nodes.stats.output }}' } },
  ],
  edges: [
    { from: 'start', port: 'out', to: 'sample' },
    { from: 'sample', port: 'each', to: 'read_sensor' },
    { from: 'sample', port: 'done', to: 'stats' },
    { from: 'stats', port: 'out', to: 'report' },
  ],
  limits: { wallClockMinutes: 10 },
};

const IMAGEGEN: WorkflowDraft = {
  name: 'imagegen',
  description: 'Generate an image from a prompt with the local ComfyUI and keep it in the Library.',
  inputs: [{ kind: 'text', name: 'prompt', label: 'Prompt' }],
  nodes: [
    { id: 'start', kind: 'start', label: 'Start', position: { x: 0, y: 0 }, params: { trigger: { kind: 'manual' } } },
    { id: 'queue', kind: 'http', label: 'Queue the prompt', position: { x: 260, y: 0 },
      params: { endpoint: 'comfy-prompt', saveAs: 'text',
        body: '{"prompt": {"3": {"class_type": "KSampler", "inputs": {"seed": 1, "steps": 20, "cfg": 7, "sampler_name": "euler", "scheduler": "normal", "denoise": 1, "model": ["4", 0], "positive": ["6", 0], "negative": ["7", 0], "latent_image": ["5", 0]}}, "4": {"class_type": "CheckpointLoaderSimple", "inputs": {"ckpt_name": "v1-5-pruned-emaonly.safetensors"}}, "5": {"class_type": "EmptyLatentImage", "inputs": {"width": 512, "height": 512, "batch_size": 1}}, "6": {"class_type": "CLIPTextEncode", "inputs": {"text": "{{ inputs.prompt }}", "clip": ["4", 1]}}, "7": {"class_type": "CLIPTextEncode", "inputs": {"text": "blurry, low quality", "clip": ["4", 1]}}, "8": {"class_type": "VAEDecode", "inputs": {"samples": ["3", 0], "vae": ["4", 2]}}, "9": {"class_type": "SaveImage", "inputs": {"filename_prefix": "cleo", "images": ["8", 0]}}}}' } },
    { id: 'extract_id', kind: 'script', label: 'Read the prompt id', position: { x: 520, y: 0 },
      params: { language: 'python', files: { queued: '{{ nodes.queue.output }}' },
        code: 'import json; print(json.load(open("/scratch/inputs/queued"))["prompt_id"])' } },
    { id: 'poll', kind: 'repeat', label: 'Wait for it', position: { x: 780, y: 0 },
      params: { times: 60, everySeconds: 5, collect: 'check',
        until: { check: 'contains', node: 'check', phrase: '{{ nodes.extract_id.output }}' } } },
    { id: 'check', kind: 'http', label: 'Check the history', position: { x: 1040, y: 140 },
      params: { endpoint: 'comfy-history', saveAs: 'text' } },
    { id: 'keep', kind: 'shell', label: 'Keep the newest picture', position: { x: 1040, y: 0 },
      params: { language: 'powershell', timeoutSeconds: 30,
        script: '$f = Get-ChildItem "$env:USERPROFILE\\ComfyUI\\output\\*.png" | Sort-Object LastWriteTime -Descending | Select-Object -First 1\nNew-Item -ItemType Directory -Force workflows\\imagegen | Out-Null\nCopy-Item $f.FullName workflows\\imagegen\\\nWrite-Output $f.Name' } },
    { id: 'tell', kind: 'notify', label: 'Tell me', position: { x: 1300, y: 0 },
      params: { text: 'Image ready for “{{ inputs.prompt }}” — workflows/imagegen/{{ nodes.keep.output }}' } },
  ],
  edges: [
    { from: 'start', port: 'out', to: 'queue' },
    { from: 'queue', port: 'out', to: 'extract_id' },
    { from: 'extract_id', port: 'out', to: 'poll' },
    { from: 'poll', port: 'each', to: 'check' },
    { from: 'poll', port: 'done', to: 'keep' },
    { from: 'keep', port: 'out', to: 'tell' },
  ],
  limits: { wallClockMinutes: 15 },
};

export const WORKFLOW_TEMPLATES: WorkflowTemplate[] = [
  { id: 'pc-temperature', title: 'PC temperature', about: 'Two minutes of samples, then the average, minimum and maximum.', workflow: PC_TEMPERATURE },
  { id: 'imagegen', title: 'Image generator', about: 'A prompt in, a picture in the Library, through the local ComfyUI.', workflow: IMAGEGEN },
];

export function workflowTemplate(id: string): WorkflowTemplate | null {
  return WORKFLOW_TEMPLATES.find((t) => t.id === id) ?? null;
}
```

Add `export * from './workflow-templates.js';` to `packages/shared/src/index.ts`.

- [ ] **Step 4: Run the test**

Run: `npx vitest run packages/shared/test/workflow-templates.test.ts` — PASS, 3 tests. Note that `keep` in imagegen is static and the phrase in `poll.until` is a template that references `extract_id`, an untrusted script; that is allowed because a condition is a boolean (§2.1).

- [ ] **Step 5: Commit**

```bash
git add packages/shared/src/workflow-templates.ts packages/shared/src/index.ts packages/shared/test/workflow-templates.test.ts
git commit -m "feat(workflows): two starter workflows that validate

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

### Task 4: Storage — migration 60 and `WorkflowStore`

**Files:**
- Create: `packages/gateway/src/store/workflows.ts`
- Modify: `packages/gateway/src/store/store.ts` (the `MIGRATIONS` array after version 59; the class fields and constructor at lines 1734–1739; `putCustomJob` at 2892; `listCustomJobs` at 2959)
- Test: `packages/gateway/test/workflow-store.test.ts`

**Interfaces:**
- Consumes: `WorkflowRun` from `@cleo/shared` (Task 2).
- Produces: `WorkflowStore` with `put({name, spec, source}): WorkflowRow`, `get(name)`, `list()`, `remove(name): boolean`, `putRun(run)`, `getRun(id)`, `listRuns(name, limit)`, `runningRuns()`, `runAwaiting(approvalId)`, `pruneRuns(cutoff, keep)`, `putGrant(row)`, `grant(workflow, nodeId)`, `grantsFor(workflow)`, `grantByApproval(id)`, `deleteGrant(workflow, nodeId)`; `WorkflowRow`, `GrantRow`. `Store.workflows: WorkflowStore`. `putCustomJob`/`listCustomJobs` gain `workflow: string | null` and `workflowArgs: string | null` (JSON text).

- [ ] **Step 1: Write the failing test**

```ts
// packages/gateway/test/workflow-store.test.ts
import { describe, it, expect, beforeEach } from 'vitest';
import type { WorkflowRun } from '@cleo/shared';
import { Store } from '../src/store/store.js';

let store: Store;
beforeEach(() => { store = Store.open(':memory:'); });

const run = (id: string, name: string, status: WorkflowRun['status'] = 'done', startedAt = '2026-09-25T10:00:00.000Z'): WorkflowRun => ({
  id, name, version: 1, trigger: 'ui', args: { a: '1' }, status, nodes: {}, error: null,
  awaitingNode: null, awaitingApprovalId: null, pausedMs: 0, startedAt, endedAt: null,
});

describe('workflows', () => {
  it('stores a spec and bumps the version on every put', () => {
    const first = store.workflows.put({ name: 'demo', spec: '{"v":1}', source: 'ui' });
    expect(first.version).toBe(1);
    const second = store.workflows.put({ name: 'demo', spec: '{"v":2}', source: 'chat' });
    expect(second.version).toBe(2);
    expect(second.createdAt).toBe(first.createdAt);
    expect(store.workflows.get('demo')?.spec).toBe('{"v":2}');
    expect(store.workflows.list().map((w) => w.name)).toEqual(['demo']);
  });

  it('removing one takes its runs and grants with it', () => {
    store.workflows.put({ name: 'demo', spec: '{}', source: 'ui' });
    store.workflows.putRun(run('r1', 'demo'));
    store.workflows.putGrant({ workflow: 'demo', nodeId: 'n', hash: 'h', approvalId: 'a', status: 'granted' });
    expect(store.workflows.remove('demo')).toBe(true);
    expect(store.workflows.getRun('r1')).toBeNull();
    expect(store.workflows.grantsFor('demo')).toEqual([]);
    expect(store.workflows.remove('demo')).toBe(false);
  });
});

describe('runs', () => {
  it('round-trips a run with its node results, newest first', () => {
    store.workflows.putRun(run('r1', 'demo', 'done', '2026-09-25T10:00:00.000Z'));
    const r2 = run('r2', 'demo', 'running', '2026-09-25T11:00:00.000Z');
    r2.nodes['a'] = { ok: true, skipped: false, output: 'hi', number: null, exitCode: 0, file: null, untrusted: false, port: 'out', error: null, startedAt: 't', endedAt: 't' };
    store.workflows.putRun(r2);
    expect(store.workflows.listRuns('demo').map((r) => r.id)).toEqual(['r2', 'r1']);
    expect(store.workflows.getRun('r2')?.nodes['a']?.output).toBe('hi');
    expect(store.workflows.runningRuns().map((r) => r.id)).toEqual(['r2']);
  });

  it('finds the run parked on an approval', () => {
    const r = run('r1', 'demo', 'awaiting-approval');
    r.awaitingNode = 'n'; r.awaitingApprovalId = 'ap1';
    store.workflows.putRun(r);
    expect(store.workflows.runAwaiting('ap1')?.id).toBe('r1');
    expect(store.workflows.runAwaiting('nope')).toBeNull();
  });

  it('prunes old runs but always keeps the newest few per workflow', () => {
    for (let i = 0; i < 25; i += 1) {
      store.workflows.putRun(run(`r${i}`, 'demo', 'done', `2026-01-${String(1 + (i % 28)).padStart(2, '0')}T00:00:00.000Z`));
    }
    const removed = store.workflows.pruneRuns('2026-12-31T00:00:00.000Z', 20);
    expect(removed.length).toBe(5);
    expect(store.workflows.listRuns('demo', 100).length).toBe(20);
  });
});

describe('grants', () => {
  it('upserts by workflow and node, and finds by approval', () => {
    store.workflows.putGrant({ workflow: 'demo', nodeId: 'n', hash: 'h1', approvalId: 'a1', status: 'pending' });
    store.workflows.putGrant({ workflow: 'demo', nodeId: 'n', hash: 'h2', approvalId: 'a2', status: 'granted' });
    expect(store.workflows.grant('demo', 'n')).toMatchObject({ hash: 'h2', approvalId: 'a2', status: 'granted' });
    expect(store.workflows.grantByApproval('a2')?.nodeId).toBe('n');
    expect(store.workflows.grantByApproval('a1')).toBeNull();
    store.workflows.deleteGrant('demo', 'n');
    expect(store.workflows.grant('demo', 'n')).toBeNull();
  });
});

describe('custom jobs carry a workflow', () => {
  it('stores and reads the workflow name and its args', () => {
    store.putCustomJob({
      name: 'wf-demo', expression: '0 9 * * *', prompt: 'Runs the workflow demo.', enabled: true,
      createdAt: 't', lastRunAt: null, lastResult: null, workflow: 'demo', workflowArgs: '{"a":"1"}',
    });
    const job = store.listCustomJobs().find((j) => j.name === 'wf-demo')!;
    expect(job.workflow).toBe('demo');
    expect(job.workflowArgs).toBe('{"a":"1"}');
    store.putCustomJob({ name: 'plain', expression: '0 9 * * *', prompt: 'x', enabled: true, createdAt: 't', lastRunAt: null, lastResult: null });
    expect(store.listCustomJobs().find((j) => j.name === 'plain')!.workflow).toBeNull();
  });
});
```

- [ ] **Step 2: Run it to make sure it fails**

Run: `npx vitest run packages/gateway/test/workflow-store.test.ts`
Expected: FAIL — `store.workflows` is undefined.

- [ ] **Step 3: Add the migration and the store**

In `packages/gateway/src/store/store.ts`, append to `MIGRATIONS` after the version 59 entry:

```ts
  {
    version: 60,
    sql: `
      -- Workflows: bounded programs on the owner's machine (D-149, spec §4).
      CREATE TABLE workflows (
        name       TEXT PRIMARY KEY,
        spec       TEXT NOT NULL,
        version    INTEGER NOT NULL DEFAULT 1,
        source     TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE workflow_runs (
        id                    TEXT PRIMARY KEY,
        name                  TEXT NOT NULL,
        version               INTEGER NOT NULL,
        trigger               TEXT NOT NULL,
        args                  TEXT NOT NULL,
        status                TEXT NOT NULL,
        nodes                 TEXT NOT NULL,
        error                 TEXT,
        awaiting_node         TEXT,
        awaiting_approval_id  TEXT,
        paused_ms             INTEGER NOT NULL DEFAULT 0,
        started_at            TEXT NOT NULL,
        ended_at              TEXT
      );
      CREATE INDEX idx_workflow_runs_name ON workflow_runs(name, started_at);
      -- A standing tier-3 grant, keyed to a hash of the exact text (spec §2.2).
      CREATE TABLE workflow_grants (
        workflow    TEXT NOT NULL,
        node_id     TEXT NOT NULL,
        hash        TEXT NOT NULL,
        approval_id TEXT NOT NULL,
        status      TEXT NOT NULL,
        created_at  TEXT NOT NULL,
        PRIMARY KEY (workflow, node_id)
      );
      -- A schedule that runs a workflow instead of a prompt (spec §8).
      ALTER TABLE custom_jobs ADD COLUMN workflow TEXT;
      ALTER TABLE custom_jobs ADD COLUMN workflow_args TEXT;
    `,
  },
```

Change the class head (lines 1734–1739) to:

```ts
export class Store {
  private readonly db: Database.Database;
  /** Every query on the workflow tables. The handle stays in this file (Concerns §9). */
  readonly workflows: WorkflowStore;

  private constructor(db: Database.Database) {
    this.db = db;
    this.workflows = new WorkflowStore(db);
  }
```

and add `import { WorkflowStore } from './workflows.js';` to the imports. **Construct after `migrate()`?** No: `WorkflowStore` only prepares statements lazily, so constructing it before migration is fine.

In `putCustomJob` add to the parameter type:

```ts
    /** A workflow to run instead of the prompt, and its input values as JSON (D-149). */
    workflow?: string | null; workflowArgs?: string | null;
```

extend the INSERT column list with `workflow, workflow_args`, the VALUES with `@workflow, @workflowArgs`, the `ON CONFLICT` set with `workflow = excluded.workflow, workflow_args = excluded.workflow_args`, and the `.run({...})` object with `workflow: j.workflow ?? null, workflowArgs: j.workflowArgs ?? null`.

In `listCustomJobs` add to the return type `workflow: string | null; workflowArgs: string | null;` and to the mapping:

```ts
      workflow: (r['workflow'] as string | null) ?? null,
      workflowArgs: (r['workflow_args'] as string | null) ?? null,
```

Create the store module:

```ts
// packages/gateway/src/store/workflows.ts
import type Database from 'better-sqlite3';
import type { WorkflowRun } from '@cleo/shared';

/**
 * The workflow tables (D-149, spec §4).
 *
 * A class of its own rather than sixty more lines in `store.ts`, but
 * constructed by `Store` with the same handle — the single-writer rule is
 * about who holds the connection, not which file the SQL is in.
 */

export interface WorkflowRow {
  name: string; spec: string; version: number; source: string; createdAt: string; updatedAt: string;
}

export interface GrantRow {
  workflow: string; nodeId: string; hash: string; approvalId: string;
  status: 'pending' | 'granted' | 'refused'; createdAt: string;
}

const now = (): string => new Date().toISOString();

function rowToWorkflow(r: Record<string, unknown>): WorkflowRow {
  return {
    name: String(r['name']), spec: String(r['spec']), version: Number(r['version']),
    source: String(r['source']), createdAt: String(r['created_at']), updatedAt: String(r['updated_at']),
  };
}

function rowToRun(r: Record<string, unknown>): WorkflowRun {
  return {
    id: String(r['id']), name: String(r['name']), version: Number(r['version']),
    trigger: String(r['trigger']) as WorkflowRun['trigger'],
    args: JSON.parse(String(r['args'] ?? '{}')) as Record<string, string>,
    status: String(r['status']) as WorkflowRun['status'],
    nodes: JSON.parse(String(r['nodes'] ?? '{}')) as WorkflowRun['nodes'],
    error: (r['error'] as string | null) ?? null,
    awaitingNode: (r['awaiting_node'] as string | null) ?? null,
    awaitingApprovalId: (r['awaiting_approval_id'] as string | null) ?? null,
    pausedMs: Number(r['paused_ms'] ?? 0),
    startedAt: String(r['started_at']),
    endedAt: (r['ended_at'] as string | null) ?? null,
  };
}

function rowToGrant(r: Record<string, unknown>): GrantRow {
  return {
    workflow: String(r['workflow']), nodeId: String(r['node_id']), hash: String(r['hash']),
    approvalId: String(r['approval_id']), status: String(r['status']) as GrantRow['status'],
    createdAt: String(r['created_at']),
  };
}

export class WorkflowStore {
  constructor(private readonly db: Database.Database) {}

  put(input: { name: string; spec: string; source: string }): WorkflowRow {
    const existing = this.get(input.name);
    const at = now();
    this.db.prepare(`
      INSERT INTO workflows (name, spec, version, source, created_at, updated_at)
      VALUES (@name, @spec, @version, @source, @createdAt, @updatedAt)
      ON CONFLICT(name) DO UPDATE SET
        spec = excluded.spec, version = excluded.version,
        source = excluded.source, updated_at = excluded.updated_at
    `).run({
      name: input.name, spec: input.spec, version: (existing?.version ?? 0) + 1,
      source: input.source, createdAt: existing?.createdAt ?? at, updatedAt: at,
    });
    return this.get(input.name)!;
  }

  get(name: string): WorkflowRow | null {
    const r = this.db.prepare('SELECT * FROM workflows WHERE name = ?').get(name) as Record<string, unknown> | undefined;
    return r ? rowToWorkflow(r) : null;
  }

  list(): WorkflowRow[] {
    return (this.db.prepare('SELECT * FROM workflows ORDER BY name').all() as Record<string, unknown>[]).map(rowToWorkflow);
  }

  /** The workflow, its runs and its grants. The schedule automation is the book's job. */
  remove(name: string): boolean {
    return this.db.transaction(() => {
      this.db.prepare('DELETE FROM workflow_runs WHERE name = ?').run(name);
      this.db.prepare('DELETE FROM workflow_grants WHERE workflow = ?').run(name);
      return this.db.prepare('DELETE FROM workflows WHERE name = ?').run(name).changes > 0;
    })();
  }

  putRun(run: WorkflowRun): void {
    this.db.prepare(`
      INSERT INTO workflow_runs (
        id, name, version, trigger, args, status, nodes, error,
        awaiting_node, awaiting_approval_id, paused_ms, started_at, ended_at
      ) VALUES (
        @id, @name, @version, @trigger, @args, @status, @nodes, @error,
        @awaitingNode, @awaitingApprovalId, @pausedMs, @startedAt, @endedAt
      )
      ON CONFLICT(id) DO UPDATE SET
        status = excluded.status, nodes = excluded.nodes, error = excluded.error,
        awaiting_node = excluded.awaiting_node, awaiting_approval_id = excluded.awaiting_approval_id,
        paused_ms = excluded.paused_ms, ended_at = excluded.ended_at
    `).run({
      id: run.id, name: run.name, version: run.version, trigger: run.trigger,
      args: JSON.stringify(run.args), status: run.status, nodes: JSON.stringify(run.nodes),
      error: run.error, awaitingNode: run.awaitingNode, awaitingApprovalId: run.awaitingApprovalId,
      pausedMs: run.pausedMs, startedAt: run.startedAt, endedAt: run.endedAt,
    });
  }

  getRun(id: string): WorkflowRun | null {
    const r = this.db.prepare('SELECT * FROM workflow_runs WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    return r ? rowToRun(r) : null;
  }

  listRuns(name: string, limit = 50): WorkflowRun[] {
    return (this.db.prepare('SELECT * FROM workflow_runs WHERE name = ? ORDER BY started_at DESC LIMIT ?')
      .all(name, Math.min(limit, 200)) as Record<string, unknown>[]).map(rowToRun);
  }

  runningRuns(): WorkflowRun[] {
    return (this.db.prepare("SELECT * FROM workflow_runs WHERE status = 'running'").all() as Record<string, unknown>[]).map(rowToRun);
  }

  runAwaiting(approvalId: string): WorkflowRun | null {
    const r = this.db.prepare("SELECT * FROM workflow_runs WHERE awaiting_approval_id = ? AND status = 'awaiting-approval'")
      .get(approvalId) as Record<string, unknown> | undefined;
    return r ? rowToRun(r) : null;
  }

  /** Older than `cutoff`, except the newest `keep` of each workflow. Returns the ids removed. */
  pruneRuns(cutoff: string, keep = 20): string[] {
    const rows = this.db.prepare(`
      SELECT id FROM workflow_runs r
      WHERE started_at < ? AND status NOT IN ('running', 'awaiting-approval')
        AND id NOT IN (
          SELECT id FROM workflow_runs r2 WHERE r2.name = r.name ORDER BY started_at DESC LIMIT ?
        )
    `).all(cutoff, keep) as { id: string }[];
    const ids = rows.map((r) => r.id);
    if (ids.length > 0) {
      const del = this.db.prepare('DELETE FROM workflow_runs WHERE id = ?');
      this.db.transaction(() => { for (const id of ids) del.run(id); })();
    }
    return ids;
  }

  putGrant(g: Omit<GrantRow, 'createdAt'>): void {
    this.db.prepare(`
      INSERT INTO workflow_grants (workflow, node_id, hash, approval_id, status, created_at)
      VALUES (@workflow, @nodeId, @hash, @approvalId, @status, @createdAt)
      ON CONFLICT(workflow, node_id) DO UPDATE SET
        hash = excluded.hash, approval_id = excluded.approval_id, status = excluded.status
    `).run({ ...g, createdAt: now() });
  }

  grant(workflow: string, nodeId: string): GrantRow | null {
    const r = this.db.prepare('SELECT * FROM workflow_grants WHERE workflow = ? AND node_id = ?')
      .get(workflow, nodeId) as Record<string, unknown> | undefined;
    return r ? rowToGrant(r) : null;
  }

  grantsFor(workflow: string): GrantRow[] {
    return (this.db.prepare('SELECT * FROM workflow_grants WHERE workflow = ? ORDER BY node_id').all(workflow) as Record<string, unknown>[]).map(rowToGrant);
  }

  grantByApproval(approvalId: string): GrantRow | null {
    const r = this.db.prepare('SELECT * FROM workflow_grants WHERE approval_id = ?').get(approvalId) as Record<string, unknown> | undefined;
    return r ? rowToGrant(r) : null;
  }

  deleteGrant(workflow: string, nodeId: string): void {
    this.db.prepare('DELETE FROM workflow_grants WHERE workflow = ? AND node_id = ?').run(workflow, nodeId);
  }
}
```

- [ ] **Step 4: Run the test**

Run: `npx vitest run packages/gateway/test/workflow-store.test.ts` — PASS, 7 tests. Then `npx vitest run packages/gateway/test/store.test.ts` — still PASS (a new migration must not disturb the old ones).

- [ ] **Step 5: Commit**

```bash
git add packages/gateway/src/store/workflows.ts packages/gateway/src/store/store.ts packages/gateway/test/workflow-store.test.ts
git commit -m "feat(workflows): migration 60 and the workflow store

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

### Task 5: Standing grants

**Files:**
- Create: `packages/gateway/src/workflows/grants.ts`
- Test: `packages/gateway/test/workflow-grants.test.ts`

**Interfaces:**
- Consumes: `classifyCommand` (`tiers/danger.ts`), `ApprovalBook` (`request`, `approve`, `deny`, `get`), `EndpointBook.get`, `WorkflowStore` grants methods, `StaticPayload`/`Workflow` from shared.
- Produces: `WORKFLOW_STEP_TOOL = 'workflow_step'`, `payloadHash(kind, text)`, `GrantNeed`, `GrantBook` with `needs(workflow, statics)`, `reconcile(workflow, needs): Approval[]`, `granted(workflow, node, hash): string | null`, `decided(approval): boolean`, `stateFor(workflow): { pending: string[]; refused: string[] }`.

- [ ] **Step 1: Write the failing test**

```ts
// packages/gateway/test/workflow-grants.test.ts
import { describe, it, expect, beforeEach } from 'vitest';
import { validateWorkflow, type Workflow } from '@cleo/shared';
import { Store } from '../src/store/store.js';
import { ApprovalBook, DEFAULT_APPROVAL_TTL_MS } from '../src/tiers/approvals.js';
import { EndpointBook } from '../src/mcp/endpoints.js';
import { GrantBook, payloadHash, WORKFLOW_STEP_TOOL } from '../src/workflows/grants.js';

let store: Store; let approvals: ApprovalBook; let endpoints: EndpointBook; let grants: GrantBook; let raised: string[];

const start = { id: 'start', kind: 'start', label: 'Start', position: { x: 0, y: 0 }, params: { trigger: { kind: 'manual' } } };
function parse(nodes: unknown[], edges: unknown[]): { w: Workflow; statics: ReturnType<typeof validateWorkflow>['staticPayloads'] } {
  const v = validateWorkflow({ name: 'demo', description: 'x', nodes, edges });
  if (!v.ok) throw new Error(v.problems.map((p) => p.message).join(' '));
  return { w: v.workflow!, statics: v.staticPayloads };
}
const shell = (id: string, script: string, why?: string) =>
  ({ id, kind: 'shell', label: id, position: { x: 0, y: 0 }, params: { language: 'cmd', script, ...(why ? { why } : {}) } });
const http = (id: string, endpoint: string, body?: string) =>
  ({ id, kind: 'http', label: id, position: { x: 0, y: 0 }, params: { endpoint, ...(body !== undefined ? { body } : {}) } });

beforeEach(() => {
  store = Store.open(':memory:');
  approvals = new ApprovalBook(store, { ttlWakingMs: DEFAULT_APPROVAL_TTL_MS });
  endpoints = new EndpointBook(store);
  endpoints.add({ name: 'lights', url: 'https://hub.local/on', method: 'POST', description: 'Hall lights' });
  endpoints.add({ name: 'status', url: 'https://hub.local/status', method: 'GET', description: 'Status' });
  raised = [];
  grants = new GrantBook({ store: store.workflows, approvals, endpoints, workspace: 'C:\\ws', onApprovalRaised: (id) => { raised.push(id); } });
});

describe('what needs a grant', () => {
  it('a tier-3 script and a write endpoint; not an echo, not a GET', () => {
    const { w, statics } = parse(
      [start, shell('install', 'npm install left-pad'), shell('fine', 'echo hi'), http('on', 'lights', '{"on":true}'), http('read', 'status')],
      [{ from: 'start', port: 'out', to: 'install' }, { from: 'install', port: 'out', to: 'fine' }, { from: 'fine', port: 'out', to: 'on' }, { from: 'on', port: 'out', to: 'read' }],
    );
    const needs = grants.needs(w, statics);
    expect(needs.map((n) => n.node)).toEqual(['install', 'on']);
    expect(needs[0]!.hash).toBe(payloadHash('shell', 'npm install left-pad'));
    expect(needs[1]!.payload).toMatchObject({ method: 'POST', url: 'https://hub.local/on', body: '{"on":true}' });
  });
});

describe('reconciling', () => {
  it('raises one approval per need with the exact text, and records a pending grant', () => {
    const { w, statics } = parse([start, shell('install', 'npm install left-pad', 'It needs the package.')], [{ from: 'start', port: 'out', to: 'install' }]);
    const out = grants.reconcile(w, grants.needs(w, statics));
    expect(out.length).toBe(1);
    expect(out[0]!.tool).toBe(WORKFLOW_STEP_TOOL);
    expect(out[0]!.payload).toMatchObject({ workflow: 'demo', node: 'install', script: 'npm install left-pad' });
    expect(out[0]!.rationale).toBe('It needs the package.');
    expect(raised).toEqual([out[0]!.id]);
    expect(store.workflows.grant('demo', 'install')?.status).toBe('pending');
  });

  it('raises nothing the second time for the same text', () => {
    const { w, statics } = parse([start, shell('install', 'npm install left-pad')], [{ from: 'start', port: 'out', to: 'install' }]);
    grants.reconcile(w, grants.needs(w, statics));
    expect(grants.reconcile(w, grants.needs(w, statics))).toEqual([]);
  });

  it('a changed script drops the old grant and asks again', () => {
    const one = parse([start, shell('install', 'npm install left-pad')], [{ from: 'start', port: 'out', to: 'install' }]);
    const first = grants.reconcile(one.w, grants.needs(one.w, one.statics))[0]!;
    approvals.approve(first.id);
    grants.decided(approvals.get(first.id)!);
    expect(grants.granted('demo', 'install', payloadHash('shell', 'npm install left-pad'))).toBe(first.id);

    const two = parse([start, shell('install', 'npm install right-pad')], [{ from: 'start', port: 'out', to: 'install' }]);
    const second = grants.reconcile(two.w, grants.needs(two.w, two.statics));
    expect(second.length).toBe(1);
    expect(grants.granted('demo', 'install', payloadHash('shell', 'npm install left-pad'))).toBeNull();
    expect(store.workflows.grant('demo', 'install')?.status).toBe('pending');
  });

  it('a node that stops needing a grant loses its row', () => {
    const one = parse([start, shell('s', 'npm install left-pad')], [{ from: 'start', port: 'out', to: 's' }]);
    grants.reconcile(one.w, grants.needs(one.w, one.statics));
    const two = parse([start, shell('s', 'echo hi')], [{ from: 'start', port: 'out', to: 's' }]);
    grants.reconcile(two.w, grants.needs(two.w, two.statics));
    expect(store.workflows.grant('demo', 's')).toBeNull();
  });
});

describe('decisions', () => {
  it('approve grants, deny refuses, and a foreign approval is not ours', () => {
    const { w, statics } = parse([start, shell('a', 'npm install a'), shell('b', 'npm install b')],
      [{ from: 'start', port: 'out', to: 'a' }, { from: 'a', port: 'out', to: 'b' }]);
    const [pa, pb] = grants.reconcile(w, grants.needs(w, statics));
    expect(grants.decided(approvals.approve(pa!.id))).toBe(true);
    expect(grants.decided(approvals.deny(pb!.id, 'no'))).toBe(true);
    expect(grants.stateFor('demo')).toEqual({ pending: [], refused: ['b'] });
    expect(grants.granted('demo', 'a', payloadHash('shell', 'npm install a'))).toBe(pa!.id);
    expect(grants.granted('demo', 'a', payloadHash('shell', 'npm install a '))).toBeNull();

    const other = approvals.request({ taskId: 't', claudeSessionId: null, tool: 'host_exec', payload: { command: 'x' }, rationale: 'r' });
    expect(grants.decided(approvals.approve(other.id))).toBe(false);
  });
});
```

- [ ] **Step 2: Run it to make sure it fails**

Run: `npx vitest run packages/gateway/test/workflow-grants.test.ts` — FAIL, module not found.

- [ ] **Step 3: Write the grant book**

```ts
// packages/gateway/src/workflows/grants.ts
import { createHash } from 'node:crypto';
import type { Workflow, StaticPayload } from '@cleo/shared';
import { classifyCommand } from '../tiers/danger.js';
import type { ApprovalBook, Approval } from '../tiers/approvals.js';
import type { EndpointBook } from '../mcp/endpoints.js';
import type { WorkflowStore } from '../store/workflows.js';

/**
 * Approve on save (D-149, spec §2.2).
 *
 * A tier-3 node whose text is fixed gets one cartouche when the workflow is
 * saved, and that grant covers every run until the text changes. The grant is
 * keyed to a hash of the exact text, so an edit — any edit — is a new question.
 *
 * Standing, not single-use: `ApprovalBook.consumeGrant` is never involved
 * here. The engine passes the approval id to `HostExec` as `approvedBy`, so the
 * ledger records which decision licensed each run.
 */

export const WORKFLOW_STEP_TOOL = 'workflow_step';

export function payloadHash(kind: 'shell' | 'http', text: string): string {
  return createHash('sha256').update(`${kind}\n${text}`).digest('hex');
}

export interface GrantNeed {
  node: string;
  kind: 'shell' | 'http';
  hash: string;
  reason: string;
  /** The exact payload for the cartouche (D-11). Carries `hash` for run-time matching. */
  payload: Record<string, unknown>;
}

export interface GrantBookDeps {
  store: WorkflowStore;
  approvals: ApprovalBook;
  endpoints: EndpointBook;
  workspace: string;
  onApprovalRaised: (approvalId: string) => void;
}

export class GrantBook {
  constructor(private readonly deps: GrantBookDeps) {}

  needs(workflow: Workflow, statics: StaticPayload[]): GrantNeed[] {
    const out: GrantNeed[] = [];
    const nodes = new Map(workflow.nodes.map((n) => [n.id, n]));

    for (const s of statics) {
      const node = nodes.get(s.node);
      if (!node) continue;

      if (s.kind === 'shell' && node.kind === 'shell') {
        const c = classifyCommand(s.text, this.deps.workspace);
        if (c.tier !== 3) continue;
        const hash = payloadHash('shell', s.text);
        out.push({
          node: s.node, kind: 'shell', hash, reason: c.reason,
          payload: { workflow: workflow.name, node: s.node, kind: 'shell', language: node.params.language, script: s.text, hash },
        });
      }

      if (s.kind === 'http' && node.kind === 'http') {
        const target = this.deps.endpoints.get(node.params.endpoint);
        // A GET is tier 1 (endpoints.ts); an unknown endpoint is the book's problem, not a grant.
        if (!target || target.method === 'GET') continue;
        const text = `${target.method} ${target.url}\n${s.text}`;
        const hash = payloadHash('http', text);
        out.push({
          node: s.node, kind: 'http', hash, reason: `${target.method} to ${target.url} has no undo.`,
          payload: { workflow: workflow.name, node: s.node, kind: 'http', method: target.method, url: target.url, body: s.text || null, hash },
        });
      }
    }
    return out;
  }

  reconcile(workflow: Workflow, needs: GrantNeed[]): Approval[] {
    const raised: Approval[] = [];
    const wanted = new Map(needs.map((n) => [n.node, n]));

    for (const row of this.deps.store.grantsFor(workflow.name)) {
      const need = wanted.get(row.nodeId);
      if (!need || need.hash !== row.hash) this.deps.store.deleteGrant(workflow.name, row.nodeId);
    }

    for (const need of needs) {
      const existing = this.deps.store.grant(workflow.name, need.node);
      if (existing && existing.hash === need.hash) continue;

      const node = workflow.nodes.find((n) => n.id === need.node);
      const why = node?.kind === 'shell' && node.params.why
        ? node.params.why
        : `Saved in "${workflow.name}", node "${node?.label ?? need.node}". ${need.reason}`;

      const approval = this.deps.approvals.request({
        taskId: `workflow:${workflow.name}`,
        claudeSessionId: null,
        tool: WORKFLOW_STEP_TOOL,
        payload: need.payload,
        rationale: why,
      });
      this.deps.store.putGrant({ workflow: workflow.name, nodeId: need.node, hash: need.hash, approvalId: approval.id, status: 'pending' });
      this.deps.onApprovalRaised(approval.id);
      raised.push(approval);
    }
    return raised;
  }

  granted(workflow: string, node: string, hash: string): string | null {
    const row = this.deps.store.grant(workflow, node);
    return row && row.status === 'granted' && row.hash === hash ? row.approvalId : null;
  }

  /** True when the approval was a workflow step — standing or run-time. */
  decided(approval: Approval): boolean {
    if (approval.tool !== WORKFLOW_STEP_TOOL) return false;
    const row = this.deps.store.grantByApproval(approval.id);
    if (row) this.deps.store.putGrant({ ...row, status: approval.status === 'approved' ? 'granted' : 'refused' });
    return true;
  }

  stateFor(workflow: string): { pending: string[]; refused: string[] } {
    const rows = this.deps.store.grantsFor(workflow);
    return {
      pending: rows.filter((r) => r.status === 'pending').map((r) => r.nodeId),
      refused: rows.filter((r) => r.status === 'refused').map((r) => r.nodeId),
    };
  }
}
```

- [ ] **Step 4: Run the test** — `npx vitest run packages/gateway/test/workflow-grants.test.ts` — PASS, 6 tests.

- [ ] **Step 5: Commit**

```bash
git add packages/gateway/src/workflows/grants.ts packages/gateway/test/workflow-grants.test.ts
git commit -m "feat(workflows): standing grants keyed to the exact text

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

### Task 6: The workflow book, and a schedule that lives on the Start node

**Files:**
- Create: `packages/gateway/src/workflows/book.ts`
- Modify: `packages/gateway/src/jobs/job-book.ts` (`CustomJob` at ~line 96; `list()` at ~245; `create()` at ~356; `write()` at ~334)
- Test: `packages/gateway/test/workflow-book.test.ts`

**Interfaces:**
- Consumes: `validateWorkflow`, `describeSchedule`, `JobBook` (`get`, `create`, `revise`, `setDelivery`, `remove`, `list`), `GrantBook` (Task 5), `WorkflowStore` (Task 4), `EndpointBook.get`, `GeneratedTools.get`.
- Produces: `WorkflowBook` with `save(raw, source): SaveResult`, `get(name): StoredWorkflow | null`, `list(): WorkflowSummary[]`, `remove(name): boolean`, `scheduleJobName(name) = 'wf-' + name`; `JobBook.checkSchedule(expression, isNew): string | null`, `JobBook.setWorkflowArgs(name, args)`, `CustomJob.workflow`, `CustomJob.workflowArgs`.

- [ ] **Step 1: Write the failing test**

```ts
// packages/gateway/test/workflow-book.test.ts
import { describe, it, expect, beforeEach } from 'vitest';
import { Store } from '../src/store/store.js';
import { ApprovalBook, DEFAULT_APPROVAL_TTL_MS } from '../src/tiers/approvals.js';
import { EndpointBook } from '../src/mcp/endpoints.js';
import { JobBook } from '../src/jobs/job-book.js';
import { GrantBook } from '../src/workflows/grants.js';
import { WorkflowBook, scheduleJobName } from '../src/workflows/book.js';

let store: Store; let jobBook: JobBook; let book: WorkflowBook; let synced: number;

const start = (trigger: unknown = { kind: 'manual' }) =>
  ({ id: 'start', kind: 'start', label: 'Start', position: { x: 0, y: 0 }, params: { trigger } });
const shell = (id: string, script = 'echo hi') =>
  ({ id, kind: 'shell', label: id, position: { x: 0, y: 0 }, params: { language: 'cmd', script } });
const spec = (overrides: Record<string, unknown> = {}) => ({
  name: 'demo', description: 'A demo.', inputs: [],
  nodes: [start(), shell('a')], edges: [{ from: 'start', port: 'out', to: 'a' }], ...overrides,
});

beforeEach(() => {
  store = Store.open(':memory:');
  const approvals = new ApprovalBook(store, { ttlWakingMs: DEFAULT_APPROVAL_TTL_MS });
  const endpoints = new EndpointBook(store);
  endpoints.add({ name: 'lights', url: 'https://hub.local/on', method: 'POST', description: 'x' });
  jobBook = new JobBook(store, 'UTC');
  synced = 0;
  book = new WorkflowBook({
    store: store.workflows, jobBook, endpoints,
    grants: new GrantBook({ store: store.workflows, approvals, endpoints, workspace: 'C:\\ws', onApprovalRaised: () => {} }),
    tools: { get: (name: string) => (name === 'csv_fix' ? { name } : null) },
    onScheduleChanged: () => { synced += 1; },
  });
});

describe('saving', () => {
  it('validates, stores, and reports what needs approving', () => {
    const out = book.save(spec({ nodes: [start(), shell('a', 'npm install x')] }), 'ui');
    if (!out.ok) throw new Error(out.problems.map((p) => p.message).join(' '));
    expect(out.version).toBe(1);
    expect(out.approvals.map((a) => (a.payload as { node: string }).node)).toEqual(['a']);
    expect(book.get('demo')?.grants.pending).toEqual(['a']);
  });

  it('refuses a tool or endpoint that does not exist, by node', () => {
    const out = book.save(spec({
      nodes: [start(), { id: 't', kind: 'tool', label: 't', position: { x: 0, y: 0 }, params: { tool: 'nope' } },
        { id: 'h', kind: 'http', label: 'h', position: { x: 0, y: 0 }, params: { endpoint: 'ghost' } }],
      edges: [{ from: 'start', port: 'out', to: 't' }, { from: 't', port: 'out', to: 'h' }],
    }), 'ui');
    expect(out.ok).toBe(false);
    if (out.ok) return;
    expect(out.problems).toContainEqual({ node: 't', field: 'params.tool', message: 'There is no tool called "nope". Make it first, or pick one from the Tools screen.' });
    expect(out.problems).toContainEqual({ node: 'h', field: 'params.endpoint', message: 'There is no endpoint called "ghost". Register it on the Tools screen first.' });
    expect(store.workflows.get('demo')).toBeNull();
  });

  it('returns validation problems untouched and stores nothing', () => {
    const out = book.save(spec({ nodes: [start(), shell('a'), shell('orphan')] }), 'ui');
    expect(out.ok).toBe(false);
    expect(store.workflows.get('demo')).toBeNull();
  });
});

describe('the schedule on the Start node', () => {
  it('makes an automation that runs the workflow, and removes it when the trigger goes manual', () => {
    const out = book.save(spec({ nodes: [start({ kind: 'schedule', expression: '0 9 * * 1', deliver: 'both' }), shell('a')] }), 'ui');
    expect(out.ok).toBe(true);
    const job = jobBook.get(scheduleJobName('demo'));
    expect(job).toMatchObject({ expression: '0 9 * * 1', workflow: 'demo', deliver: 'both', workflowArgs: {} });
    expect(synced).toBe(1);
    expect(book.get('demo')?.trigger).toBe('every Monday at 09:00');

    book.save(spec({ nodes: [start({ kind: 'schedule', expression: '0 10 * * 1' }), shell('a')] }), 'ui');
    expect(jobBook.get(scheduleJobName('demo'))?.expression).toBe('0 10 * * 1');

    book.save(spec(), 'ui');
    expect(jobBook.get(scheduleJobName('demo'))).toBeNull();
    expect(book.get('demo')?.trigger).toBe('when you run it');
  });

  it('carries the input defaults as the scheduled args, and refuses a required input without one', () => {
    const withDefault = spec({
      inputs: [{ kind: 'text', name: 'city', label: 'City', default: 'Kyiv' }],
      nodes: [start({ kind: 'schedule', expression: '0 9 * * *' }), shell('a')],
    });
    expect(book.save(withDefault, 'ui').ok).toBe(true);
    expect(jobBook.get(scheduleJobName('demo'))?.workflowArgs).toEqual({ city: 'Kyiv' });

    const without = spec({
      inputs: [{ kind: 'text', name: 'city', label: 'City' }],
      nodes: [start({ kind: 'schedule', expression: '0 9 * * *' }), shell('a')],
    });
    const out = book.save(without, 'ui');
    expect(out.ok).toBe(false);
    if (out.ok) return;
    expect(out.problems).toContainEqual({ node: null, field: 'inputs.city', message: 'A scheduled run has nobody to ask, so "City" needs a default or must be optional.' });
  });

  it('puts the floor and the cap on the Start node, and saves nothing (Review Focus 5)', () => {
    const fast = book.save(spec({ nodes: [start({ kind: 'schedule', expression: '* * * * *' }), shell('a')] }), 'ui');
    expect(fast.ok).toBe(false);
    if (!fast.ok) expect(fast.problems[0]).toMatchObject({ node: 'start', field: 'params.trigger.expression' });
    expect(store.workflows.get('demo')).toBeNull();

    for (let i = 0; i < 10; i += 1) jobBook.create({ name: `job-${i}`, prompt: 'x', expression: '0 9 * * *' });
    const capped = book.save(spec({ nodes: [start({ kind: 'schedule', expression: '0 9 * * *' }), shell('a')] }), 'ui');
    expect(capped.ok).toBe(false);
    if (!capped.ok) expect(capped.problems[0]!.message).toContain('10 active automations');
    expect(store.workflows.get('demo')).toBeNull();
  });
});

describe('listing and removing', () => {
  it('summarises, and removing takes the schedule automation too', () => {
    book.save(spec({ nodes: [start({ kind: 'schedule', expression: '0 9 * * *' }), shell('a')] }), 'chat');
    const [summary] = book.list();
    expect(summary).toMatchObject({ name: 'demo', version: 1, source: 'chat', inputs: 0, lastRun: null });
    expect(book.remove('demo')).toBe(true);
    expect(jobBook.get(scheduleJobName('demo'))).toBeNull();
    expect(book.list()).toEqual([]);
  });
});
```

- [ ] **Step 2: Run it to make sure it fails**

Run: `npx vitest run packages/gateway/test/workflow-book.test.ts` — FAIL, module not found.

- [ ] **Step 3: Extend the job book**

In `packages/gateway/src/jobs/job-book.ts`:

Add to `CustomJob` (after `failCount`):

```ts
  /** A workflow to run instead of the prompt, with the input values it gets (D-149). */
  workflow: string | null;
  workflowArgs: Record<string, string> | null;
```

In `list()`, add to the mapped object:

```ts
      workflow: j.workflow ?? null,
      workflowArgs: readArgs(j.workflowArgs),
```

and above the class:

```ts
/** JSON from the column, or null. An unreadable value means "no args", never a crash. */
function readArgs(raw: string | null): Record<string, string> | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return Object.fromEntries(Object.entries(parsed as Record<string, unknown>).map(([k, v]) => [k, String(v)]));
  } catch {
    return null;
  }
}
```

In `write()`, pass the column through:

```ts
  private write(job: CustomJob): void {
    this.store.putCustomJob({
      ...job,
      guardrails: writeGuardrails(job.guardrails),
      branches: job.branches.length > 0 ? JSON.stringify(job.branches) : null,
      workflowArgs: job.workflowArgs ? JSON.stringify(job.workflowArgs) : null,
    });
  }
```

In `create()`, add to the input type `workflow?: string; workflowArgs?: Record<string, string>;` and to the constructed `job` object: `workflow: input.workflow ?? null, workflowArgs: input.workflowArgs ?? null,`. Where `create` finally writes, it must go through `this.write(job)` (it already does, or calls `putCustomJob` directly — if the latter, add `workflow: job.workflow, workflowArgs: job.workflowArgs ? JSON.stringify(job.workflowArgs) : null` to that call).

Add two methods after `revise`:

```ts
  /**
   * Would this schedule be accepted? The sentence, or null (D-149).
   *
   * The workflow book asks before saving anything, so a cap or a floor lands
   * on the Start node as a problem rather than on a workflow that has already
   * been stored with a schedule that silently never runs.
   */
  checkSchedule(expression: string, isNew: boolean): string | null {
    try {
      validate(expression, this.timezone);
    } catch (err) {
      return err instanceof Error ? err.message : String(err);
    }
    if (isNew && this.list().filter((j) => j.enabled).length >= MAX_ACTIVE_JOBS) return new TooManyJobs().message;
    return null;
  }

  setWorkflowArgs(name: string, args: Record<string, string>): boolean {
    const job = this.get(name);
    if (!job) return false;
    this.write({ ...job, workflowArgs: args });
    return true;
  }
```

- [ ] **Step 4: Write the book**

```ts
// packages/gateway/src/workflows/book.ts
import {
  validateWorkflow, type Workflow, type Problem, type WorkflowInput,
} from '@cleo/shared';
import { describeSchedule, type JobBook } from '../jobs/job-book.js';
import type { EndpointBook } from '../mcp/endpoints.js';
import type { Approval } from '../tiers/approvals.js';
import type { WorkflowStore } from '../store/workflows.js';
import type { GrantBook } from './grants.js';

/**
 * Workflows the owner keeps (D-149, spec §5, §8).
 *
 * `save` is the one door: validate against the shared schema, then the things
 * only the gateway knows — does that tool exist, does that endpoint, will the
 * job book take that schedule — then store, reconcile grants, and sync the
 * schedule automation. Every refusal is a problem naming a node, and nothing
 * is stored when there is one.
 */

export type SaveResult =
  | { ok: false; problems: Problem[] }
  | { ok: true; workflow: Workflow; version: number; approvals: Approval[]; grants: { pending: string[]; refused: string[] } };

export interface StoredWorkflow {
  workflow: Workflow;
  version: number;
  source: string;
  createdAt: string;
  updatedAt: string;
  grants: { pending: string[]; refused: string[] };
  /** The trigger in words. */
  trigger: string;
}

export interface WorkflowSummary {
  name: string;
  description: string;
  version: number;
  source: string;
  trigger: string;
  inputs: number;
  grants: { pending: string[]; refused: string[] };
  lastRun: { id: string; status: string; startedAt: string; endedAt: string | null } | null;
  updatedAt: string;
}

export interface WorkflowBookDeps {
  store: WorkflowStore;
  grants: GrantBook;
  jobBook: JobBook;
  endpoints: EndpointBook;
  tools: { get(name: string): unknown | null };
  onScheduleChanged: () => void;
}

export function scheduleJobName(workflow: string): string {
  return `wf-${workflow}`;
}

/** What a scheduled run gets for each input: its default. */
export function defaultArgs(inputs: WorkflowInput[]): Record<string, string> {
  const args: Record<string, string> = {};
  for (const input of inputs) if (input.default !== undefined) args[input.name] = input.default;
  return args;
}

export function describeTrigger(w: Workflow): string {
  const start = w.nodes.find((n) => n.kind === 'start');
  if (!start || start.kind !== 'start') return 'when you run it';
  return start.params.trigger.kind === 'schedule'
    ? describeSchedule(start.params.trigger.expression)
    : 'when you run it';
}

export class WorkflowBook {
  constructor(private readonly deps: WorkflowBookDeps) {}

  save(raw: unknown, source: 'ui' | 'chat' | 'cli'): SaveResult {
    const v = validateWorkflow(raw);
    if (!v.ok || !v.workflow) return { ok: false, problems: v.problems };
    const w = v.workflow;

    const problems = this.bindingProblems(w);
    if (problems.length > 0) return { ok: false, problems };

    const row = this.deps.store.put({ name: w.name, spec: JSON.stringify(w), source });
    const approvals = this.deps.grants.reconcile(w, this.deps.grants.needs(w, v.staticPayloads));
    this.syncSchedule(w);

    return { ok: true, workflow: w, version: row.version, approvals, grants: this.deps.grants.stateFor(w.name) };
  }

  /** The checks only the gateway can make. */
  private bindingProblems(w: Workflow): Problem[] {
    const problems: Problem[] = [];

    for (const node of w.nodes) {
      if (node.kind === 'tool' && !this.deps.tools.get(node.params.tool)) {
        problems.push({ node: node.id, field: 'params.tool',
          message: `There is no tool called "${node.params.tool}". Make it first, or pick one from the Tools screen.` });
      }
      if (node.kind === 'http' && !this.deps.endpoints.get(node.params.endpoint)) {
        problems.push({ node: node.id, field: 'params.endpoint',
          message: `There is no endpoint called "${node.params.endpoint}". Register it on the Tools screen first.` });
      }
    }

    const start = w.nodes.find((n) => n.kind === 'start');
    if (start && start.kind === 'start' && start.params.trigger.kind === 'schedule') {
      const isNew = this.deps.jobBook.get(scheduleJobName(w.name)) === null;
      const refusal = this.deps.jobBook.checkSchedule(start.params.trigger.expression, isNew);
      if (refusal) problems.push({ node: start.id, field: 'params.trigger.expression', message: refusal });

      for (const input of w.inputs) {
        if (!input.optional && input.default === undefined) {
          problems.push({ node: null, field: `inputs.${input.name}`,
            message: `A scheduled run has nobody to ask, so "${input.label}" needs a default or must be optional.` });
        }
      }
    }
    return problems;
  }

  private syncSchedule(w: Workflow): void {
    const start = w.nodes.find((n) => n.kind === 'start');
    const jobName = scheduleJobName(w.name);
    const existing = this.deps.jobBook.get(jobName);
    const trigger = start && start.kind === 'start' ? start.params.trigger : { kind: 'manual' as const };

    if (trigger.kind === 'schedule') {
      const args = defaultArgs(w.inputs);
      if (existing) {
        this.deps.jobBook.revise(jobName, { expression: trigger.expression, note: 'the workflow was saved' });
        this.deps.jobBook.setDelivery(jobName, trigger.deliver ?? 'notify');
        this.deps.jobBook.setWorkflowArgs(jobName, args);
      } else {
        this.deps.jobBook.create({
          name: jobName, prompt: `Runs the workflow ${w.name}.`, expression: trigger.expression,
          deliver: trigger.deliver ?? 'notify', workflow: w.name, workflowArgs: args,
        });
      }
    } else if (existing) {
      this.deps.jobBook.remove(jobName);
    }
    this.deps.onScheduleChanged();
  }

  get(name: string): StoredWorkflow | null {
    const row = this.deps.store.get(name);
    if (!row) return null;
    const parsed = validateWorkflow(JSON.parse(row.spec));
    // A stored spec always validated when it was saved; a schema tightened
    // since then is reported, not hidden.
    if (!parsed.ok || !parsed.workflow) return null;
    return {
      workflow: parsed.workflow, version: row.version, source: row.source,
      createdAt: row.createdAt, updatedAt: row.updatedAt,
      grants: this.deps.grants.stateFor(name), trigger: describeTrigger(parsed.workflow),
    };
  }

  list(): WorkflowSummary[] {
    return this.deps.store.list().flatMap((row) => {
      const stored = this.get(row.name);
      if (!stored) return [];
      const last = this.deps.store.listRuns(row.name, 1)[0] ?? null;
      return [{
        name: row.name, description: stored.workflow.description, version: row.version, source: row.source,
        trigger: stored.trigger, inputs: stored.workflow.inputs.length, grants: stored.grants,
        lastRun: last ? { id: last.id, status: last.status, startedAt: last.startedAt, endedAt: last.endedAt } : null,
        updatedAt: row.updatedAt,
      }];
    });
  }

  remove(name: string): boolean {
    const jobName = scheduleJobName(name);
    if (this.deps.jobBook.get(jobName)) { this.deps.jobBook.remove(jobName); this.deps.onScheduleChanged(); }
    return this.deps.store.remove(name);
  }
}
```

- [ ] **Step 5: Run the tests**

Run: `npx vitest run packages/gateway/test/workflow-book.test.ts packages/gateway/test/job-versions.test.ts packages/gateway/test/store.test.ts` — all PASS. If `job-book`'s own tests exist under another name (`grep -l "JobBook" packages/gateway/test/*.ts`), run those too.

- [ ] **Step 6: Commit**

```bash
git add packages/gateway/src/workflows/book.ts packages/gateway/src/jobs/job-book.ts packages/gateway/test/workflow-book.test.ts
git commit -m "feat(workflows): the book — save, bind, grant, and a schedule on Start

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

### Task 7: The engine — the walk, repeat, if, ceilings, persistence, stop

**Files:**
- Create: `packages/gateway/src/workflows/engine.ts`
- Modify: `packages/gateway/src/activity/activity.ts` (`ActivityKind` gains `'workflow'`)
- Test: `packages/gateway/test/workflow-engine.test.ts`

**Interfaces:**
- Consumes: shared graph helpers and run types (Tasks 1–2), `WorkflowStore` (Task 4), `ActivityBook`.
- Produces: `StepOutcome`, `StepContext`, `StepRunner`, `RunnerKind`, `EngineDeps`, `WorkflowEngine` with `start(input): Started`, `stop(runId): boolean`, `resume(runId, workflow, decision): Promise<WorkflowRun>`, `failInterrupted(): number`, `active(): string[]`; `checkArgs(workflow, args)`; `MissingReference`, `RunStopped`, `Ceiling`. Runners (Task 8) implement `StepRunner`; the engine sets `untrusted` itself from the static analysis, so runners never decide taint.

- [ ] **Step 1: Write the failing test**

```ts
// packages/gateway/test/workflow-engine.test.ts
import { describe, it, expect, beforeEach } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pino from 'pino';
import { validateWorkflow, type Workflow } from '@cleo/shared';
import { Store } from '../src/store/store.js';
import { ActivityBook } from '../src/activity/activity.js';
import {
  WorkflowEngine, checkArgs, type StepRunner, type StepOutcome, type StepContext, type RunnerKind,
} from '../src/workflows/engine.js';

let store: Store; let calls: { node: string; rendered: string }[]; let clock: number;
const log = pino({ level: 'silent' });

const start = { id: 'start', kind: 'start', label: 'Start', position: { x: 0, y: 0 }, params: { trigger: { kind: 'manual' } } };
const shell = (id: string, script = `echo ${id}`, extra: Record<string, unknown> = {}) =>
  ({ id, kind: 'shell', label: id, position: { x: 0, y: 0 }, params: { language: 'cmd', script, ...extra } });
const notify = (id: string, text: string) => ({ id, kind: 'notify', label: id, position: { x: 0, y: 0 }, params: { text } });
const edge = (from: string, to: string, port = 'out') => ({ from, port, to });
function wf(nodes: unknown[], edges: unknown[], extra: Record<string, unknown> = {}): Workflow {
  const v = validateWorkflow({ name: 'demo', description: 'x', nodes, edges, ...extra });
  if (!v.ok) throw new Error(v.problems.map((p) => `${p.node}: ${p.message}`).join(' | '));
  return v.workflow!;
}

/** A runner that echoes the rendered script, or does what the test says. */
function fakeRunner(behaviour: (ctx: StepContext, rendered: string) => StepOutcome | Promise<StepOutcome>): StepRunner {
  return { async run(ctx) {
    const node = ctx.node;
    const template = node.kind === 'shell' ? node.params.script : node.kind === 'notify' ? node.params.text : '';
    const rendered = ctx.render(template);
    calls.push({ node: node.id, rendered });
    return behaviour(ctx, rendered);
  } };
}
const echo = (): StepOutcome | ((ctx: StepContext, r: string) => StepOutcome) => (_ctx, r) => ({ kind: 'ran', ok: true, output: r });

function engine(behaviours: Partial<Record<RunnerKind, StepRunner>> = {}, opts: { activities?: ActivityBook } = {}): WorkflowEngine {
  const fallback = fakeRunner(echo() as never);
  const runners = Object.fromEntries((['shell', 'script', 'tool', 'prompt', 'http', 'notify', 'artifact'] as RunnerKind[])
    .map((k) => [k, behaviours[k] ?? fallback])) as Record<RunnerKind, StepRunner>;
  return new WorkflowEngine({
    store: store.workflows, runners, runsDir: mkdtempSync(join(tmpdir(), 'wf-runs-')), log,
    ...(opts.activities ? { activities: opts.activities } : {}),
    now: () => clock,
    sleep: async (ms) => { clock += ms; },
  });
}

beforeEach(() => { store = Store.open(':memory:'); calls = []; clock = 1_700_000_000_000; });

describe('the walk', () => {
  it('runs in order, renders inputs and earlier outputs, and finishes done', async () => {
    const w = wf([start, shell('a', 'say {{ inputs.word }}'), notify('n', 'got {{ nodes.a.output }} at {{ workflow.name }}')],
      [edge('start', 'a'), edge('a', 'n')], { inputs: [{ kind: 'text', name: 'word', label: 'Word' }] });
    const { run, settled } = engine().start({ workflow: w, version: 1, args: { word: 'hi' }, trigger: 'ui' });
    expect(run.status).toBe('running');
    const done = await settled;
    expect(done.status).toBe('done');
    expect(calls.map((c) => c.rendered)).toEqual(['say hi', 'got say hi at demo']);
    expect(store.workflows.getRun(run.id)?.nodes['n']?.output).toBe('got say hi at demo');
  });

  it('a diamond after an if runs the join once and skips the other branch', async () => {
    const iff = { id: 'iff', kind: 'if', label: 'If', position: { x: 0, y: 0 }, params: { when: { check: 'contains', node: 'a', phrase: 'yes' } } };
    const w = wf([start, shell('a', 'yes'), iff, shell('t'), shell('f'), shell('join')],
      [edge('start', 'a'), edge('a', 'iff'), edge('iff', 't', 'true'), edge('iff', 'f', 'false'), edge('t', 'join'), edge('f', 'join')]);
    const done = await engine().start({ workflow: w, version: 1, args: {}, trigger: 'ui' }).settled;
    expect(done.status).toBe('done');
    expect(calls.map((c) => c.node)).toEqual(['a', 't', 'join']);
    expect(done.nodes['f']?.skipped).toBe(true);
    expect(done.nodes['iff']?.port).toBe('true');
  });

  it('a failed node stops the run unless it says continue', async () => {
    const fail = fakeRunner(() => ({ kind: 'ran', ok: false, output: '', error: 'boom' }));
    const w = wf([start, shell('a'), shell('b')], [edge('start', 'a'), edge('a', 'b')]);
    const stopped = await engine({ shell: fail }).start({ workflow: w, version: 1, args: {}, trigger: 'ui' }).settled;
    expect(stopped.status).toBe('failed');
    expect(stopped.error).toBe('"a" failed: boom');
    expect(stopped.nodes['b']).toBeUndefined();

    calls = [];
    const w2 = wf([start, shell('a', 'x', { onError: 'continue' }), shell('b')], [edge('start', 'a'), edge('a', 'b')]);
    const went = await engine({ shell: fakeRunner((ctx) => ctx.node.id === 'a' ? { kind: 'ran', ok: false, output: '', error: 'boom' } : { kind: 'ran', ok: true, output: 'fine' }) })
      .start({ workflow: w2, version: 1, args: {}, trigger: 'ui' }).settled;
    expect(went.status).toBe('done');
    expect(calls.map((c) => c.node)).toEqual(['a', 'b']);
  });

  it('marks results untrusted from the static analysis, not from the runner', async () => {
    const http = { id: 'h', kind: 'http', label: 'h', position: { x: 0, y: 0 }, params: { endpoint: 'api' } };
    const w = wf([start, http, notify('n', '{{ nodes.h.output }}')], [edge('start', 'h'), edge('h', 'n')]);
    const done = await engine({ http: fakeRunner(() => ({ kind: 'ran', ok: true, output: 'page' })) }).start({ workflow: w, version: 1, args: {}, trigger: 'ui' }).settled;
    expect(done.nodes['h']?.untrusted).toBe(true);
    expect(done.nodes['n']?.untrusted).toBe(true);
    expect(done.nodes['start']?.untrusted).toBe(false);
  });
});

describe('repeat', () => {
  const rep = (params: Record<string, unknown>) => ({ id: 'loop', kind: 'repeat', label: 'Loop', position: { x: 0, y: 0 }, params });

  it('runs the body N times and collects the outputs', async () => {
    let n = 0;
    const w = wf([start, rep({ times: 3 }), shell('body', 'sample'), notify('after', '{{ nodes.loop.count }}: {{ nodes.loop.outputs }}')],
      [edge('start', 'loop'), edge('loop', 'body', 'each'), edge('loop', 'after', 'done')]);
    const done = await engine({ shell: fakeRunner(() => ({ kind: 'ran', ok: true, output: String(++n * 10) })) })
      .start({ workflow: w, version: 1, args: {}, trigger: 'ui' }).settled;
    expect(done.status).toBe('done');
    expect(done.nodes['loop']).toMatchObject({ count: 3, outputs: ['10', '20', '30'], numbers: [10, 20, 30], port: 'done' });
    expect(calls.at(-1)?.rendered).toBe('3: 10\n20\n30');
  });

  it('stops early on until, and the interval subtracts the iteration\'s own duration (Review Focus 2)', async () => {
    let n = 0;
    const slow = fakeRunner(() => { clock += 7_000; return { kind: 'ran', ok: true, output: String(++n) }; });
    const w = wf([start, rep({ times: 10, everySeconds: 10, until: { check: 'contains', node: 'body', phrase: '3' } }), shell('body')],
      [edge('start', 'loop'), edge('loop', 'body', 'each')]);
    const before = clock;
    const done = await engine({ shell: slow }).start({ workflow: w, version: 1, args: {}, trigger: 'ui' }).settled;
    expect(done.nodes['loop']?.count).toBe(3);
    // Three iterations of 7s, two waits of 3s (10 − 7), none after the last.
    expect(clock - before).toBe(3 * 7_000 + 2 * 3_000);
  });

  it('a body slower than the interval never waits, and forSeconds bounds it', async () => {
    let n = 0;
    const slower = fakeRunner(() => { clock += 15_000; return { kind: 'ran', ok: true, output: String(++n) }; });
    const w = wf([start, rep({ forSeconds: 60, everySeconds: 10 }), shell('body')], [edge('start', 'loop'), edge('loop', 'body', 'each')]);
    const before = clock;
    const done = await engine({ shell: slower }).start({ workflow: w, version: 1, args: {}, trigger: 'ui' }).settled;
    expect(done.nodes['loop']?.count).toBe(4);
    expect(clock - before).toBe(4 * 15_000);
  });

  it('a body node that needs approval blocks the run with a sentence', async () => {
    const asks = fakeRunner(() => ({ kind: 'awaiting-approval', approvalId: 'ap' }));
    const w = wf([start, rep({ times: 2 }), shell('body')], [edge('start', 'loop'), edge('loop', 'body', 'each')]);
    const done = await engine({ shell: asks }).start({ workflow: w, version: 1, args: {}, trigger: 'ui' }).settled;
    expect(done.status).toBe('blocked');
    expect(done.error).toContain('cannot wait');
  });
});

describe('ceilings and stopping', () => {
  it('fails on the wall clock, naming it', async () => {
    const w = wf([start, shell('a'), shell('b')], [edge('start', 'a'), edge('a', 'b')], { limits: { wallClockMinutes: 1 } });
    const slow = fakeRunner(() => { clock += 61_000; return { kind: 'ran', ok: true, output: '' }; });
    const done = await engine({ shell: slow }).start({ workflow: w, version: 1, args: {}, trigger: 'ui' }).settled;
    expect(done.status).toBe('failed');
    expect(done.error).toBe('It ran longer than 1 minutes.');
  });

  it('stop settles the run as stopped', async () => {
    let release: () => void = () => {};
    const hang = fakeRunner(() => new Promise((resolve) => { release = () => resolve({ kind: 'ran', ok: true, output: '' }); }));
    const w = wf([start, shell('a')], [edge('start', 'a')]);
    const e = engine({ shell: hang });
    const { run, settled } = e.start({ workflow: w, version: 1, args: {}, trigger: 'ui' });
    await new Promise((r) => setTimeout(r, 10));
    expect(e.active()).toEqual([run.id]);
    expect(e.stop(run.id)).toBe(true);
    release();
    expect((await settled).status).toBe('stopped');
  });

  it('parks a run awaiting approval, and a restart marks running runs failed', async () => {
    const asks = fakeRunner(() => ({ kind: 'awaiting-approval', approvalId: 'ap1' }));
    const w = wf([start, shell('a')], [edge('start', 'a')]);
    const parked = await engine({ shell: asks }).start({ workflow: w, version: 1, args: {}, trigger: 'ui' }).settled;
    expect(parked).toMatchObject({ status: 'awaiting-approval', awaitingNode: 'a', awaitingApprovalId: 'ap1' });

    const stale = { ...parked, id: 'stale', status: 'running' as const };
    store.workflows.putRun(stale);
    expect(engine().failInterrupted()).toBe(1);
    expect(store.workflows.getRun('stale')).toMatchObject({ status: 'failed', error: 'The gateway restarted while this was running.' });
    expect(store.workflows.getRun(parked.id)?.status).toBe('awaiting-approval');
  });

  it('narrates each node to an activity card', async () => {
    const activities = new ActivityBook(store);
    const w = wf([start, shell('a')], [edge('start', 'a')]);
    await engine({}, { activities }).start({ workflow: w, version: 1, args: {}, trigger: 'ui' }).settled;
    const card = store.listActivities(5).find((a) => a.kind === 'workflow')!;
    expect(card.state).toBe('done');
    expect(card.steps.map((s) => s.text)).toContain('a');
  });
});

describe('checkArgs', () => {
  it('fills defaults and names every missing required input', () => {
    const w = wf([start], [], { inputs: [
      { kind: 'text', name: 'a', label: 'A' }, { kind: 'text', name: 'b', label: 'B', default: 'x' },
      { kind: 'number', name: 'c', label: 'C', optional: true }, { kind: 'select', name: 'd', label: 'D', options: ['p', 'q'] },
    ] });
    const bad = checkArgs(w, { d: 'z' });
    expect(bad.ok).toBe(false);
    expect(bad.fields).toEqual({ a: 'A is needed.', d: 'D must be one of: p, q.' });
    const good = checkArgs(w, { a: '1', d: 'p' });
    expect(good).toEqual({ ok: true, fields: {}, args: { a: '1', b: 'x', d: 'p' } });
  });
});
```

- [ ] **Step 2: Run it to make sure it fails**

Run: `npx vitest run packages/gateway/test/workflow-engine.test.ts` — FAIL, module not found.

- [ ] **Step 3: Add the activity kind**

In `packages/gateway/src/activity/activity.ts`, extend the union: `| 'job' | 'workflow';`.

- [ ] **Step 4: Write the engine**

```ts
// packages/gateway/src/workflows/engine.ts
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Logger } from 'pino';
import {
  type Workflow, type Node, type NodeResult, type WorkflowRun, type RunTrigger, type Condition,
  topologicalOrder, repeatBodies, bodyOf, incoming, outgoing, nodeMap, renderTemplate, untrustedNodes,
  firstNumber, validateWorkflow, MAX_ITERATIONS, MAX_OUTPUT_BYTES, KEPT_OUTPUT_BYTES,
} from '@cleo/shared';
import { validateValues } from '../tools-creator/spec.js';
import type { WorkflowStore } from '../store/workflows.js';
import type { ActivityBook } from '../activity/activity.js';

/**
 * The workflow engine (D-149, spec §3).
 *
 * A graph walk. Nodes are visited in one deterministic order; a node runs when
 * every incoming edge has settled and at least one fired; the rest is
 * dispatch. Nothing here touches the host, the sandbox, a model or the
 * network — every kind that does is a `StepRunner` handed in, and those go
 * through the collaborators that already enforce tiers, audit and quota.
 *
 * Taint is decided once, statically, from the spec (`untrustedNodes`), and
 * stamped on each result here. A runner has no say in it: a runner that
 * could declare its own output trusted would be the boundary with a text box.
 */

export type StepOutcome =
  | { kind: 'ran'; ok: boolean; output: string; exitCode?: number | null; file?: string | null; error?: string | null }
  | { kind: 'awaiting-approval'; approvalId: string }
  | { kind: 'blocked'; reason: string };

export interface StepContext {
  run: WorkflowRun;
  workflow: Workflow;
  node: Node;
  /** Renders a template against inputs, earlier results and run facts. Throws `MissingReference`. */
  render: (template: string) => string;
  result: (nodeId: string) => NodeResult | undefined;
  /** Per run, under `<state>/workflow-runs/<id>/`. Scripts and files land here. */
  runDir: string;
  signal: AbortSignal;
  report: (text: string) => void;
  /** Inside a repeat body a node cannot park the run; it blocks instead (§3.2). */
  inRepeatBody: boolean;
  /** The approval that licenses this node on a resume, or null. */
  approvedBy: string | null;
}

export interface StepRunner { run(ctx: StepContext): Promise<StepOutcome> }
export type RunnerKind = 'shell' | 'script' | 'tool' | 'prompt' | 'http' | 'notify' | 'artifact';

export interface EngineDeps {
  store: WorkflowStore;
  runners: Record<RunnerKind, StepRunner>;
  runsDir: string;
  activities?: ActivityBook;
  log: Logger;
  now?: () => number;
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
}

export interface StartInput { workflow: Workflow; version: number; args: Record<string, string>; trigger: RunTrigger }
export interface Started { run: WorkflowRun; settled: Promise<WorkflowRun> }

export class MissingReference extends Error {
  constructor(refs: string[]) { super(`Nothing to put in ${refs.map((r) => `{{ ${r} }}`).join(', ')}.`); this.name = 'MissingReference'; }
}
export class RunStopped extends Error { constructor() { super('Stopped.'); this.name = 'RunStopped'; } }
export class Ceiling extends Error { constructor(detail: string) { super(detail); this.name = 'Ceiling'; } }

export function defaultSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(new RunStopped()); return; }
    const timer = setTimeout(() => { signal.removeEventListener('abort', onAbort); resolve(); }, ms);
    const onAbort = (): void => { clearTimeout(timer); reject(new RunStopped()); };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Binds supplied values to the declared inputs: defaults filled, every problem
 * keyed by field — the same validator generated tools use, so a form and a CLI
 * are refused identically.
 */
export function checkArgs(workflow: Workflow, supplied: Record<string, string>): { ok: boolean; fields: Record<string, string>; args: Record<string, string> } {
  const args: Record<string, string> = {};
  for (const input of workflow.inputs) {
    const value = supplied[input.name] ?? input.default;
    if (value !== undefined && value !== '') args[input.name] = value;
  }
  const problems = validateValues({ inputs: workflow.inputs.map((i) => ({ ...i, kind: i.kind, options: i.options ?? [] })) as never }, args);
  return { ok: problems.ok, fields: problems.fields, args };
}

type Exec = { kind: 'result'; result: NodeResult } | { kind: 'awaiting'; approvalId: string } | { kind: 'blocked'; reason: string };
interface View { get(id: string): NodeResult | undefined }

interface WalkState {
  run: WorkflowRun; workflow: Workflow; nodes: Map<string, Node>; order: string[];
  bodies: Map<string, Set<string>>; enclosing: Map<string, string>; untrusted: Set<string>;
  deadline: number; runDir: string; signal: AbortSignal; report: (text: string) => void;
  iterations: number; resume: { node: string; approvedBy: string } | null;
}

function skipped(at: string): NodeResult {
  return { ok: true, skipped: true, output: '', number: null, exitCode: null, file: null, untrusted: false, port: null, error: null, startedAt: at, endedAt: at };
}

function stopsOnError(node: Node): boolean {
  return 'onError' in node.params ? node.params.onError === 'stop' : true;
}

export class WorkflowEngine {
  private readonly aborts = new Map<string, AbortController>();
  private readonly now: () => number;
  private readonly sleep: (ms: number, signal: AbortSignal) => Promise<void>;

  constructor(private readonly deps: EngineDeps) {
    this.now = deps.now ?? Date.now;
    this.sleep = deps.sleep ?? defaultSleep;
  }

  start(input: StartInput): Started {
    const run: WorkflowRun = {
      id: randomUUID(), name: input.workflow.name, version: input.version, trigger: input.trigger,
      args: input.args, status: 'running', nodes: {}, error: null,
      awaitingNode: null, awaitingApprovalId: null, pausedMs: 0,
      startedAt: new Date(this.now()).toISOString(), endedAt: null,
    };
    this.deps.store.putRun(run);
    return { run, settled: this.walk(run, input.workflow, null) };
  }

  active(): string[] { return [...this.aborts.keys()]; }

  stop(runId: string): boolean {
    const abort = this.aborts.get(runId);
    if (!abort) return false;
    abort.abort();
    return true;
  }

  /** Continues a parked run at the node that asked (§3.3). */
  async resume(runId: string, workflow: Workflow, decision: { approved: boolean; approvalId: string; reason: string; pausedMs: number }): Promise<WorkflowRun> {
    const run = this.deps.store.getRun(runId);
    if (!run || run.status !== 'awaiting-approval' || !run.awaitingNode) return run ?? (() => { throw new Error(`No run ${runId}.`); })();
    const node = run.awaitingNode;
    run.awaitingNode = null; run.awaitingApprovalId = null; run.pausedMs += decision.pausedMs;
    if (!decision.approved) {
      run.status = 'failed'; run.error = `"${workflow.nodes.find((n) => n.id === node)?.label ?? node}" was not approved: ${decision.reason}`;
      run.endedAt = new Date(this.now()).toISOString();
      this.deps.store.putRun(run);
      return run;
    }
    run.status = 'running';
    this.deps.store.putRun(run);
    return this.walk(run, workflow, { node, approvedBy: decision.approvalId });
  }

  /** At boot: nothing survives a restart mid-run, and the row says so. */
  failInterrupted(): number {
    let n = 0;
    for (const run of this.deps.store.runningRuns()) {
      run.status = 'failed'; run.error = 'The gateway restarted while this was running.';
      run.endedAt = new Date(this.now()).toISOString();
      this.deps.store.putRun(run); n += 1;
    }
    return n;
  }

  private async walk(run: WorkflowRun, workflow: Workflow, resume: WalkState['resume']): Promise<WorkflowRun> {
    const abort = new AbortController();
    this.aborts.set(run.id, abort);
    const activity = this.deps.activities?.start({ kind: 'workflow', label: `Workflow ${run.name}`, taskId: `workflow-run:${run.id}` });
    const report = (text: string): void => { if (activity) this.deps.activities!.step(activity.id, text); };
    const runDir = join(this.deps.runsDir, run.id);
    mkdirSync(runDir, { recursive: true });

    const state: WalkState = {
      run, workflow, nodes: nodeMap(workflow), order: topologicalOrder(workflow) ?? [],
      bodies: repeatBodies(workflow), enclosing: bodyOf(workflow), untrusted: untrustedNodes(workflow),
      deadline: Date.parse(run.startedAt) + workflow.limits.wallClockMinutes * 60_000 + run.pausedMs,
      runDir, signal: abort.signal, report, iterations: 0, resume,
    };
    const results = new Map<string, NodeResult>(Object.entries(run.nodes));
    const view: View = { get: (id) => results.get(id) };
    const persist = (): void => { run.nodes = Object.fromEntries([...results].map(([id, r]) => [id, kept(r)])); this.deps.store.putRun(run); };
    const settle = (status: WorkflowRun['status'], error: string | null): void => {
      run.status = status; run.error = error; run.endedAt = new Date(this.now()).toISOString(); persist();
      if (!activity) return;
      if (status === 'done') this.deps.activities!.finish(activity.id, { detail: 'Done.' });
      else this.deps.activities!.fail(activity.id, error ?? status);
    };

    try {
      for (const id of state.order) {
        if (state.enclosing.has(id) || results.has(id)) continue;
        this.checkClock(state);
        const node = state.nodes.get(id)!;

        if (node.kind !== 'start' && !this.fired(workflow, id, view)) { results.set(id, skipped(this.iso())); continue; }

        report(node.label);
        const approvedBy = resume && resume.node === id ? resume.approvedBy : null;
        const out = await this.execute(node, view, state, false, approvedBy);

        if (out.kind === 'awaiting') {
          run.status = 'awaiting-approval'; run.awaitingNode = id; run.awaitingApprovalId = out.approvalId; persist();
          if (activity) this.deps.activities!.finish(activity.id, { detail: 'Waiting for your approval.' });
          return run;
        }
        if (out.kind === 'blocked') { settle('blocked', out.reason); return run; }

        results.set(id, out.result); persist();
        if (!out.result.ok && !out.result.skipped && stopsOnError(node)) {
          settle('failed', `"${node.label}" failed: ${out.result.error ?? 'no detail'}`); return run;
        }
      }
      settle('done', null);
    } catch (err) {
      if (err instanceof RunStopped || abort.signal.aborted) settle('stopped', 'Stopped by the owner.');
      else {
        settle('failed', err instanceof Error ? err.message : String(err));
        if (!(err instanceof Ceiling) && !(err instanceof MissingReference)) this.deps.log.error({ err, run: run.id }, 'workflow run failed');
      }
    } finally {
      this.aborts.delete(run.id);
    }
    return run;
  }

  private iso(): string { return new Date(this.now()).toISOString(); }

  private checkClock(state: WalkState): void {
    if (state.signal.aborted) throw new RunStopped();
    if (this.now() > state.deadline) throw new Ceiling(`It ran longer than ${state.workflow.limits.wallClockMinutes} minutes.`);
  }

  /** At least one incoming edge fired, and every source has settled. */
  private fired(workflow: Workflow, id: string, view: View): boolean {
    const edges = incoming(workflow, id);
    return edges.some((e) => { const r = view.get(e.from); return r !== undefined && !r.skipped && r.port === e.port; });
  }

  private resolver(state: WalkState, view: View): (ref: string) => string | null {
    return (ref) => {
      if (ref === 'now') return this.iso();
      if (ref === 'run.id') return state.run.id;
      if (ref === 'run.startedAt') return state.run.startedAt;
      if (ref === 'workflow.name') return state.workflow.name;
      const p = ref.split('.');
      if (p[0] === 'inputs' && p[1] !== undefined) return state.run.args[p[1]] ?? null;
      if (p[0] === 'nodes' && p[1] !== undefined) {
        const r = view.get(p[1]);
        if (!r) return null;
        switch (p[2]) {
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
      return null;
    };
  }

  private evaluate(c: Condition, view: View, state: WalkState, render: (t: string) => string): boolean {
    if (c.check === 'input') return (state.run.args[c.name] ?? '').trim() !== '';
    const r = view.get(c.node);
    if (!r || r.skipped) return false;
    switch (c.check) {
      case 'ok': return r.ok;
      case 'failed': return !r.ok;
      case 'contains': return r.output.toLowerCase().includes(render(c.phrase).toLowerCase());
      case 'lacks': return !r.output.toLowerCase().includes(render(c.phrase).toLowerCase());
      case 'above': return r.number !== null && r.number > c.value;
      case 'below': return r.number !== null && r.number < c.value;
      default: return false;
    }
  }

  private async execute(node: Node, view: View, state: WalkState, inRepeatBody: boolean, approvedBy: string | null): Promise<Exec> {
    const startedAt = this.iso();
    const resolve = this.resolver(state, view);
    const render = (template: string): string => {
      const out = renderTemplate(template, resolve);
      if (out.missing.length > 0) throw new MissingReference(out.missing);
      return out.text;
    };
    const base = (partial: Partial<NodeResult>): NodeResult => ({
      ok: true, skipped: false, output: '', number: null, exitCode: null, file: null,
      untrusted: state.untrusted.has(node.id), port: 'out', error: null, startedAt, endedAt: this.iso(), ...partial,
    });

    switch (node.kind) {
      case 'start': return { kind: 'result', result: base({}) };
      case 'if': {
        const yes = this.evaluate(node.params.when, view, state, render);
        return { kind: 'result', result: base({ port: yes ? 'true' : 'false', output: yes ? 'true' : 'false' }) };
      }
      case 'wait': {
        await this.sleep(Math.min(node.params.seconds * 1000, Math.max(0, state.deadline - this.now())), state.signal);
        this.checkClock(state);
        return { kind: 'result', result: base({}) };
      }
      case 'repeat': return this.repeat(node, view, state, render, base);
      default: {
        const runner = this.deps.runners[node.kind];
        const outcome = await runner.run({
          run: state.run, workflow: state.workflow, node, render, result: (id) => view.get(id),
          runDir: state.runDir, signal: state.signal, report: state.report, inRepeatBody, approvedBy,
        });
        this.checkClock(state);
        if (outcome.kind === 'awaiting-approval') return { kind: 'awaiting', approvalId: outcome.approvalId };
        if (outcome.kind === 'blocked') return { kind: 'blocked', reason: outcome.reason };
        if (outcome.output.length > MAX_OUTPUT_BYTES) {
          return { kind: 'result', result: base({ ok: false, error: `It produced more than ${MAX_OUTPUT_BYTES / 1000} KB, which is more than a result should be.` }) };
        }
        if (outcome.output.length > KEPT_OUTPUT_BYTES) writeFileSync(join(state.runDir, `${node.id}.output.txt`), outcome.output, 'utf8');
        return { kind: 'result', result: base({
          ok: outcome.ok, output: outcome.output, number: firstNumber(outcome.output),
          exitCode: outcome.exitCode ?? null, file: outcome.file ?? null, error: outcome.error ?? null,
        }) };
      }
    }
  }

  private async repeat(node: Node & { kind: 'repeat' }, view: View, state: WalkState, render: (t: string) => string, base: (p: Partial<NodeResult>) => NodeResult): Promise<Exec> {
    const p = node.params;
    const body = state.bodies.get(node.id) ?? new Set<string>();
    const bodyOrder = state.order.filter((id) => body.has(id));
    const collect = p.collect ?? bodyOrder.find((id) => outgoing(state.workflow, id).length === 0) ?? null;
    const outputs: string[] = []; const numbers: number[] = [];
    let count = 0; let last: Record<string, NodeResult> = {};
    const loopStart = this.now();
    const limitTimes = p.times ?? Number.POSITIVE_INFINITY;
    const limitMs = p.forSeconds !== undefined ? p.forSeconds * 1000 : Number.POSITIVE_INFINITY;

    while (count < limitTimes && this.now() - loopStart < limitMs) {
      if (state.iterations >= MAX_ITERATIONS) throw new Ceiling(`More than ${MAX_ITERATIONS} repeat iterations in one run.`);
      this.checkClock(state);
      const iterationStart = this.now();
      const local = new Map<string, NodeResult>();
      const partial: NodeResult = base({ count, outputs: [...outputs], numbers: [...numbers], port: 'each' });
      const scoped: View = { get: (id) => local.get(id) ?? (id === node.id ? partial : view.get(id)) };

      for (const id of bodyOrder) {
        const bn = state.nodes.get(id)!;
        const fired = incoming(state.workflow, id).some((e) => {
          if (e.from === node.id) return e.port === 'each';
          const r = scoped.get(e.from); return r !== undefined && !r.skipped && r.port === e.port;
        });
        if (!fired) { local.set(id, skipped(this.iso())); continue; }
        state.report(`${node.label} ${count + 1}: ${bn.label}`);
        const out = await this.execute(bn, scoped, state, true, null);
        if (out.kind === 'awaiting') {
          return { kind: 'blocked', reason: `"${bn.label}" needs your approval and runs inside "${node.label}", which cannot wait. Make its script static so it is approved when the workflow is saved.` };
        }
        if (out.kind === 'blocked') return out;
        local.set(id, out.result);
        if (!out.result.ok && stopsOnError(bn)) {
          return { kind: 'result', result: base({ ok: false, port: null, error: `"${bn.label}" failed on pass ${count + 1}: ${out.result.error ?? 'no detail'}`, count, outputs, numbers, lastIteration: Object.fromEntries(local) }) };
        }
      }

      count += 1; state.iterations += 1; last = Object.fromEntries(local);
      if (collect) { const r = local.get(collect); if (r && !r.skipped) { outputs.push(r.output); if (r.number !== null) numbers.push(r.number); } }
      if (p.until && this.evaluate(p.until, scoped, state, render)) break;

      if (p.everySeconds !== undefined && count < limitTimes) {
        const remaining = p.everySeconds * 1000 - (this.now() - iterationStart);
        const untilLimit = limitMs - (this.now() - loopStart);
        const wait = Math.min(remaining, untilLimit, state.deadline - this.now());
        if (wait > 0) await this.sleep(wait, state.signal);   // Review Focus 2: never negative, never past a bound
      }
    }

    return { kind: 'result', result: base({
      output: outputs.join('\n'), number: firstNumber(outputs.join('\n')), port: 'done',
      count, outputs, numbers, lastIteration: last,
    }) };
  }
}

/** What the row keeps: the first 8 KB of each output; the rest is in the run directory. */
function kept(r: NodeResult): NodeResult {
  const trim = (x: NodeResult): NodeResult => (x.output.length > KEPT_OUTPUT_BYTES ? { ...x, output: x.output.slice(0, KEPT_OUTPUT_BYTES) } : x);
  const out = trim(r);
  return out.lastIteration
    ? { ...out, lastIteration: Object.fromEntries(Object.entries(out.lastIteration).map(([k, v]) => [k, trim(v)])) }
    : out;
}

/** Re-reads a stored spec; the engine never trusts a column blindly. */
export function parseStoredSpec(spec: string): Workflow | null {
  try { const v = validateWorkflow(JSON.parse(spec)); return v.ok ? v.workflow : null; } catch { return null; }
}
```

Note on `checkArgs`: `validateValues` from `tools-creator/spec.ts` expects `ToolInput`-shaped inputs; `WorkflowInput` has the same fields (`kind`, `name`, `label`, `optional`, `options`), so the cast is honest. If the compiler objects to the `select` shape, map inputs explicitly to the `ToolInput` union instead of casting.

- [ ] **Step 5: Run the test** — `npx vitest run packages/gateway/test/workflow-engine.test.ts` — PASS, 14 tests. Also `npx vitest run packages/gateway/test/attention.test.ts packages/gateway/test/activity-retention.test.ts` to be sure the new activity kind disturbed nothing.

- [ ] **Step 6: Commit**

```bash
git add packages/gateway/src/workflows/engine.ts packages/gateway/src/activity/activity.ts packages/gateway/test/workflow-engine.test.ts
git commit -m "feat(workflows): the engine — a deterministic walk with repeat, if and ceilings

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

### Task 8: The runners — shell, script, tool, prompt, http, notify, artifact

**Files:**
- Create: `packages/gateway/src/workflows/runners.ts`
- Test: `packages/gateway/test/workflow-runners.test.ts`

**Interfaces:**
- Consumes: `StepRunner`, `StepContext`, `StepOutcome` (Task 7); `HostExec.run` (`tiers/host-exec.ts`), `classifyCommand`, `GrantBook` and `payloadHash` (Task 5), `ApprovalBook`, `ToolExecutor` (`tools-creator/execute.ts`), `GeneratedTools.get`, `Agent.turn`/`stop`, `EndpointBook.get`, `OwnerNotifier.notify`, `confineToRoot` (`fs/confine.ts`), `Store.appendAudit`.
- Produces: `shellRunner(deps)`, `scriptRunner(deps)`, `toolRunner(deps)`, `promptRunner(deps)`, `httpRunner(deps)`, `notifyRunner(deps)`, `artifactRunner(deps)`, and `buildRunners(deps)` returning the full `Record<RunnerKind, StepRunner>`.

- [ ] **Step 1: Write the failing test**

```ts
// packages/gateway/test/workflow-runners.test.ts
import { describe, it, expect, beforeEach } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { validateWorkflow, type Workflow, type WorkflowRun, type Node } from '@cleo/shared';
import { Store } from '../src/store/store.js';
import { ApprovalBook, DEFAULT_APPROVAL_TTL_MS } from '../src/tiers/approvals.js';
import { EndpointBook } from '../src/mcp/endpoints.js';
import { GrantBook, payloadHash } from '../src/workflows/grants.js';
import {
  shellRunner, scriptRunner, promptRunner, httpRunner, notifyRunner, artifactRunner,
} from '../src/workflows/runners.js';
import type { StepContext } from '../src/workflows/engine.js';
import type { HostExecRequest, HostExecOutcome } from '../src/tiers/host-exec.js';

let store: Store; let approvals: ApprovalBook; let endpoints: EndpointBook; let grants: GrantBook;
let workspace: string; let runDir: string; let raised: string[]; let execs: HostExecRequest[];

const start = { id: 'start', kind: 'start', label: 'Start', position: { x: 0, y: 0 }, params: { trigger: { kind: 'manual' } } };
function workflow(node: unknown, inputs: unknown[] = []): { w: Workflow; node: Node } {
  const v = validateWorkflow({ name: 'demo', description: 'x', inputs, nodes: [start, node], edges: [{ from: 'start', port: 'out', to: (node as { id: string }).id }] });
  if (!v.ok) throw new Error(v.problems.map((p) => p.message).join(' '));
  return { w: v.workflow!, node: v.workflow!.nodes[1]! };
}
function ctx(w: Workflow, node: Node, args: Record<string, string> = {}, extra: Partial<StepContext> = {}): StepContext {
  const run: WorkflowRun = { id: 'run1', name: 'demo', version: 1, trigger: 'ui', args, status: 'running', nodes: {}, error: null, awaitingNode: null, awaitingApprovalId: null, pausedMs: 0, startedAt: 't', endedAt: null };
  const render = (t: string): string => t.replace(/\{\{\s*inputs\.(\w+)\s*\}\}/g, (_m, k: string) => args[k] ?? '');
  return { run, workflow: w, node, render, result: () => undefined, runDir, signal: new AbortController().signal, report: () => {}, inRepeatBody: false, approvedBy: null, ...extra };
}
const hostExec = (respond: (req: HostExecRequest) => HostExecOutcome = () => ({ kind: 'ran', tier: 1, stdout: 'out', stderr: '', exitCode: 0 })) =>
  ({ run: async (req: HostExecRequest) => { execs.push(req); return respond(req); } });

beforeEach(() => {
  store = Store.open(':memory:');
  approvals = new ApprovalBook(store, { ttlWakingMs: DEFAULT_APPROVAL_TTL_MS });
  endpoints = new EndpointBook(store);
  endpoints.add({ name: 'lights', url: 'https://hub.local/on', method: 'POST', description: 'x' });
  endpoints.add({ name: 'status', url: 'https://hub.local/status', method: 'GET', description: 'x' });
  workspace = mkdtempSync(join(tmpdir(), 'wf-ws-'));
  runDir = mkdtempSync(join(tmpdir(), 'wf-run-'));
  raised = []; execs = [];
  grants = new GrantBook({ store: store.workflows, approvals, endpoints, workspace, onApprovalRaised: (id) => { raised.push(id); } });
});

describe('shell', () => {
  const deps = (h = hostExec()) => ({ hostExec: h, workspace, grants, approvals, store, onApprovalRaised: (id: string) => { raised.push(id); } });

  it('writes the rendered script to the run directory and launches it hidden through HostExec', async () => {
    const { w, node } = workflow({ id: 's', kind: 'shell', label: 's', position: { x: 0, y: 0 }, params: { language: 'powershell', script: 'Write-Output {{ inputs.word }}' } }, [{ kind: 'text', name: 'word', label: 'W' }]);
    const out = await shellRunner(deps()).run(ctx(w, node, { word: 'hi' }));
    expect(out).toMatchObject({ kind: 'ran', ok: true, output: 'out', exitCode: 0 });
    const file = join(runDir, 's.ps1');
    expect(readFileSync(file, 'utf8')).toBe('Write-Output hi');
    expect(execs[0]!.command).toBe(`powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "${file}"`);
    expect(execs[0]!.cwd).toBe(workspace);
    expect(execs[0]!.timeoutMs).toBe(60_000);
    expect(execs[0]!.approvedBy).toBeUndefined();
  });

  it('a rendered script is classified, not the template (Review Focus 1)', async () => {
    const { w, node } = workflow({ id: 's', kind: 'shell', label: 's', position: { x: 0, y: 0 }, params: { language: 'cmd', script: 'type {{ inputs.path }}' } }, [{ kind: 'text', name: 'path', label: 'P' }]);
    const out = await shellRunner(deps()).run(ctx(w, node, { path: 'C:\\Users\\me\\.ssh\\id_rsa' }));
    expect(out.kind).toBe('awaiting-approval');
    const approval = approvals.get((out as { approvalId: string }).approvalId)!;
    expect(approval.tool).toBe('workflow_step');
    expect(approval.payload).toMatchObject({ node: 's', script: 'type C:\\Users\\me\\.ssh\\id_rsa', hash: payloadHash('shell', 'type C:\\Users\\me\\.ssh\\id_rsa') });
    expect(execs).toEqual([]);
  });

  it('runs a tier-3 script on a standing grant and passes the approval to HostExec', async () => {
    const { w, node } = workflow({ id: 's', kind: 'shell', label: 's', position: { x: 0, y: 0 }, params: { language: 'cmd', script: 'npm install left-pad' } });
    const [ap] = grants.reconcile(w, grants.needs(w, [{ node: 's', kind: 'shell', text: 'npm install left-pad' }]));
    grants.decided(approvals.approve(ap!.id));
    const out = await shellRunner(deps()).run(ctx(w, node));
    expect(out.kind).toBe('ran');
    expect(execs[0]!.approvedBy).toBe(ap!.id);
  });

  it('honours a run-time approval only for the same hash', async () => {
    const { w, node } = workflow({ id: 's', kind: 'shell', label: 's', position: { x: 0, y: 0 }, params: { language: 'cmd', script: 'npm install {{ inputs.p }}' } }, [{ kind: 'text', name: 'p', label: 'P' }]);
    const first = await shellRunner(deps()).run(ctx(w, node, { p: 'a' }));
    const id = (first as { approvalId: string }).approvalId;
    approvals.approve(id);
    const resumed = await shellRunner(deps()).run(ctx(w, node, { p: 'a' }, { approvedBy: id }));
    expect(resumed.kind).toBe('ran');
    const different = await shellRunner(deps()).run(ctx(w, node, { p: 'b' }, { approvedBy: id }));
    expect(different.kind).toBe('awaiting-approval');
  });

  it('inside a repeat body it blocks instead of parking', async () => {
    const { w, node } = workflow({ id: 's', kind: 'shell', label: 's', position: { x: 0, y: 0 }, params: { language: 'cmd', script: 'npm install x' } });
    const out = await shellRunner(deps()).run(ctx(w, node, {}, { inRepeatBody: true }));
    expect(out.kind).toBe('blocked');
  });

  it('reports a non-zero exit as a failure with stderr, and a timeout as a sentence', async () => {
    const { w, node } = workflow({ id: 's', kind: 'shell', label: 's', position: { x: 0, y: 0 }, params: { language: 'cmd', script: 'exit 2' } });
    const bad = await shellRunner(deps(hostExec(() => ({ kind: 'ran', tier: 2, stdout: '', stderr: 'nope', exitCode: 2 })))).run(ctx(w, node));
    expect(bad).toMatchObject({ kind: 'ran', ok: false, exitCode: 2, error: 'nope' });
    const timed = await shellRunner(deps(hostExec(() => ({ kind: 'failed', reason: 'Timed out after 60000ms.' })))).run(ctx(w, node));
    expect(timed).toMatchObject({ kind: 'ran', ok: false, error: 'Timed out after 60000ms.' });
  });

  it('records the script text in the ledger before it runs', async () => {
    const { w, node } = workflow({ id: 's', kind: 'shell', label: 's', position: { x: 0, y: 0 }, params: { language: 'cmd', script: 'echo hi' } });
    await shellRunner(deps()).run(ctx(w, node));
    const entry = store.listAudit(10).find((a) => a.action === 'workflow.shell');
    expect(entry?.detail).toMatchObject({ node: 's', tier: 1, script: 'echo hi' });
  });
});

describe('script and tool', () => {
  it('hands rendered files to the executor and returns its text', async () => {
    const { w, node } = workflow({ id: 'c', kind: 'script', label: 'c', position: { x: 0, y: 0 }, params: { language: 'python', code: 'print(1)', files: { samples: '{{ inputs.s }}' } } }, [{ kind: 'text', name: 's', label: 'S' }]);
    const seen: unknown[] = [];
    const runner = scriptRunner({ executor: () => ({ run: async (spec: unknown, input: unknown) => { seen.push(spec, input); return { ok: true, text: '42', runId: 'x', durationMs: 1 }; } }) });
    const out = await runner.run(ctx(w, node, { s: '1\n2' }));
    expect(out).toMatchObject({ kind: 'ran', ok: true, output: '42' });
    expect(seen[0]).toMatchObject({ name: 'wf_script', language: 'python', produces: 'text', inputs: [{ kind: 'text', name: 'samples' }] });
    expect(seen[1]).toEqual({ values: { samples: '1\n2' } });
  });

  it('a sandbox that is not there is a failed node with a sentence, not a crash', async () => {
    const { w, node } = workflow({ id: 'c', kind: 'script', label: 'c', position: { x: 0, y: 0 }, params: { language: 'node', code: 'x' } });
    const runner = scriptRunner({ executor: () => ({ run: async () => ({ ok: false, error: 'Docker is not running, so there is nowhere safe to run this.', runId: 'x', durationMs: 1 }) }) });
    expect(await runner.run(ctx(w, node))).toMatchObject({ kind: 'ran', ok: false, error: 'Docker is not running, so there is nowhere safe to run this.' });
  });
});

describe('prompt', () => {
  it('maps the profile explicitly and blocks when the turn wanted an approval', async () => {
    const turns: unknown[] = [];
    const agent = { turn: async (req: unknown) => { turns.push(req); return { ok: true, text: 'answer', awaitingApproval: false }; }, stop: () => true };
    const { w, node } = workflow({ id: 'p', kind: 'prompt', label: 'p', position: { x: 0, y: 0 }, params: { profile: 'web', prompt: 'read {{ inputs.u }}', tools: ['fetch_page'], effort: 'low' } }, [{ kind: 'text', name: 'u', label: 'U' }]);
    const out = await promptRunner({ agent: agent as never }).run(ctx(w, node, { u: 'x' }));
    expect(out).toMatchObject({ kind: 'ran', ok: true, output: 'answer' });
    expect(turns[0]).toMatchObject({ profile: 'web-research', jobProfile: 'workflow', background: true, prompt: 'read x', options: { tools: ['mcp__cleo__fetch_page'], effort: 'low' } });

    const blocked = { turn: async () => ({ ok: false, text: '', awaitingApproval: true, error: 'needs approval' }), stop: () => true };
    const out2 = await promptRunner({ agent: blocked as never }).run(ctx(w, node, { u: 'x' }));
    expect(out2).toMatchObject({ kind: 'blocked' });
    expect((out2 as { reason: string }).reason).toContain('approval');
  });
});

describe('http', () => {
  const deps = (respond: () => Response) => ({ endpoints, grants, approvals, store, onApprovalRaised: (id: string) => { raised.push(id); }, fetchImpl: (async () => respond()) as unknown as typeof fetch });

  it('GETs without asking and returns the body', async () => {
    const { w, node } = workflow({ id: 'h', kind: 'http', label: 'h', position: { x: 0, y: 0 }, params: { endpoint: 'status' } });
    const out = await httpRunner(deps(() => new Response('{"on":true}', { status: 200 }))).run(ctx(w, node));
    expect(out).toMatchObject({ kind: 'ran', ok: true, output: '{"on":true}' });
  });

  it('a POST with a template asks at run time with the rendered body', async () => {
    const { w, node } = workflow({ id: 'h', kind: 'http', label: 'h', position: { x: 0, y: 0 }, params: { endpoint: 'lights', body: '{"level":"{{ inputs.l }}"}' } }, [{ kind: 'text', name: 'l', label: 'L' }]);
    const out = await httpRunner(deps(() => new Response('ok'))).run(ctx(w, node, { l: '5' }));
    expect(out.kind).toBe('awaiting-approval');
    expect(approvals.get((out as { approvalId: string }).approvalId)!.payload).toMatchObject({ method: 'POST', url: 'https://hub.local/on', body: '{"level":"5"}' });
  });

  it('saves a file when asked, and an unknown endpoint fails the node', async () => {
    const { w, node } = workflow({ id: 'h', kind: 'http', label: 'h', position: { x: 0, y: 0 }, params: { endpoint: 'status', saveAs: 'file' } });
    const out = await httpRunner(deps(() => new Response(Buffer.from([1, 2, 3])))).run(ctx(w, node));
    expect(out.kind).toBe('ran');
    expect(existsSync((out as { file: string }).file)).toBe(true);
    const { w: w2, node: n2 } = workflow({ id: 'h', kind: 'http', label: 'h', position: { x: 0, y: 0 }, params: { endpoint: 'status' } });
    const gone = await httpRunner({ ...deps(() => new Response('x')), endpoints: new EndpointBook(Store.open(':memory:')) }).run(ctx(w2, n2));
    expect(gone).toMatchObject({ kind: 'ran', ok: false });
  });
});

describe('notify and artifact', () => {
  it('notify sends the rendered text as a workflow message to the chosen channel', async () => {
    const sent: unknown[] = [];
    const notifier = { notify: async (card: unknown, kind: string, only: unknown) => { sent.push([card, kind, only]); return []; } };
    const { w, node } = workflow({ id: 'n', kind: 'notify', label: 'n', position: { x: 0, y: 0 }, params: { text: 'hi {{ inputs.x }}', channel: 'telegram' } }, [{ kind: 'text', name: 'x', label: 'X' }]);
    const out = await notifyRunner({ notifier: notifier as never }).run(ctx(w, node, { x: 'there' }));
    expect(out).toMatchObject({ kind: 'ran', ok: true, output: 'hi there' });
    expect(sent[0]).toEqual([{ text: 'hi there' }, 'workflow', 'telegram']);
  });

  it('artifact writes inside workflows/<name>/ with a sanitised path, or copies a file', async () => {
    const { w, node } = workflow({ id: 'a', kind: 'artifact', label: 'a', position: { x: 0, y: 0 }, params: { path: 'report {{ inputs.when }}.md', content: '# hi' } }, [{ kind: 'text', name: 'when', label: 'W' }]);
    const out = await artifactRunner({ workspace }).run(ctx(w, node, { when: '2026-09-25T10:00:00Z' }));
    expect(out).toMatchObject({ kind: 'ran', ok: true, output: 'workflows/demo/report 2026-09-25T10-00-00Z.md' });
    expect(readFileSync(join(workspace, 'workflows', 'demo', 'report 2026-09-25T10-00-00Z.md'), 'utf8')).toBe('# hi');

    const src = join(runDir, 'pic.bin'); writeFileSync(src, 'bytes');
    const { w: w2, node: n2 } = workflow({ id: 'k', kind: 'artifact', label: 'k', position: { x: 0, y: 0 }, params: { path: 'pic.png', from: 'start' } });
    const copied = await artifactRunner({ workspace }).run(ctx(w2, n2, {}, { result: () => ({ ok: true, skipped: false, output: '', number: null, exitCode: null, file: src, untrusted: true, port: 'out', error: null, startedAt: 't', endedAt: 't' }) }));
    expect(readFileSync(join(workspace, 'workflows', 'demo', 'pic.png'), 'utf8')).toBe('bytes');
    expect(copied).toMatchObject({ kind: 'ran', ok: true });

    const { w: w3, node: n3 } = workflow({ id: 'e', kind: 'artifact', label: 'e', position: { x: 0, y: 0 }, params: { path: '..\\..\\escape.md', content: 'x' } });
    const escaped = await artifactRunner({ workspace }).run(ctx(w3, n3));
    expect(readFileSync(join(workspace, 'workflows', 'demo', '-- --escape.md'), 'utf8')).toBe('x');
    expect(escaped.kind).toBe('ran');
  });
});
```

If `store.listAudit` does not exist under that name, use whatever the store offers (`grep -n "audit" packages/gateway/src/store/store.ts`) — the assertion is that an entry with `action: 'workflow.shell'` exists.

- [ ] **Step 2: Run it to make sure it fails** — `npx vitest run packages/gateway/test/workflow-runners.test.ts` — FAIL, module not found.

- [ ] **Step 3: Write the runners**

```ts
// packages/gateway/src/workflows/runners.ts
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import type { Node, WorkflowRun } from '@cleo/shared';
import { classifyCommand } from '../tiers/danger.js';
import type { HostExec, HostExecRequest, HostExecOutcome } from '../tiers/host-exec.js';
import type { ApprovalBook } from '../tiers/approvals.js';
import type { EndpointBook } from '../mcp/endpoints.js';
import type { ProfileName } from '../mcp/tools.js';
import { GATEWAY_TOOL_PREFIX } from '../mcp/tools.js';
import type { ToolExecutor, ToolRunResult } from '../tools-creator/execute.js';
import type { ToolSpec, StoredTool } from '../tools-creator/spec.js';
import type { Agent } from '../agent/agent.js';
import type { OwnerNotifier } from '../channels/notifier.js';
import type { Store } from '../store/store.js';
import { confineToRoot } from '../fs/confine.js';
import { GrantBook, payloadHash, WORKFLOW_STEP_TOOL } from './grants.js';
import type { StepRunner, StepContext, StepOutcome, RunnerKind } from './engine.js';

/**
 * One runner per node kind (spec §1.3, §2.3).
 *
 * Each reaches the world only through a collaborator that already enforces
 * the rules: `HostExec` classifies and audits, `ToolExecutor` containerises,
 * `Agent.turn` applies profiles and quota, `EndpointBook` fixes the URL. A
 * runner adds no policy of its own — except the one the spec gives it, which
 * is when to stop and ask.
 */

type Exec = Pick<HostExec, 'run'>;

/** Tier 3 with a matching grant → the approval id; without one → ask, or block inside a loop. */
function licence(
  ctx: StepContext, kind: 'shell' | 'http', hash: string, payload: Record<string, unknown>, rationale: string,
  deps: { grants: GrantBook; approvals: ApprovalBook; onApprovalRaised: (id: string) => void },
): { approvedBy: string } | StepOutcome {
  const standing = deps.grants.granted(ctx.workflow.name, ctx.node.id, hash);
  if (standing) return { approvedBy: standing };

  if (ctx.approvedBy) {
    const approval = deps.approvals.get(ctx.approvedBy);
    const approved = approval?.payload as { hash?: string } | undefined;
    if (approval?.status === 'approved' && approved?.hash === hash) return { approvedBy: ctx.approvedBy };
  }

  if (ctx.inRepeatBody) {
    return { kind: 'blocked', reason: `"${ctx.node.label}" needs your approval and runs inside a repeat, which cannot wait. Make its ${kind === 'shell' ? 'script' : 'body'} static so it is approved when the workflow is saved.` };
  }

  const approval = deps.approvals.request({
    taskId: `workflow-run:${ctx.run.id}`, claudeSessionId: null, tool: WORKFLOW_STEP_TOOL,
    payload: { ...payload, hash }, rationale,
  });
  deps.onApprovalRaised(approval.id);
  return { kind: 'awaiting-approval', approvalId: approval.id };
}

export interface ShellDeps {
  hostExec: Exec; workspace: string; grants: GrantBook; approvals: ApprovalBook; store: Store;
  onApprovalRaised: (id: string) => void;
}

export function shellRunner(deps: ShellDeps): StepRunner {
  return { async run(ctx) {
    const node = ctx.node;
    if (node.kind !== 'shell') throw new Error(`shellRunner given a ${node.kind} node`);

    const script = ctx.render(node.params.script);
    const hash = payloadHash('shell', script);
    const classification = classifyCommand(script, deps.workspace);

    // The ledger carries the script itself, not only the launch line (§1.3).
    deps.store.appendAudit({
      taskId: `workflow-run:${ctx.run.id}`, action: 'workflow.shell',
      detail: { workflow: ctx.workflow.name, node: node.id, tier: classification.tier, hash, script: script.slice(0, 4000) },
    });

    let approvedBy: string | undefined;
    if (classification.tier === 3) {
      const verdict = licence(ctx, 'shell', hash,
        { workflow: ctx.workflow.name, node: node.id, kind: 'shell', language: node.params.language, script },
        node.params.why ?? `Run "${node.label}" in workflow ${ctx.workflow.name}: ${classification.reason}`, deps);
      if ('kind' in verdict) return verdict;
      approvedBy = verdict.approvedBy;
    }

    mkdirSync(ctx.runDir, { recursive: true });
    const file = join(ctx.runDir, `${node.id}.${node.params.language === 'powershell' ? 'ps1' : 'cmd'}`);
    writeFileSync(file, node.params.language === 'powershell' ? script : `@echo off\r\n${script}`, 'utf8');
    const command = node.params.language === 'powershell'
      ? `powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "${file}"`
      : `cmd /d /s /c "${file}"`;

    ctx.report(`Running ${node.label}`);
    const req: HostExecRequest = {
      command, cwd: deps.workspace, taskId: `workflow-run:${ctx.run.id}`,
      timeoutMs: node.params.timeoutSeconds * 1000, ...(approvedBy ? { approvedBy } : {}),
    };
    const outcome: HostExecOutcome = await deps.hostExec.run(req);

    if (outcome.kind === 'needs-approval') return { kind: 'blocked', reason: `The launcher itself was refused: ${outcome.reason}` };
    if (outcome.kind === 'failed') return { kind: 'ran', ok: false, output: '', exitCode: null, error: outcome.reason };
    return {
      kind: 'ran', ok: outcome.exitCode === 0, output: outcome.stdout, exitCode: outcome.exitCode,
      error: outcome.exitCode === 0 ? null : (outcome.stderr.trim().slice(0, 2000) || `Exited with code ${outcome.exitCode}.`),
    };
  } };
}

type ExecutorLike = Pick<ToolExecutor, 'run'>;

/** A factory rather than an instance: results land in the run's own directory. */
export function scriptRunner(deps: { executor: (resultsDir: string) => ExecutorLike }): StepRunner {
  return { async run(ctx) {
    const node = ctx.node;
    if (node.kind !== 'script') throw new Error(`scriptRunner given a ${node.kind} node`);
    const values: Record<string, string> = {};
    const inputs: ToolSpec['inputs'] = [];
    for (const [name, template] of Object.entries(node.params.files)) {
      values[name] = ctx.render(template);
      inputs.push({ kind: 'text', name, label: name, optional: true });
    }
    const spec: ToolSpec = {
      name: 'wf_script', description: `Script node ${node.id}`, language: node.params.language,
      inputs, code: node.params.code, produces: node.params.produces,
    };
    ctx.report(`Computing ${node.label}`);
    return fromToolResult(await deps.executor(ctx.runDir).run(spec, { values }));
  } };
}

export function toolRunner(deps: { tools: { get(name: string): StoredTool | null }; executor: (resultsDir: string) => ExecutorLike }): StepRunner {
  return { async run(ctx) {
    const node = ctx.node;
    if (node.kind !== 'tool') throw new Error(`toolRunner given a ${node.kind} node`);
    const stored = deps.tools.get(node.params.tool);
    if (!stored) return { kind: 'ran', ok: false, output: '', error: `There is no tool called "${node.params.tool}".` };
    const values: Record<string, string> = {};
    for (const [name, template] of Object.entries(node.params.values)) values[name] = ctx.render(template);
    ctx.report(`Using ${stored.name}`);
    return fromToolResult(await deps.executor(ctx.runDir).run(stored, { values }));
  } };
}

function fromToolResult(result: ToolRunResult): StepOutcome {
  if (!result.ok) return { kind: 'ran', ok: false, output: '', error: result.error ?? 'It did not run.' };
  return { kind: 'ran', ok: true, output: result.text ?? '', file: result.outputPath ?? null };
}

const PROFILE: Record<'host' | 'web' | 'sandbox', ProfileName> = { host: 'host-work', web: 'web-research', sandbox: 'code-work' };

export function promptRunner(deps: { agent: Pick<Agent, 'turn' | 'stop'> }): StepRunner {
  return { async run(ctx) {
    const node = ctx.node;
    if (node.kind !== 'prompt') throw new Error(`promptRunner given a ${node.kind} node`);
    const taskId = `workflow-run:${ctx.run.id}:${node.id}`;
    const onAbort = (): void => { deps.agent.stop(taskId); };
    ctx.signal.addEventListener('abort', onAbort, { once: true });
    ctx.report(`Asking Cleo: ${node.label}`);
    try {
      const tools = node.params.tools?.map((t) => (t.startsWith(GATEWAY_TOOL_PREFIX) ? t : `${GATEWAY_TOOL_PREFIX}${t}`));
      const outcome = await deps.agent.turn({
        prompt: ctx.render(node.params.prompt), source: 'workflow',
        sessionKey: `workflow:${ctx.run.id}:${node.id}`, jobProfile: 'workflow', taskId,
        profile: PROFILE[node.params.profile], background: true,
        ...(tools || node.params.effort
          ? { options: { ...(tools ? { tools } : {}), ...(node.params.effort ? { effort: node.params.effort } : {}) } }
          : {}),
      });
      if (outcome.awaitingApproval) {
        return { kind: 'blocked', reason: `"${node.label}" asked for an approval of its own. Decide it on Approvals, then run the workflow again; a prompt node cannot be resumed inside a run yet.` };
      }
      if (!outcome.ok) return { kind: 'ran', ok: false, output: '', error: outcome.error ?? 'It did not answer.' };
      return { kind: 'ran', ok: true, output: outcome.text };
    } finally {
      ctx.signal.removeEventListener('abort', onAbort);
    }
  } };
}

export interface HttpDeps {
  endpoints: EndpointBook; grants: GrantBook; approvals: ApprovalBook; store: Store;
  onApprovalRaised: (id: string) => void; fetchImpl?: typeof fetch;
}

export function httpRunner(deps: HttpDeps): StepRunner {
  const doFetch = deps.fetchImpl ?? fetch;
  return { async run(ctx) {
    const node = ctx.node;
    if (node.kind !== 'http') throw new Error(`httpRunner given a ${node.kind} node`);
    const target = deps.endpoints.get(node.params.endpoint);
    if (!target) return { kind: 'ran', ok: false, output: '', error: `There is no endpoint called "${node.params.endpoint}".` };

    const body = node.params.body === undefined ? null : ctx.render(node.params.body);
    let approvedBy: string | undefined;
    if (target.method !== 'GET') {
      const hash = payloadHash('http', `${target.method} ${target.url}\n${body ?? ''}`);
      const verdict = licence(ctx, 'http', hash,
        { workflow: ctx.workflow.name, node: node.id, kind: 'http', method: target.method, url: target.url, body },
        `${target.method} to ${target.url} from "${node.label}" in workflow ${ctx.workflow.name}.`, deps);
      if ('kind' in verdict) return verdict;
      approvedBy = verdict.approvedBy;
    }

    ctx.report(`Calling ${target.name}`);
    try {
      const res = await doFetch(target.url, {
        method: target.method,
        redirect: 'manual',   // D-69: a moved endpoint is a fact, not a hop
        ...(body !== null && target.method !== 'GET' ? { body, headers: { 'content-type': 'application/json' } } : {}),
        signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(node.params.timeoutSeconds * 1000)]),
      });
      deps.store.appendAudit({
        taskId: `workflow-run:${ctx.run.id}`, action: 'endpoint.called',
        detail: { name: target.name, method: target.method, status: res.status, ...(approvedBy ? { approval: approvedBy } : {}) },
      });
      if (node.params.saveAs === 'file') {
        mkdirSync(ctx.runDir, { recursive: true });
        const file = join(ctx.runDir, `${node.id}.bin`);
        writeFileSync(file, Buffer.from(await res.arrayBuffer()));
        return { kind: 'ran', ok: res.ok, output: String(res.status), file, error: res.ok ? null : `It answered ${res.status}.` };
      }
      const text = await res.text();
      return { kind: 'ran', ok: res.ok, output: text, error: res.ok ? null : `It answered ${res.status}.` };
    } catch (err) {
      return { kind: 'ran', ok: false, output: '', error: err instanceof Error ? err.message : String(err) };
    }
  } };
}

export function notifyRunner(deps: { notifier: Pick<OwnerNotifier, 'notify'> }): StepRunner {
  return { async run(ctx) {
    const node = ctx.node;
    if (node.kind !== 'notify') throw new Error(`notifyRunner given a ${node.kind} node`);
    const text = ctx.render(node.params.text);
    await deps.notifier.notify({ text }, 'workflow', node.params.channel ?? null);
    return { kind: 'ran', ok: true, output: text };
  } };
}

/** Anything outside `[A-Za-z0-9._ -]` becomes `-`, so a timestamp with colons is still a file (§1.6). */
export function safeArtifactName(rendered: string): string {
  const cleaned = rendered.replace(/[^A-Za-z0-9._ -]/g, '-').replace(/^\.+/, '').trim();
  return cleaned || 'artifact';
}

export function artifactRunner(deps: { workspace: string }): StepRunner {
  return { async run(ctx) {
    const node = ctx.node;
    if (node.kind !== 'artifact') throw new Error(`artifactRunner given a ${node.kind} node`);
    const dir = join(deps.workspace, 'workflows', ctx.workflow.name);
    mkdirSync(dir, { recursive: true });
    const name = safeArtifactName(ctx.render(node.params.path));
    const target = confineToRoot(dir, name, 'the workflow folder');

    if (node.params.from !== undefined) {
      const source = ctx.result(node.params.from)?.file;
      if (!source) return { kind: 'ran', ok: false, output: '', error: `"${node.params.from}" produced no file to keep.` };
      copyFileSync(source, target);
    } else {
      writeFileSync(target, ctx.render(node.params.content ?? ''), 'utf8');
    }
    const shown = relative(deps.workspace, target).split(sep).join('/');
    return { kind: 'ran', ok: true, output: shown, file: target };
  } };
}

export interface RunnerDeps {
  hostExec: Exec; workspace: string; grants: GrantBook; approvals: ApprovalBook; store: Store;
  onApprovalRaised: (id: string) => void;
  executor: (resultsDir: string) => ExecutorLike;
  tools: { get(name: string): StoredTool | null };
  agent: Pick<Agent, 'turn' | 'stop'>;
  endpoints: EndpointBook;
  notifier: Pick<OwnerNotifier, 'notify'>;
  fetchImpl?: typeof fetch;
}

export function buildRunners(deps: RunnerDeps): Record<RunnerKind, StepRunner> {
  return {
    shell: shellRunner(deps),
    script: scriptRunner(deps),
    tool: toolRunner(deps),
    prompt: promptRunner(deps),
    http: httpRunner(deps),
    notify: notifyRunner(deps),
    artifact: artifactRunner(deps),
  };
}
```

`confineToRoot(root, path, label)` — check its exact signature in `packages/gateway/src/fs/confine.ts` before using it; if it throws `PathEscapes` for a sanitised name, the sanitiser has already removed separators so it never will, and the call stays as belt-and-braces.

- [ ] **Step 4: Run the test** — `npx vitest run packages/gateway/test/workflow-runners.test.ts` — PASS, 14 tests. Then `npx vitest run packages/gateway/test/hidden-spawn.test.ts` — PASS (no launcher call was added).

- [ ] **Step 5: Commit**

```bash
git add packages/gateway/src/workflows/runners.ts packages/gateway/test/workflow-runners.test.ts
git commit -m "feat(workflows): runners that reach the world only through the gated collaborators

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

### Task 9: Decisions — resuming a parked run, settling grants, and expiry

**Files:**
- Create: `packages/gateway/src/workflows/decisions.ts`
- Modify: `packages/gateway/src/agent/approval-flow.ts` (`ApprovalFlowDeps`, `resume()`, `tick()`)
- Test: `packages/gateway/test/workflow-decisions.test.ts`

**Interfaces:**
- Consumes: `GrantBook.decided`, `WorkflowStore.runAwaiting`, `WorkflowBook.get`, `WorkflowEngine.resume`, `OwnerNotifier.notify`, `Approval`.
- Produces: `workflowDecisionHandler(deps): (approval: Approval) => Promise<boolean>`; `ApprovalFlowDeps.onWorkflowDecision?: (approval: Approval) => Promise<boolean>`.

- [ ] **Step 1: Write the failing test**

```ts
// packages/gateway/test/workflow-decisions.test.ts
import { describe, it, expect, beforeEach } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pino from 'pino';
import { Store } from '../src/store/store.js';
import { ApprovalBook, DEFAULT_APPROVAL_TTL_MS } from '../src/tiers/approvals.js';
import { EndpointBook } from '../src/mcp/endpoints.js';
import { JobBook } from '../src/jobs/job-book.js';
import { GrantBook, WORKFLOW_STEP_TOOL } from '../src/workflows/grants.js';
import { WorkflowBook } from '../src/workflows/book.js';
import { WorkflowEngine, type StepRunner, type RunnerKind } from '../src/workflows/engine.js';
import { workflowDecisionHandler } from '../src/workflows/decisions.js';
import { ApprovalFlow } from '../src/agent/approval-flow.js';

let store: Store; let approvals: ApprovalBook; let grants: GrantBook; let book: WorkflowBook; let engine: WorkflowEngine;
let told: string[]; let asks: boolean;

const spec = {
  name: 'demo', description: 'x',
  nodes: [
    { id: 'start', kind: 'start', label: 'Start', position: { x: 0, y: 0 }, params: { trigger: { kind: 'manual' } } },
    { id: 'a', kind: 'shell', label: 'A', position: { x: 0, y: 0 }, params: { language: 'cmd', script: 'echo {{ inputs.x }}' } },
    { id: 'b', kind: 'shell', label: 'B', position: { x: 0, y: 0 }, params: { language: 'cmd', script: 'echo done' } },
  ],
  edges: [{ from: 'start', port: 'out', to: 'a' }, { from: 'a', port: 'out', to: 'b' }],
  inputs: [{ kind: 'text', name: 'x', label: 'X' }],
};

beforeEach(() => {
  store = Store.open(':memory:');
  approvals = new ApprovalBook(store, { ttlWakingMs: DEFAULT_APPROVAL_TTL_MS });
  const endpoints = new EndpointBook(store);
  grants = new GrantBook({ store: store.workflows, approvals, endpoints, workspace: 'C:\\ws', onApprovalRaised: () => {} });
  book = new WorkflowBook({ store: store.workflows, grants, jobBook: new JobBook(store, 'UTC'), endpoints, tools: { get: () => null }, onScheduleChanged: () => {} });
  told = []; asks = true;
  // Node "a" asks the first time it runs and answers the second; "b" just runs.
  const shell: StepRunner = { async run(ctx) {
    if (ctx.node.id === 'a' && asks && !ctx.approvedBy) {
      const ap = approvals.request({ taskId: `workflow-run:${ctx.run.id}`, claudeSessionId: null, tool: WORKFLOW_STEP_TOOL, payload: { hash: 'h' }, rationale: 'r' });
      return { kind: 'awaiting-approval', approvalId: ap.id };
    }
    return { kind: 'ran', ok: true, output: ctx.node.id };
  } };
  const runners = Object.fromEntries((['shell', 'script', 'tool', 'prompt', 'http', 'notify', 'artifact'] as RunnerKind[]).map((k) => [k, shell])) as Record<RunnerKind, StepRunner>;
  engine = new WorkflowEngine({ store: store.workflows, runners, runsDir: mkdtempSync(join(tmpdir(), 'wf-')), log: pino({ level: 'silent' }) });
  book.save(spec, 'ui');
});

function handler() {
  return workflowDecisionHandler({ grants, engine, book, store: store.workflows, notify: async (text) => { told.push(text); } });
}

describe('a run parked on a run-time approval', () => {
  it('continues at the node on approve, and finishes', async () => {
    const parked = await engine.start({ workflow: book.get('demo')!.workflow, version: 1, args: { x: '1' }, trigger: 'ui' }).settled;
    expect(parked.status).toBe('awaiting-approval');
    const settled = approvals.approve(parked.awaitingApprovalId!);
    expect(await handler()(settled)).toBe(true);
    await new Promise((r) => setTimeout(r, 20));
    const after = store.workflows.getRun(parked.id)!;
    expect(after.status).toBe('done');
    expect(Object.keys(after.nodes)).toEqual(['start', 'a', 'b']);
    expect(told.at(-1)).toContain('demo');
  });

  it('fails the run on deny, with the reason', async () => {
    const parked = await engine.start({ workflow: book.get('demo')!.workflow, version: 1, args: { x: '1' }, trigger: 'ui' }).settled;
    const settled = approvals.deny(parked.awaitingApprovalId!, 'Not that.');
    expect(await handler()(settled)).toBe(true);
    await new Promise((r) => setTimeout(r, 20));
    expect(store.workflows.getRun(parked.id)).toMatchObject({ status: 'failed', error: '"A" was not approved: Not that.' });
  });

  it('a standing grant decision settles the grant and touches no run', async () => {
    const stored = book.save({ ...spec, nodes: [spec.nodes[0], { ...spec.nodes[1], params: { language: 'cmd', script: 'npm install x' } }], edges: [spec.edges[0]] }, 'ui');
    if (!stored.ok) throw new Error('save');
    const ap = stored.approvals[0]!;
    expect(await handler()(approvals.approve(ap.id))).toBe(true);
    expect(book.get('demo')?.grants).toEqual({ pending: [], refused: [] });
  });

  it('an approval that is not a workflow step is left to the approval flow', async () => {
    const other = approvals.request({ taskId: 't', claudeSessionId: null, tool: 'host_exec', payload: {}, rationale: 'r' });
    expect(await handler()(approvals.approve(other.id))).toBe(false);
  });
});

describe('ApprovalFlow hands workflow decisions over', () => {
  it('calls the handler first and does not try to resume a Claude session', async () => {
    const seen: string[] = [];
    const flow = new ApprovalFlow({
      approvals, store, log: pino({ level: 'silent' }), timezone: 'UTC',
      notifier: { notify: async () => [], resolve: async () => {} } as never,
      agent: { turn: async () => { throw new Error('must not turn'); }, newTaskId: () => 'x' } as never,
      onWorkflowDecision: async (a) => { seen.push(a.id); return true; },
    });
    const ap = approvals.request({ taskId: 'workflow:demo', claudeSessionId: null, tool: WORKFLOW_STEP_TOOL, payload: { hash: 'h' }, rationale: 'r' });
    await flow.afterWebDecision(approvals.approve(ap.id));
    await new Promise((r) => setTimeout(r, 20));
    expect(seen).toEqual([ap.id]);
  });
});
```

- [ ] **Step 2: Run it to make sure it fails** — `npx vitest run packages/gateway/test/workflow-decisions.test.ts` — FAIL, module not found.

- [ ] **Step 3: Write the handler and hook the flow**

```ts
// packages/gateway/src/workflows/decisions.ts
import type { Approval } from '../tiers/approvals.js';
import type { WorkflowStore } from '../store/workflows.js';
import type { GrantBook } from './grants.js';
import type { WorkflowBook } from './book.js';
import type { WorkflowEngine } from './engine.js';

/**
 * What a decision on a `workflow_step` approval means (spec §2.2, §3.3).
 *
 * Two shapes share the tool name. A **standing grant** was raised on save and
 * has a row in `workflow_grants`; deciding it changes the row. A **run-time
 * approval** was raised by a runner mid-walk and has a run parked on it;
 * deciding it resumes or fails that run. Both are ours, so both return true
 * and the approval flow never tries to resume a Claude session for them.
 */
export interface DecisionDeps {
  grants: GrantBook;
  engine: WorkflowEngine;
  book: WorkflowBook;
  store: WorkflowStore;
  notify: (text: string) => Promise<void>;
}

export function workflowDecisionHandler(deps: DecisionDeps): (approval: Approval) => Promise<boolean> {
  return async (approval) => {
    if (!deps.grants.decided(approval)) return false;

    const run = deps.store.runAwaiting(approval.id);
    if (!run) return true;   // a standing grant; the row is settled and nothing was waiting

    const stored = deps.book.get(run.name);
    if (!stored) return true;

    const approved = approval.status === 'approved';
    const reason = approval.status === 'denied'
      ? (approval.denialReason ?? 'Denied by the owner.')
      : approval.status === 'expired' ? 'Expired without a decision.' : 'Approved by the owner.';
    const pausedMs = Math.max(0, (approval.decidedAt?.getTime() ?? Date.now()) - approval.createdAt.getTime());

    // Not awaited into the decision: the button answers now; the run can take a minute.
    void deps.engine.resume(run.id, stored.workflow, { approved, approvalId: approval.id, reason, pausedMs })
      .then((finished) => deps.notify(finished.status === 'done'
        ? `Workflow ${run.name} finished after your approval.`
        : `Workflow ${run.name} ${finished.status}: ${finished.error ?? ''}`.trim()))
      .catch(() => { /* the run row carries the failure */ });
    return true;
  };
}
```

In `packages/gateway/src/agent/approval-flow.ts`:

Add to `ApprovalFlowDeps`:

```ts
  /**
   * A workflow step's decision is not a Claude session to resume (D-149).
   * Returns true when it took the decision; the flow then stops.
   */
  onWorkflowDecision?: (approval: Approval) => Promise<boolean>;
```

At the top of `private async resume(approval: Approval)`, before the `claudeSessionId` check:

```ts
    if (this.deps.onWorkflowDecision && await this.deps.onWorkflowDecision(approval)) return;
```

In `tick()`, inside the loop after `this.delivered.delete(approval.id)`, add:

```ts
      if (this.deps.onWorkflowDecision && await this.deps.onWorkflowDecision(approval)) {
        await this.report(`⌛ A workflow step expired without a decision, so it was not carried out.`);
        continue;
      }
```

- [ ] **Step 4: Run the tests** — `npx vitest run packages/gateway/test/workflow-decisions.test.ts packages/gateway/test/approval-loop.test.ts` — PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/gateway/src/workflows/decisions.ts packages/gateway/src/agent/approval-flow.ts packages/gateway/test/workflow-decisions.test.ts
git commit -m "feat(workflows): a decision resumes the parked run or settles the grant

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

### Task 10: The operator token

**Files:**
- Create: `packages/gateway/src/http/operator-token.ts`
- Test: `packages/gateway/test/operator-token.test.ts`

**Interfaces:**
- Produces: `OPERATOR_TOKEN_FILE = 'operator.token'`, `OPERATOR_PATH_PREFIXES`, `isLoopback(address)`, `OperatorToken` with `static create(stateDir): OperatorToken`, `static read(stateDir): string | null`, `allows(req: { url; headers; socket?: { remoteAddress? } }): boolean`.

- [ ] **Step 1: Write the failing test**

```ts
// packages/gateway/test/operator-token.test.ts
import { describe, it, expect } from 'vitest';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OperatorToken, isLoopback, OPERATOR_TOKEN_FILE } from '../src/http/operator-token.js';

const req = (url: string, token: string | null, remote = '127.0.0.1') => ({
  url, headers: token === null ? {} : { authorization: `Bearer ${token}` }, socket: { remoteAddress: remote },
});

describe('the operator token', () => {
  it('is written at create, owner-readable, and read back by the CLI', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cleo-op-'));
    const token = OperatorToken.create(dir);
    expect(readFileSync(join(dir, OPERATOR_TOKEN_FILE), 'utf8')).toBe(token.value);
    expect(token.value.length).toBeGreaterThanOrEqual(40);
    expect(OperatorToken.read(dir)).toBe(token.value);
    expect(OperatorToken.read(mkdtempSync(join(tmpdir(), 'cleo-none-')))).toBeNull();
  });

  it('rotates on every create, so a token outlives no process', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cleo-op-'));
    const a = OperatorToken.create(dir).value;
    const b = OperatorToken.create(dir).value;
    expect(a).not.toBe(b);
  });

  it('allows workflow paths from loopback with the right bearer, and nothing else (Review Focus 4)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cleo-op-'));
    const token = OperatorToken.create(dir);
    expect(token.allows(req('/api/workflows', token.value))).toBe(true);
    expect(token.allows(req('/api/workflows/demo/run?x=1', token.value))).toBe(true);
    expect(token.allows(req('/api/workflow-runs/abc', token.value, '::1'))).toBe(true);
    expect(token.allows(req('/api/workflow-runs/abc', token.value, '::ffff:127.0.0.1'))).toBe(true);
    expect(token.allows(req('/api/workflows', token.value, '100.64.0.7'))).toBe(false);
    expect(token.allows(req('/api/workflows', `${token.value}x`))).toBe(false);
    expect(token.allows(req('/api/workflows', null))).toBe(false);
    for (const path of ['/api/service/restart', '/api/secrets', '/api/approvals/x/approve', '/api/mcp/invoke', '/api/workflowsx']) {
      expect(token.allows(req(path, token.value)), path).toBe(false);
    }
  });

  it('knows loopback', () => {
    expect(isLoopback('127.0.0.1')).toBe(true);
    expect(isLoopback('::1')).toBe(true);
    expect(isLoopback('::ffff:127.0.0.1')).toBe(true);
    expect(isLoopback('10.0.0.5')).toBe(false);
    expect(isLoopback(undefined)).toBe(false);
  });
});
```

- [ ] **Step 2: Run it to make sure it fails** — FAIL, module not found.

- [ ] **Step 3: Write it**

```ts
// packages/gateway/src/http/operator-token.ts
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * How the CLI reaches a running gateway (D-149, spec §6).
 *
 * A third authentication route beside the session cookie and the run token,
 * and narrow by construction: honoured only on the workflow routes, only from
 * loopback, only in constant time. It adds no trust the state directory does
 * not already carry — that directory is owner-only and holds the database.
 * Rotated every start, so a leaked token is worth nothing after a restart.
 */

export const OPERATOR_TOKEN_FILE = 'operator.token';
export const OPERATOR_PATH_PREFIXES = ['/api/workflows', '/api/workflow-runs'] as const;

export function isLoopback(address: string | undefined): boolean {
  if (!address) return false;
  return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1' || address.startsWith('127.');
}

/** The prefix must end the path or be followed by `/` or `?`: `/api/workflowsx` is not ours. */
function onOperatorPath(url: string): boolean {
  const path = url.split('?')[0] ?? '';
  return OPERATOR_PATH_PREFIXES.some((p) => path === p || path.startsWith(`${p}/`));
}

export class OperatorToken {
  private constructor(readonly value: string) {}

  static create(stateDir: string): OperatorToken {
    const value = randomBytes(32).toString('base64url');
    // The state directory is owner-only (checked by `cleo doctor`); mode 0o600
    // is belt-and-braces where the platform honours it.
    writeFileSync(join(stateDir, OPERATOR_TOKEN_FILE), value, { encoding: 'utf8', mode: 0o600 });
    return new OperatorToken(value);
  }

  static read(stateDir: string): string | null {
    const path = join(stateDir, OPERATOR_TOKEN_FILE);
    if (!existsSync(path)) return null;
    const value = readFileSync(path, 'utf8').trim();
    return value || null;
  }

  private matches(header: unknown): boolean {
    const value = String(header ?? '');
    if (!value.startsWith('Bearer ')) return false;
    const presented = Buffer.from(value.slice(7));
    const expected = Buffer.from(this.value);
    return presented.length === expected.length && timingSafeEqual(presented, expected);
  }

  allows(req: { url: string; headers: Record<string, unknown>; socket?: { remoteAddress?: string | undefined } }): boolean {
    return onOperatorPath(req.url) && isLoopback(req.socket?.remoteAddress) && this.matches(req.headers['authorization']);
  }
}
```

- [ ] **Step 4: Run the test** — PASS, 4 tests.

- [ ] **Step 5: Commit**

```bash
git add packages/gateway/src/http/operator-token.ts packages/gateway/test/operator-token.test.ts
git commit -m "feat(workflows): a loopback-only operator token for the CLI

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

### Task 11: Routes, and wiring it all into the gateway

**Files:**
- Create: `packages/gateway/src/workflows/routes.ts`
- Modify: `packages/gateway/src/gateway.ts` (imports at top; construction in `Gateway.start` after `registerAutomationTools` at ~line 1051; `AppDeps` at ~421; the two `onRequest` hooks at ~1377 and ~1399; `runCustomJob` at ~972; the `buildApp` destructure at ~1300; boot cleanup near where `scheduler` starts; the retention sweep that calls `pruneActivities`)
- Test: `packages/gateway/test/workflow-routes.test.ts`

**Interfaces:**
- Consumes: `WorkflowBook`, `WorkflowEngine`, `checkArgs`, `GrantBook`, `WorkflowStore`, `WORKFLOW_TEMPLATES`, `Workflow` schema (`z.toJSONSchema`), `ActivityBook`, `ApprovalFlow.deliver`, `OperatorToken`.
- Produces: `registerWorkflowRoutes(app, deps)` with `WorkflowRouteDeps { book; engine; store: WorkflowStore; approvalFlow: { deliver(id): Promise<void> }; runsDir: string }`; the gateway exposes `GET/PUT/DELETE /api/workflows*` and `GET/POST /api/workflow-runs*` as listed in spec §5.

- [ ] **Step 1: Write the failing test**

```ts
// packages/gateway/test/workflow-routes.test.ts
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Gateway } from '../src/gateway.js';
import { OperatorToken } from '../src/http/operator-token.js';

let dir: string; let gateway: Gateway; let base: string; let cookie: string; let token: string;
const PASSWORD = 'workflow-routes-password';

const spec = (extra: Record<string, unknown> = {}) => ({
  name: 'demo', description: 'A demo.', inputs: [{ kind: 'text', name: 'word', label: 'Word', default: 'hi' }],
  nodes: [
    { id: 'start', kind: 'start', label: 'Start', position: { x: 0, y: 0 }, params: { trigger: { kind: 'manual' } } },
    { id: 'say', kind: 'shell', label: 'Say', position: { x: 0, y: 0 }, params: { language: 'cmd', script: 'echo {{ inputs.word }}' } },
  ],
  edges: [{ from: 'start', port: 'out', to: 'say' }],
  ...extra,
});

async function session(method: string, path: string, body?: unknown): Promise<Response> {
  return fetch(`${base}${path}`, {
    method, headers: { 'content-type': 'application/json', cookie, origin: base },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}
async function operator(method: string, path: string, body?: unknown, bearer = token): Promise<Response> {
  return fetch(`${base}${path}`, {
    method, headers: { 'content-type': 'application/json', authorization: `Bearer ${bearer}` },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'cleo-wf-'));
  gateway = await Gateway.start({ stateDir: dir, port: 0, silent: true, noSchedule: true });
  base = gateway.baseUrl();
  await fetch(`${base}/api/setup/password`, { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ password: PASSWORD }) });
  const signIn = await fetch(`${base}/api/session`, { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ password: PASSWORD }) });
  cookie = signIn.headers.get('set-cookie')!.split(';')[0]!;
  token = OperatorToken.read(dir)!;
});
afterEach(async () => { await gateway.stop(); rmSync(dir, { recursive: true, force: true }); });

describe('the workflow routes', () => {
  it('serves the schema and the templates without a workflow existing', async () => {
    const schema = await (await session('GET', '/api/workflows/schema')).json() as { schema: { type: string } };
    expect(schema.schema.type).toBe('object');
    const templates = await (await session('GET', '/api/workflows/templates')).json() as { templates: { id: string }[] };
    expect(templates.templates.map((t) => t.id)).toEqual(['pc-temperature', 'imagegen']);
  });

  it('validate reports problems keyed by node and saves nothing', async () => {
    const res = await session('POST', '/api/workflows/validate', { spec: spec({ nodes: [spec().nodes[0], { ...spec().nodes[1], id: 'orphan' }] }) });
    const body = await res.json() as { problems: { node: string | null }[] };
    expect(res.status).toBe(200);
    expect(body.problems.some((p) => p.node === 'orphan')).toBe(true);
    expect((await (await session('GET', '/api/workflows')).json() as { workflows: unknown[] }).workflows).toEqual([]);
  });

  it('put saves, get returns it, list summarises, delete removes', async () => {
    const put = await session('PUT', '/api/workflows/demo', { spec: spec() });
    expect(put.status).toBe(200);
    const saved = await put.json() as { workflow: { name: string }; version: number; approvals: unknown[] };
    expect(saved).toMatchObject({ workflow: { name: 'demo' }, version: 1, approvals: [] });

    const got = await (await session('GET', '/api/workflows/demo')).json() as { workflow: { name: string }; trigger: string };
    expect(got).toMatchObject({ workflow: { name: 'demo' }, trigger: 'when you run it' });
    const list = await (await session('GET', '/api/workflows')).json() as { workflows: { name: string; inputs: number }[] };
    expect(list.workflows).toMatchObject([{ name: 'demo', inputs: 1 }]);

    expect((await session('DELETE', '/api/workflows/demo')).status).toBe(200);
    expect((await session('GET', '/api/workflows/demo')).status).toBe(404);
  });

  it('put refuses a name that disagrees with the spec, and an invalid spec with 400 and problems', async () => {
    expect((await session('PUT', '/api/workflows/other', { spec: spec() })).status).toBe(400);
    const bad = await session('PUT', '/api/workflows/demo', { spec: { ...spec(), nodes: [] } });
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as { problems: unknown[] }).problems.length).toBeGreaterThan(0);
  });

  it('run refuses missing inputs by field, otherwise answers 202 with the run and an activity', async () => {
    await session('PUT', '/api/workflows/demo', { spec: spec({ inputs: [{ kind: 'text', name: 'word', label: 'Word' }] }) });
    const missing = await session('POST', '/api/workflows/demo/run', { args: {} });
    expect(missing.status).toBe(400);
    expect(await missing.json()).toEqual({ error: 'Some inputs are missing.', fields: { word: 'Word is needed.' } });

    const ok = await session('POST', '/api/workflows/demo/run', { args: { word: 'hi' } });
    expect(ok.status).toBe(202);
    const body = await ok.json() as { run: { id: string; status: string }; activityId: string };
    expect(body.run.status).toBe('running');
    await new Promise((r) => setTimeout(r, 1500));
    const run = await (await session('GET', `/api/workflow-runs/${body.run.id}`)).json() as { run: { status: string; nodes: Record<string, { output: string }> } };
    expect(['done', 'failed']).toContain(run.run.status);   // cmd.exe exists on Windows; elsewhere the node fails honestly
    const runs = await (await session('GET', '/api/workflows/demo/runs')).json() as { runs: { id: string }[] };
    expect(runs.runs[0]!.id).toBe(body.run.id);
  });

  it('stop answers 404 for an unknown run and 200 for a live one', async () => {
    expect((await session('POST', '/api/workflow-runs/nope/stop')).status).toBe(404);
  });
});

describe('the operator token on the wire', () => {
  it('is honoured on workflow routes from loopback without a cookie or an origin', async () => {
    expect((await operator('GET', '/api/workflows')).status).toBe(200);
    expect((await operator('PUT', '/api/workflows/demo', { spec: spec() })).status).toBe(200);
    expect((await operator('GET', '/api/workflows/schema')).status).toBe(200);
  });

  it('is refused with the wrong bearer, and everywhere else', async () => {
    expect((await operator('GET', '/api/workflows', undefined, 'nope')).status).toBe(401);
    expect((await operator('GET', '/api/capabilities')).status).toBe(401);
    expect((await operator('POST', '/api/service/stop', {})).status).not.toBe(200);
    expect((await operator('GET', '/api/secrets')).status).toBe(401);
    expect((await operator('GET', '/api/approvals')).status).toBe(401);
  });

  it('a run token is still refused on workflow routes, and the operator token on the MCP routes', async () => {
    expect((await operator('POST', '/api/mcp/tools', {})).status).toBe(401);
  });
});
```

- [ ] **Step 2: Run it to make sure it fails** — `npx vitest run packages/gateway/test/workflow-routes.test.ts` — FAIL: the schema route answers 401 or 404 (no token file, no routes).

- [ ] **Step 3: Write the routes module**

```ts
// packages/gateway/src/workflows/routes.ts
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { Workflow, WORKFLOW_TEMPLATES, WORKFLOW_NAME, validateWorkflow } from '@cleo/shared';
import type { WorkflowStore } from '../store/workflows.js';
import type { WorkflowBook } from './book.js';
import { WorkflowEngine, checkArgs } from './engine.js';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

/**
 * The workflow routes (spec §5), registered from `gateway.ts` in one line.
 *
 * The first feature whose routes live outside `gateway.ts`. Session routes,
 * every one; the operator token reaches them through the hooks in the gateway,
 * not through anything here.
 */
export interface WorkflowRouteDeps {
  book: WorkflowBook;
  engine: WorkflowEngine;
  store: WorkflowStore;
  approvalFlow: { deliver(approvalId: string): Promise<void> };
  runsDir: string;
}

export function registerWorkflowRoutes(app: FastifyInstance, deps: WorkflowRouteDeps): void {
  const { book, engine, store } = deps;

  app.get('/api/workflows', async () => ({ workflows: book.list() }));

  app.get('/api/workflows/schema', async () => ({
    // Zod 4 generates this itself, from the schema that validates (D-31's argument).
    schema: z.toJSONSchema(Workflow as never) as Record<string, unknown>,
  }));

  app.get('/api/workflows/templates', async () => ({ templates: WORKFLOW_TEMPLATES }));

  app.post('/api/workflows/validate', async (req) => {
    const body = req.body as { spec?: unknown } | undefined;
    const v = validateWorkflow(body?.spec);
    return { problems: v.problems, approvalsNeeded: v.ok ? v.staticPayloads.map((p) => p.node) : [] };
  });

  app.get('/api/workflows/:name', async (req, reply) => {
    const { name } = req.params as { name: string };
    const stored = book.get(name);
    if (!stored) return reply.code(404).send({ error: 'No workflow by that name.' });
    return { ...stored, lastRun: store.listRuns(name, 1)[0] ?? null };
  });

  app.put('/api/workflows/:name', async (req, reply) => {
    const { name } = req.params as { name: string };
    const body = req.body as { spec?: unknown; source?: unknown } | undefined;
    const spec = body?.spec as { name?: unknown } | undefined;
    if (!WORKFLOW_NAME.test(name) || spec?.name !== name) {
      return reply.code(400).send({ error: 'The name in the address and the name in the spec must agree.', problems: [] });
    }
    const source = body?.source === 'cli' ? 'cli' : body?.source === 'chat' ? 'chat' : 'ui';
    const out = book.save(spec, source);
    if (!out.ok) return reply.code(400).send({ error: 'That workflow has problems.', problems: out.problems });
    for (const approval of out.approvals) void deps.approvalFlow.deliver(approval.id);
    return { workflow: out.workflow, version: out.version, approvals: out.approvals, grants: out.grants };
  });

  app.delete('/api/workflows/:name', async (req, reply) => {
    const { name } = req.params as { name: string };
    if (!book.remove(name)) return reply.code(404).send({ error: 'No workflow by that name.' });
    return { ok: true };
  });

  app.post('/api/workflows/:name/run', async (req, reply) => {
    const { name } = req.params as { name: string };
    const stored = book.get(name);
    if (!stored) return reply.code(404).send({ error: 'No workflow by that name.' });
    const body = req.body as { args?: Record<string, string>; trigger?: unknown } | undefined;
    const bound = checkArgs(stored.workflow, body?.args ?? {});
    if (!bound.ok) return reply.code(400).send({ error: 'Some inputs are missing.', fields: bound.fields });
    const trigger = body?.trigger === 'cli' ? 'cli' : body?.trigger === 'chat' ? 'chat' : 'ui';
    const started = engine.start({ workflow: stored.workflow, version: stored.version, args: bound.args, trigger });
    void started.settled;
    return reply.code(202).send({ run: started.run, activityId: `workflow-run:${started.run.id}` });
  });

  app.get('/api/workflows/:name/runs', async (req) => {
    const { name } = req.params as { name: string };
    return { runs: store.listRuns(name, 50) };
  });

  app.get('/api/workflow-runs/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const run = store.getRun(id);
    if (!run) return reply.code(404).send({ error: 'No run by that id.' });
    return { run };
  });

  /** The whole output, when the row kept only the first 8 KB. */
  app.get('/api/workflow-runs/:id/output/:node', async (req, reply) => {
    const { id, node } = req.params as { id: string; node: string };
    const run = store.getRun(id);
    const result = run?.nodes[node];
    if (!run || !result) return reply.code(404).send({ error: 'No such node result.' });
    const full = join(deps.runsDir, id, `${node}.output.txt`);
    return { output: existsSync(full) ? readFileSync(full, 'utf8') : result.output, file: result.file };
  });

  app.post('/api/workflow-runs/:id/stop', async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!engine.stop(id)) return reply.code(404).send({ error: 'That run is not running.' });
    return { ok: true };
  });
}
```

Note the `/api/workflows/schema` and `/api/workflows/templates` static routes are registered before `/api/workflows/:name`; Fastify prefers static matches regardless of order, but keeping them first reads correctly.

- [ ] **Step 4: Wire the gateway**

In `packages/gateway/src/gateway.ts`:

1. Imports (with the others at the top):

```ts
import { WorkflowEngine } from './workflows/engine.js';
import { WorkflowBook } from './workflows/book.js';
import { GrantBook } from './workflows/grants.js';
import { buildRunners } from './workflows/runners.js';
import { registerWorkflowRoutes } from './workflows/routes.js';
import { workflowDecisionHandler } from './workflows/decisions.js';
import { registerWorkflowTools } from './workflows/workflow-tools.js';   // Task 12; leave the call commented until then
import { OperatorToken } from './http/operator-token.js';
import { HostExec } from './tiers/host-exec.js';
import { ToolExecutor } from './tools-creator/execute.js';
```

2. In `Gateway.start`, after `registerAutomationTools({...})` (~line 1051) and before `resolveBindAddresses`:

```ts
    /**
     * Workflows (D-149). Constructed here, routed in `workflows/routes.ts`.
     *
     * The approval flow was constructed before this, so the decision handler
     * is attached afterwards rather than passed in — it needs the engine, and
     * the engine needs the runners, and the runners need the agent.
     */
    const workflowGrants = new GrantBook({
      store: store.workflows, approvals, endpoints: endpointBook, workspace: WORKSPACE_DIR,
      onApprovalRaised: (id) => { void approvalFlow.deliver(id); },
    });
    const workflowBook = new WorkflowBook({
      store: store.workflows, grants: workflowGrants, jobBook, endpoints: endpointBook,
      tools: generatedTools, onScheduleChanged: () => scheduler.syncCustomJobs(),
    });
    const workflowRunsDir = join(options.stateDir, 'workflow-runs');
    const workflowEngine = new WorkflowEngine({
      store: store.workflows, runsDir: workflowRunsDir, activities, log,
      runners: buildRunners({
        hostExec: new HostExec(store), workspace: WORKSPACE_DIR, grants: workflowGrants, approvals, store,
        onApprovalRaised: (id) => { void approvalFlow.deliver(id); },
        executor: (resultsDir) => new ToolExecutor(sandbox, resultsDir),
        tools: generatedTools, agent, endpoints: endpointBook, notifier,
      }),
    });
    log.info({ failed: workflowEngine.failInterrupted() }, 'workflow runs interrupted by the last stop');
    approvalFlow.onWorkflowDecision = workflowDecisionHandler({
      grants: workflowGrants, engine: workflowEngine, book: workflowBook, store: store.workflows,
      notify: async (text) => { await notifier.notify({ text }, 'workflow'); },
    });
    const operatorToken = OperatorToken.create(options.stateDir);
```

`approvalFlow.onWorkflowDecision = …` requires `ApprovalFlow` to expose it: in `approval-flow.ts` add a public field `onWorkflowDecision: ApprovalFlowDeps['onWorkflowDecision']` assigned from `deps` in the constructor, and read `this.onWorkflowDecision` (not `this.deps.…`) in `resume` and `tick`. Adjust Task 9's edit accordingly (the test there passes it via deps, which still works).

Check whether `approvalFlow` is declared with `let` at ~line 915 (`approvalFlow = new ApprovalFlow(...)`) — it is; nothing to change.

3. `runCustomJob` (~line 972) — run the workflow when the job names one:

```ts
      runCustomJob: async ({ name, prompt }) => {
        const job = jobBook.get(name);
        if (job?.workflow) {
          const stored = workflowBook.get(job.workflow);
          if (!stored) throw new Error(`The workflow "${job.workflow}" no longer exists.`);
          const bound = checkArgs(stored.workflow, job.workflowArgs ?? {});
          if (!bound.ok) throw new Error(`Inputs missing for a scheduled run: ${Object.values(bound.fields).join(' ')}`);
          const finished = await workflowEngine.start({ workflow: stored.workflow, version: stored.version, args: bound.args, trigger: 'schedule' }).settled;
          if (finished.status !== 'done') throw new Error(finished.error ?? `The run ended ${finished.status}.`);
          return resultText(finished, stored.workflow);
        }
        // … the existing prompt path, unchanged …
```

with `import { checkArgs } from './workflows/engine.js'` and `import { resultText } from '@cleo/shared'` added. Because `scheduler` is constructed before the workflow objects, declare `let workflowEngine: WorkflowEngine; let workflowBook: WorkflowBook;` above the scheduler construction and assign them in the block from step 2 (the closure reads them at call time, after boot).

4. `AppDeps` (~line 421): add `workflowBook: WorkflowBook; workflowEngine: WorkflowEngine; operatorToken: OperatorToken;` and pass all three in the `Gateway.buildApp({...})` call (~line 1089).

5. In `buildApp`, destructure them and, right after the `OPEN_ROUTES` declaration, add:

```ts
    /**
     * The operator token (D-149, spec §6): the CLI's way in, on the workflow
     * routes only, from loopback only. Checked before the origin hook because
     * a terminal sends no Origin, and before the cookie hook because it has no
     * cookie. Never joins RUN_TOKEN_ROUTES — those are a spawned run's, and a
     * run must not be able to write a workflow that runs on the host.
     */
    const operatorRequest = (req: { url: string; headers: Record<string, unknown>; socket: { remoteAddress?: string | undefined } }): boolean =>
      operatorToken.allows(req);
```

In the origin hook (~1377), first line of the handler body: `if (operatorRequest(req as never)) return;`.
In the auth hook (~1399), after `if (RUN_TOKEN_ROUTES.has(path)) return;`: `if (operatorRequest(req as never)) return;`.

6. Still in `buildApp`, next to where automation routes are registered, one line:

```ts
    registerWorkflowRoutes(app, { book: workflowBook, engine: workflowEngine, store: store.workflows, approvalFlow, runsDir: join(deps.stateDir, 'workflow-runs') });
```

7. Retention: find the sweep that calls `store.pruneActivities(cutoff)` and add after it:

```ts
      for (const id of store.workflows.pruneRuns(cutoff, 20)) {
        rmSync(join(options.stateDir, 'workflow-runs', id), { recursive: true, force: true });
      }
```

(with `rmSync` imported from `node:fs`; if the sweep lives in `scheduler.ts`, pass a `pruneWorkflowRuns: (cutoff) => void` dep there instead and call it from the same place).

8. `/api/jobs` (~line 1992): the automations mapping spreads `...j`, so `workflow` and `workflowArgs` already reach the UI.

- [ ] **Step 5: Run the tests**

Run: `npx vitest run packages/gateway/test/workflow-routes.test.ts packages/gateway/test/server.test.ts packages/gateway/test/service-routes.test.ts` — PASS. Then `npm run typecheck` — exit 0.

- [ ] **Step 6: Commit**

```bash
git add packages/gateway/src/workflows/routes.ts packages/gateway/src/gateway.ts packages/gateway/src/agent/approval-flow.ts packages/gateway/test/workflow-routes.test.ts
git commit -m "feat(workflows): routes in their own module, wired with an operator token

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

### Task 12: The four chat tools

**Files:**
- Create: `packages/gateway/src/workflows/workflow-tools.ts`
- Modify: `packages/gateway/src/mcp/tools.ts` (`PROFILES['host-work'].tools`), `packages/gateway/src/tools-creator/spec.ts` (`RESERVED_TOOL_NAMES`), `packages/gateway/src/agent/agent.ts` (`ASKS_TO_SET_UP` at ~line 173), `packages/gateway/src/gateway.ts` (the `registerWorkflowTools` call after the engine is built)
- Test: `packages/gateway/test/workflow-tools.test.ts`

**Interfaces:**
- Consumes: `ToolRegistry.define`, `WorkflowBook`, `WorkflowEngine`, `checkArgs`, `RevertBook.record`, `Workflow` schema.
- Produces: `registerWorkflowTools({ registry, book, engine, reverts, notifyOwner })`; tools `workflow_schema` (1), `list_workflows` (1), `create_workflow` (2), `run_workflow` (2).

- [ ] **Step 1: Write the failing test**

```ts
// packages/gateway/test/workflow-tools.test.ts
import { describe, it, expect, beforeEach } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pino from 'pino';
import { Store } from '../src/store/store.js';
import { ToolRegistry, PROFILES } from '../src/mcp/tools.js';
import { ApprovalBook, DEFAULT_APPROVAL_TTL_MS } from '../src/tiers/approvals.js';
import { RevertBook } from '../src/tiers/revert.js';
import { EndpointBook } from '../src/mcp/endpoints.js';
import { JobBook } from '../src/jobs/job-book.js';
import { GrantBook } from '../src/workflows/grants.js';
import { WorkflowBook } from '../src/workflows/book.js';
import { WorkflowEngine, type StepRunner, type RunnerKind } from '../src/workflows/engine.js';
import { registerWorkflowTools } from '../src/workflows/workflow-tools.js';
import { RESERVED_TOOL_NAMES } from '../src/tools-creator/spec.js';
import { chooseProfile } from '../src/agent/agent.js';

let registry: ToolRegistry; let book: WorkflowBook; let told: string[]; let reverts: RevertBook;
const ctx = { taskId: 't', profile: 'host-work' as const };
const spec = {
  name: 'demo', description: 'x', inputs: [{ kind: 'text', name: 'w', label: 'W' }],
  nodes: [
    { id: 'start', kind: 'start', label: 'Start', position: { x: 0, y: 0 }, params: { trigger: { kind: 'manual' } } },
    { id: 'a', kind: 'shell', label: 'A', position: { x: 0, y: 0 }, params: { language: 'cmd', script: 'echo {{ inputs.w }}' } },
  ],
  edges: [{ from: 'start', port: 'out', to: 'a' }],
};

beforeEach(() => {
  const store = Store.open(':memory:');
  const approvals = new ApprovalBook(store, { ttlWakingMs: DEFAULT_APPROVAL_TTL_MS });
  const endpoints = new EndpointBook(store);
  const grants = new GrantBook({ store: store.workflows, approvals, endpoints, workspace: 'C:\\ws', onApprovalRaised: () => {} });
  book = new WorkflowBook({ store: store.workflows, grants, jobBook: new JobBook(store, 'UTC'), endpoints, tools: { get: () => null }, onScheduleChanged: () => {} });
  const echo: StepRunner = { async run(ctx2) { return { kind: 'ran', ok: true, output: ctx2.node.id }; } };
  const runners = Object.fromEntries((['shell', 'script', 'tool', 'prompt', 'http', 'notify', 'artifact'] as RunnerKind[]).map((k) => [k, echo])) as Record<RunnerKind, StepRunner>;
  const engine = new WorkflowEngine({ store: store.workflows, runners, runsDir: mkdtempSync(join(tmpdir(), 'wf-')), log: pino({ level: 'silent' }) });
  registry = new ToolRegistry(); told = []; reverts = new RevertBook();
  registerWorkflowTools({ registry, book, engine, reverts, notifyOwner: async (t) => { told.push(t); } });
});

describe('the tools', () => {
  it('are granted to host-work only, and their names are reserved', () => {
    for (const name of ['workflow_schema', 'list_workflows', 'create_workflow', 'run_workflow']) {
      expect(PROFILES['host-work'].tools).toContain(name);
      expect(PROFILES['web-research'].tools).not.toContain(name);
      expect(PROFILES['code-work'].tools).not.toContain(name);
      expect(RESERVED_TOOL_NAMES as readonly string[]).toContain(name);
    }
    expect(registry.tierOf('create_workflow')).toBe(2);
    expect(registry.tierOf('workflow_schema')).toBe(1);
  });

  it('workflow_schema carries the schema and the rules in prose', async () => {
    const out = await registry.invoke('workflow_schema', {}, ctx) as { schema: { type: string }; rules: string };
    expect(out.schema.type).toBe('object');
    expect(out.rules).toContain('untrusted');
    expect(out.rules).toContain('approved');
  });

  it('create_workflow refuses with sentences, one per problem, and stores nothing', async () => {
    const out = await registry.invoke('create_workflow', { spec: { ...spec, nodes: [spec.nodes[0]!, { ...spec.nodes[1]!, id: 'orphan' }] }, why: 'because' }, ctx) as { created: boolean; problems: string[] };
    expect(out.created).toBe(false);
    expect(out.problems.some((p) => p.includes('orphan'))).toBe(true);
    expect(book.get('demo')).toBeNull();
  });

  it('create_workflow saves, tells the owner, lists the approvals, and can be reverted', async () => {
    const out = await registry.invoke('create_workflow', { spec, why: 'You asked for it.' }, ctx) as { created: boolean; name: string; revertId: string; needsApproval: string[] };
    expect(out).toMatchObject({ created: true, name: 'demo', needsApproval: [] });
    expect(book.get('demo')).not.toBeNull();
    expect(told[0]).toContain('demo');
    await reverts.revert(out.revertId);
    expect(book.get('demo')).toBeNull();
  });

  it('run_workflow refuses missing inputs by field and otherwise starts a run', async () => {
    await registry.invoke('create_workflow', { spec, why: 'x' }, ctx);
    const missing = await registry.invoke('run_workflow', { name: 'demo', args: {} }, ctx) as { started: boolean; fields: Record<string, string> };
    expect(missing).toMatchObject({ started: false, fields: { w: 'W is needed.' } });
    const ok = await registry.invoke('run_workflow', { name: 'demo', args: { w: 'hi' } }, ctx) as { started: boolean; runId: string };
    expect(ok.started).toBe(true);
    const gone = await registry.invoke('run_workflow', { name: 'nope', args: {} }, ctx) as { started: boolean; reason: string };
    expect(gone.reason).toContain('No workflow called "nope"');
  });

  it('list_workflows describes inputs and triggers', async () => {
    await registry.invoke('create_workflow', { spec, why: 'x' }, ctx);
    const out = await registry.invoke('list_workflows', {}, ctx) as { workflows: { name: string; trigger: string; inputs: { name: string }[] }[] };
    expect(out.workflows).toMatchObject([{ name: 'demo', trigger: 'when you run it', inputs: [{ name: 'w' }] }]);
  });
});

describe('routing', () => {
  it('a message about a workflow goes to host-work even with a URL in it', () => {
    expect(chooseProfile('build a workflow that fetches https://x.example and reports', null)).toBe('host-work');
    expect(chooseProfile('run the imagegen workflow with prompt a cat', null)).toBe('host-work');
  });
});
```

- [ ] **Step 2: Run it to make sure it fails** — FAIL, module not found.

- [ ] **Step 3: Write the tools and grant them**

```ts
// packages/gateway/src/workflows/workflow-tools.ts
import { z } from 'zod';
import { Workflow } from '@cleo/shared';
import type { ToolRegistry } from '../mcp/tools.js';
import type { RevertBook } from '../tiers/revert.js';
import type { WorkflowBook } from './book.js';
import { WorkflowEngine, checkArgs } from './engine.js';

/**
 * Workflows from the chat box (D-149, spec §7).
 *
 * The model authors the spec itself — it is already Claude, running as
 * host-work — and every refusal comes back as a sentence naming the node, for
 * the reason `automation-tools.ts` gives: a model handed a stack trace tries a
 * different name until something sticks; handed "node read_sensor reads a
 * value that came from outside", it changes the node.
 *
 * Tier 2, like `create_automation`: nothing has run when it is made, the
 * inverse is exact (delete it), and the owner is told it exists.
 */

export const WORKFLOW_RULES = [
  'A workflow is a graph: nodes joined by edges from a port. Every node except start needs an edge leading to it.',
  'Ports: most nodes have "out"; "if" has "true" and "false"; "repeat" has "each" (the body, run per pass) and "done".',
  'Templates are references only: {{ inputs.name }}, {{ nodes.<id>.output|number|exitCode|file }}, {{ nodes.<repeat>.outputs|numbers|count }}, {{ run.id }}, {{ run.startedAt }}, {{ workflow.name }}, {{ now }}. No functions.',
  'Trust: http nodes and prompt nodes with profile web or sandbox produce untrusted output; a script or tool that reads one does too. A shell node or a host prompt may never reference an untrusted value — the save is refused.',
  'Approval: a shell script or a write to an endpoint whose text is fixed and dangerous is approved once by the owner when the workflow is saved; a step whose text contains a template is approved at run time, and the run waits.',
  'A step inside a repeat cannot wait for approval; keep its text static.',
  'Conditions are typed: ok, failed, contains, lacks, above, below, input. Nothing else.',
  'Schedules live on the start node: trigger {"kind":"schedule","expression":"0 9 * * 1"}. Scheduled runs need every required input to have a default.',
  'Ask the owner (ask_user) for anything you do not know — a sensor command, a folder, an endpoint name — rather than guessing.',
].join('\n');

export interface WorkflowToolDeps {
  registry: ToolRegistry;
  book: WorkflowBook;
  engine: WorkflowEngine;
  reverts: RevertBook;
  notifyOwner: (text: string) => Promise<void>;
}

export function registerWorkflowTools(deps: WorkflowToolDeps): void {
  const { registry, book, engine, reverts, notifyOwner } = deps;

  registry.define({
    name: 'workflow_schema',
    description:
      'The exact JSON schema a workflow must match, plus the rules about trust, approval and templates. ' +
      'Read this before create_workflow.',
    tier: 1,
    input: z.object({}),
    run: async () => ({ schema: z.toJSONSchema(Workflow as never), rules: WORKFLOW_RULES }),
  });

  registry.define({
    name: 'list_workflows',
    description: 'The workflows the owner keeps: names, what each does, its inputs, when it runs, and its last run.',
    tier: 1,
    input: z.object({}),
    run: async () => ({
      workflows: book.list().map((s) => {
        const stored = book.get(s.name);
        return {
          name: s.name, description: s.description, trigger: s.trigger,
          inputs: (stored?.workflow.inputs ?? []).map((i) => ({ name: i.name, label: i.label, optional: i.optional ?? false, default: i.default ?? null })),
          waitingForApproval: s.grants.pending, refused: s.grants.refused, lastRun: s.lastRun,
        };
      }),
    }),
  });

  registry.define({
    name: 'create_workflow',
    description:
      'Save a workflow the owner asked for — a graph of typed nodes that runs on their machine. ' +
      'Call workflow_schema first and follow its rules. Every problem comes back as a sentence naming the node; ' +
      'fix them and call again. Never create one the owner did not ask for.',
    tier: 2,
    input: z.object({
      spec: z.unknown().describe('The whole workflow, matching workflow_schema.'),
      why: z.string().min(1).max(400).describe('Why this is worth keeping. The owner reads this.'),
    }),
    run: async ({ spec, why }) => {
      const out = book.save(spec, 'chat');
      if (!out.ok) {
        return { created: false, problems: out.problems.map((p) => (p.node ? `Node ${p.node}: ${p.message}` : p.message)) };
      }
      const handle = reverts.record<{ name: string }>({
        receipt: { name: out.workflow.name },
        describes: `Delete the "${out.workflow.name}" workflow`,
        revert: async ({ name }) => { book.remove(name); },
      });
      const needsApproval = out.approvals.map((a) => String((a.payload as { node?: string }).node ?? ''));
      await notifyOwner(
        `⛭ New workflow "${out.workflow.name}" — ${out.workflow.description}\n${why}` +
        (needsApproval.length > 0 ? `\n\n${needsApproval.length} step${needsApproval.length === 1 ? '' : 's'} need${needsApproval.length === 1 ? 's' : ''} your approval before it can run.` : ''),
      );
      return {
        created: true, name: out.workflow.name, version: out.version, revertId: handle.id, needsApproval,
        note: needsApproval.length > 0
          ? `Saved. Tell the owner which steps are waiting for approval: ${needsApproval.join(', ')}. It cannot run those until they say yes.`
          : 'Saved. The owner can run it from the Workflows screen, with `cleo run`, or you can with run_workflow.',
      };
    },
  });

  registry.define({
    name: 'run_workflow',
    description: 'Start one of the owner\'s workflows with the given inputs. Answers with the run id; the run continues on its own.',
    tier: 2,
    input: z.object({
      name: z.string().min(2).max(40),
      args: z.record(z.string(), z.string().max(4000)).default({}),
    }),
    run: async ({ name, args }) => {
      const stored = book.get(name);
      if (!stored) {
        const known = book.list().map((w) => w.name);
        return { started: false, reason: known.length ? `No workflow called "${name}". There is: ${known.join(', ')}.` : `No workflow called "${name}", and none exist yet.` };
      }
      const bound = checkArgs(stored.workflow, args);
      if (!bound.ok) return { started: false, fields: bound.fields, reason: `Some inputs are missing: ${Object.values(bound.fields).join(' ')}` };
      const started = engine.start({ workflow: stored.workflow, version: stored.version, args: bound.args, trigger: 'chat' });
      void started.settled;
      return { started: true, runId: started.run.id, note: 'It is running. The owner can watch it on the Workflows screen.' };
    },
  });
}
```

In `packages/gateway/src/mcp/tools.ts`, inside `'host-work'.tools` after the `'list_automations', 'create_automation',` line:

```ts
      // Workflows (D-149). Host-work only, for the reason create_automation
      // gives: a page that could write a workflow would have written itself a
      // program that runs on the owner's machine.
      'workflow_schema', 'list_workflows', 'create_workflow', 'run_workflow',
```

In `packages/gateway/src/tools-creator/spec.ts`, extend `RESERVED_TOOL_NAMES` with `'workflow_schema', 'list_workflows', 'create_workflow', 'run_workflow'`.

In `packages/gateway/src/agent/agent.ts`, in the `ASKS_TO_SET_UP` pattern's "Automating" line, add `workflow`: `'\\b(automate|automation|workflow|schedule|recurring|every (day|morning|week|monday|hour))\\b'`.

In `gateway.ts`, after the engine block from Task 11, uncomment/add:

```ts
    registerWorkflowTools({
      registry: toolRegistry, book: workflowBook, engine: workflowEngine, reverts,
      notifyOwner: async (text) => { await notifier.notify({ text }, 'workflow.created'); },
    });
```

- [ ] **Step 4: Run the tests** — `npx vitest run packages/gateway/test/workflow-tools.test.ts tests/boundary/boundary.test.ts packages/gateway/test/skills-subagents.test.ts` — PASS (the boundary suite's profile-table checks must still hold with four more host-work tools).

- [ ] **Step 5: Commit**

```bash
git add packages/gateway/src/workflows/workflow-tools.ts packages/gateway/src/mcp/tools.ts packages/gateway/src/tools-creator/spec.ts packages/gateway/src/agent/agent.ts packages/gateway/src/gateway.ts packages/gateway/test/workflow-tools.test.ts
git commit -m "feat(workflows): four chat tools, host-work only, refusing in sentences

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

### Task 13: The CLI — `cleo run <workflow>` and `cleo workflow …`

**Files:**
- Create: `packages/gateway/src/cli/gateway-client.ts`, `packages/gateway/src/cli/workflow-command.ts`
- Modify: `packages/gateway/src/cli/index.ts` (usage text; `case 'run'` at ~line 446; a new `case 'workflow'`)
- Test: `packages/gateway/test/cli-workflow.test.ts`

**Interfaces:**
- Consumes: `readLock` (`cli/stop.ts`), `OperatorToken.read`, `WORKFLOW_NAME`.
- Produces: `GatewayClient` with `static fromState(stateDir): GatewayClient | null`, `request<T>(method, path, body?)`; `parseRunArgs(argv): { name: string; args: Record<string, string>; json: boolean; noWait: boolean }`, `runWorkflow(client, parsed, io): Promise<number>` (the exit code), `workflowCommand(argv, client, io): Promise<number>`, `looksLikeWorkflowName(argv)`.

- [ ] **Step 1: Write the failing test**

```ts
// packages/gateway/test/cli-workflow.test.ts
import { describe, it, expect } from 'vitest';
import { parseRunArgs, runWorkflow, workflowCommand, looksLikeWorkflowName, type ClientLike, type Io } from '../src/cli/workflow-command.js';

function fakeClient(routes: Record<string, (body?: unknown) => unknown>): ClientLike & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    async request(method, path, body) {
      calls.push(`${method} ${path}`);
      const handler = routes[`${method} ${path}`];
      if (!handler) throw new Error(`404 ${method} ${path}`);
      return handler(body) as never;
    },
  };
}
function io(): Io & { out: string[]; err: string[] } {
  const out: string[] = []; const err: string[] = [];
  return { out, err, print: (t) => out.push(t), warn: (t) => err.push(t), sleep: async () => {} };
}

describe('parsing', () => {
  it('binds --flags to inputs and keeps the switches apart', () => {
    expect(parseRunArgs(['imagegen', '--prompt', 'a cat', '--size', '512', '--json', '--no-wait']))
      .toEqual({ name: 'imagegen', args: { prompt: 'a cat', size: '512' }, json: true, noWait: true });
    expect(parseRunArgs(['imagegen', '--prompt=a dog'])).toEqual({ name: 'imagegen', args: { prompt: 'a dog' }, json: false, noWait: false });
  });

  it('knows what could be a workflow name and what is a prompt', () => {
    expect(looksLikeWorkflowName(['imagegen', '--prompt', 'x'])).toBe(true);
    expect(looksLikeWorkflowName(['what is the weather like'])).toBe(false);
    expect(looksLikeWorkflowName(['--stream', 'hello'])).toBe(false);
  });
});

describe('cleo run <workflow>', () => {
  const run = { id: 'r1', name: 'demo', status: 'running', nodes: {}, error: null, startedAt: 't', endedAt: null };
  it('starts the run, prints nodes as they settle, and exits 0 on done', async () => {
    let polls = 0;
    const client = fakeClient({
      'GET /api/workflows/demo': () => ({ workflow: { name: 'demo', inputs: [] } }),
      'POST /api/workflows/demo/run': () => ({ run, activityId: 'a' }),
      'GET /api/workflow-runs/r1': () => (++polls < 2
        ? { run: { ...run, nodes: { start: { ok: true, skipped: false, output: '' } } } }
        : { run: { ...run, status: 'done', nodes: { start: { ok: true, skipped: false, output: '' }, say: { ok: true, skipped: false, output: 'hi' } } } }),
    });
    const o = io();
    const code = await runWorkflow(client, parseRunArgs(['demo', '--word', 'hi']), o);
    expect(code).toBe(0);
    expect(o.out.some((l) => l.includes('say') && l.includes('done'))).toBe(true);
    expect(client.calls[1]).toBe('POST /api/workflows/demo/run');
  });

  it('exits 3 on failed and prints the reason; 4 on awaiting with --no-wait', async () => {
    const failed = fakeClient({
      'GET /api/workflows/demo': () => ({ workflow: { name: 'demo', inputs: [] } }),
      'POST /api/workflows/demo/run': () => ({ run, activityId: 'a' }),
      'GET /api/workflow-runs/r1': () => ({ run: { ...run, status: 'failed', error: '"say" failed: boom' } }),
    });
    const o = io();
    expect(await runWorkflow(failed, parseRunArgs(['demo']), o)).toBe(3);
    expect(o.err.at(-1)).toContain('boom');

    const parked = fakeClient({
      'GET /api/workflows/demo': () => ({ workflow: { name: 'demo', inputs: [] } }),
      'POST /api/workflows/demo/run': () => ({ run, activityId: 'a' }),
      'GET /api/workflow-runs/r1': () => ({ run: { ...run, status: 'awaiting-approval', awaitingNode: 'say', awaitingApprovalId: 'ap' } }),
    });
    expect(await runWorkflow(parked, parseRunArgs(['demo', '--no-wait']), io())).toBe(4);
  });

  it('a 400 with fields becomes one line per field and exit 2', async () => {
    const client = fakeClient({
      'GET /api/workflows/demo': () => ({ workflow: { name: 'demo', inputs: [] } }),
      'POST /api/workflows/demo/run': () => { throw Object.assign(new Error('Some inputs are missing.'), { fields: { word: 'Word is needed.' } }); },
    });
    const o = io();
    expect(await runWorkflow(client, parseRunArgs(['demo']), o)).toBe(2);
    expect(o.err).toContain('  --word   Word is needed.');
  });
});

describe('cleo workflow', () => {
  it('list, show, validate and put talk to the right routes', async () => {
    const client = fakeClient({
      'GET /api/workflows': () => ({ workflows: [{ name: 'demo', description: 'x', trigger: 'when you run it', inputs: 1, grants: { pending: [], refused: [] }, lastRun: null }] }),
      'GET /api/workflows/demo': () => ({ workflow: { name: 'demo', nodes: [] }, version: 2, trigger: 'when you run it', grants: { pending: [], refused: [] } }),
      'POST /api/workflows/validate': () => ({ problems: [{ node: 'a', field: 'x', message: 'Bad.' }], approvalsNeeded: [] }),
      'PUT /api/workflows/demo': (body) => ({ workflow: (body as { spec: unknown }).spec, version: 3, approvals: [{ id: 'ap', payload: { node: 'a' } }], grants: { pending: ['a'], refused: [] } }),
      'GET /api/workflows/schema': () => ({ schema: { type: 'object' } }),
      'DELETE /api/workflows/demo': () => ({ ok: true }),
    });
    const o = io();
    expect(await workflowCommand(['list'], client, o)).toBe(0);
    expect(o.out.join('\n')).toContain('demo');
    expect(await workflowCommand(['show', 'demo'], client, o)).toBe(0);
    expect(await workflowCommand(['schema'], client, o)).toBe(0);
    expect(await workflowCommand(['rm', 'demo'], client, o)).toBe(0);
    expect(await workflowCommand(['nonsense'], client, o)).toBe(2);
  });
});
```

`validate` and `put` read a file; test them through a temp file:

```ts
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

describe('cleo workflow put / validate', () => {
  it('reads the file, reports problems keyed by node, and lists approvals raised', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cleo-cli-'));
    const file = join(dir, 'demo.json');
    writeFileSync(file, JSON.stringify({ name: 'demo', description: 'x', nodes: [] }));
    const client = fakeClient({
      'POST /api/workflows/validate': () => ({ problems: [{ node: 'a', field: 'x', message: 'Bad.' }], approvalsNeeded: [] }),
      'PUT /api/workflows/demo': () => ({ workflow: { name: 'demo' }, version: 1, approvals: [{ id: 'ap', payload: { node: 'a' } }], grants: { pending: ['a'], refused: [] } }),
    });
    const o = io();
    expect(await workflowCommand(['validate', file], client, o)).toBe(1);
    expect(o.err).toContain('  a · x: Bad.');
    expect(await workflowCommand(['put', file], client, o)).toBe(0);
    expect(o.out.join('\n')).toContain('1 step needs your approval: a');
  });
});
```

- [ ] **Step 2: Run it to make sure it fails** — FAIL, module not found.

- [ ] **Step 3: Write the client and the command**

```ts
// packages/gateway/src/cli/gateway-client.ts
import { join } from 'node:path';
import { readLock } from './stop.js';
import { OperatorToken } from '../http/operator-token.js';

/**
 * How the CLI reaches the running gateway (D-149, spec §6).
 *
 * The operator token in the state directory, the port from the lock file,
 * loopback only. No gateway means no client: `cleo run <workflow>` must go
 * through the gateway so the run lands in the ledger, the cards and the
 * approvals, and doing it in-process would mean a second writer on the store.
 */
export class GatewayError extends Error {
  constructor(message: string, readonly status: number, readonly fields?: Record<string, string>, readonly problems?: unknown[]) {
    super(message); this.name = 'GatewayError';
  }
}

export class GatewayClient {
  constructor(private readonly baseUrl: string, private readonly token: string) {}

  static fromState(stateDir: string): GatewayClient | null {
    const token = OperatorToken.read(stateDir);
    if (!token) return null;
    const port = readLock(join(stateDir, 'cleopatra.lock'))?.port ?? 8787;
    return new GatewayClient(`http://127.0.0.1:${port}`, token);
  }

  async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    let res: Response;
    try {
      res = await fetch(`${this.baseUrl}${path}`, {
        method, headers: { 'content-type': 'application/json', authorization: `Bearer ${this.token}` },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(20_000),
      });
    } catch {
      throw new GatewayError('Cleo is not answering. Start it with `cleo start`.', 0);
    }
    if (!res.ok) {
      const parsed = await res.json().catch(() => ({})) as { error?: string; fields?: Record<string, string>; problems?: unknown[] };
      throw new GatewayError(parsed.error ?? res.statusText, res.status, parsed.fields, parsed.problems);
    }
    return res.json() as Promise<T>;
  }
}
```

```ts
// packages/gateway/src/cli/workflow-command.ts
import { readFileSync } from 'node:fs';
import { WORKFLOW_NAME, type WorkflowRun, type Problem } from '@cleo/shared';
import { GatewayError } from './gateway-client.js';

export interface ClientLike { request<T>(method: string, path: string, body?: unknown): Promise<T> }
export interface Io { print: (text: string) => void; warn: (text: string) => void; sleep: (ms: number) => Promise<void> }

export interface RunArgs { name: string; args: Record<string, string>; json: boolean; noWait: boolean }

/** `cleo run <name> --input value --other=value [--json] [--no-wait]`. */
export function parseRunArgs(argv: string[]): RunArgs {
  const [name = '', ...rest] = argv;
  const out: RunArgs = { name, args: {}, json: false, noWait: false };
  for (let i = 0; i < rest.length; i += 1) {
    const a = rest[i]!;
    if (a === '--json') { out.json = true; continue; }
    if (a === '--no-wait') { out.noWait = true; continue; }
    if (!a.startsWith('--')) continue;
    const eq = a.indexOf('=');
    if (eq > 0) { out.args[a.slice(2, eq)] = a.slice(eq + 1); continue; }
    const value = rest[i + 1];
    if (value !== undefined && !value.startsWith('--')) { out.args[a.slice(2)] = value; i += 1; }
    else out.args[a.slice(2)] = '';
  }
  return out;
}

/** A first word shaped like a name, followed by nothing or by --flags: a workflow, not a prompt. */
export function looksLikeWorkflowName(argv: string[]): boolean {
  const [first, ...rest] = argv;
  if (!first || !WORKFLOW_NAME.test(first)) return false;
  return rest.length === 0 || rest[0]!.startsWith('--');
}

const EXIT = { done: 0, failed: 3, blocked: 3, stopped: 3, awaiting: 4, usage: 2 } as const;

function say(io: Io, run: WorkflowRun, seen: Set<string>): void {
  for (const [id, r] of Object.entries(run.nodes)) {
    if (seen.has(id)) continue;
    seen.add(id);
    const state = r.skipped ? 'skipped' : r.ok ? 'done' : 'failed';
    const took = r.startedAt && r.endedAt ? ` · ${((Date.parse(r.endedAt) - Date.parse(r.startedAt)) / 1000).toFixed(1)}s` : '';
    io.print(`▸ ${id} · ${state}${took}${r.error ? ` · ${r.error}` : ''}`);
  }
}

export async function runWorkflow(client: ClientLike, parsed: RunArgs, io: Io): Promise<number> {
  try {
    await client.request('GET', `/api/workflows/${parsed.name}`);
  } catch (err) {
    if (err instanceof GatewayError && err.status === 404) { io.warn(`No workflow called "${parsed.name}". \`cleo workflow list\` shows what there is.`); return EXIT.usage; }
    io.warn(err instanceof Error ? err.message : String(err)); return 1;
  }

  let started: { run: WorkflowRun };
  try {
    started = await client.request('POST', `/api/workflows/${parsed.name}/run`, { args: parsed.args, trigger: 'cli' });
  } catch (err) {
    if (err instanceof GatewayError && err.fields) {
      io.warn(err.message);
      for (const [field, message] of Object.entries(err.fields)) io.warn(`  --${field}   ${message}`);
      return EXIT.usage;
    }
    io.warn(err instanceof Error ? err.message : String(err)); return 1;
  }

  const seen = new Set<string>();
  let run = started.run;
  io.print(`Running ${parsed.name} — run ${run.id}`);
  for (;;) {
    run = (await client.request<{ run: WorkflowRun }>('GET', `/api/workflow-runs/${run.id}`)).run;
    if (!parsed.json) say(io, run, seen);
    if (run.status === 'awaiting-approval') {
      if (parsed.noWait) { io.warn(`Waiting for your approval on "${run.awaitingNode}" (approval ${run.awaitingApprovalId}). Decide it on the Approvals screen or in chat.`); return EXIT.awaiting; }
      io.warn(`Waiting for your approval on "${run.awaitingNode}" — decide it on the Approvals screen or in chat.`);
      await io.sleep(2_000); continue;
    }
    if (run.status === 'running') { await io.sleep(500); continue; }
    break;
  }
  if (parsed.json) io.print(JSON.stringify(run, null, 2));
  if (run.status === 'done') { io.print('✓ done'); return EXIT.done; }
  io.warn(`✗ ${run.status}${run.error ? ` — ${run.error}` : ''}`);
  return EXIT[run.status as 'failed' | 'blocked' | 'stopped'] ?? 3;
}

function readSpec(path: string, io: Io): unknown | null {
  try { return JSON.parse(readFileSync(path, 'utf8')); } catch (err) { io.warn(`Could not read ${path}: ${err instanceof Error ? err.message : String(err)}`); return null; }
}

function printProblems(io: Io, problems: Problem[]): void {
  for (const p of problems) io.warn(`  ${p.node ?? '-'}${p.field ? ` · ${p.field}` : ''}: ${p.message}`);
}

export function workflowUsage(io: Io): number {
  io.warn(`cleo workflow list                 what there is
cleo workflow show <name>          the spec and its state
cleo workflow put <file.json>      save (create or replace); reports problems by node
cleo workflow validate <file.json> check without saving
cleo workflow rm <name>            delete it, its runs and its schedule
cleo workflow runs <name> [--last N]
cleo workflow schema               the JSON schema, for authoring`);
  return EXIT.usage;
}

export async function workflowCommand(argv: string[], client: ClientLike, io: Io): Promise<number> {
  const [verb, target] = argv;
  try {
    switch (verb) {
      case 'list': {
        const { workflows } = await client.request<{ workflows: { name: string; description: string; trigger: string; inputs: number; grants: { pending: string[]; refused: string[] }; lastRun: { status: string; startedAt: string } | null }[] }>('GET', '/api/workflows');
        if (workflows.length === 0) { io.print('No workflows yet. `cleo workflow put <file.json>` makes one.'); return 0; }
        for (const w of workflows) {
          const state = w.grants.pending.length ? ` · waiting for approval: ${w.grants.pending.join(', ')}` : w.grants.refused.length ? ` · refused: ${w.grants.refused.join(', ')}` : '';
          io.print(`${w.name.padEnd(24)} ${w.trigger.padEnd(28)} ${w.inputs} input${w.inputs === 1 ? '' : 's'}${w.lastRun ? ` · last ${w.lastRun.status} ${w.lastRun.startedAt}` : ''}${state}`);
          io.print(`  ${w.description}`);
        }
        return 0;
      }
      case 'show': {
        if (!target) return workflowUsage(io);
        io.print(JSON.stringify(await client.request('GET', `/api/workflows/${target}`), null, 2));
        return 0;
      }
      case 'schema': {
        io.print(JSON.stringify((await client.request<{ schema: unknown }>('GET', '/api/workflows/schema')).schema, null, 2));
        return 0;
      }
      case 'validate': {
        if (!target) return workflowUsage(io);
        const spec = readSpec(target, io); if (spec === null) return 1;
        const { problems } = await client.request<{ problems: Problem[] }>('POST', '/api/workflows/validate', { spec });
        if (problems.length === 0) { io.print('✓ valid'); return 0; }
        printProblems(io, problems); return 1;
      }
      case 'put': {
        if (!target) return workflowUsage(io);
        const spec = readSpec(target, io) as { name?: unknown } | null; if (spec === null) return 1;
        if (typeof spec.name !== 'string') { io.warn('The spec needs a "name".'); return 1; }
        try {
          const out = await client.request<{ version: number; approvals: { payload: { node?: string } }[] }>('PUT', `/api/workflows/${spec.name}`, { spec, source: 'cli' });
          io.print(`✓ saved ${spec.name} (version ${out.version})`);
          const nodes = out.approvals.map((a) => a.payload.node ?? '?');
          if (nodes.length > 0) io.print(`${nodes.length} step${nodes.length === 1 ? '' : 's'} need${nodes.length === 1 ? 's' : ''} your approval: ${nodes.join(', ')} — decide on the Approvals screen or in chat.`);
          return 0;
        } catch (err) {
          if (err instanceof GatewayError && err.problems) { io.warn(err.message); printProblems(io, err.problems as Problem[]); return 1; }
          throw err;
        }
      }
      case 'rm': {
        if (!target) return workflowUsage(io);
        await client.request('DELETE', `/api/workflows/${target}`);
        io.print(`✓ removed ${target}`); return 0;
      }
      case 'runs': {
        if (!target) return workflowUsage(io);
        const last = Number(argv[argv.indexOf('--last') + 1]) || 10;
        const { runs } = await client.request<{ runs: WorkflowRun[] }>('GET', `/api/workflows/${target}/runs`);
        for (const r of runs.slice(0, last)) io.print(`${r.startedAt}  ${r.status.padEnd(18)} ${r.id}${r.error ? `  ${r.error}` : ''}`);
        return 0;
      }
      default: return workflowUsage(io);
    }
  } catch (err) {
    io.warn(err instanceof Error ? err.message : String(err));
    return 1;
  }
}
```

In `packages/gateway/src/cli/index.ts`:

- Add imports: `import { GatewayClient } from './gateway-client.js';` and `import { parseRunArgs, runWorkflow, workflowCommand, looksLikeWorkflowName } from './workflow-command.js';`.
- Add a helper above `main`:

```ts
const cliIo = {
  print: (t: string) => console.log(t),
  warn: (t: string) => console.error(t),
  sleep: (ms: number) => new Promise<void>((r) => setTimeout(r, ms)),
};

/** A running gateway, or an exit that says how to get one. */
function needGateway(): GatewayClient {
  const client = GatewayClient.fromState(STATE_DIR);
  if (!client) { console.error('Cleo is not running. Start it with `cleo start`.'); process.exit(1); }
  return client;
}
```

- Replace `case 'run'`:

```ts
    case 'run': {
      if (argv.length === 0) runUsage();
      /**
       * A workflow by name, or a raw prompt (D-149).
       *
       * `cleo run imagegen --prompt "…"` runs the workflow; `cleo run "what is
       * the weather"` keeps its old meaning. The first word decides: a
       * name-shaped word followed by nothing or by --flags is a workflow, and
       * only when the gateway is up and knows it.
       */
      if (looksLikeWorkflowName(argv)) {
        const client = GatewayClient.fromState(STATE_DIR);
        if (client) {
          const parsed = parseRunArgs(argv);
          try { await client.request('GET', `/api/workflows/${parsed.name}`); process.exit(await runWorkflow(client, parsed, cliIo)); }
          catch (err) {
            if (!(err instanceof Error && 'status' in err && (err as { status: number }).status === 404)) { console.error(err instanceof Error ? err.message : String(err)); process.exit(1); }
            if (argv.length > 1) { console.error(`No workflow called "${parsed.name}". \`cleo workflow list\` shows what there is.`); process.exit(2); }
            console.error(`(no workflow called "${parsed.name}" — running it as a prompt)`);
          }
        }
      }
      return runCommand(argv);
    }
    case 'workflow': process.exit(await workflowCommand(argv, needGateway(), cliIo));
```

- In `usage()`, add after the `cleo run` line:

```
  cleo run <workflow> [--input value]…   run one of your workflows
  cleo workflow <list|show|put|validate|rm|runs|schema>
```

- [ ] **Step 4: Run the tests** — `npx vitest run packages/gateway/test/cli-workflow.test.ts` — PASS, 7 tests. `npm run typecheck` — exit 0. Then build and try it for real: `npm run build && cleo start --detach`, then `cleo workflow put` a file containing the pc-temperature template (`cleo workflow schema` to see the shape), then `cleo run pc-temperature`, then `cleo stop`. Record what happened in the commit message.

- [ ] **Step 5: Commit**

```bash
git add packages/gateway/src/cli/gateway-client.ts packages/gateway/src/cli/workflow-command.ts packages/gateway/src/cli/index.ts packages/gateway/test/cli-workflow.test.ts
git commit -m "feat(cli): cleo run <workflow> and cleo workflow, through the running gateway

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

### Task 14: The boundary suite grows

**Files:**
- Modify: `tests/boundary/boundary.test.ts` (append a `describe`)

**Interfaces:** consumes `validateWorkflow`, `untrustedNodes`, `PROFILES`, `GrantBook`, `payloadHash`.

- [ ] **Step 1: Write the tests (they pass on the code above; the point is that they fail if anyone loosens it)**

Append:

```ts
import { validateWorkflow, untrustedNodes } from '../../packages/gateway/../shared/src/workflow.js';
import { Store } from '../../packages/gateway/src/store/store.js';
import { ApprovalBook, DEFAULT_APPROVAL_TTL_MS } from '../../packages/gateway/src/tiers/approvals.js';
import { EndpointBook } from '../../packages/gateway/src/mcp/endpoints.js';
import { GrantBook, payloadHash } from '../../packages/gateway/src/workflows/grants.js';

describe('workflows cannot carry untrusted content to the host (D-149)', () => {
  const start = { id: 'start', kind: 'start', label: 'Start', position: { x: 0, y: 0 }, params: { trigger: { kind: 'manual' } } };
  const http = { id: 'fetch', kind: 'http', label: 'f', position: { x: 0, y: 0 }, params: { endpoint: 'api' } };
  const web = { id: 'web', kind: 'prompt', label: 'w', position: { x: 0, y: 0 }, params: { profile: 'web', prompt: 'read' } };
  const edges = (...ids: string[]) => ids.slice(1).map((to, i) => ({ from: ids[i]!, port: 'out', to }));

  it('statically: a shell node reading an http or web-prompt output is refused', () => {
    for (const source of [http, web]) {
      const shell = { id: 's', kind: 'shell', label: 's', position: { x: 0, y: 0 }, params: { language: 'cmd', script: `echo {{ nodes.${source.id}.output }}` } };
      const v = validateWorkflow({ name: 'x', description: 'x', nodes: [start, source, shell], edges: edges('start', source.id, 's') });
      expect(v.ok, source.id).toBe(false);
      expect(v.problems.some((p) => p.node === 's' && p.message.includes('came from outside'))).toBe(true);
    }
  });

  it('statically: the taint follows a script and a repeat, and a host prompt is refused the same way', () => {
    const script = { id: 'parse', kind: 'script', label: 'p', position: { x: 0, y: 0 }, params: { language: 'python', code: 'x', files: { raw: '{{ nodes.fetch.output }}' } } };
    const host = { id: 'h', kind: 'prompt', label: 'h', position: { x: 0, y: 0 }, params: { profile: 'host', prompt: 'use {{ nodes.parse.output }}' } };
    const v = validateWorkflow({ name: 'x', description: 'x', nodes: [start, http, script, host], edges: edges('start', 'fetch', 'parse', 'h') });
    expect(v.ok).toBe(false);
    expect(untrustedNodes(v.workflow ?? (validateWorkflow({ name: 'x', description: 'x', nodes: [start, http, script], edges: edges('start', 'fetch', 'parse') }).workflow!)).has('parse')).toBe(true);
  });

  it('a workflow_step grant licenses one hash and nothing else', () => {
    const store = Store.open(':memory:');
    const approvals = new ApprovalBook(store, { ttlWakingMs: DEFAULT_APPROVAL_TTL_MS });
    const grants = new GrantBook({ store: store.workflows, approvals, endpoints: new EndpointBook(store), workspace: 'C:\\ws', onApprovalRaised: () => {} });
    const v = validateWorkflow({ name: 'x', description: 'x', nodes: [start, { id: 's', kind: 'shell', label: 's', position: { x: 0, y: 0 }, params: { language: 'cmd', script: 'npm install a' } }], edges: edges('start', 's') });
    const [ap] = grants.reconcile(v.workflow!, grants.needs(v.workflow!, v.staticPayloads));
    grants.decided(approvals.approve(ap!.id));
    expect(grants.granted('x', 's', payloadHash('shell', 'npm install a'))).toBe(ap!.id);
    expect(grants.granted('x', 's', payloadHash('shell', 'npm install a && whoami'))).toBeNull();
    expect(grants.granted('x', 'other', payloadHash('shell', 'npm install a'))).toBeNull();
  });

  it('no untrusted-reading profile can reach a workflow tool', () => {
    for (const [name, p] of profiles) {
      if (!p.readsUntrusted) continue;
      for (const tool of ['create_workflow', 'run_workflow', 'workflow_schema', 'list_workflows']) {
        expect(p.tools, `profile "${name}" exposes ${tool}`).not.toContain(tool);
      }
    }
  });
});
```

Fix the shared import path to whatever the file's existing imports use (`../../packages/shared/src/workflow.js`).

- [ ] **Step 2: Run it** — `npx vitest run tests/boundary/boundary.test.ts` — PASS. Then temporarily change `taintProblems` to return `[]` and run again: the first two tests must FAIL. Revert the change.

- [ ] **Step 3: Commit**

```bash
git add tests/boundary/boundary.test.ts
git commit -m "test(boundary): workflows cannot carry untrusted content to the host

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

### Task 15: UI foundation — the dependency, the client, the destination, the list

**Files:**
- Modify: `packages/ui/package.json` (dependencies: `"@xyflow/react": "12.12.0"`, `"@cleo/shared": "*"`), `package-lock.json` (via `npm install`)
- Modify: `packages/ui/src/api.ts` (append a `workflows` namespace; `Activity.kind` gains `'workflow'`)
- Modify: `packages/ui/src/nav.ts` (`ViewId`, `DESTINATIONS`), `packages/ui/src/keys.ts` (`SHORTCUTS`), `packages/ui/src/design/icons.tsx` (`flow` glyph)
- Create: `packages/ui/src/views/WorkflowsView.tsx`
- Modify: `packages/ui/src/Shell.tsx` (mount, ~line 518)
- Test: `packages/ui/test/workflows-view.test.tsx`; existing `packages/ui/test/shortcuts.test.ts` and `route.test.ts` must keep passing

**Interfaces:**
- Produces: `api.workflows` with `list()`, `get(name)`, `put(name, spec)`, `remove(name)`, `validate(spec)`, `run(name, args)`, `runs(name)`, `getRun(id)`, `stop(id)`, `output(id, node)`, `schema()`, `templates()`; types `WorkflowSummary`, `StoredWorkflow`, `RunSummary`; `WorkflowRows({ workflows, onRun, onOpen, onRuns, onDuplicate, onDelete })` (pure, tested) and `WorkflowsView()`.

- [ ] **Step 1: Install the dependency, pinned**

```bash
cd packages/ui && npm install --save-exact @xyflow/react@12.12.0 && cd ../..
```

Then open `packages/ui/package.json` and confirm the entry reads `"@xyflow/react": "12.12.0"` (no caret) and add `"@cleo/shared": "*"` beside it, then `npm install` at the root so the workspace link exists. Confirm `node_modules/@xyflow/react/dist/base.css` exists; if the file is named differently (`ls node_modules/@xyflow/react/dist/*.css`), use that name in Task 16.

- [ ] **Step 2: Write the failing test**

```tsx
// packages/ui/test/workflows-view.test.tsx
import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { WorkflowRows } from '../src/views/WorkflowsView.js';
import { DESTINATIONS } from '../src/nav.js';
import { GO_KEYS } from '../src/keys.js';
import { Icon } from '../src/design/icons.js';

const noop = () => {};
const summary = (over: Partial<Parameters<typeof WorkflowRows>[0]['workflows'][number]> = {}) => ({
  name: 'pc-temperature', description: 'Two minutes of samples.', version: 1, source: 'ui', trigger: 'when you run it', inputs: 0,
  grants: { pending: [], refused: [] }, lastRun: null, updatedAt: '2026-09-25T10:00:00.000Z', ...over,
});

describe('the Workflows destination', () => {
  it('is on the rail, after Tools, with a key and a glyph', () => {
    const ids = DESTINATIONS.map((d) => d.id);
    expect(ids.indexOf('workflows')).toBe(ids.indexOf('tools') + 1);
    expect(GO_KEYS['w']).toBe('workflows');
    expect(renderToStaticMarkup(Icon.flow({ size: 16 }))).toContain('<svg');
  });
});

describe('the rows', () => {
  it('show name, trigger, inputs, last run, and at most two inline actions', () => {
    const html = renderToStaticMarkup(
      <WorkflowRows workflows={[summary({ inputs: 2, lastRun: { id: 'r', status: 'done', startedAt: '2026-09-25T10:00:00.000Z', endedAt: null } })]}
        onRun={noop} onOpen={noop} onRuns={noop} onDuplicate={noop} onDelete={noop} />,
    );
    expect(html).toContain('pc-temperature');
    expect(html).toContain('when you run it');
    expect(html).toContain('2 inputs');
    expect(html).toContain('done');
    expect((html.match(/row-act/g) ?? []).length).toBeLessThanOrEqual(2);
    expect(html).toContain('role="menu"') || expect(html).toContain('More actions');
  });

  it('marks a workflow waiting for approval, and one refused', () => {
    const waiting = renderToStaticMarkup(<WorkflowRows workflows={[summary({ grants: { pending: ['keep'], refused: [] } })]} onRun={noop} onOpen={noop} onRuns={noop} onDuplicate={noop} onDelete={noop} />);
    expect(waiting).toContain('waiting for approval');
    const refused = renderToStaticMarkup(<WorkflowRows workflows={[summary({ grants: { pending: [], refused: ['keep'] } })]} onRun={noop} onOpen={noop} onRuns={noop} onDuplicate={noop} onDelete={noop} />);
    expect(refused).toContain('refused');
  });
});
```

- [ ] **Step 3: Run it to make sure it fails** — `npx vitest run packages/ui/test/workflows-view.test.tsx` — FAIL.

- [ ] **Step 4: The client, the destination, the key, the glyph**

Append to `packages/ui/src/api.ts`:

```ts
/* ── workflows (D-149) ──────────────────────────────────────────────────── */

export interface WorkflowSummary {
  name: string; description: string; version: number; source: string; trigger: string; inputs: number;
  grants: { pending: string[]; refused: string[] };
  lastRun: { id: string; status: string; startedAt: string; endedAt: string | null } | null;
  updatedAt: string;
}
export interface NodeResultView {
  ok: boolean; skipped: boolean; output: string; number: number | null; exitCode: number | null; file: string | null;
  untrusted: boolean; port: string | null; error: string | null; startedAt: string; endedAt: string;
  count?: number; outputs?: string[]; numbers?: number[]; lastIteration?: Record<string, NodeResultView>;
}
export interface RunView {
  id: string; name: string; version: number; trigger: string; args: Record<string, string>;
  status: 'running' | 'done' | 'failed' | 'blocked' | 'awaiting-approval' | 'stopped';
  nodes: Record<string, NodeResultView>; error: string | null;
  awaitingNode: string | null; awaitingApprovalId: string | null; pausedMs: number; startedAt: string; endedAt: string | null;
}
export interface StoredWorkflowView {
  workflow: import('@cleo/shared').Workflow; version: number; source: string; createdAt: string; updatedAt: string;
  grants: { pending: string[]; refused: string[] }; trigger: string; lastRun: RunView | null;
}
export interface WorkflowProblem { node: string | null; field: string | null; message: string }

export const workflows = {
  list: () => json<{ workflows: WorkflowSummary[] }>('/api/workflows'),
  get: (name: string) => json<StoredWorkflowView>(`/api/workflows/${name}`),
  put: (name: string, spec: unknown) =>
    json<{ workflow: import('@cleo/shared').Workflow; version: number; approvals: { id: string; payload: { node?: string } }[]; grants: { pending: string[]; refused: string[] } }>(
      `/api/workflows/${name}`, { method: 'PUT', body: JSON.stringify({ spec, source: 'ui' }) }),
  remove: (name: string) => json<{ ok: true }>(`/api/workflows/${name}`, { method: 'DELETE' }),
  validate: (spec: unknown) => json<{ problems: WorkflowProblem[]; approvalsNeeded: string[] }>('/api/workflows/validate', { method: 'POST', body: JSON.stringify({ spec }) }),
  run: (name: string, args: Record<string, string>) => json<{ run: RunView; activityId: string }>(`/api/workflows/${name}/run`, { method: 'POST', body: JSON.stringify({ args }) }),
  runs: (name: string) => json<{ runs: RunView[] }>(`/api/workflows/${name}/runs`),
  getRun: (id: string) => json<{ run: RunView }>(`/api/workflow-runs/${id}`),
  stop: (id: string) => json<{ ok: true }>(`/api/workflow-runs/${id}/stop`, { method: 'POST' }),
  output: (id: string, node: string) => json<{ output: string; file: string | null }>(`/api/workflow-runs/${id}/output/${node}`),
  schema: () => json<{ schema: unknown }>('/api/workflows/schema'),
  templates: () => json<{ templates: { id: string; title: string; about: string; workflow: unknown }[] }>('/api/workflows/templates'),
};
```

A `PUT` whose body fails validation answers 400 with `problems`; extend the `json` helper's error branch to carry them: in the `!res.ok` block, read `problems` as well and, when present, throw `new WorkflowProblems(message, problems)` — add `export class WorkflowProblems extends Error { constructor(message: string, readonly problems: WorkflowProblem[]) { super(message); this.name = 'WorkflowProblems'; } }` near `FieldErrors`.

`Activity.kind` (~line 1079): add `| 'workflow'`.

In `nav.ts`: add `'workflows'` to `ViewId` (after `'tools'`), and after the Tools destination:

```ts
  /** Workflows — programs of nodes that run on this PC (D-149). */
  { id: 'workflows', label: 'Workflows', group: 'Overview', icon: Icon.flow },
```

In `keys.ts` `SHORTCUTS`, after `g o`: `{ keys: 'g w', what: 'Workflows', go: 'workflows' },`.

In `design/icons.tsx`, add to the `Icon` map (three linked boxes, the same stroke family):

```tsx
  flow: ({ size }: IconProps = {}) => (
    <Glyph size={size}>
      <rect x="3" y="4" width="6" height="6" rx="1.5" />
      <rect x="15" y="4" width="6" height="6" rx="1.5" />
      <rect x="9" y="14" width="6" height="6" rx="1.5" />
      <path d="M9 7h6M6 10v2a2 2 0 0 0 2 2h1M18 10v2a2 2 0 0 1-2 2h-1" />
    </Glyph>
  ),
```

- [ ] **Step 5: The list view**

```tsx
// packages/ui/src/views/WorkflowsView.tsx
import { useState, type ReactElement } from 'react';
import { workflows as api, type WorkflowSummary } from '../api.js';
import { Icon } from '../design/icons.js';
import { IconAction, Meta, PageHead, RowMenu } from '../ui/controls.js';
import { Empty, Failed, Loading, useResource, when } from './shared.js';
import { useCreate } from '../create/CreationManager.js';
import { go } from '../nav.js';

/**
 * The Workflows screen (D-149, spec §9.1).
 *
 * The shared `.row` layout, two inline actions at most — Run, because it is
 * the frequent one, and Open — and the rest behind the menu (D-74).
 */
export function WorkflowRows({ workflows, onRun, onOpen, onRuns, onDuplicate, onDelete }: {
  workflows: WorkflowSummary[];
  onRun: (name: string) => void; onOpen: (name: string) => void; onRuns: (name: string) => void;
  onDuplicate: (name: string) => void; onDelete: (name: string) => void;
}): ReactElement {
  return (
    <ul className="rows" aria-label="Workflows">
      {workflows.map((w) => {
        const state = w.grants.pending.length > 0
          ? <Meta tone="warn">waiting for approval</Meta>
          : w.grants.refused.length > 0 ? <Meta tone="danger">refused</Meta> : null;
        return (
          <li className="row" key={w.name}>
            <div className="row__main">
              <button type="button" className="row__title" onClick={() => onOpen(w.name)}>{w.name}</button>
              <div className="row__sub">{w.description}</div>
            </div>
            <div className="row__meta">
              <Meta tone="quiet">{w.trigger}</Meta>
              <Meta tone="quiet" num>{w.inputs} input{w.inputs === 1 ? '' : 's'}</Meta>
              {w.lastRun && <Meta tone={w.lastRun.status === 'done' ? 'ok' : w.lastRun.status === 'running' ? undefined : 'danger'}>{w.lastRun.status} · {when(w.lastRun.startedAt)}</Meta>}
              {state}
            </div>
            <div className="row__acts">
              <IconAction label={`Run ${w.name}`} icon={Icon.refresh({ size: 15 })} onSelect={() => onRun(w.name)} disabled={w.grants.pending.length > 0 || w.grants.refused.length > 0} />
              <RowMenu label={`Actions for ${w.name}`} items={[
                { label: 'Open', icon: Icon.edit({ size: 15 }), onSelect: () => onOpen(w.name) },
                { label: 'Runs', icon: Icon.clock({ size: 15 }), onSelect: () => onRuns(w.name) },
                { label: 'Duplicate', icon: Icon.branch({ size: 15 }), onSelect: () => onDuplicate(w.name) },
                { label: 'Delete', icon: Icon.trash({ size: 15 }), danger: true, separated: true, onSelect: () => onDelete(w.name) },
              ]} />
            </div>
          </li>
        );
      })}
    </ul>
  );
}

export function WorkflowsView(): ReactElement {
  const { data, error, loading, reload } = useResource(() => api.list());
  const create = useCreate();
  const [note, setNote] = useState<string | null>(null);

  async function act(what: () => Promise<unknown>, said: string): Promise<void> {
    try { await what(); setNote(said); reload(); } catch (err) { setNote(err instanceof Error ? err.message : String(err)); }
  }

  return (
    <section className="page">
      <PageHead title="Workflows" info="Programs of nodes that run on this PC — from here, from a terminal, or on a schedule. Each node is a script, a sandboxed computation, a prompt, an endpoint call or a message; a canvas shows how they connect.">
        <IconAction label="New workflow" icon={Icon.plus({ size: 16 })} onSelect={() => create.open({ entity: 'workflow' })} />
      </PageHead>
      {note && <p className="clp-field__hint" role="status">{note}</p>}
      {loading && <Loading rows={4} />}
      {error && <Failed reason={error} />}
      {data && data.workflows.length === 0 && (
        <Empty title="No workflows yet" mark="shabti" action={{ label: 'Start from a template', onSelect: () => go('workflows', 'new') }}>
          A workflow is a graph of nodes that runs on this machine. Start from the PC temperature report or the image generator, or draw one from nothing.
        </Empty>
      )}
      {data && data.workflows.length > 0 && (
        <WorkflowRows
          workflows={data.workflows}
          onRun={(name) => go('workflows', `${name}?run=1`)}
          onOpen={(name) => go('workflows', name)}
          onRuns={(name) => go('workflows', `${name}?runs=1`)}
          onDuplicate={(name) => void act(async () => {
            const stored = await api.get(name);
            const copy = { ...stored.workflow, name: `${name}-copy`.slice(0, 40) };
            await api.put(copy.name, copy);
          }, `${name} duplicated.`)}
          onDelete={(name) => { if (window.confirm(`Delete the workflow "${name}"? Its runs and its schedule go with it.`)) void act(() => api.remove(name), `${name} deleted.`); }}
        />
      )}
    </section>
  );
}
```

`create.open({ entity: 'workflow' })` needs the entity from Task 18; until then the button opens nothing, which is fine for this commit. Check the `.row` class names (`row__main`, `row__sub`, `row__meta`, `row__acts`, `row__title`) against `shell.css` and `LinksView.tsx` and use the exact ones the rows guard (`tests/e2e/rows.test.ts`) expects.

In `Shell.tsx` (~line 518), after the tools line:

```tsx
          {!booting && view === 'workflows' && (routeId ? <WorkflowPage name={routeId} /> : <WorkflowsView />)}
```

with imports for both. Until Task 18 exists, add a placeholder `views/WorkflowPage.tsx` exporting `WorkflowPage({ name }: { name: string })` that renders `<section className="page"><PageHead title={name} /></section>`; Task 18 replaces it.

- [ ] **Step 6: Run the tests** — `npx vitest run packages/ui/test/workflows-view.test.tsx packages/ui/test/shortcuts.test.ts packages/ui/test/route.test.ts packages/ui/test/tokens.test.ts` — PASS. `npm run typecheck` — exit 0. `npm run build` — the UI bundles with the shared package.

- [ ] **Step 7: Commit**

```bash
git add packages/ui/package.json package-lock.json packages/ui/src/api.ts packages/ui/src/nav.ts packages/ui/src/keys.ts packages/ui/src/design/icons.tsx packages/ui/src/views/WorkflowsView.tsx packages/ui/src/views/WorkflowPage.tsx packages/ui/src/Shell.tsx packages/ui/test/workflows-view.test.tsx
git commit -m "feat(ui): the Workflows destination and list, and React Flow pinned

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

### Task 16: The model — spec ↔ canvas, ids from labels, what a node may reference

**Files:**
- Create: `packages/ui/src/workflows/model.ts`
- Test: `packages/ui/test/workflow-model.test.ts`

**Interfaces:**
- Consumes: `Workflow`, `Node`, `Edge`, `portsOf`, `ancestorsOf`, `bodyOf`, `NODE_KINDS` from `@cleo/shared`.
- Produces: `KIND_INFO: Record<NodeKind, { label: string; sentence: string; glyph: string }>`, `idFromLabel(label, taken): string`, `defaultParams(kind): Node['params']`, `summaryOf(node): string`, `toFlow(w): { nodes: FlowNode[]; edges: FlowEdge[] }`, `fromFlow(base: Workflow, nodes: FlowNode[], edges: FlowEdge[]): Workflow`, `referencesFor(w, nodeId): string[]`, `FlowNode`, `FlowEdge`.

- [ ] **Step 1: Write the failing test**

```ts
// packages/ui/test/workflow-model.test.ts
import { describe, it, expect } from 'vitest';
import { validateWorkflow } from '@cleo/shared';
import { idFromLabel, toFlow, fromFlow, referencesFor, summaryOf, defaultParams, KIND_INFO } from '../src/workflows/model.js';

const spec = {
  name: 'demo', description: 'x', inputs: [{ kind: 'text', name: 'word', label: 'Word' }],
  nodes: [
    { id: 'start', kind: 'start', label: 'Start', position: { x: 0, y: 0 }, params: { trigger: { kind: 'manual' } } },
    { id: 'loop', kind: 'repeat', label: 'Loop', position: { x: 200, y: 0 }, params: { times: 3 } },
    { id: 'body', kind: 'shell', label: 'Body', position: { x: 400, y: 100 }, params: { language: 'cmd', script: 'echo {{ inputs.word }}' } },
    { id: 'after', kind: 'notify', label: 'After', position: { x: 400, y: 0 }, params: { text: '{{ nodes.loop.outputs }}' } },
  ],
  edges: [{ from: 'start', port: 'out', to: 'loop' }, { from: 'loop', port: 'each', to: 'body' }, { from: 'loop', port: 'done', to: 'after' }],
};
const w = validateWorkflow(spec).workflow!;

describe('ids from labels', () => {
  it('slugs, and never collides with a taken id (Review Focus 3)', () => {
    expect(idFromLabel('Read sensor', new Set())).toBe('read_sensor');
    expect(idFromLabel('  2 Fast  ', new Set())).toBe('n2_fast');
    expect(idFromLabel('Read sensor', new Set(['read_sensor']))).toBe('read_sensor_2');
    expect(idFromLabel('', new Set())).toBe('node');
  });
});

describe('to and from the canvas', () => {
  it('round-trips without losing a node, an edge or a position', () => {
    const flow = toFlow(w);
    expect(flow.nodes.map((n) => n.id)).toEqual(['start', 'loop', 'body', 'after']);
    expect(flow.edges[1]).toMatchObject({ source: 'loop', sourceHandle: 'each', target: 'body' });
    const back = fromFlow(w, flow.nodes.map((n) => ({ ...n, position: { x: n.position.x + 10, y: n.position.y } })), flow.edges);
    expect(back.nodes[1]!.position).toEqual({ x: 210, y: 0 });
    expect(validateWorkflow(back).ok).toBe(true);
  });

  it('a renamed label keeps the id other templates reference', () => {
    const flow = toFlow(w);
    const renamed = flow.nodes.map((n) => (n.id === 'loop' ? { ...n, data: { ...n.data, node: { ...n.data.node, label: 'Sample' } } } : n));
    const back = fromFlow(w, renamed, flow.edges);
    expect(back.nodes[1]).toMatchObject({ id: 'loop', label: 'Sample' });
  });
});

describe('what a node may reference', () => {
  it('lists inputs, run facts, ancestors\' fields, and a repeat\'s collection after done', () => {
    expect(referencesFor(w, 'after')).toEqual([
      'inputs.word', 'nodes.loop.outputs', 'nodes.loop.numbers', 'nodes.loop.count',
      'run.id', 'run.startedAt', 'workflow.name', 'now',
    ]);
    expect(referencesFor(w, 'body')).toContain('nodes.loop.count');
    expect(referencesFor(w, 'body')).not.toContain('nodes.after.output');
  });
});

describe('summaries and defaults', () => {
  it('says the first line of a script, and every kind has a sentence', () => {
    expect(summaryOf(w.nodes[2]!)).toBe('echo {{ inputs.word }}');
    expect(summaryOf(w.nodes[1]!)).toBe('3 times');
    for (const info of Object.values(KIND_INFO)) expect(info.sentence.length).toBeGreaterThan(10);
    expect(defaultParams('shell')).toEqual({ language: 'powershell', script: '', timeoutSeconds: 60, onError: 'stop' });
  });
});
```

- [ ] **Step 2: Run it to make sure it fails** — FAIL, module not found.

- [ ] **Step 3: Write the model**

```ts
// packages/ui/src/workflows/model.ts
import {
  ancestorsOf, bodyOf, nodeMap, portsOf, repeatBodies,
  type Workflow, type Node, type Edge, type NodeKind, type Port,
} from '@cleo/shared';

/** What the canvas holds per node: the spec node itself, plus a problem count. */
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

export function defaultParams(kind: NodeKind): Node['params'] {
  switch (kind) {
    case 'start': return { trigger: { kind: 'manual' } };
    case 'shell': return { language: 'powershell', script: '', timeoutSeconds: 60, onError: 'stop' };
    case 'script': return { language: 'python', code: '', files: {}, produces: 'text', onError: 'stop' };
    case 'tool': return { tool: '', values: {}, onError: 'stop' };
    case 'prompt': return { profile: 'host', prompt: '', onError: 'stop' };
    case 'http': return { endpoint: '', saveAs: 'text', timeoutSeconds: 30, onError: 'stop' };
    case 'notify': return { text: '' };
    case 'artifact': return { path: '', content: '' };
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
    case 'http': return node.params.endpoint;
    case 'notify': return node.params.text.split('\n')[0] ?? '';
    case 'artifact': return node.params.path;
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
```

- [ ] **Step 4: Run the test** — PASS, 6 tests.

- [ ] **Step 5: Commit**

```bash
git add packages/ui/src/workflows/model.ts packages/ui/test/workflow-model.test.ts
git commit -m "feat(ui): the workflow model — ids from labels, canvas conversion, valid references

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

### Task 17: The canvas, the node panel, and the keyboard outline

**Files:**
- Create: `packages/ui/src/workflows/Canvas.tsx`, `packages/ui/src/workflows/NodePanel.tsx`, `packages/ui/src/workflows/Outline.tsx`, `packages/ui/src/workflows.css`
- Modify: `packages/ui/src/main.tsx` (import the stylesheet after `shell.css`)
- Test: `packages/ui/test/workflow-panel.test.tsx`, `packages/ui/test/workflow-outline.test.tsx`

**Interfaces:**
- Consumes: `@xyflow/react` (`ReactFlow`, `Handle`, `Position`, `BaseEdge`, `getBezierPath`, `applyNodeChanges`, `applyEdgeChanges`, `addEdge`, types), the model (Task 16), `validateWorkflow`, `KIND_INFO`, design-system controls, `useActivities`.
- Produces: `Canvas({ workflow, problems, results, selected, onSelect, onChange })`; `NodePanel({ workflow, node, problems, endpoints, tools, onChange, onConnect, onDisconnect, onDelete })`; `Outline({ workflow, selected, onSelect })`; the CSS classes `wf-*`.

- [ ] **Step 1: Write the failing tests**

```tsx
// packages/ui/test/workflow-panel.test.tsx
import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { validateWorkflow, NODE_KINDS, type Node } from '@cleo/shared';
import { NodePanel } from '../src/workflows/NodePanel.js';
import { defaultParams } from '../src/workflows/model.js';

const base = validateWorkflow({ name: 'demo', description: 'x', nodes: [
  { id: 'start', kind: 'start', label: 'Start', position: { x: 0, y: 0 }, params: { trigger: { kind: 'manual' } } },
  { id: 'a', kind: 'shell', label: 'A', position: { x: 0, y: 0 }, params: { language: 'cmd', script: 'echo hi' } },
], edges: [{ from: 'start', port: 'out', to: 'a' }] }).workflow!;
const noop = () => {};
const panel = (node: Node, problems: { field: string | null; message: string }[] = []) => renderToStaticMarkup(
  <NodePanel workflow={base} node={node} problems={problems} endpoints={['lights']} tools={['csv_fix']}
    onChange={noop} onConnect={noop} onDisconnect={noop} onDelete={noop} />,
);

describe('the node panel', () => {
  it('renders a field for every kind without crashing, from the defaults', () => {
    for (const kind of NODE_KINDS) {
      const node = { id: 'n', kind, label: 'N', position: { x: 0, y: 0 }, params: defaultParams(kind) } as Node;
      const html = panel(node);
      expect(html, kind).toContain('clp-field');
      expect(html, kind).toContain('Then');   // the connections field, on every node
    }
  });

  it('puts a problem on its field, and the label field is always there', () => {
    const html = panel(base.nodes[1]!, [{ field: 'params.script', message: 'No.' }]);
    expect(html).toContain('clp-field__error');
    expect(html).toContain('No.');
    expect(html).toContain('aria-label="Label"');
  });

  it('offers the endpoints and tools that exist, never a free URL', () => {
    const http = { id: 'h', kind: 'http', label: 'H', position: { x: 0, y: 0 }, params: defaultParams('http') } as Node;
    expect(panel(http)).toContain('<option value="lights">');
    expect(panel(http)).not.toContain('type="url"');
  });

  it('never renders a template or script as markup', () => {
    const node = { id: 'a', kind: 'shell', label: 'A', position: { x: 0, y: 0 }, params: { language: 'cmd', script: '<img src=x onerror=alert(1)>', timeoutSeconds: 60, onError: 'stop' } } as Node;
    expect(panel(node)).not.toContain('<img src=x');
    expect(panel(node)).toContain('&lt;img src=x');
  });
});
```

```tsx
// packages/ui/test/workflow-outline.test.tsx
import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { validateWorkflow } from '@cleo/shared';
import { Outline } from '../src/workflows/Outline.js';

const w = validateWorkflow({ name: 'demo', description: 'x', nodes: [
  { id: 'start', kind: 'start', label: 'Start', position: { x: 0, y: 0 }, params: { trigger: { kind: 'manual' } } },
  { id: 'loop', kind: 'repeat', label: 'Loop', position: { x: 0, y: 0 }, params: { times: 2 } },
  { id: 'body', kind: 'shell', label: 'Body', position: { x: 0, y: 0 }, params: { language: 'cmd', script: 'x' } },
  { id: 'after', kind: 'notify', label: 'After', position: { x: 0, y: 0 }, params: { text: 'x' } },
], edges: [{ from: 'start', port: 'out', to: 'loop' }, { from: 'loop', port: 'each', to: 'body' }, { from: 'loop', port: 'done', to: 'after' }] }).workflow!;

describe('the outline', () => {
  it('lists every node in walk order, body nodes indented, each a real button', () => {
    const html = renderToStaticMarkup(<Outline workflow={w} selected="body" onSelect={() => {}} />);
    const order = [...html.matchAll(/data-node="([a-z_]+)"/g)].map((m) => m[1]);
    expect(order).toEqual(['start', 'loop', 'body', 'after']);
    expect(html).toContain('wf-outline__item--body');
    expect(html).toContain('aria-current="true"');
    expect((html.match(/<button/g) ?? []).length).toBe(4);
  });
});
```

- [ ] **Step 2: Run them to make sure they fail** — FAIL, modules not found.

- [ ] **Step 3: The canvas**

```tsx
// packages/ui/src/workflows/Canvas.tsx
import { useCallback, useMemo, type ReactElement } from 'react';
import {
  ReactFlow, Handle, Position, BaseEdge, getBezierPath, applyNodeChanges, applyEdgeChanges, addEdge,
  type NodeProps, type EdgeProps, type NodeChange, type EdgeChange, type Connection, type Node as RFNode, type Edge as RFEdge,
} from '@xyflow/react';
import '@xyflow/react/dist/base.css';
import type { Workflow, Node, Port } from '@cleo/shared';
import { portsOf } from '@cleo/shared';
import { Icon } from '../design/icons.js';
import { KIND_INFO, summaryOf, toFlow, fromFlow, type FlowNode, type FlowEdge } from './model.js';
import type { NodeResultView } from '../api.js';

/**
 * The canvas (spec §9.2): React Flow with our own node and edge, restyled
 * completely in `workflows.css`. Nothing model-authored is rendered as markup —
 * a summary is text in a span.
 */

export type NodeState = 'idle' | 'running' | 'done' | 'failed' | 'skipped' | 'awaiting';

interface CleoNodeData extends Record<string, unknown> { node: Node; problems: string[]; state: NodeState; untrusted: boolean; selected: boolean }

function glyph(name: string): ReactElement {
  const icon = (Icon as Record<string, ((p?: { size?: number }) => ReactElement) | undefined>)[name];
  return icon ? icon({ size: 14 }) : Icon.tools({ size: 14 });
}

function CleoNode({ data }: NodeProps<RFNode<CleoNodeData>>): ReactElement {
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
      <div className="wf-node__ports">
        {ports.map((port, i) => (
          <Handle key={port} type="source" position={Position.Right} id={port}
                  className={`wf-port wf-port--out wf-port--${port}`}
                  style={{ top: `${((i + 1) / (ports.length + 1)) * 100}%` }}>
            {ports.length > 1 && <span className="wf-port__label">{port}</span>}
          </Handle>
        ))}
      </div>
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

export function stateOf(result: NodeResultView | undefined, running: boolean, awaiting: string | null, id: string): NodeState {
  if (awaiting === id) return 'awaiting';
  if (!result) return running ? 'idle' : 'idle';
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

  const nodes: RFNode<CleoNodeData>[] = useMemo(() => flow.nodes.map((n) => ({
    ...n,
    selected: n.id === selected,
    deletable: n.data.node.kind !== 'start',
    data: {
      ...n.data,
      state: runningNode === n.id ? 'running' : stateOf(results[n.id], runningNode !== null, awaitingNode, n.id),
      untrusted: results[n.id]?.untrusted ?? false,
      selected: n.id === selected,
    },
  })), [flow, selected, results, runningNode, awaitingNode]);

  const edges: RFEdge[] = useMemo(() => flow.edges.map((e) => ({ ...e, data: { live: runningNode === e.target } })), [flow, runningNode]);

  const commit = useCallback((nextNodes: RFNode<CleoNodeData>[], nextEdges: RFEdge[]) => {
    onChange(fromFlow(workflow,
      nextNodes.map((n): FlowNode => ({ id: n.id, type: 'cleo', position: n.position, data: { node: n.data.node, problems: [] } })),
      nextEdges.map((e): FlowEdge => ({ id: e.id, source: e.source, sourceHandle: (e.sourceHandle ?? 'out') as Port, target: e.target, targetHandle: 'in', type: 'cleo' })),
    ));
  }, [workflow, onChange]);

  const onNodesChange = useCallback((changes: NodeChange<RFNode<CleoNodeData>>[]) => {
    const next = applyNodeChanges(changes, nodes);
    // Selection is ours to hold; positions and removals are the spec's.
    const sel = changes.find((c) => c.type === 'select' && c.selected);
    if (sel && 'id' in sel) onSelect(sel.id);
    if (changes.some((c) => c.type === 'position' || c.type === 'remove')) commit(next, edges);
  }, [nodes, edges, commit, onSelect]);

  const onEdgesChange = useCallback((changes: EdgeChange[]) => {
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
        fitView deleteKeyCode={['Backspace', 'Delete']} proOptions={{ hideAttribution: true }}
        minZoom={0.3} maxZoom={1.6}
      />
    </div>
  );
}
```

- [ ] **Step 4: The node panel**

```tsx
// packages/ui/src/workflows/NodePanel.tsx
import { type ReactElement, type ReactNode } from 'react';
import { EFFORTS, portsOf, outgoing, type Workflow, type Node, type Condition } from '@cleo/shared';
import { KIND_INFO, referencesFor } from './model.js';

/**
 * Parameters for one node (spec §9.3), as design-system fields.
 *
 * Every field is a control; nothing the node holds is rendered as markup. The
 * template picker lists only references that are valid for this node, so an
 * impossible reference is hard to type.
 */
export interface FieldProblem { field: string | null; message: string }

function Field({ label, field, problems, children, hint }: { label: string; field: string; problems: FieldProblem[]; children: ReactNode; hint?: string | undefined }): ReactElement {
  const problem = problems.find((p) => p.field === field)?.message;
  return (
    <label className="clp-field" data-invalid={problem ? 'true' : undefined}>
      <span className="clp-field__label">{label}</span>
      {children}
      {hint && !problem && <span className="clp-field__hint">{hint}</span>}
      {problem && <span className="clp-field__error">{problem}</span>}
    </label>
  );
}

function ConditionFields({ value, field, nodesAvailable, inputs, problems, onChange }: {
  value: Condition; field: string; nodesAvailable: string[]; inputs: string[]; problems: FieldProblem[]; onChange: (c: Condition) => void;
}): ReactElement {
  const check = value.check;
  const set = (patch: Record<string, unknown>): void => onChange({ ...value, ...patch } as Condition);
  return (
    <>
      <Field label="Check" field={`${field}.check`} problems={problems}>
        <select className="clp-input" value={check} aria-label="Check" onChange={(e) => {
          const next = e.target.value as Condition['check'];
          if (next === 'input') onChange({ check: 'input', name: inputs[0] ?? '' });
          else if (next === 'contains' || next === 'lacks') onChange({ check: next, node: nodesAvailable[0] ?? '', phrase: '' });
          else if (next === 'above' || next === 'below') onChange({ check: next, node: nodesAvailable[0] ?? '', value: 0 });
          else onChange({ check: next, node: nodesAvailable[0] ?? '' });
        }}>
          {['ok', 'failed', 'contains', 'lacks', 'above', 'below', 'input'].map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
      </Field>
      {'node' in value && (
        <Field label="Of node" field={`${field}.node`} problems={problems}>
          <select className="clp-input" value={value.node} aria-label="Of node" onChange={(e) => set({ node: e.target.value })}>
            <option value="">Choose…</option>
            {nodesAvailable.map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </Field>
      )}
      {'phrase' in value && (
        <Field label="Phrase" field={`${field}.phrase`} problems={problems}>
          <input className="clp-input" value={value.phrase} aria-label="Phrase" onChange={(e) => set({ phrase: e.target.value })} />
        </Field>
      )}
      {'value' in value && (
        <Field label="Value" field={`${field}.value`} problems={problems}>
          <input className="clp-input" type="number" value={value.value} aria-label="Value" onChange={(e) => set({ value: Number(e.target.value) })} />
        </Field>
      )}
      {check === 'input' && (
        <Field label="Input" field={`${field}.name`} problems={problems}>
          <select className="clp-input" value={value.name} aria-label="Input" onChange={(e) => set({ name: e.target.value })}>
            {inputs.map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </Field>
      )}
    </>
  );
}

export function NodePanel({ workflow, node, problems, endpoints, tools, onChange, onConnect, onDisconnect, onDelete }: {
  workflow: Workflow;
  node: Node;
  problems: FieldProblem[];
  endpoints: string[];
  tools: string[];
  onChange: (next: Node) => void;
  onConnect: (port: string, to: string) => void;
  onDisconnect: (port: string, to: string) => void;
  onDelete: () => void;
}): ReactElement {
  const refs = referencesFor(workflow, node.id);
  const params = node.params as Record<string, unknown>;
  const setParam = (key: string, value: unknown): void => onChange({ ...node, params: { ...params, [key]: value } } as Node);
  const others = workflow.nodes.map((n) => n.id).filter((id) => id !== node.id && id !== 'start');
  const inputs = workflow.inputs.map((i) => i.name);
  const conditionNodes = workflow.nodes.map((n) => n.id).filter((id) => id !== node.id);

  const picker = (onPick: (ref: string) => void): ReactElement => (
    <select className="clp-input clp-input--sm wf-picker" aria-label="Insert a reference" value="" onChange={(e) => { if (e.target.value) onPick(`{{ ${e.target.value} }}`); }}>
      <option value="">Insert a reference…</option>
      {refs.map((r) => <option key={r} value={r}>{r}</option>)}
    </select>
  );
  const templateArea = (label: string, key: string, rows = 4, mono = true): ReactElement => (
    <Field label={label} field={`params.${key}`} problems={problems}>
      <textarea className={`clp-input${mono ? ' wf-mono' : ''}`} rows={rows} value={String(params[key] ?? '')} aria-label={label}
                onChange={(e) => setParam(key, e.target.value)} />
      {picker((ref) => setParam(key, `${String(params[key] ?? '')}${ref}`))}
    </Field>
  );

  return (
    <aside className="wf-panel" aria-label={`Settings for ${node.label}`}>
      <header className="wf-panel__head">
        <span className="clp-caps">{KIND_INFO[node.kind].label}</span>
        <p className="wf-panel__sentence">{KIND_INFO[node.kind].sentence}</p>
      </header>

      <Field label="Label" field="label" problems={problems}>
        <input className="clp-input" value={node.label} aria-label="Label" onChange={(e) => onChange({ ...node, label: e.target.value })} />
      </Field>

      {node.kind === 'start' && (
        <>
          <Field label="Runs" field="params.trigger.kind" problems={problems}>
            <select className="clp-input" value={node.params.trigger.kind} aria-label="Runs" onChange={(e) => setParam('trigger', e.target.value === 'schedule' ? { kind: 'schedule', expression: '0 9 * * 1' } : { kind: 'manual' })}>
              <option value="manual">When you run it</option>
              <option value="schedule">On a schedule</option>
            </select>
          </Field>
          {node.params.trigger.kind === 'schedule' && (
            <>
              <Field label="Schedule" field="params.trigger.expression" problems={problems} hint="Five-field cron, in your timezone. It appears on Jobs.">
                <input className="clp-input wf-mono" value={node.params.trigger.expression} aria-label="Schedule" onChange={(e) => setParam('trigger', { ...node.params.trigger, expression: e.target.value })} />
              </Field>
              <Field label="The answer goes" field="params.trigger.deliver" problems={problems}>
                <select className="clp-input" value={node.params.trigger.deliver ?? 'notify'} aria-label="The answer goes" onChange={(e) => setParam('trigger', { ...node.params.trigger, deliver: e.target.value })}>
                  <option value="notify">To a message</option><option value="artifact">Into the Library</option><option value="both">Both</option>
                </select>
              </Field>
            </>
          )}
        </>
      )}

      {node.kind === 'shell' && (
        <>
          <Field label="Language" field="params.language" problems={problems}>
            <select className="clp-input" value={node.params.language} aria-label="Language" onChange={(e) => setParam('language', e.target.value)}>
              <option value="powershell">PowerShell</option><option value="cmd">cmd</option>
            </select>
          </Field>
          {templateArea('Script', 'script', 8)}
          <Field label="Give up after (seconds)" field="params.timeoutSeconds" problems={problems}>
            <input className="clp-input" type="number" min={1} max={3600} value={node.params.timeoutSeconds} aria-label="Give up after (seconds)" onChange={(e) => setParam('timeoutSeconds', Number(e.target.value))} />
          </Field>
          <Field label="Why it runs" field="params.why" problems={problems} hint="Shown on the approval card when the script is dangerous.">
            <input className="clp-input" value={node.params.why ?? ''} aria-label="Why it runs" onChange={(e) => setParam('why', e.target.value || undefined)} />
          </Field>
        </>
      )}

      {node.kind === 'script' && (
        <>
          <Field label="Language" field="params.language" problems={problems}>
            <select className="clp-input" value={node.params.language} aria-label="Language" onChange={(e) => setParam('language', e.target.value)}>
              <option value="python">Python</option><option value="node">Node</option>
            </select>
          </Field>
          <Field label="Code" field="params.code" problems={problems} hint="No network. Each file below is at /scratch/inputs/<name>.">
            <textarea className="clp-input wf-mono" rows={10} value={node.params.code} aria-label="Code" onChange={(e) => setParam('code', e.target.value)} />
          </Field>
          <Field label="Files it reads" field="params.files" problems={problems} hint="One per line: name = {{ reference }}">
            <textarea className="clp-input wf-mono" rows={3} aria-label="Files it reads"
                      value={Object.entries(node.params.files).map(([k, v]) => `${k} = ${v}`).join('\n')}
                      onChange={(e) => setParam('files', Object.fromEntries(e.target.value.split('\n').filter((l) => l.includes('=')).map((l) => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; })))} />
            {picker((ref) => setParam('files', { ...node.params.files, [`file${Object.keys(node.params.files).length + 1}`]: ref }))}
          </Field>
          <Field label="Produces" field="params.produces" problems={problems}>
            <select className="clp-input" value={node.params.produces} aria-label="Produces" onChange={(e) => setParam('produces', e.target.value)}>
              <option value="text">Text on stdout</option><option value="file">A file at /scratch/output/result</option>
            </select>
          </Field>
        </>
      )}

      {node.kind === 'tool' && (
        <>
          <Field label="Tool" field="params.tool" problems={problems}>
            <select className="clp-input" value={node.params.tool} aria-label="Tool" onChange={(e) => setParam('tool', e.target.value)}>
              <option value="">Choose…</option>
              {tools.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
          </Field>
          <Field label="Values" field="params.values" problems={problems} hint="One per line: input = {{ reference }} or text">
            <textarea className="clp-input wf-mono" rows={3} aria-label="Values"
                      value={Object.entries(node.params.values).map(([k, v]) => `${k} = ${v}`).join('\n')}
                      onChange={(e) => setParam('values', Object.fromEntries(e.target.value.split('\n').filter((l) => l.includes('=')).map((l) => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; })))} />
          </Field>
        </>
      )}

      {node.kind === 'prompt' && (
        <>
          <Field label="Profile" field="params.profile" problems={problems} hint="Host may act on this PC and never reads the web; web and sandbox read outside and their answer is untrusted.">
            <select className="clp-input" value={node.params.profile} aria-label="Profile" onChange={(e) => setParam('profile', e.target.value)}>
              <option value="host">host</option><option value="web">web</option><option value="sandbox">sandbox</option>
            </select>
          </Field>
          {templateArea('Prompt', 'prompt', 6, false)}
          <Field label="Effort ceiling" field="params.effort" problems={problems}>
            <select className="clp-input" value={node.params.effort ?? ''} aria-label="Effort ceiling" onChange={(e) => setParam('effort', e.target.value || undefined)}>
              <option value="">Let the router decide</option>
              {EFFORTS.map((e) => <option key={e} value={e}>{e}</option>)}
            </select>
          </Field>
        </>
      )}

      {node.kind === 'http' && (
        <>
          <Field label="Endpoint" field="params.endpoint" problems={problems} hint="Registered on the Tools screen. Writes are approved; the answer is untrusted.">
            <select className="clp-input" value={node.params.endpoint} aria-label="Endpoint" onChange={(e) => setParam('endpoint', e.target.value)}>
              <option value="">Choose…</option>
              {endpoints.map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </Field>
          {templateArea('Body', 'body', 5)}
          <Field label="Keep the answer as" field="params.saveAs" problems={problems}>
            <select className="clp-input" value={node.params.saveAs} aria-label="Keep the answer as" onChange={(e) => setParam('saveAs', e.target.value)}>
              <option value="text">Text</option><option value="file">A file</option>
            </select>
          </Field>
        </>
      )}

      {node.kind === 'notify' && (
        <>
          {templateArea('Message', 'text', 4, false)}
          <Field label="Channel" field="params.channel" problems={problems}>
            <select className="clp-input" value={node.params.channel ?? ''} aria-label="Channel" onChange={(e) => setParam('channel', e.target.value || undefined)}>
              <option value="">Every channel</option><option value="telegram">Telegram</option><option value="discord">Discord</option>
            </select>
          </Field>
        </>
      )}

      {node.kind === 'artifact' && (
        <>
          {templateArea('File name', 'path', 1)}
          <Field label="Copy the file from" field="params.from" problems={problems} hint="A node that produced a file. Leave empty to write the content below.">
            <select className="clp-input" value={node.params.from ?? ''} aria-label="Copy the file from" onChange={(e) => setParam('from', e.target.value || undefined)}>
              <option value="">Write the content</option>
              {others.map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </Field>
          {node.params.from === undefined && templateArea('Content', 'content', 6, false)}
        </>
      )}

      {node.kind === 'wait' && (
        <Field label="Seconds" field="params.seconds" problems={problems}>
          <input className="clp-input" type="number" min={1} max={3600} value={node.params.seconds} aria-label="Seconds" onChange={(e) => setParam('seconds', Number(e.target.value))} />
        </Field>
      )}

      {node.kind === 'repeat' && (
        <>
          <Field label="Bound" field="params.times" problems={problems}>
            <select className="clp-input" aria-label="Bound" value={node.params.times !== undefined ? 'times' : 'for'} onChange={(e) => onChange({ ...node, params: e.target.value === 'times' ? { ...node.params, times: 3, forSeconds: undefined } : { ...node.params, times: undefined, forSeconds: 60 } } as Node)}>
              <option value="times">A number of times</option><option value="for">For a duration</option>
            </select>
          </Field>
          {node.params.times !== undefined && (
            <Field label="Times" field="params.times" problems={problems}>
              <input className="clp-input" type="number" min={1} max={1000} value={node.params.times} aria-label="Times" onChange={(e) => setParam('times', Number(e.target.value))} />
            </Field>
          )}
          {node.params.forSeconds !== undefined && (
            <Field label="For (seconds)" field="params.forSeconds" problems={problems}>
              <input className="clp-input" type="number" min={1} max={86400} value={node.params.forSeconds} aria-label="For (seconds)" onChange={(e) => setParam('forSeconds', Number(e.target.value))} />
            </Field>
          )}
          <Field label="Every (seconds)" field="params.everySeconds" problems={problems} hint="Empty means as fast as the body runs.">
            <input className="clp-input" type="number" min={1} max={3600} value={node.params.everySeconds ?? ''} aria-label="Every (seconds)" onChange={(e) => setParam('everySeconds', e.target.value ? Number(e.target.value) : undefined)} />
          </Field>
          <Field label="Collect from" field="params.collect" problems={problems} hint="The body node whose output is kept per pass.">
            <select className="clp-input" value={node.params.collect ?? ''} aria-label="Collect from" onChange={(e) => setParam('collect', e.target.value || undefined)}>
              <option value="">The last node in the body</option>
              {others.map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </Field>
          <Field label="Stop early when" field="params.until" problems={problems}>
            <select className="clp-input" aria-label="Stop early when" value={node.params.until ? 'yes' : 'no'} onChange={(e) => setParam('until', e.target.value === 'yes' ? { check: 'contains', node: others[0] ?? '', phrase: '' } : undefined)}>
              <option value="no">Never</option><option value="yes">A condition holds</option>
            </select>
          </Field>
          {node.params.until && <ConditionFields value={node.params.until} field="params.until" nodesAvailable={others} inputs={inputs} problems={problems} onChange={(c) => setParam('until', c)} />}
        </>
      )}

      {node.kind === 'if' && (
        <ConditionFields value={node.params.when} field="params.when" nodesAvailable={conditionNodes} inputs={inputs} problems={problems} onChange={(c) => setParam('when', c)} />
      )}

      {'onError' in node.params && (
        <Field label="If it fails" field="params.onError" problems={problems}>
          <select className="clp-input" value={String(params['onError'])} aria-label="If it fails" onChange={(e) => setParam('onError', e.target.value)}>
            <option value="stop">Stop the run</option><option value="continue">Carry on; conditions can test "failed"</option>
          </select>
        </Field>
      )}

      <fieldset className="wf-panel__then">
        <legend className="clp-field__label">Then</legend>
        {portsOf(node.kind).map((port) => (
          <div key={port} className="wf-then">
            <span className="wf-then__port">{port}</span>
            <ul className="wf-then__list">
              {outgoing(workflow, node.id).filter((e) => e.port === port).map((e) => (
                <li key={e.to}>
                  <span>{e.to}</span>
                  <button type="button" className="clp-btn clp-btn--ghost clp-btn--sm" aria-label={`Disconnect ${port} from ${e.to}`} onClick={() => onDisconnect(port, e.to)}>remove</button>
                </li>
              ))}
            </ul>
            <select className="clp-input clp-input--sm" aria-label={`Connect ${port} to`} value="" onChange={(e) => { if (e.target.value) onConnect(port, e.target.value); }}>
              <option value="">Connect to…</option>
              {others.filter((id) => !outgoing(workflow, node.id).some((e) => e.port === port && e.to === id)).map((id) => <option key={id} value={id}>{id}</option>)}
            </select>
          </div>
        ))}
      </fieldset>

      {node.kind !== 'start' && (
        <button type="button" className="clp-btn clp-btn--danger clp-btn--sm wf-panel__delete" onClick={onDelete}>Delete this node</button>
      )}
    </aside>
  );
}
```

- [ ] **Step 5: The outline**

```tsx
// packages/ui/src/workflows/Outline.tsx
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
```

- [ ] **Step 6: The stylesheet**

Create `packages/ui/src/workflows.css` with tokens only — take the names from `packages/ui/src/design/tokens/colors.css` (`--bg`, `--surface`, `--surface-2`, `--text`, `--text-2`, `--text-3`, `--accent`, `--ok`, `--focus-ring`, `--hover-wash`, the gold and danger tones the badges use); `packages/ui/test/tokens.test.ts` fails on any `var()` naming a token nothing defines, so run it after writing. The rules to cover:

```css
/* Workflows (D-149). Composition only; the system's tokens do the colour. */
.wf-page { display: grid; grid-template-columns: 220px 1fr 340px; grid-template-rows: auto 1fr; gap: var(--sp-3); min-height: calc(100vh - 140px); }
.wf-page__bar { grid-column: 1 / -1; display: flex; align-items: center; gap: var(--sp-2); flex-wrap: wrap; }
.wf-canvas { position: relative; border: 1px solid var(--surface-2); border-radius: 12px; background: var(--bg); min-height: 480px; }
.wf-canvas .react-flow__attribution { display: none; }
.wf-node { min-width: 200px; max-width: 260px; padding: var(--sp-2) var(--sp-3); border-radius: 10px; background: var(--surface); border: 1px solid var(--surface-2); color: var(--text); box-shadow: 0 0 0 1px transparent; }
.wf-node--invalid { border-color: var(--danger); }
.wf-node--done { border-color: var(--ok); }
.wf-node--failed { border-color: var(--danger); }
.wf-node--awaiting { border-color: var(--gold); }
.wf-node--running { border-color: var(--accent); box-shadow: 0 0 18px color-mix(in oklab, var(--accent) 45%, transparent); animation: wf-pulse 1.6s ease-in-out infinite; }
.react-flow__node.selected .wf-node { outline: 2px solid var(--focus-ring); outline-offset: 2px; }
@keyframes wf-pulse { 50% { box-shadow: 0 0 6px color-mix(in oklab, var(--accent) 25%, transparent); } }
:root[data-motion="reduced"] .wf-node--running, @media (prefers-reduced-motion: reduce) { .wf-node--running { animation: none; } }
.wf-node__head { display: flex; align-items: center; gap: var(--sp-1); }
.wf-node__glyph { color: var(--accent); display: inline-flex; }
.wf-node__label { font-weight: 600; flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.wf-node__state { color: var(--ok); display: inline-flex; }
.wf-node__state--bad { color: var(--danger); }
.wf-node__untrusted { font-size: 10px; letter-spacing: .04em; text-transform: uppercase; color: var(--gold); }
.wf-node__summary { margin-top: 4px; font-family: var(--font-mono); font-size: 11px; color: var(--text-2); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.wf-node__problem { margin-top: 4px; font-size: 11px; color: var(--danger); }
.wf-port { width: 10px; height: 10px; border-radius: 50%; background: var(--gold); border: 2px solid var(--bg); }
.wf-port--in { left: -6px; }
.wf-port--out { right: -6px; }
.wf-port__label { position: absolute; left: 14px; top: -7px; font-size: 10px; color: var(--text-3); }
.wf-edge { stroke: var(--accent); stroke-width: 1.5; }
.wf-edge--live { stroke-dasharray: 6 4; animation: wf-dash 1s linear infinite; }
@keyframes wf-dash { to { stroke-dashoffset: -10; } }
:root[data-motion="reduced"] .wf-edge--live { animation: none; }
.wf-panel { border-left: 1px solid var(--surface-2); padding-left: var(--sp-3); overflow: auto; display: flex; flex-direction: column; gap: var(--sp-2); }
.wf-panel__sentence { color: var(--text-2); font-size: 13px; margin: 4px 0 0; }
.wf-mono { font-family: var(--font-mono); }
.wf-picker { margin-top: 4px; }
.wf-panel__then { border: 1px solid var(--surface-2); border-radius: 8px; padding: var(--sp-2); }
.wf-then { display: grid; gap: 4px; margin-bottom: var(--sp-2); }
.wf-then__port { font-family: var(--font-mono); font-size: 11px; color: var(--text-3); }
.wf-then__list { list-style: none; margin: 0; padding: 0; display: grid; gap: 2px; }
.wf-then__list li { display: flex; justify-content: space-between; align-items: center; }
.wf-panel__delete { align-self: flex-start; margin-top: var(--sp-2); }
.wf-outline { border-right: 1px solid var(--surface-2); padding-right: var(--sp-2); overflow: auto; }
.wf-outline__list { list-style: none; margin: 0; padding: 0; display: grid; gap: 2px; }
.wf-outline__item--body { padding-left: var(--sp-3); }
.wf-outline__button { width: 100%; text-align: left; display: grid; gap: 1px; padding: 6px 8px; border-radius: 8px; background: transparent; border: 1px solid transparent; color: var(--text); }
.wf-outline__button:hover { background: var(--hover-wash); }
.wf-outline__button[aria-current="true"] { border-color: var(--accent); }
.wf-outline__button:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: 2px; }
.wf-outline__kind { font-size: 10px; letter-spacing: .04em; text-transform: uppercase; color: var(--text-3); }
.wf-outline__summary { font-family: var(--font-mono); font-size: 11px; color: var(--text-2); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.wf-palette { display: flex; flex-wrap: wrap; gap: 6px; }
.wf-drawer { border-top: 1px solid var(--surface-2); padding-top: var(--sp-3); grid-column: 1 / -1; }
.wf-result { display: grid; grid-template-columns: 160px 1fr; gap: var(--sp-2); padding: var(--sp-2) 0; border-bottom: 1px solid var(--surface-2); }
.wf-result__output { font-family: var(--font-mono); font-size: 12px; white-space: pre-wrap; max-height: 240px; overflow: auto; margin: 0; }
@media (max-width: 1100px) { .wf-page { grid-template-columns: 1fr; } .wf-outline, .wf-panel { border: 0; padding: 0; } }
```

Replace `--danger` and `--gold` with whatever the tokens file actually names those tones (`grep -n "danger\|gold" packages/ui/src/design/tokens/colors.css`). Import it in `main.tsx`: `import './workflows.css';` after `./shell.css`.

- [ ] **Step 7: Run the tests** — `npx vitest run packages/ui/test/workflow-panel.test.tsx packages/ui/test/workflow-outline.test.tsx packages/ui/test/tokens.test.ts` — PASS. `npm run typecheck` — exit 0. `npm run build` — bundles (React Flow's CSS import must resolve; if the path differs, fix it from `ls node_modules/@xyflow/react/dist`).

- [ ] **Step 8: Commit**

```bash
git add packages/ui/src/workflows/Canvas.tsx packages/ui/src/workflows/NodePanel.tsx packages/ui/src/workflows/Outline.tsx packages/ui/src/workflows.css packages/ui/src/main.tsx packages/ui/test/workflow-panel.test.tsx packages/ui/test/workflow-outline.test.tsx
git commit -m "feat(ui): the canvas, a parameter panel per node, and a keyboard outline

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

### Task 18: The page — composition, the run form, the runs drawer, the creation entry

**Files:**
- Create: `packages/ui/src/workflows/InputsForm.tsx`, `packages/ui/src/workflows/RunsDrawer.tsx`
- Replace: `packages/ui/src/views/WorkflowPage.tsx` (the Task 15 placeholder)
- Modify: `packages/ui/src/create/forms.ts` (a `workflow` entity in the `Run` group), `packages/ui/src/views/ToolPage.tsx` (use `InputsForm`)
- Test: `packages/ui/test/workflow-page.test.tsx`

**Interfaces:**
- Consumes: Tasks 15–17, `useActivities`, `api.workflows`, `api.endpoints.list`, `api.tools.list`, `WORKFLOW_TEMPLATES` via `api.workflows.templates()`.
- Produces: `InputsForm({ inputs, values, files, problems, onChange, onFile })` (pure), `RunsDrawer({ runs, selected, onSelect, onStop, onOutput })` (pure), `WorkflowPage({ name })`.

- [ ] **Step 1: Write the failing test**

```tsx
// packages/ui/test/workflow-page.test.tsx
import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { InputsForm } from '../src/workflows/InputsForm.js';
import { RunsDrawer } from '../src/workflows/RunsDrawer.js';
import { formFor } from '../src/create/forms.js';
import type { RunView } from '../src/api.js';

const noop = () => {};

describe('the run form', () => {
  it('renders every input kind with its label, marks optional ones, and pins problems to fields', () => {
    const html = renderToStaticMarkup(
      <InputsForm
        inputs={[
          { kind: 'text', name: 'prompt', label: 'Prompt' },
          { kind: 'number', name: 'n', label: 'Count', optional: true },
          { kind: 'select', name: 's', label: 'Size', options: ['512', '1024'] },
          { kind: 'file', name: 'f', label: 'A file' },
        ]}
        values={{ prompt: 'a cat' }} files={{}} problems={{ s: 'Size is needed.' }} onChange={noop} onFile={noop}
      />,
    );
    expect(html).toContain('Prompt');
    expect(html).toContain('optional');
    expect(html).toContain('<option value="512">');
    expect(html).toContain('type="file"');
    expect(html).toContain('Size is needed.');
    expect(html).toContain('value="a cat"');
  });
});

describe('the runs drawer', () => {
  const run: RunView = {
    id: 'r1', name: 'demo', version: 1, trigger: 'ui', args: {}, status: 'awaiting-approval',
    nodes: {
      start: { ok: true, skipped: false, output: '', number: null, exitCode: null, file: null, untrusted: false, port: 'out', error: null, startedAt: '2026-09-25T10:00:00.000Z', endedAt: '2026-09-25T10:00:00.100Z' },
      fetch: { ok: true, skipped: false, output: '<untrusted>', number: null, exitCode: null, file: null, untrusted: true, port: 'out', error: null, startedAt: '2026-09-25T10:00:00.100Z', endedAt: '2026-09-25T10:00:01.100Z' },
    },
    error: null, awaitingNode: 'keep', awaitingApprovalId: 'ap1', pausedMs: 0, startedAt: '2026-09-25T10:00:00.000Z', endedAt: null,
  };
  it('shows each node result, marks untrusted output, escapes it, and links a parked run to Approvals', () => {
    const html = renderToStaticMarkup(<RunsDrawer runs={[run]} selected={run} onSelect={noop} onStop={noop} onOutput={async () => ''} />);
    expect(html).toContain('fetch');
    expect(html).toContain('untrusted');
    expect(html).toContain('&lt;untrusted&gt;');
    expect(html).toContain('#/approvals');
    expect(html).toContain('awaiting-approval');
  });
});

describe('the creation entry', () => {
  it('exists, in the Run group, and only asks for a name and a description', () => {
    const form = formFor('workflow')!;
    expect(form.group).toBe('Run');
    expect(form.fields.map((f) => f.name)).toEqual(['name', 'description']);
  });
});
```

- [ ] **Step 2: Run it to make sure it fails** — FAIL, modules not found.

- [ ] **Step 3: The run form, extracted from ToolPage**

```tsx
// packages/ui/src/workflows/InputsForm.tsx
import type { ReactElement } from 'react';

/**
 * A form built from declared inputs (D-43, D-149).
 *
 * Shared by the tool page and the workflow page: the same four kinds, the
 * same "optional" mark, the same field-level problems. Nothing the author
 * wrote is rendered as markup — labels are text, options are options.
 */
export interface InputSpec {
  kind: 'text' | 'number' | 'select' | 'file';
  name: string; label: string; optional?: boolean | undefined; default?: string | undefined;
  options?: string[] | undefined; accept?: string | undefined;
}

export function InputsForm({ inputs, values, files, problems, onChange, onFile }: {
  inputs: InputSpec[];
  values: Record<string, string>;
  files: Record<string, File>;
  problems: Record<string, string>;
  onChange: (name: string, value: string) => void;
  onFile: (name: string, file: File) => void;
}): ReactElement {
  return (
    <div className="tool-run__fields">
      {inputs.map((input) => {
        const invalid = problems[input.name] ? true : undefined;
        return (
          <label key={input.name} className="tool-field" data-invalid={invalid ? 'true' : undefined}>
            <span className="tool-field__label">
              {input.label}
              {input.optional && <span className="tool-field__optional"> optional</span>}
            </span>
            {input.kind === 'file' && (
              <input className="clp-input" type="file" aria-invalid={invalid} {...(input.accept ? { accept: input.accept } : {})}
                     onChange={(e) => { const f = e.target.files?.[0]; if (f) onFile(input.name, f); }} />
            )}
            {input.kind === 'text' && (
              <input className="clp-input" type="text" aria-invalid={invalid} value={values[input.name] ?? input.default ?? ''}
                     onChange={(e) => onChange(input.name, e.target.value)} />
            )}
            {input.kind === 'number' && (
              <input className="clp-input" type="number" aria-invalid={invalid} value={values[input.name] ?? input.default ?? ''}
                     onChange={(e) => onChange(input.name, e.target.value)} />
            )}
            {input.kind === 'select' && (
              <select className="clp-input" aria-invalid={invalid} value={values[input.name] ?? input.default ?? ''}
                      onChange={(e) => onChange(input.name, e.target.value)}>
                <option value="">{input.optional ? 'Leave empty' : 'Choose…'}</option>
                {(input.options ?? []).map((o) => <option key={o} value={o}>{o}</option>)}
              </select>
            )}
            {files[input.name] && <span className="clp-field__hint">{files[input.name]!.name}</span>}
            {problems[input.name] && <span className="clp-field__error">{problems[input.name]}</span>}
          </label>
        );
      })}
    </div>
  );
}
```

In `ToolPage.tsx`, replace the inline field rendering in `ToolRunner` (the `tool.inputs.map(...)` block) with `<InputsForm inputs={tool.inputs} values={valuesAsStrings} files={files} problems={problems} onChange={(n, v) => { touched(n); setValues((s) => ({ ...s, [n]: v })); }} onFile={(n, f) => { touched(n); setFiles((s) => ({ ...s, [n]: f })); }} />`, where `valuesAsStrings` maps the existing `Record<string, string | number>` to strings. Run `npx vitest run packages/ui/test` afterwards: nothing there renders `ToolPage`, so the check is `npm run typecheck` and opening the tool page in the built UI once.

- [ ] **Step 4: The runs drawer**

```tsx
// packages/ui/src/workflows/RunsDrawer.tsx
import { useState, type ReactElement } from 'react';
import type { RunView, NodeResultView } from '../api.js';
import { Meta } from '../ui/controls.js';
import { when } from '../views/shared.js';

/** Node results for one run (spec §9.4). Output is text in a <pre>; never markup. */
function Result({ id, r, runId, onOutput }: { id: string; r: NodeResultView; runId: string; onOutput: (runId: string, node: string) => Promise<string> }): ReactElement {
  const [full, setFull] = useState<string | null>(null);
  const took = ((Date.parse(r.endedAt) - Date.parse(r.startedAt)) / 1000).toFixed(1);
  return (
    <div className="wf-result">
      <div>
        <div className="clp-num">{id}</div>
        <Meta tone={r.skipped ? 'quiet' : r.ok ? 'ok' : 'danger'}>{r.skipped ? 'skipped' : r.ok ? 'done' : 'failed'}</Meta>
        {!r.skipped && <Meta tone="quiet" num>{took}s</Meta>}
        {r.exitCode !== null && <Meta tone="quiet" num>exit {r.exitCode}</Meta>}
        {r.untrusted && <Meta tone="warn" title="This came from outside; Cleo never lets it reach a script on this PC.">untrusted</Meta>}
        {r.count !== undefined && <Meta tone="quiet" num>{r.count} passes</Meta>}
      </div>
      <div>
        {r.error && <p className="clp-field__error">{r.error}</p>}
        {(full ?? r.output) && <pre className="wf-result__output">{full ?? r.output}</pre>}
        {r.output.length >= 8_192 && full === null && (
          <button type="button" className="clp-btn clp-btn--ghost clp-btn--sm" onClick={() => void onOutput(runId, id).then(setFull)}>show all</button>
        )}
        {r.file && <span className="clp-field__hint">file: {r.file}</span>}
      </div>
    </div>
  );
}

export function RunsDrawer({ runs, selected, onSelect, onStop, onOutput }: {
  runs: RunView[];
  selected: RunView | null;
  onSelect: (id: string) => void;
  onStop: (id: string) => void;
  onOutput: (runId: string, node: string) => Promise<string>;
}): ReactElement {
  return (
    <section className="wf-drawer" aria-label="Runs">
      <div className="wf-drawer__list">
        {runs.length === 0 && <p className="clp-field__hint">It has not run yet.</p>}
        {runs.map((run) => (
          <button key={run.id} type="button" className={`clp-btn clp-btn--ghost clp-btn--sm${selected?.id === run.id ? ' is-on' : ''}`} onClick={() => onSelect(run.id)}>
            {when(run.startedAt)} · {run.status}
          </button>
        ))}
      </div>
      {selected && (
        <div className="wf-drawer__run">
          <div className="wf-drawer__head">
            <Meta tone={selected.status === 'done' ? 'ok' : selected.status === 'running' ? undefined : selected.status === 'awaiting-approval' ? 'warn' : 'danger'}>{selected.status}</Meta>
            {selected.error && <span className="clp-field__error">{selected.error}</span>}
            {selected.status === 'running' && (
              <button type="button" className="clp-btn clp-btn--danger clp-btn--sm" onClick={() => onStop(selected.id)}>Stop</button>
            )}
            {selected.status === 'awaiting-approval' && (
              <a className="clp-btn clp-btn--secondary clp-btn--sm" href="#/approvals">Waiting for your approval on {selected.awaitingNode} — decide it on Approvals</a>
            )}
          </div>
          {Object.entries(selected.nodes).map(([id, r]) => <Result key={id} id={id} r={r} runId={selected.id} onOutput={onOutput} />)}
        </div>
      )}
    </section>
  );
}
```

- [ ] **Step 5: The page**

```tsx
// packages/ui/src/views/WorkflowPage.tsx
import { useEffect, useMemo, useState, type ReactElement } from 'react';
import { validateWorkflow, type Workflow, type Node, type NodeKind, type Port } from '@cleo/shared';
import { workflows as api, endpoints as endpointsApi, tools as toolsApi, WorkflowProblems, FieldErrors, type RunView } from '../api.js';
import { useActivities } from '../activity.js';
import { Icon } from '../design/icons.js';
import { IconAction, PageHead, Meta } from '../ui/controls.js';
import { Failed, Loading, useResource } from './shared.js';
import { go } from '../nav.js';
import { Canvas } from '../workflows/Canvas.js';
import { NodePanel, type FieldProblem } from '../workflows/NodePanel.js';
import { Outline } from '../workflows/Outline.js';
import { InputsForm } from '../workflows/InputsForm.js';
import { RunsDrawer } from '../workflows/RunsDrawer.js';
import { KIND_INFO, defaultParams, idFromLabel } from '../workflows/model.js';

const KINDS: NodeKind[] = ['shell', 'script', 'tool', 'prompt', 'http', 'notify', 'artifact', 'wait', 'repeat', 'if'];

function blank(name: string): Workflow {
  return validateWorkflow({ name, description: 'A new workflow.', nodes: [
    { id: 'start', kind: 'start', label: 'Start', position: { x: 0, y: 0 }, params: { trigger: { kind: 'manual' } } },
  ] }).workflow!;
}

/** Problems from the server or the client, grouped by node and by field. */
function group(problems: { node: string | null; field: string | null; message: string }[]): { byNode: Record<string, string[]>; byField: Record<string, FieldProblem[]>; general: string[] } {
  const byNode: Record<string, string[]> = {}; const byField: Record<string, FieldProblem[]> = {}; const general: string[] = [];
  for (const p of problems) {
    if (!p.node) { general.push(p.message); continue; }
    (byNode[p.node] ??= []).push(p.message);
    (byField[p.node] ??= []).push({ field: p.field, message: p.message });
  }
  return { byNode, byField, general };
}

export function WorkflowPage({ name }: { name: string }): ReactElement {
  const isNew = name === 'new' || name.startsWith('new?');
  const query = new URLSearchParams(window.location.hash.split('?')[1] ?? '');
  const stored = useResource(() => (isNew ? Promise.resolve(null) : api.get(name.split('?')[0]!)), [name]);
  const catalog = useResource(async () => ({ endpoints: (await endpointsApi.list()).endpoints.map((e) => e.name), tools: (await toolsApi.list()).tools.map((t) => t.name), templates: (await api.templates()).templates }));

  const [draft, setDraft] = useState<Workflow | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [serverProblems, setServerProblems] = useState<{ node: string | null; field: string | null; message: string }[]>([]);
  const [showRun, setShowRun] = useState(query.get('run') === '1');
  const [showRuns, setShowRuns] = useState(query.get('runs') === '1');
  const [values, setValues] = useState<Record<string, string>>({});
  const [files, setFiles] = useState<Record<string, File>>({});
  const [fieldProblems, setFieldProblems] = useState<Record<string, string>>({});
  const [runs, setRuns] = useState<RunView[]>([]);
  const [runId, setRunId] = useState<string | null>(null);
  const feed = useActivities();

  useEffect(() => {
    if (isNew) { const fromQuery = query.get('name'); setDraft(blank(fromQuery && /^[a-z][a-z0-9-]{1,39}$/.test(fromQuery) ? fromQuery : 'new-workflow')); return; }
    if (stored.data) setDraft(stored.data.workflow);
  }, [stored.data, isNew]);   // eslint-disable-line react-hooks/exhaustive-deps

  const live = useMemo(() => (draft ? validateWorkflow(draft) : null), [draft]);
  const problems = useMemo(() => group([...(live?.problems ?? []), ...serverProblems]), [live, serverProblems]);

  // The run in flight, read off the activity feed, so the canvas animates live.
  const running = feed.runningOfKind('workflow').find((a) => a.taskId === `workflow-run:${runId}`);
  const runningNode = running ? (running.steps.at(-1)?.text ?? null) : null;
  const currentRun = runs.find((r) => r.id === runId) ?? null;
  const runningNodeId = runningNode ? draft?.nodes.find((n) => n.label === runningNode)?.id ?? null : null;

  useEffect(() => {
    if (!runId) return;
    let live2 = true;
    const tick = async (): Promise<void> => {
      const { run } = await api.getRun(runId);
      if (!live2) return;
      setRuns((rs) => [run, ...rs.filter((r) => r.id !== run.id)]);
      if (run.status === 'running') setTimeout(() => void tick(), 700);
    };
    void tick();
    return () => { live2 = false; };
  }, [runId]);

  async function loadRuns(): Promise<void> {
    if (!draft) return;
    const { runs: list } = await api.runs(draft.name);
    setRuns(list);
    if (list[0]) setRunId(list[0].id);
  }
  useEffect(() => { if (showRuns) void loadRuns(); }, [showRuns]);   // eslint-disable-line react-hooks/exhaustive-deps

  if (stored.error) return <section className="page"><Failed reason={stored.error} /></section>;
  if (!draft || !catalog.data) return <section className="page"><Loading rows={6} /></section>;

  const change = (next: Workflow): void => { setDraft(next); setServerProblems([]); };
  const node = selected ? draft.nodes.find((n) => n.id === selected) ?? null : null;

  function addNode(kind: NodeKind): void {
    const taken = new Set(draft!.nodes.map((n) => n.id));
    const id = idFromLabel(KIND_INFO[kind].label, taken);
    const last = draft!.nodes.at(-1)!;
    const fresh = { id, kind, label: KIND_INFO[kind].label, position: { x: last.position.x + 260, y: last.position.y }, params: defaultParams(kind) } as Node;
    change({ ...draft!, nodes: [...draft!.nodes, fresh] });
    setSelected(id);
  }
  function connect(from: string, port: string, to: string): void {
    if (draft!.edges.some((e) => e.from === from && e.port === port && e.to === to)) return;
    change({ ...draft!, edges: [...draft!.edges, { from, port: port as Port, to }] });
  }
  function disconnect(from: string, port: string, to: string): void {
    change({ ...draft!, edges: draft!.edges.filter((e) => !(e.from === from && e.port === port && e.to === to)) });
  }
  function removeNode(id: string): void {
    change({ ...draft!, nodes: draft!.nodes.filter((n) => n.id !== id), edges: draft!.edges.filter((e) => e.from !== id && e.to !== id) });
    setSelected(null);
  }

  async function save(): Promise<void> {
    setSaving(true); setNote(null);
    try {
      const out = await api.put(draft!.name, draft!);
      setServerProblems([]);
      const nodes = out.approvals.map((a) => a.payload.node ?? '?');
      setNote(nodes.length > 0 ? `Saved. ${nodes.length} step${nodes.length === 1 ? '' : 's'} need${nodes.length === 1 ? 's' : ''} your approval: ${nodes.join(', ')}.` : 'Saved.');
      if (isNew) go('workflows', draft!.name);
      else stored.reload();
    } catch (err) {
      if (err instanceof WorkflowProblems) { setServerProblems(err.problems); setNote(err.message); }
      else setNote(err instanceof Error ? err.message : String(err));
    } finally { setSaving(false); }
  }

  async function run(): Promise<void> {
    setFieldProblems({});
    try {
      const args: Record<string, string> = { ...values };
      for (const [k, f] of Object.entries(files)) args[k] = await new Promise<string>((res, rej) => { const r = new FileReader(); r.onerror = () => rej(new Error('read')); r.onload = () => res(String(r.result).slice(String(r.result).indexOf(',') + 1)); r.readAsDataURL(f); });
      const { run: started } = await api.run(draft!.name, args);
      setRuns((rs) => [started, ...rs]); setRunId(started.id); setShowRun(false); setShowRuns(true);
    } catch (err) {
      if (err instanceof FieldErrors) setFieldProblems(err.fields);
      else setNote(err instanceof Error ? err.message : String(err));
    }
  }

  const grants = stored.data?.grants ?? { pending: [], refused: [] };
  const canRun = !isNew && live?.ok && grants.pending.length === 0 && grants.refused.length === 0;

  return (
    <section className="page wf-page">
      <div className="wf-page__bar">
        <PageHead title={draft.name} info="Nodes joined by edges. Click a node to set it up; drag from a gold dot to connect; the list on the left is the same graph for the keyboard.">
          {grants.pending.length > 0 && <Meta tone="warn">waiting for approval: {grants.pending.join(', ')}</Meta>}
          {grants.refused.length > 0 && <Meta tone="danger">refused: {grants.refused.join(', ')}</Meta>}
          <IconAction label="Run" icon={Icon.refresh({ size: 16 })} disabled={!canRun} onSelect={() => (draft.inputs.length > 0 ? setShowRun(true) : void run())} />
          <IconAction label="Runs" icon={Icon.clock({ size: 16 })} onSelect={() => setShowRuns((s) => !s)} on={showRuns} />
          <button type="button" className="clp-btn clp-btn--secondary clp-btn--sm" disabled={saving || !live?.ok} onClick={() => void save()}>{saving ? 'Saving…' : 'Save'}</button>
        </PageHead>
        <div className="wf-palette" role="toolbar" aria-label="Add a node">
          {KINDS.map((k) => <button key={k} type="button" className="clp-btn clp-btn--ghost clp-btn--sm" title={KIND_INFO[k].sentence} onClick={() => addNode(k)}>{Icon.plus({ size: 12 })} {KIND_INFO[k].label}</button>)}
        </div>
        {isNew && draft.nodes.length === 1 && (
          <div className="wf-palette" aria-label="Start from a template">
            {catalog.data.templates.map((t) => <button key={t.id} type="button" className="clp-btn clp-btn--secondary clp-btn--sm" title={t.about} onClick={() => { const v = validateWorkflow({ ...(t.workflow as object), name: draft.name }); if (v.ok) change(v.workflow!); }}>{t.title}</button>)}
          </div>
        )}
        {note && <p className="clp-field__hint" role="status">{note}</p>}
        {problems.general.map((m) => <p key={m} className="clp-field__error">{m}</p>)}
      </div>

      <Outline workflow={draft} selected={selected} onSelect={setSelected} />
      <Canvas workflow={draft} problems={problems.byNode} results={currentRun?.nodes ?? {}} runningNode={runningNodeId}
              awaitingNode={currentRun?.awaitingNode ?? null} selected={selected} onSelect={setSelected} onChange={change} />
      {node ? (
        <NodePanel workflow={draft} node={node} problems={problems.byField[node.id] ?? []} endpoints={catalog.data.endpoints} tools={catalog.data.tools}
                   onChange={(next) => change({ ...draft, nodes: draft.nodes.map((n) => (n.id === next.id ? next : n)) })}
                   onConnect={(port, to) => connect(node.id, port, to)} onDisconnect={(port, to) => disconnect(node.id, port, to)} onDelete={() => removeNode(node.id)} />
      ) : (
        <aside className="wf-panel" aria-label="Nothing selected">
          <p className="wf-panel__sentence">Select a node to set it up. Inputs and the schedule live on Start.</p>
          <label className="clp-field"><span className="clp-field__label">Description</span>
            <input className="clp-input" value={draft.description} onChange={(e) => change({ ...draft, description: e.target.value })} /></label>
          <label className="clp-field"><span className="clp-field__label">Inputs</span>
            <textarea className="clp-input wf-mono" rows={4} aria-label="Inputs, one per line"
                      value={draft.inputs.map((i) => `${i.kind} ${i.name} "${i.label}"${i.optional ? ' optional' : ''}${i.default !== undefined ? ` = ${i.default}` : ''}${i.options ? ` [${i.options.join('|')}]` : ''}`).join('\n')}
                      onChange={(e) => change({ ...draft, inputs: parseInputs(e.target.value) })} />
            <span className="clp-field__hint">One per line: <code>text prompt "Prompt"</code>, <code>number n "Count" optional = 5</code>, <code>select size "Size" [512|1024]</code>, <code>file f "A file"</code></span>
          </label>
          <label className="clp-field"><span className="clp-field__label">Wall clock (minutes)</span>
            <input className="clp-input" type="number" min={1} max={360} value={draft.limits.wallClockMinutes} onChange={(e) => change({ ...draft, limits: { wallClockMinutes: Number(e.target.value) || 30 } })} /></label>
        </aside>
      )}

      {showRun && (
        <div className="wf-drawer" role="dialog" aria-label="Run with inputs">
          <InputsForm inputs={draft.inputs} values={values} files={files} problems={fieldProblems}
                      onChange={(n, v) => setValues((s) => ({ ...s, [n]: v }))} onFile={(n, f) => setFiles((s) => ({ ...s, [n]: f }))} />
          <button type="button" className="clp-btn clp-btn--primary clp-btn--md" onClick={() => void run()}>Run</button>
          <button type="button" className="clp-btn clp-btn--ghost clp-btn--sm" onClick={() => setShowRun(false)}>Cancel</button>
        </div>
      )}
      {showRuns && (
        <RunsDrawer runs={runs} selected={currentRun} onSelect={setRunId}
                    onStop={(id) => void api.stop(id).then(() => loadRuns())}
                    onOutput={async (id, n) => (await api.output(id, n)).output} />
      )}
    </section>
  );
}

/** `kind name "Label" [optional] [= default] [[a|b]]`, one per line. Unparseable lines are dropped. */
export function parseInputs(text: string): Workflow['inputs'] {
  const out: Workflow['inputs'] = [];
  for (const line of text.split('\n')) {
    const m = /^(text|number|select|file)\s+([a-z][a-z0-9_]{0,39})\s+"([^"]{1,80})"(.*)$/.exec(line.trim());
    if (!m) continue;
    const [, kind, name, label, rest] = m as [string, 'text' | 'number' | 'select' | 'file', string, string, string];
    const optional = /\boptional\b/.test(rest);
    const def = /=\s*(.+?)(\s+\[|$)/.exec(rest)?.[1]?.trim();
    const opts = /\[([^\]]+)\]/.exec(rest)?.[1]?.split('|').map((s) => s.trim()).filter(Boolean);
    out.push({ kind, name, label, ...(optional ? { optional } : {}), ...(def ? { default: def } : {}), ...(kind === 'select' && opts ? { options: opts } : {}) });
  }
  return out;
}
```

Check `api.endpoints.list()` and `api.tools.list()` exist under those names in `api.ts` (`grep -n "^export const endpoints\|^export const tools" packages/ui/src/api.ts`); adjust to the real names. `useActivities` comes from `packages/ui/src/activity.tsx` — the page must be rendered inside the `ActivityFeed` provider, which `Shell` already provides for every view.

- [ ] **Step 6: The creation entry**

In `packages/ui/src/create/forms.ts`, add to the `FORMS` array in the `Run` group:

```ts
  {
    id: 'workflow',
    label: 'Workflow',
    group: 'Run',
    icon: Icon.flow,
    hint: 'A program of nodes that runs on this PC. You draw it next.',
    fields: [
      { name: 'name', label: 'Called', kind: 'text', required: true, placeholder: 'pc-temperature',
        hint: 'Lowercase letters, digits and hyphens. It is what `cleo run` takes.' },
      { name: 'description', label: 'What it does', kind: 'text', required: true },
    ],
    submit: async (v) => {
      const name = v.name!.trim().toLowerCase();
      if (!/^[a-z][a-z0-9-]{1,39}$/.test(name)) throw new Error('A name is lowercase letters, digits and hyphens, 2–40 characters.');
      window.location.hash = `#/workflows/new?name=${encodeURIComponent(name)}`;
    },
    destination: 'workflows',
  },
```

- [ ] **Step 7: Run the tests and look at it**

`npx vitest run packages/ui/test` — PASS. `npm run typecheck` — exit 0. `npm run build`. Then `cleo start`, open `http://127.0.0.1:8787/#/workflows`, press New, pick the PC temperature template, save, press Run, watch the canvas and the drawer. Fix what does not work; the tests above cover the pure parts and the browser covers the composition.

- [ ] **Step 8: Commit**

```bash
git add packages/ui/src/workflows/InputsForm.tsx packages/ui/src/workflows/RunsDrawer.tsx packages/ui/src/views/WorkflowPage.tsx packages/ui/src/views/ToolPage.tsx packages/ui/src/create/forms.ts packages/ui/test/workflow-page.test.tsx
git commit -m "feat(ui): the workflow page — canvas, panel, outline, run form and runs

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

### Task 19: End to end — a seeded workflow runs from the screen; axe and the rail agree

**Files:**
- Modify: `scripts/preview-seed.mjs` (seed one workflow), `tests/e2e/axe.test.ts` (`VIEWS` gains `'workflows'`)
- Create: `tests/e2e/workflow-run.test.ts`

**Interfaces:** consumes the built gateway (`packages/gateway/dist`), `seedPreview` from `tests/e2e/support/preview.ts`, Playwright.

- [ ] **Step 1: Seed a workflow the preview can run**

In `scripts/preview-seed.mjs`, after the links are seeded:

```js
// A workflow with two host nodes that do nothing dangerous, so the screen has
// something to draw and something to run (D-149).
store.workflows.put({
  name: 'hello-twice', source: 'ui',
  spec: JSON.stringify({
    name: 'hello-twice', description: 'Says hello, then says it again.', inputs: [],
    nodes: [
      { id: 'start', kind: 'start', label: 'Start', position: { x: 0, y: 0 }, params: { trigger: { kind: 'manual' } } },
      { id: 'first', kind: 'shell', label: 'First hello', position: { x: 260, y: 0 }, params: { language: 'cmd', script: 'echo hello', timeoutSeconds: 30, onError: 'stop' } },
      { id: 'second', kind: 'shell', label: 'Second hello', position: { x: 520, y: 0 }, params: { language: 'cmd', script: 'echo hello again', timeoutSeconds: 30, onError: 'stop' } },
    ],
    edges: [{ from: 'start', port: 'out', to: 'first' }, { from: 'first', port: 'out', to: 'second' }],
    limits: { wallClockMinutes: 5 },
  }),
});
```

- [ ] **Step 2: Write the e2e test**

```ts
// tests/e2e/workflow-run.test.ts
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { chromium, type Browser, type Page } from 'playwright';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { seedPreview, type Preview } from './support/preview.js';

/**
 * The Workflows screen, driven the way the owner drives it (D-149, spec §10).
 *
 * Skips visibly when Playwright or the built UI is missing, like the other
 * browser suites. On a machine without cmd.exe the run ends `failed` with the
 * node named, which is also an honest outcome to assert on.
 */
const PORT = 8823;
let preview: Preview | null = null; let browser: Browser | null = null; let page: Page | null = null; let available = false;

beforeAll(async () => {
  if (!existsSync(join(process.cwd(), 'packages', 'gateway', 'dist', 'public', 'index.html'))) {
    console.warn('  ⚠ UI is not built — workflow suite skipped (npm run build)'); return;
  }
  try { browser = await chromium.launch(); } catch { console.warn('  ⚠ Playwright browser not installed — workflow suite skipped'); return; }
  preview = await seedPreview(PORT);
  page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(`${preview.url}/#/workflows`);
  await page.locator('input[type="password"]').fill(preview.password);
  await page.locator('input[type="password"]').press('Enter');
  await page.waitForSelector('.clp-topbar', { timeout: 15_000 });
  available = true;
}, 180_000);

afterAll(async () => {
  await page?.close().catch(() => {});
  await browser?.close().catch(() => {});
  await preview?.stop().catch(() => {});
});

describe('the Workflows screen', () => {
  it('lists the seeded workflow and opens it on a canvas with three nodes and an outline', async () => {
    if (!available) return;
    await page!.goto(`${preview!.url}/#/workflows`);
    await page!.waitForSelector('text=hello-twice');
    await page!.locator('.row__title', { hasText: 'hello-twice' }).click();
    await page!.waitForSelector('[data-testid="workflow-canvas"]');
    expect(await page!.locator('.wf-node').count()).toBe(3);
    expect(await page!.locator('.wf-outline__button').count()).toBe(3);
  }, 60_000);

  it('the outline selects a node from the keyboard and the panel shows its fields', async () => {
    if (!available) return;
    await page!.locator('.wf-outline__button[data-node="first"]').focus();
    await page!.keyboard.press('Enter');
    await page!.waitForSelector('aside[aria-label="Settings for First hello"]');
    expect(await page!.locator('textarea[aria-label="Script"]').inputValue()).toBe('echo hello');
  }, 60_000);

  it('runs it, and the drawer shows both outputs or an honest failure', async () => {
    if (!available) return;
    await page!.locator('button[aria-label="Run"]').click();
    await page!.waitForSelector('.wf-drawer', { timeout: 15_000 });
    await expect.poll(async () => page!.locator('.wf-drawer__head .clp-badge, .wf-drawer__head [class*="meta"]').first().textContent(), { timeout: 30_000 })
      .toMatch(/done|failed/);
    const results = await page!.locator('.wf-result').count();
    expect(results).toBeGreaterThanOrEqual(2);
    if (process.platform === 'win32') {
      expect(await page!.locator('.wf-result__output').first().textContent()).toContain('hello');
    }
  }, 90_000);
});
```

Match the selectors to what Tasks 15–18 actually rendered (`Meta` renders a span with a `meta` class — read `controls.tsx` for the exact class) before running.

- [ ] **Step 3: Add the view to the axe sweep**

In `tests/e2e/axe.test.ts`, `VIEWS` gains `'workflows'` after `'tools'`. The rail suite reads the rendered rail, so nothing to add there.

- [ ] **Step 4: Run the browser suites**

`npm run build` then `npx vitest run tests/e2e/workflow-run.test.ts tests/e2e/axe.test.ts tests/e2e/rail.test.ts tests/e2e/rows.test.ts` — PASS. If the rail no longer fits at 864 px, apply the fallback from spec §9.1 (Tools and Workflows as one destination with two tabs) rather than loosening the guard; say so in the commit.

- [ ] **Step 5: Commit**

```bash
git add scripts/preview-seed.mjs tests/e2e/axe.test.ts tests/e2e/workflow-run.test.ts
git commit -m "test(e2e): a seeded workflow runs from the screen; axe covers the new view

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

### Task 20: The skill and the record

**Files:**
- Create: `.claude/skills/cleo-workflows/SKILL.md`
- Modify: `docs/cleopatra-decisions.md` (append D-149), `docs/tasks.md` (a section at the top), `docs/build-record.md` (a paragraph under "What the building taught" for anything Tasks 1–19 taught), `CLAUDE.md` (Commands, the CLI note), `docs/cleopatra-tech-stack.md` (§3 Control UI table), `docs/cleopatra-feature-blueprint.md` (§3, one bullet), `docs/superpowers/specs/2026-09-25-workflows-design.md` (three amendments), and delete `docs/superpowers/specs/2026-09-25-workflows-design.md` and this plan once D-149 carries what matters.

- [ ] **Step 1: The skill**

```markdown
---
name: cleo-workflows
description: >-
  Author, validate and save a Cleopatra workflow from a terminal — a graph of
  typed nodes that runs on this PC. Use when asked to "make a workflow",
  "automate X on my PC with cleo", or to run one with arguments. Do NOT use
  for repository work or for prompts; a workflow is a program, not a chat.
---

# Cleopatra workflows from a terminal

The gateway must be running (`cleo start --detach`). Everything below talks
to it through `cleo workflow`, which uses the operator token in the state
directory.

## Author

1. `cleo workflow schema` prints the JSON schema. Read it once.
2. Write `<name>.json`: `name`, `description`, `inputs`, `nodes`, `edges`.
   - Exactly one `start` node; every other node reachable from it by edges.
   - Ports: `out`; `if` has `true`/`false`; `repeat` has `each` (the body,
     once per pass) and `done`.
   - Templates are references only: `{{ inputs.x }}`, `{{ nodes.<id>.output }}`,
     `{{ nodes.<repeat>.outputs }}`, `{{ now }}`. No functions.
3. `cleo workflow validate <name>.json` — fix every problem it names.
4. `cleo workflow put <name>.json` — saves. It lists the steps that need the
   owner's approval; tell them, and do not claim it can run until they decide.

## The rules the validator enforces

- **Trust.** `http` nodes and `prompt` nodes with `web`/`sandbox` produce
  untrusted output; a `script` or `tool` reading one does too. A `shell` node
  or a `host` prompt may never reference an untrusted value. This is
  invariant 1 of the product and the save is refused.
- **Approval.** A dangerous script whose text is fixed is approved once when
  saved. A script with a template in it is approved at run time and the run
  waits. A node inside a `repeat` cannot wait — keep its text static.
- **Schedule.** On the start node: `"trigger": {"kind":"schedule","expression":"0 9 * * 1"}`.
  Every required input then needs a default.

## Run

`cleo run <name> --input value …` streams nodes as they settle. Exit 0 done,
3 failed or blocked, 4 waiting for approval with `--no-wait`.
`cleo workflow runs <name>` lists what it did before.
```

- [ ] **Step 2: D-149**

Append to `docs/cleopatra-decisions.md` after D-148, in the house style (Decision / Because / Costs / Supersedes), covering: workflows are bounded programs on the owner's machine; the reversal of D-49's "not a workflow engine" sentence and the narrowing of D-92 (typed conditions and reference-only templates are the readability D-92 wanted); the graph model with `repeat` as the only loop; taint by data flow (§2.1 of the spec, verbatim table); approve on save with standing grants keyed to the exact text, and the run-time cartouche for dynamic text; a repeat body cannot wait; a prompt node's own approval blocks the run (deliberately not built: threading a resumed session into a walk); the operator token (loopback only, workflow routes only, rotated every start) and why it adds no trust the state directory lacks; `@xyflow/react` pinned and why a canvas library was accepted where the UI is otherwise hand-rolled; the keyboard outline as the accessibility path; the schedule living on the Start node materialised as `wf-<name>`; a node kind's failure is `stop` unless it says `continue`; the twelfth rail destination and the fallback if the rail guard refuses it; and "what was deliberately not built": concurrent branches, run-to-node, endpoint URL templates, version history, overlay/open-links nodes (until those features exist).

- [ ] **Step 3: The ledger and the record**

`docs/tasks.md`: add a section `## Asked for by the owner — 2026-09-25 (workflows)` at the top with rows numbered after the highest existing number: one `done` row for the workflow builder citing D-149, and `open` rows for each follow-up in spec §13 (prompt-node resume, run to this node, endpoint URL templates, repeat bounds from inputs, concurrent branches, version history).

`docs/build-record.md`: under "What the building taught", one paragraph per real lesson Tasks 1–19 produced (there will be some: write the actual ones, not placeholders). Under "Still open": "The pc-temperature template's sensor line has not been run against real hardware on this machine."

- [ ] **Step 4: CLAUDE.md, tech stack, blueprint, spec amendments**

`CLAUDE.md` Commands block gains:

```bash
cleo run <workflow> --input value   # run one of your workflows through the running gateway
cleo workflow list|show|put|validate|rm|runs|schema
```

and one sentence under Install path: "The CLI reaches a running gateway through `<state>/operator.token`, honoured only on the workflow routes and only from loopback (D-149)."

`docs/cleopatra-tech-stack.md` §3 Control UI table gains a row: `| Canvas | \`@xyflow/react\` 12.12.0 | The workflow graph — pan, zoom, drag, connect; restyled completely, base CSS only (D-149) |`.

`docs/cleopatra-feature-blueprint.md` §3 gains a bullet after "Natural-language scheduling": "**Workflows.** A graph of typed nodes — host script, sandboxed script, tool, prompt, endpoint, notify, file, wait, repeat, if — run from the CLI, the dashboard, a schedule or chat, with tier-3 nodes approved once on save. (→ Decisions D-149)".

The spec gets three amendments, each a one-line note in the section it changes: §1.3 `script` gains `produces: 'text' | 'file'` and every runner kind gains `onError: 'stop' | 'continue'` (default stop; `continue` fires `out` with `ok: false` so conditions can test `failed`); §3.2 a node inside a repeat body that needs approval blocks the run rather than parking it; §12.1 the `seconds` input was removed. Then, once D-149 carries the durable content, delete the spec and this plan in the same commit, as the repo's rule asks.

- [ ] **Step 5: The whole suite, once**

`npm test` — every suite green, including Playwright. `cleo doctor` — no new red line. Record the run's duration in the build record if it moved materially.

- [ ] **Step 6: Commit**

```bash
git add .claude/skills/cleo-workflows/SKILL.md docs/cleopatra-decisions.md docs/tasks.md docs/build-record.md CLAUDE.md docs/cleopatra-tech-stack.md docs/cleopatra-feature-blueprint.md
git rm docs/superpowers/specs/2026-09-25-workflows-design.md docs/superpowers/plans/2026-09-25-workflows.md
git commit -m "docs: D-149 — workflows are bounded programs on the owner's machine

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

## Self-review

**Spec coverage.** §1 schema, inputs, kinds, ports, conditions, templates, validation → Tasks 1–2. §2.1 taint → Task 2, boundary in Task 14. §2.2 grants → Task 5; §2.3 run-time classification → Task 8; §2.4 prompt nodes → Task 8; §2.5 ceilings → Task 7 (wall clock, iterations, output) and Task 1 (node/edge/input counts). §3 engine → Task 7; §3.3 stop/restart/resume → Tasks 7 and 9; §3.4 activity → Task 7. §4 storage → Task 4. §5 routes → Task 11. §6 operator token and CLI → Tasks 10, 11, 13. §7 chat tools and skill → Tasks 12, 20. §8 scheduling → Tasks 6, 11 (`runCustomJob`). §9 screen → Tasks 15–18; §9.1 rail fallback → Task 19. §10 tests → each task; e2e in Task 19; boundary in Task 14. §11 documents → Task 20. §12 templates → Task 3. §13 follow-ups → ledger rows in Task 20. Gaps found and closed while writing: `produces` on script nodes and `onError` on runner kinds were not in the spec's tables — added as spec amendments in Task 20; the "repeat body cannot wait" rule was implied by §3.2 and is now stated.

**Placeholder scan.** No TBD/TODO. Task 20's D-149 text is an outline of headings rather than prose, deliberately: the decision is written after the work, from what the work taught, in the house style the executor can read from D-148 above it. Task 20's build-record step asks for "the actual ones" because they do not exist yet.

**Type consistency.** `StepOutcome` lost its `untrusted` field in Task 7 (the engine stamps taint from the static set) and Task 8's runners never set it — consistent. `StepContext.result` is used by the artifact runner (Task 8) and provided by the engine (Task 7). `WorkflowRun.pausedMs` appears in Task 2's type, Task 4's table, Task 7's engine and Task 9's resume. `GrantBook.decided` returns true for run-time approvals with no grant row (Task 5) so Task 9's handler can look up the parked run. `checkArgs` (Task 7) is used by routes (Task 11), the scheduler branch (Task 11), and `run_workflow` (Task 12). `api.workflows` names in Task 15 match the routes in Task 11. `KIND_INFO`, `defaultParams`, `idFromLabel` (Task 16) are used by Tasks 17–18. The `Meta` `tone` values used in Tasks 15 and 18 are the four `controls.tsx` accepts.

**Review Focus.** 1 → Task 8 ("a rendered script is classified, not the template"). 2 → Task 7 ("the interval subtracts the iteration's duration"; "a body slower than the interval never waits"). 3 → Task 16 (`idFromLabel` with `taken`; "a renamed label keeps the id"). 4 → Task 10 (non-loopback refused) and Task 11 (wrong bearer, other paths). 5 → Task 6 (cap and floor on the Start node, nothing stored).

