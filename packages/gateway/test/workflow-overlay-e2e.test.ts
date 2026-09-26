import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Gateway } from '../src/gateway.js';

/**
 * A workflow keeps an overlay up to date, end to end (D-149 meets D-150):
 * saved, run with an argument, and the panel appears on the Overlays list
 * with what the run wrote, then changes when it runs again. The host is a
 * stand-in, so no window opens.
 */
let dir: string;
let gateway: Gateway | undefined;
let base: string;
let cookie: string;
let spawned = 0;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'cleo-wf-overlay-'));
  spawned = 0;
  gateway = await Gateway.start({
    stateDir: dir, port: 0, silent: true, noSchedule: true,
    overlaySpawn: () => { spawned += 1; const c = new EventEmitter() as EventEmitter & { kill(): boolean }; c.kill = () => { c.emit('exit'); return true; }; return c; },
  });
  base = gateway.baseUrl();
  const setup = await fetch(`${base}/api/setup/password`, {
    method: 'POST', headers: { 'content-type': 'application/json', origin: base },
    body: JSON.stringify({ password: 'correct-horse-battery' }),
  });
  cookie = setup.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
});
afterEach(async () => { await gateway?.stop(); gateway = undefined; rmSync(dir, { recursive: true, force: true }); });

const session = (method: string, path: string, body?: unknown) => fetch(`${base}${path}`, {
  method, headers: body === undefined ? { origin: base, cookie } : { 'content-type': 'application/json', origin: base, cookie },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});

async function runToEnd(args: Record<string, string>): Promise<string> {
  const started = await (await session('POST', '/api/workflows/pc-temp/run', { args })).json() as { run: { id: string } };
  for (let i = 0; i < 100; i++) {
    const { run } = await (await session('GET', `/api/workflow-runs/${started.run.id}`)).json() as { run: { status: string; error: string | null } };
    if (run.status !== 'running') return `${run.status}${run.error ? `: ${run.error}` : ''}`;
    await new Promise((r) => setTimeout(r, 50));
  }
  return 'still running';
}

describe('a workflow and an overlay', () => {
  it('makes the panel on the first run and changes it on the next', async () => {
    const spec = {
      name: 'pc-temp', description: 'Shows the CPU temperature on an overlay.',
      inputs: [{ kind: 'text', name: 'cpu', label: 'CPU' }],
      nodes: [
        { id: 'start', kind: 'start', label: 'Start', position: { x: 0, y: 0 }, params: { trigger: { kind: 'manual' } } },
        { id: 'show', kind: 'overlay', label: 'Show it', position: { x: 260, y: 0 }, params: { overlay: 'PC temperature', text: 'CPU: {{ inputs.cpu }} °C' } },
      ],
      edges: [{ from: 'start', port: 'out', to: 'show' }],
    };
    const put = await session('PUT', '/api/workflows/pc-temp', { spec });
    expect(put.status, await put.clone().text()).toBe(200);

    expect(await runToEnd({ cpu: '61' })).toBe('done');
    let listed = await (await session('GET', '/api/overlays')).json() as { overlays: { title: string; open: boolean; content: unknown }[] };
    expect(listed.overlays).toMatchObject([{ title: 'PC temperature', open: true, content: { kind: 'metrics', rows: [{ label: 'CPU', value: '61 °C' }] } }]);
    expect(spawned).toBe(1);

    expect(await runToEnd({ cpu: '64' })).toBe('done');
    listed = await (await session('GET', '/api/overlays')).json() as { overlays: { title: string; open: boolean; content: unknown }[] };
    expect(listed.overlays).toHaveLength(1);
    expect(listed.overlays[0]!.content).toEqual({ kind: 'metrics', rows: [{ label: 'CPU', value: '64 °C' }] });
  }, 60_000);
});
