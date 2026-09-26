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
const echo = (_ctx: StepContext, r: string): StepOutcome => ({ kind: 'ran', ok: true, output: r });

function engine(behaviours: Partial<Record<RunnerKind, StepRunner>> = {}, opts: { activities?: ActivityBook } = {}): WorkflowEngine {
  const fallback = fakeRunner(echo);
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

describe('the day and the time (round 3)', () => {
  it('renders {{ today }} and {{ time }} from the run\'s clock, in local time', async () => {
    const w = wf([start, notify('say', 'On {{ today }} at {{ time }}')], [edge('start', 'say')]);
    await engine().start({ workflow: w, version: 1, args: {}, trigger: 'ui' }).settled;
    const at = new Date(clock);
    const pad = (n: number) => String(n).padStart(2, '0');
    expect(calls.at(-1)?.rendered).toBe(`On ${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())} at ${pad(at.getHours())}:${pad(at.getMinutes())}`);
  });
});

describe('repeat', () => {
  const rep = (params: Record<string, unknown>) => ({ id: 'loop', kind: 'repeat', label: 'Loop', position: { x: 0, y: 0 }, params });

  it('keeps what a long repeat collected out of the row, not out of the run (performance audit, round 3)', async () => {
    // Every pass's output stayed in the row whole: a thousand passes of
    // 200 KB, rewritten on each persist and read every 700 ms by the page.
    let n = 0;
    const w = wf([start, rep({ times: 30 }), shell('body', 'sample'), notify('after', '{{ nodes.loop.outputs }}')],
      [edge('start', 'loop'), edge('loop', 'body', 'each'), edge('loop', 'after', 'done')]);
    const done = await engine({ shell: fakeRunner(() => ({ kind: 'ran', ok: true, output: `${++n}`.padEnd(5_000, 'x') })) })
      .start({ workflow: w, version: 1, args: {}, trigger: 'ui' }).settled;
    expect(done.status).toBe('done');
    expect(calls.at(-1)?.rendered.length).toBe(30 * 5_000 + 29);
    const stored = store.workflows.getRun(done.id)!.nodes['loop']!;
    expect(JSON.stringify(stored.outputs).length).toBeLessThanOrEqual(64 * 1024);
    expect(stored.outputs!.length).toBeLessThan(30);
    expect(stored.numbers).toHaveLength(30);
    expect(stored.count).toBe(30);
  });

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

  it('narrates each node to an activity card while it runs, and the card settles done', async () => {
    const activities = new ActivityBook(store);
    // Steps are the live narration and are cleared once the card has an
    // outcome (D-50), so they are read off the announcements, not the row.
    const narrated: string[] = [];
    activities.subscribe((a) => { for (const s of a.steps) if (!narrated.includes(s.text)) narrated.push(s.text); });
    const w = wf([start, shell('a')], [edge('start', 'a')]);
    await engine({}, { activities }).start({ workflow: w, version: 1, args: {}, trigger: 'ui' }).settled;
    const card = store.listActivities(5).find((a) => a.kind === 'workflow')!;
    expect(card.state).toBe('done');
    expect(narrated).toContain('a');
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

describe('file inputs (final review, Important 3)', () => {
  it('a file input is base64 on the wire, a file in the run directory on disk, and renders as its path', async () => {
    const { readFileSync, existsSync } = await import('node:fs');
    const w = wf([start, shell('a', 'type {{ inputs.pic }}')], [edge('start', 'a')], { inputs: [{ kind: 'file', name: 'pic', label: 'Picture' }] });
    const { run, settled } = engine().start({ workflow: w, version: 1, args: { pic: Buffer.from('hello').toString('base64') }, trigger: 'ui' });
    const done = await settled;
    expect(done.status).toBe('done');
    const rendered = calls[0]!.rendered;
    expect(rendered.startsWith('type ')).toBe(true);
    const path = rendered.slice('type '.length);
    expect(path.endsWith(join(run.id, 'inputs', 'pic'))).toBe(true);
    expect(existsSync(path)).toBe(true);
    expect(readFileSync(path, 'utf8')).toBe('hello');
    // The row keeps the path, never the blob.
    expect(store.workflows.getRun(run.id)?.args['pic']).toBe(path);
  });

  it('an optional file input nobody supplied is simply absent', async () => {
    const w = wf([start, shell('a', 'echo x')], [edge('start', 'a')], { inputs: [{ kind: 'file', name: 'pic', label: 'Picture', optional: true }] });
    const done = await engine().start({ workflow: w, version: 1, args: {}, trigger: 'ui' }).settled;
    expect(done.status).toBe('done');
    expect(done.args).toEqual({});
  });
});

describe('resume (final review, Important 4)', () => {
  it('a resumed run renders the whole output of an earlier node, not the 8 KB the row kept', async () => {
    const big = 'x'.repeat(10_000);
    let asked = false;
    const runner = fakeRunner((ctx, rendered) => {
      if (ctx.node.id === 'big') return { kind: 'ran', ok: true, output: big };
      if (ctx.node.id === 'ask' && !asked) { asked = true; return { kind: 'awaiting-approval', approvalId: 'ap1' }; }
      return { kind: 'ran', ok: true, output: rendered };
    });
    const w = wf([start, shell('big'), shell('ask', 'npm install x'), notify('n', '{{ nodes.big.output }}')],
      [edge('start', 'big'), edge('big', 'ask'), edge('ask', 'n')]);
    const e = engine({ shell: runner, notify: runner });
    const parked = await e.start({ workflow: w, version: 1, args: {}, trigger: 'ui' }).settled;
    expect(parked.status).toBe('awaiting-approval');
    expect(store.workflows.getRun(parked.id)?.nodes['big']?.output.length).toBe(8_192);
    const done = await e.resume(parked.id, w, { approved: true, approvalId: 'ap1', reason: 'ok', pausedMs: 0 });
    expect(done.status).toBe('done');
    expect(calls.at(-1)?.rendered.length).toBe(10_000);
  });
});

describe('the wall clock ends a node that ignores it (final review, Important 1)', () => {
  it('settles the run as failed on the deadline while the runner is still going, and the runner sees the abort', async () => {
    let fire: () => void = () => {};
    let seen: AbortSignal | null = null;
    const hang: StepRunner = { run: (ctx) => new Promise(() => { seen = ctx.signal; }) };
    const w = wf([start, shell('a')], [edge('start', 'a')], { limits: { wallClockMinutes: 1 } });
    const e = new WorkflowEngine({
      store: store.workflows, runsDir: mkdtempSync(join(tmpdir(), 'wf-runs-')), log,
      runners: { shell: hang, script: hang, tool: hang, prompt: hang, http: hang, notify: hang, artifact: hang },
      now: () => clock, sleep: async (ms) => { clock += ms; },
      timer: (ms, fn) => { expect(ms).toBe(60_000); fire = fn; return () => {}; },
    });
    const { settled } = e.start({ workflow: w, version: 1, args: {}, trigger: 'ui' });
    await new Promise((r) => setTimeout(r, 10));
    clock += 60_001;
    fire();
    const done = await settled;
    expect(done.status).toBe('failed');
    expect(done.error).toBe('It ran longer than 1 minutes.');
    expect(seen!.aborted).toBe(true);
  });

  it('stop settles the run even when the runner never answers', async () => {
    const hang: StepRunner = { run: () => new Promise(() => {}) };
    const w = wf([start, shell('a')], [edge('start', 'a')]);
    const e = engine({ shell: hang });
    const { run, settled } = e.start({ workflow: w, version: 1, args: {}, trigger: 'ui' });
    await new Promise((r) => setTimeout(r, 10));
    expect(e.stop(run.id)).toBe(true);
    expect((await settled).status).toBe('stopped');
  });
});

describe('review minors', () => {
  it('knows which node is running, and forgets it when the run settles', async () => {
    let release: () => void = () => {};
    const hang = fakeRunner(() => new Promise((resolve) => { release = () => resolve({ kind: 'ran', ok: true, output: '' }); }));
    const w = wf([start, shell('a')], [edge('start', 'a')]);
    const e = engine({ shell: hang });
    const { run, settled } = e.start({ workflow: w, version: 1, args: {}, trigger: 'ui' });
    await new Promise((r) => setTimeout(r, 10));
    expect(e.currentNode(run.id)).toBe('a');
    release();
    await settled;
    expect(e.currentNode(run.id)).toBeNull();
  });

  it('re-checks taint when it starts, so a spec that never went through the book cannot run', async () => {
    const { Workflow } = await import('@cleo/shared');
    const tainted = Workflow.parse({
      name: 'demo', description: 'x',
      nodes: [start, { id: 'h', kind: 'http', label: 'h', position: { x: 0, y: 0 }, params: { endpoint: 'api' } }, shell('run', 'echo {{ nodes.h.output }}')],
      edges: [edge('start', 'h'), edge('h', 'run')],
    });
    const done = await engine().start({ workflow: tainted, version: 1, args: {}, trigger: 'ui' }).settled;
    expect(done.status).toBe('blocked');
    expect(done.error).toContain('untrusted');
    expect(calls).toEqual([]);
  });

  it('measures the output ceiling in bytes, not characters', async () => {
    const wide = fakeRunner(() => ({ kind: 'ran', ok: true, output: 'é'.repeat(120_000) }));
    const w = wf([start, shell('a')], [edge('start', 'a')]);
    const done = await engine({ shell: wide }).start({ workflow: w, version: 1, args: {}, trigger: 'ui' }).settled;
    expect(done.status).toBe('failed');
    expect(done.error).toContain('more than 200 KB');
  });
});

describe('a walk never rejects (gateway audit A1)', () => {
  it('a run directory that cannot be made fails the run with a sentence instead of an unhandled rejection', async () => {
    const { writeFileSync } = await import('node:fs');
    const notADir = join(mkdtempSync(join(tmpdir(), 'wf-file-')), 'runs');
    writeFileSync(notADir, 'a file where the runs directory should be');
    const w = wf([start, shell('a')], [edge('start', 'a')]);
    const runners = Object.fromEntries((['shell', 'script', 'tool', 'prompt', 'http', 'notify', 'artifact'] as RunnerKind[]).map((k) => [k, fakeRunner(echo)])) as Record<RunnerKind, StepRunner>;
    const e = new WorkflowEngine({ store: store.workflows, runners, runsDir: notADir, log, now: () => clock });
    const { run, settled } = e.start({ workflow: w, version: 1, args: {}, trigger: 'ui' });
    const done = await settled;
    expect(done.status).toBe('failed');
    expect(done.error).toContain('could not start');
    expect(store.workflows.getRun(run.id)?.status).toBe('failed');
    expect(e.active()).toEqual([]);
  });
});

describe('extract (round 2)', () => {
  const extract = (id: string, params: Record<string, unknown>) => ({ id, kind: 'extract', label: id, position: { x: 0, y: 0 }, params });
  const answering = (text: string) => fakeRunner(() => ({ kind: 'ran', ok: true, output: text }));

  it('reads a value out of JSON by path, and a number from it is a number', async () => {
    const w = wf([start, shell('a'), extract('temp', { from: 'a', json: 'sensors[-1].celsius' })], [edge('start', 'a'), edge('a', 'temp')]);
    const done = await engine({ shell: answering('{"sensors":[{"celsius":38},{"celsius":41.5}]}') }).start({ workflow: w, version: 1, args: {}, trigger: 'ui' }).settled;
    expect(done.status).toBe('done');
    expect(done.nodes['temp']).toMatchObject({ ok: true, output: '41.5', number: 41.5 });
  });

  it('an object comes out as JSON, and nothing at the path is a failure that names it', async () => {
    const w = wf([start, shell('a'), extract('obj', { from: 'a', json: 'x' }), extract('miss', { from: 'a', json: 'y.z', onError: 'continue' })], [edge('start', 'a'), edge('a', 'obj'), edge('obj', 'miss')]);
    const done = await engine({ shell: answering('{"x":{"k":1}}') }).start({ workflow: w, version: 1, args: {}, trigger: 'ui' }).settled;
    expect(done.nodes['obj']?.output).toBe('{"k":1}');
    expect(done.nodes['miss']).toMatchObject({ ok: false, error: 'Found nothing at "y.z" in the output of "a".' });
  });

  it('a pattern takes the group it names; output that is not JSON says so', async () => {
    const w = wf([start, shell('a'), extract('pct', { from: 'a', regex: 'Battery: ([0-9]+)%', group: 1 }), extract('j', { from: 'a', json: 'k', onError: 'continue' })], [edge('start', 'a'), edge('a', 'pct'), edge('pct', 'j')]);
    const done = await engine({ shell: answering('Status ok\nBattery: 87%\n') }).start({ workflow: w, version: 1, args: {}, trigger: 'ui' }).settled;
    expect(done.nodes['pct']).toMatchObject({ ok: true, output: '87', number: 87 });
    expect(done.nodes['j']).toMatchObject({ ok: false, error: 'The output of "a" is not JSON.' });
  });

  it('a pattern that would run forever is stopped, not left to freeze the gateway', async () => {
    const w = wf([start, shell('a'), extract('slow', { from: 'a', regex: '(a+)+$' })], [edge('start', 'a'), edge('a', 'slow')]);
    const started = Date.now();
    const done = await engine({ shell: answering(`${'a'.repeat(40)}b`) }).start({ workflow: w, version: 1, args: {}, trigger: 'ui' }).settled;
    expect(Date.now() - started).toBeLessThan(3_000);
    expect(done.status).toBe('failed');
    expect(done.error).toContain('took too long');
  });
});

describe('retries (round 2)', () => {
  it('a failing node is tried again, after its delay, and the result says how many tries it took', async () => {
    let tries = 0;
    const flaky = fakeRunner(() => (++tries < 3 ? { kind: 'ran', ok: false, output: '', error: `try ${tries}` } : { kind: 'ran', ok: true, output: 'fine' }));
    const w = wf([start, shell('a', 'x', { retries: 3, retryDelaySeconds: 20 })], [edge('start', 'a')]);
    const before = clock;
    const done = await engine({ shell: flaky }).start({ workflow: w, version: 1, args: {}, trigger: 'ui' }).settled;
    expect(done.status).toBe('done');
    expect(done.nodes['a']).toMatchObject({ ok: true, output: 'fine', attempts: 3 });
    expect(clock - before).toBe(40_000);
  });

  it('out of tries, the last failure stands; a node that asked for approval is never retried', async () => {
    const w = wf([start, shell('a', 'x', { retries: 1, retryDelaySeconds: 0 })], [edge('start', 'a')]);
    const fails = await engine({ shell: fakeRunner(() => ({ kind: 'ran', ok: false, output: '', error: 'no' })) }).start({ workflow: w, version: 1, args: {}, trigger: 'ui' }).settled;
    expect(fails.nodes['a']).toMatchObject({ ok: false, attempts: 2 });
    calls = [];
    const asks = await engine({ shell: fakeRunner(() => ({ kind: 'awaiting-approval', approvalId: 'ap' })) }).start({ workflow: w, version: 1, args: {}, trigger: 'ui' }).settled;
    expect(asks.status).toBe('awaiting-approval');
    expect(calls).toHaveLength(1);
  });
});

describe('repeat bounds from an input (round 2)', () => {
  const rep = (params: Record<string, unknown>) => ({ id: 'loop', kind: 'repeat', label: 'Loop', position: { x: 0, y: 0 }, params });
  const inputs = [{ kind: 'number', name: 'n', label: 'N' }];

  it('reads the count from the run arguments', async () => {
    const w = wf([start, rep({ times: '{{ inputs.n }}' }), shell('body')], [edge('start', 'loop'), edge('loop', 'body', 'each')], { inputs });
    const done = await engine().start({ workflow: w, version: 1, args: { n: '4' }, trigger: 'ui' }).settled;
    expect(done.nodes['loop']?.count).toBe(4);
  });

  it('a value that is not a whole number in range fails the repeat with a sentence', async () => {
    const w = wf([start, rep({ times: '{{ inputs.n }}' }), shell('body')], [edge('start', 'loop'), edge('loop', 'body', 'each')], { inputs });
    const done = await engine().start({ workflow: w, version: 1, args: { n: '2.5' }, trigger: 'ui' }).settled;
    expect(done.status).toBe('failed');
    expect(done.error).toBe('"Loop" needs a whole number from 1 to 1000 for "times"; the input "n" was 2.5.');
  });
});

describe('run up to a node (round 2)', () => {
  it('runs the node and what it needs, and nothing after or beside it', async () => {
    const w = wf([start, shell('a'), shell('b'), shell('c'), shell('d')], [edge('start', 'a'), edge('a', 'b'), edge('b', 'c'), edge('start', 'd')]);
    const done = await engine().start({ workflow: w, version: 1, args: {}, trigger: 'ui', plan: { stopAfter: 'b' } }).settled;
    expect(done.status).toBe('done');
    expect(calls.map((c) => c.node)).toEqual(['a', 'b']);
    expect(done.plan).toEqual({ stopAfter: 'b' });
  });

  it('a node inside a repeat runs the whole repeat', async () => {
    const rep = { id: 'loop', kind: 'repeat', label: 'Loop', position: { x: 0, y: 0 }, params: { times: 2 } };
    const w = wf([start, rep, shell('body'), shell('after')], [edge('start', 'loop'), edge('loop', 'body', 'each'), edge('loop', 'after', 'done')]);
    const done = await engine().start({ workflow: w, version: 1, args: {}, trigger: 'ui', plan: { stopAfter: 'body' } }).settled;
    expect(done.nodes['loop']?.count).toBe(2);
    expect(done.nodes['after']).toBeUndefined();
  });
});

describe('retry from a node (round 2)', () => {
  it('keeps every result before the node and runs the node and what follows', async () => {
    let broken = true;
    const runner = fakeRunner((ctx, r) => (ctx.node.id === 'b' && broken ? { kind: 'ran', ok: false, output: '', error: 'down' } : { kind: 'ran', ok: true, output: r }));
    const w = wf([start, shell('a', 'first'), shell('b', 'got {{ nodes.a.output }}'), shell('c')], [edge('start', 'a'), edge('a', 'b'), edge('b', 'c')]);
    const e = engine({ shell: runner });
    const failed = await e.start({ workflow: w, version: 3, args: {}, trigger: 'ui' }).settled;
    expect(failed.status).toBe('failed');
    broken = false; calls = [];
    const again = await e.rerun(failed.id, 'b', w, 3).settled;
    expect(again.status).toBe('done');
    expect(calls.map((c) => c.node)).toEqual(['b', 'c']);
    expect(calls[0]!.rendered).toBe('got first');
    expect(again.nodes['a']?.output).toBe('first');
    expect(again.plan).toEqual({ from: 'b', rerunOf: failed.id });
  });

  it('refuses when the workflow was saved since, or the run has not finished', async () => {
    const w = wf([start, shell('a')], [edge('start', 'a')]);
    const e = engine();
    const done = await e.start({ workflow: w, version: 1, args: {}, trigger: 'ui' }).settled;
    expect(() => e.rerun(done.id, 'a', w, 2)).toThrow('The workflow was saved since this run. Run it again from the start.');
    store.workflows.putRun({ ...done, id: 'live', status: 'running' });
    expect(() => e.rerun('live', 'a', w, 1)).toThrow('That run has not finished.');
  });
});

describe('calling another workflow (round 2)', () => {
  const call = (id: string, name: string, args: Record<string, string> = {}) => ({ id, kind: 'workflow', label: id, position: { x: 0, y: 0 }, params: { workflow: name, args } });
  const httpNode = (id: string) => ({ id, kind: 'http', label: id, position: { x: 0, y: 0 }, params: { endpoint: 'api' } });

  async function withCalls(children: Record<string, Workflow>, behaviours: Partial<Record<RunnerKind, StepRunner>> = {}) {
    const { untrustedNodes } = await import('@cleo/shared');
    const fallback = fakeRunner(echo);
    const runners = Object.fromEntries((['shell', 'script', 'tool', 'prompt', 'http', 'notify', 'artifact'] as RunnerKind[])
      .map((k) => [k, behaviours[k] ?? fallback])) as Record<RunnerKind, StepRunner>;
    const trusted = (n: string, i: ReadonlySet<string>): boolean => (children[n] ? untrustedNodes(children[n]!, { untrustedInputs: i, childOutputTrusted: trusted }).size === 0 : false);
    return new WorkflowEngine({
      store: store.workflows, runners, runsDir: mkdtempSync(join(tmpdir(), 'wf-runs-')), log, now: () => clock, sleep: async (ms) => { clock += ms; },
      calls: {
        load: (name) => (children[name] ? { workflow: children[name]!, version: 1 } : null),
        taintContext: (untrustedInputs = new Set()) => ({ untrustedInputs, childOutputTrusted: trusted }),
      },
    });
  }

  it('runs the child with its arguments, and the child result is the node output', async () => {
    const child = wf([start, shell('say', 'hello {{ inputs.who }}')], [edge('start', 'say')], { name: 'greet', inputs: [{ kind: 'text', name: 'who', label: 'Who' }] });
    const parent = wf([start, shell('a', 'world'), call('c', 'greet', { who: '{{ nodes.a.output }}' }), notify('n', 'got {{ nodes.c.output }}')], [edge('start', 'a'), edge('a', 'c'), edge('c', 'n')]);
    const e = await withCalls({ greet: child });
    const done = await e.start({ workflow: parent, version: 1, args: {}, trigger: 'ui' }).settled;
    expect(done.status).toBe('done');
    expect(done.nodes['c']?.output).toBe('hello world');
    expect(calls.at(-1)?.rendered).toBe('got hello world');
    const childRun = store.workflows.listRuns('greet', 1)[0]!;
    expect(childRun.plan).toMatchObject({ calledBy: done.id, depth: 1 });
    expect(childRun.trigger).toBe('workflow');
  });

  it('a child that says its result hands that back, not whatever ran last (workflow test, 2026-09-26)', async () => {
    const iff = { id: 'low', kind: 'if', label: 'Low?', position: { x: 0, y: 0 }, params: { when: { check: 'below', node: 'read', value: 30 } } };
    const child = wf([start, shell('read', 'CPU 14'), iff, notify('warn', 'low')],
      [edge('start', 'read'), edge('read', 'low'), edge('low', 'warn', 'true')], { name: 'pc-health', result: 'Readings: {{ nodes.read.output }}' });
    const parent = wf([start, call('c', 'pc-health'), notify('n', 'got {{ nodes.c.output }}')], [edge('start', 'c'), edge('c', 'n')]);
    const done = await (await withCalls({ 'pc-health': child })).start({ workflow: parent, version: 1, args: {}, trigger: 'ui' }).settled;
    expect(done.nodes['c']?.output).toBe('Readings: CPU 14');
    expect(calls.at(-1)?.rendered).toBe('got Readings: CPU 14');
  });

  it('a child that fails fails the call with its reason; one that waits blocks it', async () => {
    const child = wf([start, shell('boom')], [edge('start', 'boom')], { name: 'breaks' });
    const parent = wf([start, call('c', 'breaks')], [edge('start', 'c')]);
    const failing = await withCalls({ breaks: child }, { shell: fakeRunner(() => ({ kind: 'ran', ok: false, output: '', error: 'no disk' })) });
    const failed = await failing.start({ workflow: parent, version: 1, args: {}, trigger: 'ui' }).settled;
    expect(failed.status).toBe('failed');
    expect(failed.error).toBe('"c" failed: "breaks" failed: "boom" failed: no disk');
    const asking = await withCalls({ breaks: child }, { shell: fakeRunner(() => ({ kind: 'awaiting-approval', approvalId: 'ap' })) });
    const blocked = await asking.start({ workflow: parent, version: 1, args: {}, trigger: 'ui' }).settled;
    expect(blocked.status).toBe('blocked');
    expect(blocked.error).toContain('waiting for your approval');
  });

  it('stopping the caller stops the child', async () => {
    const hang = fakeRunner(() => new Promise(() => {}));
    const child = wf([start, shell('slow')], [edge('start', 'slow')], { name: 'slow' });
    const parent = wf([start, call('c', 'slow')], [edge('start', 'c')]);
    const e = await withCalls({ slow: child }, { shell: hang });
    const { run, settled } = e.start({ workflow: parent, version: 1, args: {}, trigger: 'ui' });
    await new Promise((r) => setTimeout(r, 20));
    e.stop(run.id);
    expect((await settled).status).toBe('stopped');
    await new Promise((r) => setTimeout(r, 20));
    expect(store.workflows.listRuns('slow', 1)[0]?.status).toBe('stopped');
  });

  it('refuses a fourth call inside three', async () => {
    const leaf = wf([start, shell('x')], [edge('start', 'x')], { name: 'ee' });
    const d = wf([start, call('go', 'ee')], [edge('start', 'go')], { name: 'dd' });
    const c = wf([start, call('go', 'dd')], [edge('start', 'go')], { name: 'cc' });
    const b = wf([start, call('go', 'cc')], [edge('start', 'go')], { name: 'bb' });
    const a = wf([start, call('go', 'bb')], [edge('start', 'go')], { name: 'aa' });
    const e = await withCalls({ bb: b, cc: c, dd: d, ee: leaf });
    const done = await e.start({ workflow: a, version: 1, args: {}, trigger: 'ui' }).settled;
    expect(done.status).toBe('failed');
    expect(done.error).toContain('more than 3 deep');
  });

  it('re-checks trust when it calls: a child changed to run an input on this PC refuses outside content', async () => {
    const child = wf([start, shell('run', 'echo {{ inputs.word }}')], [edge('start', 'run')], { name: 'runner', inputs: [{ kind: 'text', name: 'word', label: 'Word' }] });
    const parent = wf([start, httpNode('h'), call('c', 'runner', { word: '{{ nodes.h.output }}' })], [edge('start', 'h'), edge('h', 'c')]);
    const e = await withCalls({ runner: child });
    const done = await e.start({ workflow: parent, version: 1, args: {}, trigger: 'ui' }).settled;
    expect(done.status).toBe('failed');
    expect(done.error).toContain('would carry outside content onto this PC');
    expect(calls.map((c) => c.node)).not.toContain('run');
  });
});

describe('side by side (round 2)', () => {
  it('with room for two, independent branches run at the same time', async () => {
    let meetA: () => void = () => {}; let meetB: () => void = () => {};
    const metA = new Promise<void>((r) => { meetA = r; }); const metB = new Promise<void>((r) => { meetB = r; });
    // Each waits for the other to have started: only true concurrency finishes.
    const meet = fakeRunner(async (ctx) => {
      if (ctx.node.id === 'a') { meetA(); await metB; } else { meetB(); await metA; }
      return { kind: 'ran', ok: true, output: ctx.node.id };
    });
    const w = wf([start, shell('a'), shell('b'), notify('n', '{{ nodes.a.output }}{{ nodes.b.output }}')],
      [edge('start', 'a'), edge('start', 'b'), edge('a', 'n'), edge('b', 'n')], { limits: { wallClockMinutes: 5, concurrency: 2 } });
    const done = await engine({ shell: meet }).start({ workflow: w, version: 1, args: {}, trigger: 'ui' }).settled;
    expect(done.status).toBe('done');
    expect(done.nodes['n']?.output).toBe('ab');
  });

  it('a failure that stops the run stops its sibling too, and nothing after them runs', async () => {
    let siblingSignal: AbortSignal | null = null;
    const runner = fakeRunner(async (ctx) => {
      if (ctx.node.id === 'bad') return { kind: 'ran', ok: false, output: '', error: 'broke' };
      siblingSignal = ctx.signal;
      await new Promise((r) => setTimeout(r, 50));
      return { kind: 'ran', ok: true, output: 'slow' };
    });
    const w = wf([start, shell('bad'), shell('slow'), shell('after')], [edge('start', 'bad'), edge('start', 'slow'), edge('bad', 'after'), edge('slow', 'after')], { limits: { wallClockMinutes: 5, concurrency: 2 } });
    const done = await engine({ shell: runner }).start({ workflow: w, version: 1, args: {}, trigger: 'ui' }).settled;
    expect(done.status).toBe('failed');
    expect(done.error).toBe('"bad" failed: broke');
    expect(siblingSignal!.aborted).toBe(true);
    expect(done.nodes['after']).toBeUndefined();
  });

  it('one at a time stays the default', async () => {
    const w = wf([start, shell('a')], [edge('start', 'a')]);
    expect(w.limits.concurrency).toBe(1);
  });
});

describe('shutting down (gateway audit A8)', () => {
  it('stopAll ends every live run with the reason given, and their children are signalled', async () => {
    let seen: AbortSignal | null = null;
    const hang = fakeRunner((ctx) => { seen = ctx.signal; return new Promise(() => {}); });
    const w = wf([start, shell('a')], [edge('start', 'a')]);
    const e = engine({ shell: hang });
    const { settled } = e.start({ workflow: w, version: 1, args: {}, trigger: 'ui' });
    await new Promise((r) => setTimeout(r, 10));
    expect(e.stopAll('The gateway was shut down while this ran.')).toBe(1);
    const done = await settled;
    expect(done).toMatchObject({ status: 'stopped', error: 'The gateway was shut down while this ran.' });
    expect(seen!.aborted).toBe(true);
  });
});

describe('changed since the last run (round 3)', () => {
  // "Tell me when there is a new Node release": the watch ran twice a week
  // and posted the same tag every time, because nothing could compare this
  // run's value with the last one's.
  const iff = { id: 'iff', kind: 'if', label: 'New?', position: { x: 0, y: 0 }, params: { when: { check: 'changed', node: 'a' } } };
  const w = () => wf([start, shell('a', '{{ inputs.v }}'), iff, shell('t'), shell('f')],
    [edge('start', 'a'), edge('a', 'iff'), edge('iff', 't', 'true'), edge('iff', 'f', 'false')],
    { inputs: [{ kind: 'text', name: 'v', label: 'V' }] });
  const run = async (e: WorkflowEngine, v: string) => {
    clock += 60_000;
    const done = await e.start({ workflow: w(), version: 1, args: { v }, trigger: 'schedule' }).settled;
    expect(done.status).toBe('done');
    return done.nodes['iff']?.port;
  };

  it('is true the first time, false when the value is the same, and true when it is new', async () => {
    const e = engine();
    expect(await run(e, 'v24.1.0')).toBe('true');
    expect(await run(e, 'v24.1.0')).toBe('false');
    expect(await run(e, 'v24.2.0')).toBe('true');
    expect(await run(e, 'v24.2.0')).toBe('false');
  });

  it('compares a long output whole, not only the part the run row keeps', async () => {
    const e = engine();
    const long = 'x'.repeat(9_000);
    expect(await run(e, long)).toBe('true');
    expect(await run(e, long)).toBe('false');
    expect(await run(e, `${long}y`)).toBe('true');
  });

  it('compares with the last run in which the node worked, not one where it failed', async () => {
    let failNext = false;
    const flaky = fakeRunner((ctx, r) => (ctx.node.id === 'a' && failNext ? { kind: 'ran', ok: false, output: '', error: 'offline' } : { kind: 'ran', ok: true, output: r }));
    const e = engine({ shell: flaky });
    const tolerant = () => wf([start, shell('a', '{{ inputs.v }}', { onError: 'continue' }), iff, shell('t'), shell('f')],
      [edge('start', 'a'), edge('a', 'iff'), edge('iff', 't', 'true'), edge('iff', 'f', 'false')],
      { inputs: [{ kind: 'text', name: 'v', label: 'V' }] });
    const go = async (v: string) => { clock += 60_000; return (await e.start({ workflow: tolerant(), version: 1, args: { v }, trigger: 'schedule' }).settled).nodes['iff']?.port; };
    expect(await go('same')).toBe('true');
    failNext = true;
    expect(await go('same')).toBe('false');
    failNext = false;
    expect(await go('same')).toBe('false');
  });
});
