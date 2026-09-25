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

describe('creating rather than replacing (final review, Important 6)', () => {
  it('create_workflow never replaces a workflow that exists', async () => {
    await registry.invoke('create_workflow', { spec, why: 'first' }, ctx);
    const out = await registry.invoke('create_workflow', { spec: { ...spec, description: 'replaced' }, why: 'again' }, ctx) as { created: boolean; problems: string[] };
    expect(out.created).toBe(false);
    expect(out.problems.join(' ')).toContain('already exists');
    expect(book.get('demo')?.workflow.description).toBe('x');
  });
});
