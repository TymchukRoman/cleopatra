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
