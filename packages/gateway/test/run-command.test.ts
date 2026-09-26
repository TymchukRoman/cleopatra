import { describe, it, expect, beforeEach, vi } from 'vitest';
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
import { WorkflowEngine, type StepRunner, type RunnerKind } from '../src/workflows/engine.js';
import { CommandRouter } from '../src/channels/commands.js';
import { registerRunCommand, runningWorkflowLines } from '../src/workflows/run-command.js';

/**
 * `/run` from Telegram or Discord (round 3): a saved workflow, started with no
 * model in the way, and its result sent back to the chat that asked. From
 * chat, run_workflow answered "it is running" and the result went nowhere
 * the owner could see from their phone.
 */
let commands: CommandRouter; let book: WorkflowBook; let replies: string[]; let fail: boolean;
const reply = async (text: string) => { replies.push(text); };

const workflow = (over: Record<string, unknown> = {}) => ({
  name: 'demo', description: 'Says a word.', inputs: [{ kind: 'text', name: 'w', label: 'Word' }],
  nodes: [
    { id: 'start', kind: 'start', label: 'Start', position: { x: 0, y: 0 }, params: { trigger: { kind: 'manual' } } },
    { id: 'a', kind: 'notify', label: 'Say', position: { x: 0, y: 0 }, params: { text: '{{ inputs.w }}' } },
  ],
  edges: [{ from: 'start', port: 'out', to: 'a' }],
  result: 'Said {{ inputs.w }}',
  ...over,
});

beforeEach(() => {
  const store = Store.open(':memory:');
  const approvals = new ApprovalBook(store, { ttlWakingMs: DEFAULT_APPROVAL_TTL_MS });
  const endpoints = new EndpointBook(store);
  const grants = new GrantBook({ store: store.workflows, approvals, endpoints, workspace: join(tmpdir(), 'ws'), onApprovalRaised: () => {} });
  book = new WorkflowBook({ store: store.workflows, grants, jobBook: new JobBook(store, 'UTC'), endpoints, tools: { get: () => null }, onScheduleChanged: () => {} });
  fail = false;
  const echo: StepRunner = { async run(c) { return fail ? { kind: 'ran', ok: false, output: '', error: 'The printer is on fire.' } : { kind: 'ran', ok: true, output: c.node.id }; } };
  const runners = Object.fromEntries((['shell', 'script', 'tool', 'prompt', 'http', 'notify', 'artifact', 'overlay'] as RunnerKind[]).map((k) => [k, echo])) as Record<RunnerKind, StepRunner>;
  const engine = new WorkflowEngine({ store: store.workflows, runners, runsDir: mkdtempSync(join(tmpdir(), 'wf-cmd-')), log: pino({ level: 'silent' }) });
  commands = new CommandRouter();
  registerRunCommand(commands, { book, engine });
  replies = [];
});

describe('/run', () => {
  it('says there is nothing to run when there are no workflows', async () => {
    expect(await commands.dispatch('/run', reply)).toMatch(/no workflows yet/i);
  });

  it('lists the workflows and how each one starts when given no name', async () => {
    expect(book.save(workflow(), 'ui').ok).toBe(true);
    const out = await commands.dispatch('/run', reply);
    expect(out).toContain('demo');
    expect(out).toContain('when you run it');
    expect(out).toContain('/run demo');
  });

  it('starts one, answers at once, and sends its result to the same chat when it finishes', async () => {
    book.save(workflow(), 'ui');
    const now = await commands.dispatch('/run demo w=hello', reply);
    expect(now).toMatch(/^Started demo/);
    await vi.waitFor(() => expect(replies).toEqual(['demo: Said hello']));
  });

  it('takes everything after the name as the value when the workflow has one input', async () => {
    book.save(workflow(), 'ui');
    await commands.dispatch('/run demo hello there', reply);
    await vi.waitFor(() => expect(replies).toEqual(['demo: Said hello there']));
  });

  it('reads a quoted value with spaces in it', async () => {
    book.save(workflow({ inputs: [{ kind: 'text', name: 'w', label: 'Word' }, { kind: 'text', name: 'x', label: 'X', default: '-' }] }), 'ui');
    await commands.dispatch('/run demo w="two words"', reply);
    await vi.waitFor(() => expect(replies).toEqual(['demo: Said two words']));
  });

  it('says which inputs are missing and starts nothing', async () => {
    book.save(workflow({ inputs: [{ kind: 'text', name: 'w', label: 'Word' }, { kind: 'text', name: 'x', label: 'X' }] }), 'ui');
    const out = await commands.dispatch('/run demo', reply);
    expect(out).toMatch(/needs/i);
    expect(out).toContain('w=');
    await new Promise((r) => setTimeout(r, 50));
    expect(replies).toEqual([]);
  });

  it('names what there is when asked for a workflow that is not', async () => {
    book.save(workflow(), 'ui');
    const out = await commands.dispatch('/run nope', reply);
    expect(out).toContain('No workflow called "nope"');
    expect(out).toContain('demo');
  });

  it('says so when the run fails, with why', async () => {
    book.save(workflow(), 'ui');
    fail = true;
    await commands.dispatch('/run demo w=x', reply);
    await vi.waitFor(() => expect(replies[0]).toMatch(/^demo failed/));
    expect(replies[0]).toContain('The printer is on fire.');
  });
});

describe('/status and workflows (round 3)', () => {
  // /status listed model turns only: a workflow running at that moment, from
  // a schedule or from /run, was invisible from the phone.
  it('names each running workflow and how long it has been going', () => {
    const now = Date.parse('2026-09-26T10:00:00Z');
    expect(runningWorkflowLines([
      { name: 'net-check', startedAt: '2026-09-26T09:59:48Z' },
      { name: 'pc-health', startedAt: '2026-09-26T09:57:00Z' },
    ], now)).toEqual(['  • workflow net-check (12s)', '  • workflow pc-health (3m)']);
  });

  it('says nothing when none is running', () => {
    expect(runningWorkflowLines([], Date.now())).toEqual([]);
  });
});
