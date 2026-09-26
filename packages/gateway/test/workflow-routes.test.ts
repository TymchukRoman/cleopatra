import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Gateway } from '../src/gateway.js';
import { OperatorToken } from '../src/http/operator-token.js';
import { Store } from '../src/store/store.js';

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

// A JSON content-type on an empty body is a Fastify 400 before any route runs,
// so the header travels only with a body.
async function session(method: string, path: string, body?: unknown): Promise<Response> {
  return fetch(`${base}${path}`, {
    method, headers: { cookie, origin: base, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}
async function operator(method: string, path: string, body?: unknown, bearer = token): Promise<Response> {
  return fetch(`${base}${path}`, {
    method, headers: { authorization: `Bearer ${bearer}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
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
    expect(templates.templates.map((t) => t.id)).toEqual(['pc-temperature', 'imagegen', 'top-songs', 'pc-health', 'weather-now', 'release-watch', 'hn-front-page', 'net-check']);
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
    if (put.status !== 200) throw new Error(`PUT answered ${put.status}: ${await put.text()}`);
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

  it('stop answers 404 for an unknown run', async () => {
    expect((await session('POST', '/api/workflow-runs/nope/stop')).status).toBe(404);
  });
});

describe('a saved workflow that no longer validates (workflow author, 2026-09-26)', () => {
  // A stricter check made a saved workflow "no longer validate", and the
  // page said "Fix it and save it again" with nothing to fix it with. The
  // refusal carries the stored spec, so the editor can open it with its
  // problems marked, and Change with AI can mend it.
  it('is refused with its problems and the spec as it is stored', async () => {
    const stored = { ...spec(), result: '{{ nodes.s-ay.output }}' };
    const other = Store.open(join(dir, 'cleopatra.sqlite'));
    try { other.workflows.put({ name: 'demo', spec: JSON.stringify(stored), source: 'ui' }); } finally { other.close(); }
    const res = await session('GET', '/api/workflows/demo');
    expect(res.status).toBe(422);
    const body = await res.json() as { problems: { field: string | null }[]; spec: unknown };
    expect(body.problems.map((p) => p.field)).toContain('result');
    expect(body.spec).toEqual(stored);
  });
});

describe('stopping a run from its card on Home (review, 2026-09-26)', () => {
  // The card's Stop posts to /api/tasks/<its task id>/stop, and a workflow
  // run's task id is workflow-run:<id>: the agent did not know it, so it 409'd.
  it('stops the run', async () => {
    const waiting = { ...spec(), nodes: [spec().nodes[0], { id: 'hold', kind: 'wait', label: 'Hold', position: { x: 0, y: 0 }, params: { seconds: 60 } }], edges: [{ from: 'start', port: 'out', to: 'hold' }] };
    expect((await session('PUT', '/api/workflows/demo', { spec: waiting })).status).toBe(200);
    const { run } = await (await session('POST', '/api/workflows/demo/run', { args: {} })).json() as { run: { id: string } };
    const stop = await session('POST', `/api/tasks/workflow-run:${run.id}/stop`, {});
    expect(stop.status).toBe(200);
    for (let i = 0; i < 50; i++) {
      const got = await (await session('GET', `/api/workflow-runs/${run.id}`)).json() as { run: { status: string } };
      if (got.run.status !== 'running') { expect(got.run.status).toBe('stopped'); return; }
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error('still running');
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

  it('the operator token is refused on the MCP routes', async () => {
    // 403 from the origin hook or 401 from the run-token check: refused either way,
    // and never by the operator token, which does not look at this path.
    expect([401, 403]).toContain((await operator('POST', '/api/mcp/tools', {})).status);
  });
});

describe('creating rather than replacing (final review, Important 6)', () => {
  it('put with create refuses a name that exists with 409 and changes nothing', async () => {
    await session('PUT', '/api/workflows/demo', { spec: spec() });
    const again = await session('PUT', '/api/workflows/demo', { spec: spec({ description: 'Replaced.' }), create: true });
    expect(again.status).toBe(409);
    expect(await again.json()).toMatchObject({ error: 'A workflow called "demo" already exists.' });
    const got = await (await session('GET', '/api/workflows/demo')).json() as { workflow: { description: string }; version: number };
    expect(got).toMatchObject({ workflow: { description: 'A demo.' }, version: 1 });
  });
});

describe('bodies are validated, not cast (review minors)', () => {
  it('a number or a boolean arrives as text; an object is refused by field', async () => {
    await session('PUT', '/api/workflows/demo', { spec: spec() });
    const started = await session('POST', '/api/workflows/demo/run', { args: { word: 5 } });
    expect(started.status).toBe(202);
    expect(((await started.json()) as { run: { args: Record<string, unknown> } }).run.args).toEqual({ word: '5' });
    const refused = await session('POST', '/api/workflows/demo/run', { args: { word: { nested: true } } });
    expect(refused.status).toBe(400);
    expect(await refused.json()).toEqual({ error: 'Some inputs are missing.', fields: { word: 'An input is text, a number or true/false.' } });
  });

  it('a put without a spec is a sentence, not a crash', async () => {
    const res = await session('PUT', '/api/workflows/demo', { nothing: true });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe('The name in the address and the name in the spec must agree.');
  });
});

describe('history and run plans (round 2)', () => {
  it('lists the saves, reads one back, and restores it as a new save', async () => {
    await session('PUT', '/api/workflows/demo', { spec: spec() });
    await session('PUT', '/api/workflows/demo', { spec: spec({ description: 'Changed.' }) });
    const list = await (await session('GET', '/api/workflows/demo/versions')).json() as { versions: { version: number }[] };
    expect(list.versions.map((v) => v.version)).toEqual([2, 1]);
    const first = await (await session('GET', '/api/workflows/demo/versions/1')).json() as { workflow: { description: string } };
    expect(first.workflow.description).toBe('A demo.');
    const restored = await session('POST', '/api/workflows/demo/versions/1/restore');
    expect(restored.status).toBe(200);
    expect(await restored.json()).toMatchObject({ version: 3, workflow: { description: 'A demo.' } });
    expect((await session('GET', '/api/workflows/demo/versions/9')).status).toBe(404);
  });

  it('runs up to a node, and refuses a node that is not in the workflow', async () => {
    await session('PUT', '/api/workflows/demo', { spec: spec() });
    const started = await session('POST', '/api/workflows/demo/run', { args: {}, stopAfter: 'say' });
    expect(started.status).toBe(202);
    expect(((await started.json()) as { run: { plan: unknown } }).run.plan).toEqual({ stopAfter: 'say' });
    const bad = await session('POST', '/api/workflows/demo/run', { args: {}, stopAfter: 'ghost' });
    expect(bad.status).toBe(400);
  });

  it('runs again from a node of a finished run, and says why when it cannot', async () => {
    await session('PUT', '/api/workflows/demo', { spec: spec() });
    const { run } = await (await session('POST', '/api/workflows/demo/run', { args: {} })).json() as { run: { id: string } };
    let status = 'running';
    for (let i = 0; i < 50 && (status === 'running'); i += 1) {
      await new Promise((r) => setTimeout(r, 100));
      status = ((await (await session('GET', `/api/workflow-runs/${run.id}`)).json()) as { run: { status: string } }).run.status;
    }
    const again = await session('POST', `/api/workflow-runs/${run.id}/rerun`, { from: 'say' });
    expect(again.status).toBe(202);
    expect(((await again.json()) as { run: { plan: unknown } }).run.plan).toEqual({ from: 'say', rerunOf: run.id });
    await session('PUT', '/api/workflows/demo', { spec: spec({ description: 'Newer.' }) });
    const stale = await session('POST', `/api/workflow-runs/${run.id}/rerun`, { from: 'say' });
    expect(stale.status).toBe(409);
    expect(((await stale.json()) as { error: string }).error).toBe('The workflow was saved since this run. Run it again from the start.');
  });
});

describe('the files a workflow saved to the Library (owner report, round 3)', () => {
  it('are listed for a workflow that exists, and a name that is not one is a 404', async () => {
    expect((await session('PUT', '/api/workflows/demo', { spec: spec() })).status).toBeLessThan(300);
    const listed = await session('GET', '/api/workflows/demo/files');
    expect(listed.status).toBe(200);
    expect(Array.isArray((await listed.json() as { files: unknown[] }).files)).toBe(true);
    expect((await session('GET', '/api/workflows/nope/files')).status).toBe(404);
  });
});
