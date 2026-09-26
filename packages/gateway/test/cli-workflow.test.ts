import { describe, it, expect } from 'vitest';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseRunArgs, runWorkflow, workflowCommand, looksLikeWorkflowName, type ClientLike, type Io } from '../src/cli/workflow-command.js';

function fakeClient(routes: Record<string, (body?: unknown) => unknown>): ClientLike & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    async request(method, path, body) {
      calls.push(`${method} ${path}`);
      const handler = routes[`${method} ${path}`];
      if (!handler) throw Object.assign(new Error(`404 ${method} ${path}`), { status: 404 });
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
      'POST /api/workflows/demo/run': () => { throw Object.assign(new Error('Some inputs are missing.'), { status: 400, fields: { word: 'Word is needed.' } }); },
    });
    const o = io();
    expect(await runWorkflow(client, parseRunArgs(['demo']), o)).toBe(2);
    expect(o.err).toContain('  --word   Word is needed.');
  });

  // Found by running real workflows from a terminal (2026-09-26).
  const spec = {
    name: 'demo', description: 'x', inputs: [],
    nodes: [
      { id: 'start', kind: 'start', label: 'Start', position: { x: 0, y: 0 }, params: { trigger: { kind: 'manual' } } },
      { id: 'sum', kind: 'shell', label: 'Sum', position: { x: 0, y: 0 }, params: { language: 'cmd', script: 'echo 3' } },
      { id: 'words', kind: 'shell', label: 'Words', position: { x: 0, y: 0 }, params: { language: 'cmd', script: 'echo 4' } },
    ],
    edges: [{ from: 'start', port: 'out', to: 'sum' }, { from: 'sum', port: 'out', to: 'words' }],
    limits: { wallClockMinutes: 30, concurrency: 1 },
  };
  const node = (output: string, ok = true) => ({ ok, skipped: false, output, number: null, exitCode: 0, file: null, untrusted: false, port: ok ? 'out' : null, error: ok ? null : 'Docker is not running.', startedAt: 't', endedAt: 't' });
  const finished = (nodes: Record<string, unknown>) => fakeClient({
    'GET /api/workflows/demo': () => ({ workflow: spec }),
    'POST /api/workflows/demo/run': () => ({ run }),
    'GET /api/workflow-runs/r1': () => ({ run: { ...run, status: 'done', nodes } }),
  });

  it('on done it prints what the workflow handed back', async () => {
    const o = io();
    expect(await runWorkflow(finished({ start: node(''), sum: node('3'), words: node('4 words') }), parseRunArgs(['demo']), o)).toBe(0);
    expect(o.out.slice(-2)).toEqual(['✓ done', '4 words']);
  });

  it('says so when steps failed and it carried on past them', async () => {
    const o = io();
    expect(await runWorkflow(finished({ start: node(''), sum: node('', false), words: node('', false) }), parseRunArgs(['demo']), o)).toBe(0);
    expect(o.out.at(-1)).toBe('✓ done, but 2 steps failed and it carried on: sum, words');
  });

  it('with --json, what it prints is the run as JSON and nothing else', async () => {
    const o = io();
    expect(await runWorkflow(finished({ start: node(''), sum: node('3'), words: node('4 words') }), parseRunArgs(['demo', '--json']), o)).toBe(0);
    expect(o.out).toHaveLength(1);
    expect(JSON.parse(o.out[0]!)).toMatchObject({ id: 'r1', status: 'done' });
  });

  it('an unknown workflow says so and exits 2', async () => {
    const o = io();
    expect(await runWorkflow(fakeClient({}), parseRunArgs(['nope']), o)).toBe(2);
    expect(o.err[0]).toContain('No workflow called "nope"');
  });
});

describe('how the CLI ends (workflow test, 2026-09-26)', () => {
  // Node 25 on Windows aborts in libuv ("Assertion failed: !(handle->flags &
  // UV_HANDLE_CLOSING)", exit 127) when process.exit() lands while a
  // keep-alive socket from a GET-then-POST is closing: every run that ended
  // at once printed "✓ done" and exited 127. Setting the exit code and
  // returning lets the process end by itself, and it ends as fast.
  it('sets the exit code after talking to the gateway instead of calling process.exit', async () => {
    const { readFileSync } = await import('node:fs');
    const source = readFileSync(new URL('../src/cli/index.ts', import.meta.url), 'utf8');
    expect(source).not.toContain('process.exit(await runWorkflow');
    expect(source).not.toContain('process.exit(await workflowCommand');
    expect(source).toContain('process.exitCode = await runWorkflow');
    expect(source).toContain('process.exitCode = await workflowCommand');
  });
});

describe('the guards go on first (error-safety audit, round 3)', () => {
  // They went on after Gateway.start returned, so a stray rejection during
  // start (a probe, a secret read) took the process down under Node's
  // default before anything could log it.
  it('installs the process guards before the gateway starts', async () => {
    const { readFileSync } = await import('node:fs');
    const source = readFileSync(new URL('../src/cli/index.ts', import.meta.url), 'utf8');
    const guards = source.indexOf('installProcessGuards(process');
    const start = source.indexOf('await Gateway.start(');
    expect(guards).toBeGreaterThan(0);
    expect(guards).toBeLessThan(start);
  });
});

describe('cleo workflow', () => {
  it('list, show, schema and rm talk to the right routes; nonsense is usage', async () => {
    const client = fakeClient({
      'GET /api/workflows': () => ({ workflows: [{ name: 'demo', description: 'x', trigger: 'when you run it', inputs: 1, grants: { pending: [], refused: [] }, lastRun: null }] }),
      'GET /api/workflows/demo': () => ({ workflow: { name: 'demo', nodes: [] }, version: 2, trigger: 'when you run it', grants: { pending: [], refused: [] } }),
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

  it('validate and put read the file, report problems by node, and list approvals raised', async () => {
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

describe('file inputs from the CLI (final review, Important 3)', () => {
  it('reads the file at the path given and sends it base64, the way the browser does', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cleo-cli-file-'));
    const file = join(dir, 'photo.png');
    writeFileSync(file, Buffer.from([1, 2, 3, 250]));
    const posted: unknown[] = [];
    const client = fakeClient({
      'GET /api/workflows/demo': () => ({ workflow: { name: 'demo', inputs: [{ kind: 'file', name: 'pic', label: 'Picture' }, { kind: 'text', name: 'w', label: 'W' }] } }),
      'POST /api/workflows/demo/run': (body) => { posted.push(body); return { run: { id: 'r1', name: 'demo', status: 'done', nodes: {}, error: null, startedAt: 't', endedAt: 't' } }; },
      'GET /api/workflow-runs/r1': () => ({ run: { id: 'r1', name: 'demo', status: 'done', nodes: {}, error: null, startedAt: 't', endedAt: 't' } }),
    });
    const code = await runWorkflow(client, { name: 'demo', args: { pic: file, w: 'hi' }, json: false, noWait: false }, io());
    expect(code).toBe(0);
    expect(posted[0]).toEqual({ args: { pic: Buffer.from([1, 2, 3, 250]).toString('base64'), w: 'hi' }, trigger: 'cli' });
  });

  it('a file that cannot be read is a usage error naming the input', async () => {
    const client = fakeClient({
      'GET /api/workflows/demo': () => ({ workflow: { name: 'demo', inputs: [{ kind: 'file', name: 'pic', label: 'Picture' }] } }),
    });
    const o = io();
    const code = await runWorkflow(client, { name: 'demo', args: { pic: join(tmpdir(), 'no-such-file-here.png') }, json: false, noWait: false }, o);
    expect(code).toBe(2);
    expect(o.err.join('\n')).toContain('--pic');
    expect(client.calls.some((c) => c.startsWith('POST'))).toBe(false);
  });
});

describe('history from the terminal (round 2)', () => {
  it('versions lists the saves, restore brings one back as the newest', async () => {
    const client = fakeClient({
      'GET /api/workflows/demo/versions': () => ({ versions: [{ version: 2, source: 'chat', savedAt: '2026-09-26T10:00:00.000Z' }, { version: 1, source: 'ui', savedAt: '2026-09-25T10:00:00.000Z' }] }),
      'POST /api/workflows/demo/versions/1/restore': () => ({ version: 3, approvals: [] }),
    });
    const o = io();
    expect(await workflowCommand(['versions', 'demo'], client, o)).toBe(0);
    expect(o.out.join('\n')).toContain('v2');
    expect(o.out.join('\n')).toContain('chat');
    expect(await workflowCommand(['restore', 'demo', '1'], client, o)).toBe(0);
    expect(o.out.at(-1)).toBe('✓ restored demo version 1 as version 3');
    expect(await workflowCommand(['restore', 'demo'], client, io())).toBe(2);
  });

  it('runs --last N shows N; without it, ten', async () => {
    const runs = Array.from({ length: 15 }, (_, i) => ({ id: `r${i}`, status: 'done', startedAt: 't', error: null }));
    const client = fakeClient({ 'GET /api/workflows/demo/runs': () => ({ runs }) });
    const a = io(); await workflowCommand(['runs', 'demo', '--last', '3'], client, a);
    expect(a.out).toHaveLength(3);
    const b = io(); await workflowCommand(['runs', 'demo'], client, b);
    expect(b.out).toHaveLength(10);
  });
});
