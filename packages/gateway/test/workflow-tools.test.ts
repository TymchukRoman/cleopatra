import { describe, it, expect, beforeEach, vi } from 'vitest';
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

describe('creating rather than replacing (final review, Important 6)', () => {
  it('create_workflow never replaces a workflow that exists', async () => {
    await registry.invoke('create_workflow', { spec, why: 'first' }, ctx);
    const out = await registry.invoke('create_workflow', { spec: { ...spec, description: 'replaced' }, why: 'again' }, ctx) as { created: boolean; problems: string[] };
    expect(out.created).toBe(false);
    expect(out.problems.join(' ')).toContain('already exists');
    expect(book.get('demo')?.workflow.description).toBe('x');
  });
});

describe('changing a workflow from chat (D-151, ledger 333)', () => {
  // "Make my release watch weekly" from Telegram: one tool, the owner's
  // words, the same author as Change with AI on the page.
  type Draft = { ok: boolean; workflow: unknown; problems: { node: string | null; field: string | null; message: string }[]; assumptions: string[]; endpoints: { name: string; url: string; description: string }[]; changes: string[]; rounds: number; engine: 'local' | 'claude' };
  const weekly = (current: unknown): unknown => {
    const w = current as { nodes: { kind: string; params: unknown }[] };
    return { ...w, nodes: w.nodes.map((n) => (n.kind === 'start' ? { ...n, params: { trigger: { kind: 'schedule', expression: '0 9 * * 1' } } } : n)) };
  };
  function withAuthor(answer: (current: unknown, prompt: string) => Partial<Draft>) {
    const r = new ToolRegistry();
    const asked: string[] = [];
    registerWorkflowTools({
      registry: r, book, engine: undefined as never, reverts, notifyOwner: async (t) => { told.push(t); },
      author: { draft: async (req) => { asked.push(req.prompt); return { ok: true, workflow: weekly(req.current), problems: [], assumptions: [], endpoints: [], changes: ['Runs every Monday at 09:00, not when you run it.'], rounds: 1, engine: 'local', ...answer(req.current, req.prompt) }; } },
    });
    return { r, asked };
  }
  const plain = { ...spec, inputs: [{ kind: 'text', name: 'w', label: 'W', default: 'hi' }] };

  it('drafts it with the author, saves it, says what changed, and can be undone', async () => {
    expect(book.save(plain, 'ui').ok).toBe(true);
    const { r, asked } = withAuthor(() => ({}));
    const out = await r.invoke('change_workflow', { name: 'demo', change: 'run it every Monday morning' }, ctx) as { changed: boolean; changes: string[]; version: number; revertId: string };
    expect(asked).toEqual(['run it every Monday morning']);
    expect(out).toMatchObject({ changed: true, version: 2, changes: ['Runs every Monday at 09:00, not when you run it.'] });
    expect(book.get('demo')!.trigger).toBe('every Monday at 09:00');
    expect(told.at(-1)).toContain('Runs every Monday at 09:00');
    await reverts.revert(out.revertId);
    expect(book.get('demo')!.trigger).toBe('when you run it');
  });

  it('saves nothing while the draft still has problems, and says what they are', async () => {
    book.save(plain, 'ui');
    const { r } = withAuthor(() => ({ ok: false, problems: [{ node: 'a', field: null, message: 'That reads a node that is not there.' }] }));
    const out = await r.invoke('change_workflow', { name: 'demo', change: 'x' }, ctx) as { changed: boolean; problems: string[] };
    expect(out.changed).toBe(false);
    expect(out.problems).toEqual(['Node a: That reads a node that is not there.']);
    expect(book.get('demo')!.version).toBe(1);
  });

  it('does not register an endpoint from chat; a change that needs one goes to the page', async () => {
    book.save(plain, 'ui');
    const { r } = withAuthor(() => ({ endpoints: [{ name: 'charts', url: 'https://example.com/c.json', description: 'x' }] }));
    const out = await r.invoke('change_workflow', { name: 'demo', change: 'add the charts' }, ctx) as { changed: boolean; reason: string };
    expect(out.changed).toBe(false);
    expect(out.reason).toMatch(/Change with AI/);
    expect(out.reason).toContain('https://example.com/c.json');
    expect(book.get('demo')!.version).toBe(1);
  });

  it('names what there is when asked for a workflow that is not', async () => {
    book.save(plain, 'ui');
    const { r } = withAuthor(() => ({}));
    const out = await r.invoke('change_workflow', { name: 'nope', change: 'x' }, ctx) as { changed: boolean; reason: string };
    expect(out).toMatchObject({ changed: false });
    expect(out.reason).toContain('demo');
  });

  it('is host-work only, reserved, and runs then reports', () => {
    const { r } = withAuthor(() => ({}));
    expect(PROFILES['host-work'].tools).toContain('change_workflow');
    expect(PROFILES['web-research'].tools).not.toContain('change_workflow');
    expect(RESERVED_TOOL_NAMES as readonly string[]).toContain('change_workflow');
    expect(r.tierOf('change_workflow')).toBe(2);
  });
});

describe('making a workflow from chat in the owner\'s words (D-151, round 3)', () => {
  // "Make me a workflow that sends me the weather at seven" from Telegram.
  // create_workflow asks the chat model for the whole spec against the whole
  // schema, which a local model cannot do in reasonable time (D-151 measured
  // 12,859 prompt tokens and 171 s); the author drafts from a short brief.
  type Draft = { ok: boolean; workflow: unknown; problems: { node: string | null; field: string | null; message: string }[]; assumptions: string[]; endpoints: { name: string; url: string; description: string }[]; changes: string[]; rounds: number; engine: 'local' | 'claude' };
  const made = { ...spec, name: 'weather-at-seven', inputs: [{ kind: 'text', name: 'w', label: 'W', default: 'hi' }] };
  function withAuthor(answer: Partial<Draft>) {
    const r = new ToolRegistry();
    const asked: { prompt: string; current: unknown }[] = [];
    registerWorkflowTools({
      registry: r, book, engine: undefined as never, reverts, notifyOwner: async (t) => { told.push(t); },
      author: { draft: async (req) => { asked.push({ prompt: req.prompt, current: req.current }); return { ok: true, workflow: made, problems: [], assumptions: ['Kyiv, since you named no city.'], endpoints: [], changes: [], rounds: 1, engine: 'local', ...answer }; } },
    });
    return { r, asked };
  }

  it('drafts a new one with the author, saves it, says what it assumed, and can be undone', async () => {
    const { r, asked } = withAuthor({});
    const out = await r.invoke('build_workflow', { request: 'send me the weather at seven', why: 'asked for it' }, ctx) as { created: boolean; name: string; assumptions: string[]; revertId: string };
    expect(asked).toEqual([{ prompt: 'send me the weather at seven', current: undefined }]);
    expect(out).toMatchObject({ created: true, name: 'weather-at-seven', assumptions: ['Kyiv, since you named no city.'] });
    expect(book.get('weather-at-seven')).not.toBeNull();
    expect(told.at(-1)).toContain('weather-at-seven');
    expect(told.at(-1)).toContain('Kyiv, since you named no city.');
    await reverts.revert(out.revertId);
    expect(book.get('weather-at-seven')).toBeNull();
  });

  it('saves nothing while the draft still has problems, and says what they are', async () => {
    const { r } = withAuthor({ ok: false, problems: [{ node: 'a', field: null, message: 'That reads a node that is not there.' }] });
    const out = await r.invoke('build_workflow', { request: 'x', why: 'y' }, ctx) as { created: boolean; problems: string[] };
    expect(out).toMatchObject({ created: false, problems: ['Node a: That reads a node that is not there.'] });
    expect(book.get('weather-at-seven')).toBeNull();
  });

  it('does not register an endpoint from chat; one that needs one goes to Describe a workflow', async () => {
    const { r } = withAuthor({ endpoints: [{ name: 'weather', url: 'https://api.example.com/w', description: 'x' }] });
    const out = await r.invoke('build_workflow', { request: 'x', why: 'y' }, ctx) as { created: boolean; reason: string };
    expect(out.created).toBe(false);
    expect(out.reason).toContain('https://api.example.com/w');
    expect(out.reason).toMatch(/Describe a workflow/);
    expect(book.get('weather-at-seven')).toBeNull();
  });

  it('says so plainly when there is no model to draft with', async () => {
    const r = new ToolRegistry();
    registerWorkflowTools({ registry: r, book, engine: undefined as never, reverts, notifyOwner: async () => {} });
    const out = await r.invoke('build_workflow', { request: 'x', why: 'y' }, ctx) as { created: boolean; reason: string };
    expect(out).toMatchObject({ created: false });
    expect(out.reason).toMatch(/model/);
  });

  it('is host-work only, reserved, and runs then reports', () => {
    const { r } = withAuthor({});
    expect(PROFILES['host-work'].tools).toContain('build_workflow');
    expect(PROFILES['web-research'].tools).not.toContain('build_workflow');
    expect(RESERVED_TOOL_NAMES as readonly string[]).toContain('build_workflow');
    expect(r.tierOf('build_workflow')).toBe(2);
  });
});

describe('the result of a run started from chat (round 3)', () => {
  // "Run weather-now" from Telegram answered "it is running", and the result
  // went where the owner could not see it from their phone.
  const said = { ...spec, inputs: [{ kind: 'text', name: 'w', label: 'W', default: 'hi' }], result: 'Said {{ inputs.w }}' };

  it('answers with the result when the run finishes soon', async () => {
    book.save(said, 'ui');
    const out = await registry.invoke('run_workflow', { name: 'demo', args: { w: 'hello' } }, ctx) as { started: boolean; status: string; result: string };
    expect(out).toMatchObject({ started: true, status: 'done', result: 'Said hello' });
  });

  it('a slower one answers that it is running, and its result comes as a reply-kind message', async () => {
    book.save(said, 'ui');
    const replies: string[] = [];
    const slow: StepRunner = { async run(c) { await new Promise((r) => setTimeout(r, 300)); return { kind: 'ran', ok: true, output: c.node.id }; } };
    const runners = Object.fromEntries((['shell', 'script', 'tool', 'prompt', 'http', 'notify', 'artifact'] as RunnerKind[]).map((k) => [k, slow])) as Record<RunnerKind, StepRunner>;
    const store = Store.open(':memory:');
    const engine = new WorkflowEngine({ store: store.workflows, runners, runsDir: mkdtempSync(join(tmpdir(), 'wf-')), log: pino({ level: 'silent' }) });
    const r = new ToolRegistry();
    registerWorkflowTools({ registry: r, book, engine, reverts, notifyOwner: async (t) => { told.push(t); }, notifyResult: async (t) => { replies.push(t); }, resultWaitMs: 20 });
    const out = await r.invoke('run_workflow', { name: 'demo', args: { w: 'later' } }, ctx) as { started: boolean; finished: boolean; note: string };
    expect(out).toMatchObject({ started: true, finished: false });
    expect(out.note).toMatch(/notification/);
    await vi.waitFor(() => expect(replies).toEqual(['demo: Said later']));
  });
});
