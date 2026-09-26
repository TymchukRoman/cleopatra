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
    paused: () => store.getSetting('paused') === 'true',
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

describe('checking without saving (workflow test, 2026-09-26)', () => {
  // `cleo workflow validate` said a workflow was valid, and the save that
  // followed refused it: its endpoint had not been registered. A check says
  // everything a save would.
  it('names what only the gateway knows, and stores nothing', () => {
    const out = book.check(spec({
      nodes: [start({ kind: 'schedule', expression: '0 9 * * *' }), { id: 'h', kind: 'http', label: 'h', position: { x: 0, y: 0 }, params: { endpoint: 'ghost' } }],
      edges: [{ from: 'start', port: 'out', to: 'h' }],
      inputs: [{ kind: 'text', name: 'repo', label: 'Repository' }],
    }));
    expect(out.ok).toBe(false);
    expect(out.ok ? [] : out.problems.map((p) => p.message)).toEqual([
      'There is no endpoint called "ghost". Register it on the Tools screen first.',
      'A scheduled run has nobody to ask, so "Repository" needs a default or must be optional.',
    ]);
    expect(store.workflows.get('demo')).toBeNull();
    expect(jobBook.get(scheduleJobName('demo'))).toBeNull();
  });

  it('a graph that goes round in a loop is still checked, and says both things', () => {
    const out = book.check(spec({
      nodes: [start(), shell('a'), { id: 'h', kind: 'http', label: 'h', position: { x: 0, y: 0 }, params: { endpoint: 'ghost' } }],
      edges: [{ from: 'start', port: 'out', to: 'a' }, { from: 'a', port: 'out', to: 'h' }, { from: 'h', port: 'out', to: 'a' }],
    }));
    const said = out.ok ? [] : out.problems.map((p) => p.message).join(' | ');
    expect(said).toMatch(/cycle|loop|round/i);
    expect(said).toContain('There is no endpoint called "ghost"');
  });

  it('a workflow the save would take checks clean, with what it would ask to approve', () => {
    const out = book.check(spec({ nodes: [start(), shell('a', 'npm install x')] }));
    expect(out.ok).toBe(true);
    expect(out.ok ? out.staticPayloads.map((p) => p.node) : null).toEqual(['a']);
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

describe('review minors', () => {
  it('the job book keeps the wf- prefix for workflow schedules', () => {
    expect(() => jobBook.create({ name: 'wf-demo', prompt: 'hello', expression: '0 9 * * *' }))
      .toThrow('Names starting with "wf-" belong to workflow schedules.');
    expect(() => jobBook.create({ name: 'wf-demo', prompt: 'Runs the workflow demo.', expression: '0 9 * * *', workflow: 'demo' })).not.toThrow();
  });

  it('a stored spec that no longer validates is listed with its problems, not hidden', () => {
    expect(book.save(spec(), 'ui').ok).toBe(true);
    store.workflows.put({ name: 'demo', spec: JSON.stringify({ ...spec(), nodes: [] }), source: 'ui' });
    const listed = book.list();
    expect(listed.map((w) => w.name)).toEqual(['demo']);
    expect(listed[0]!.problems.length).toBeGreaterThan(0);
    expect(book.get('demo')).toBeNull();
    expect(book.problemsWith('demo')?.length).toBeGreaterThan(0);
  });
});

describe('calling another workflow (round 2)', () => {
  const call = (id: string, workflow: string, args: Record<string, string> = {}) => ({ id, kind: 'workflow', label: id, position: { x: 0, y: 0 }, params: { workflow, args } });
  const http = (id: string) => ({ id, kind: 'http', label: id, position: { x: 0, y: 0 }, params: { endpoint: 'lights' } });
  const childSpec = (name: string, nodes: unknown[], edges: unknown[], inputs: unknown[] = []) => ({ name, description: 'A child.', inputs, nodes: [start(), ...nodes], edges });
  const messages = (out: ReturnType<WorkflowBook['save']>) => (out.ok ? [] : out.problems.map((p) => `${p.node ?? '-'}: ${p.message}`));

  it('refuses a workflow that does not exist, and a required input left empty', () => {
    expect(book.save(childSpec('child', [shell('a', 'echo {{ inputs.word }}')], [{ from: 'start', port: 'out', to: 'a' }], [{ kind: 'text', name: 'word', label: 'Word' }]), 'ui').ok).toBe(true);
    const out = book.save(spec({ nodes: [start(), call('c', 'ghost'), call('d', 'child')], edges: [{ from: 'start', port: 'out', to: 'c' }, { from: 'c', port: 'out', to: 'd' }] }), 'ui');
    expect(messages(out)).toEqual([
      'c: There is no workflow called "ghost".',
      'd: "child" needs "Word" (word); give it a value here.',
    ]);
  });

  it('a call to a workflow that is not there says so, and not that its result came from outside (workflow test, 2026-09-26)', () => {
    // morning-brief was checked before pc-health was saved, and was told its
    // prompt used a value "from outside": a missing workflow can return
    // nothing, so the only problem is that it is missing.
    const prompt = { id: 'brief', kind: 'prompt', label: 'brief', position: { x: 0, y: 0 }, params: { profile: 'host', prompt: 'Sum up {{ nodes.c.output }}' } };
    const out = book.save(spec({ nodes: [start(), call('c', 'ghost'), prompt], edges: [{ from: 'start', port: 'out', to: 'c' }, { from: 'c', port: 'out', to: 'brief' }] }), 'ui');
    expect(messages(out)).toEqual(['c: There is no workflow called "ghost".']);
  });

  it('refuses calls that go round in a circle', () => {
    expect(book.save(childSpec('first', [call('c', 'second')], [{ from: 'start', port: 'out', to: 'c' }]), 'ui').ok).toBe(false);
    expect(book.save(childSpec('second', [shell('a')], [{ from: 'start', port: 'out', to: 'a' }]), 'ui').ok).toBe(true);
    expect(book.save(childSpec('first', [call('c', 'second')], [{ from: 'start', port: 'out', to: 'c' }]), 'ui').ok).toBe(true);
    const loop = book.save(childSpec('second', [call('back', 'first')], [{ from: 'start', port: 'out', to: 'back' }]), 'ui');
    expect(messages(loop)).toEqual(['back: Calling "first" comes back to "second": first → second.']);
  });

  it('a trusted child result may reach a script; a child that fetches from outside may not', () => {
    book.save(childSpec('quiet', [shell('a', 'echo 41')], [{ from: 'start', port: 'out', to: 'a' }]), 'ui');
    book.save(childSpec('fetcher', [http('h')], [{ from: 'start', port: 'out', to: 'h' }]), 'ui');
    expect(book.save(spec({ nodes: [start(), call('c', 'quiet'), shell('use', 'echo {{ nodes.c.output }}')], edges: [{ from: 'start', port: 'out', to: 'c' }, { from: 'c', port: 'out', to: 'use' }] }), 'ui').ok).toBe(true);
    const leak = book.save(spec({ nodes: [start(), call('c', 'fetcher'), shell('use', 'echo {{ nodes.c.output }}')], edges: [{ from: 'start', port: 'out', to: 'c' }, { from: 'c', port: 'out', to: 'use' }] }), 'ui');
    expect(leak.ok).toBe(false);
  });

  it('refuses passing outside content into an input the child runs on this PC', () => {
    book.save(childSpec('runner', [shell('run', 'echo {{ inputs.word }}')], [{ from: 'start', port: 'out', to: 'run' }], [{ kind: 'text', name: 'word', label: 'Word' }]), 'ui');
    const out = book.save(spec({ nodes: [start(), http('h'), call('c', 'runner', { word: '{{ nodes.h.output }}' })], edges: [{ from: 'start', port: 'out', to: 'h' }, { from: 'h', port: 'out', to: 'c' }] }), 'ui');
    expect(messages(out)).toEqual(['c: Passing outside content into "runner" would reach a script on this PC there (run: "{{ inputs.word }}").']);
  });

  it('the list says whether each workflow can return outside content', () => {
    book.save(childSpec('quiet', [shell('a', 'echo 41')], [{ from: 'start', port: 'out', to: 'a' }]), 'ui');
    book.save(childSpec('fetcher', [http('h')], [{ from: 'start', port: 'out', to: 'h' }]), 'ui');
    const trusted = Object.fromEntries(book.list().map((w) => [w.name, w.outputTrusted]));
    expect(trusted).toMatchObject({ quiet: true, fetcher: false });
  });
});

describe('what the list says about a schedule that will not fire (row 318)', () => {
  // A paused or switched-off schedule read as live on the Workflows screen:
  // every day at 09:00, while nothing was going to run at all.
  const scheduled = () => spec({ nodes: [start({ kind: 'schedule', expression: '0 9 * * *' }), shell('a')] });

  it('says a schedule switched off on the Jobs screen is off', () => {
    book.save(scheduled(), 'ui');
    jobBook.setEnabled(scheduleJobName('demo'), false);
    expect(book.list()[0]?.trigger).toMatch(/switched off/);
    expect(book.get('demo')?.trigger).toMatch(/switched off/);
  });

  it('says when a scheduled one runs next, and whether its schedule is on (round 3)', () => {
    // The list said "every day at 09:00" and nothing about when that next
    // was; pausing the schedule meant finding the workflow's job on Jobs.
    const withNext = new WorkflowBook({
      store: store.workflows, jobBook, endpoints: new EndpointBook(store),
      grants: new GrantBook({ store: store.workflows, approvals: new ApprovalBook(store, { ttlWakingMs: DEFAULT_APPROVAL_TTL_MS }), endpoints: new EndpointBook(store), workspace: 'C:\ws', onApprovalRaised: () => {} }),
      tools: { get: () => null }, onScheduleChanged: () => {},
      nextRun: (job) => (job === scheduleJobName('demo') ? '2026-09-28T06:00:00.000Z' : null),
    });
    withNext.save(scheduled(), 'ui');
    expect(withNext.list()[0]?.schedule).toEqual({ job: 'wf-demo', enabled: true, nextRun: '2026-09-28T06:00:00.000Z' });
    jobBook.setEnabled(scheduleJobName('demo'), false);
    expect(withNext.list()[0]?.schedule).toMatchObject({ enabled: false });
    withNext.save(spec(), 'ui');
    expect(withNext.list()[0]?.schedule).toBeNull();
  });

  it('says a schedule held by Pause all is paused', () => {
    store.setSetting('paused', 'true');
    book.save(scheduled(), 'ui');
    expect(book.list()[0]?.trigger).toMatch(/paused/);
  });

  it('adds nothing to a live one, or to one that is run by hand', () => {
    book.save(scheduled(), 'ui');
    expect(book.list()[0]?.trigger).not.toMatch(/paused|switched off/);
    store.setSetting('paused', 'true');
    book.save(spec(), 'ui');
    expect(book.get('demo')?.trigger).toBe('when you run it');
  });
});
