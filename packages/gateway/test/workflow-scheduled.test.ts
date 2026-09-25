import { describe, it, expect, beforeEach } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pino from 'pino';
import { Store } from '../src/store/store.js';
import { ApprovalBook, DEFAULT_APPROVAL_TTL_MS } from '../src/tiers/approvals.js';
import { EndpointBook } from '../src/mcp/endpoints.js';
import { JobBook } from '../src/jobs/job-book.js';
import { GrantBook } from '../src/workflows/grants.js';
import { WorkflowBook } from '../src/workflows/book.js';
import { WorkflowEngine, type StepRunner, type StepOutcome, type RunnerKind } from '../src/workflows/engine.js';
import { runScheduledWorkflow } from '../src/workflows/scheduled.js';

/**
 * A schedule that runs a workflow (D-149 §8), as the scheduler sees it.
 *
 * The reviewer's finding: a run that parked for an approval was booked as a
 * failure — failCount went up, the on-failure policy fired, and the owner read
 * "The run ended awaiting-approval." as if something had broken.
 */
let book: WorkflowBook; let behaviour: (node: string) => StepOutcome;

const spec = {
  name: 'demo', description: 'x',
  nodes: [
    { id: 'start', kind: 'start', label: 'Start', position: { x: 0, y: 0 }, params: { trigger: { kind: 'manual' } } },
    { id: 'a', kind: 'shell', label: 'Fetch it', position: { x: 0, y: 0 }, params: { language: 'cmd', script: 'echo a' } },
  ],
  edges: [{ from: 'start', port: 'out', to: 'a' }],
};

function engine(store: Store): WorkflowEngine {
  const runner: StepRunner = { async run(ctx) { return behaviour(ctx.node.id); } };
  const runners = Object.fromEntries((['shell', 'script', 'tool', 'prompt', 'http', 'notify', 'artifact'] as RunnerKind[]).map((k) => [k, runner])) as Record<RunnerKind, StepRunner>;
  return new WorkflowEngine({ store: store.workflows, runners, runsDir: mkdtempSync(join(tmpdir(), 'wf-sched-')), log: pino({ level: 'silent' }) });
}

let deps: { book: WorkflowBook; engine: WorkflowEngine };

beforeEach(() => {
  const store = Store.open(':memory:');
  const approvals = new ApprovalBook(store, { ttlWakingMs: DEFAULT_APPROVAL_TTL_MS });
  const endpoints = new EndpointBook(store);
  const grants = new GrantBook({ store: store.workflows, approvals, endpoints, workspace: 'C:\ws', onApprovalRaised: () => {} });
  book = new WorkflowBook({ store: store.workflows, grants, jobBook: new JobBook(store, 'UTC'), endpoints, tools: { get: () => null }, onScheduleChanged: () => {} });
  expect(book.save(spec, 'ui').ok).toBe(true);
  behaviour = () => ({ kind: 'ran', ok: true, output: '41 degrees' });
  deps = { book, engine: engine(store) };
});

describe('a scheduled workflow run', () => {
  it('delivers the result text when the run finishes', async () => {
    expect(await runScheduledWorkflow(deps, { workflow: 'demo', workflowArgs: {} })).toBe('41 degrees');
  });

  it('a run that parks for an approval is not a failure: it says so, naming the node', async () => {
    behaviour = () => ({ kind: 'awaiting-approval', approvalId: 'ap1' });
    const text = await runScheduledWorkflow(deps, { workflow: 'demo', workflowArgs: {} });
    expect(text).toBe('Workflow demo is waiting for your approval of "Fetch it" on Approvals. It carries on once you decide, and the result arrives as a notification.');
  });

  it('a run that fails, blocks or is stopped throws its reason, which is what the failure policy expects', async () => {
    behaviour = () => ({ kind: 'ran', ok: false, output: '', error: 'boom' });
    await expect(runScheduledWorkflow(deps, { workflow: 'demo', workflowArgs: {} })).rejects.toThrow('"Fetch it" failed: boom');
    behaviour = () => ({ kind: 'blocked', reason: 'no way' });
    await expect(runScheduledWorkflow(deps, { workflow: 'demo', workflowArgs: {} })).rejects.toThrow('no way');
  });

  it('a workflow that no longer exists, or inputs with nothing to fill them, throw a sentence', async () => {
    await expect(runScheduledWorkflow(deps, { workflow: 'gone', workflowArgs: {} })).rejects.toThrow('The workflow "gone" no longer exists.');
    book.save({ ...spec, inputs: [{ kind: 'text', name: 'w', label: 'Word' }] }, 'ui');
    await expect(runScheduledWorkflow(deps, { workflow: 'demo', workflowArgs: {} })).rejects.toThrow('Inputs missing for a scheduled run: Word is needed.');
  });
});
