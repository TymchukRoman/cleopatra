import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Gateway } from '../src/gateway.js';
import { Store } from '../src/store/store.js';

/**
 * A tool run's result outlives the page that asked (owner report, round 3).
 * It came back only in the response to the request that ran it: a page
 * refreshed or closed during the run lost the answer, though the run went on.
 */
let dir: string; let gateway: Gateway | undefined;
afterEach(async () => { await gateway?.stop(); gateway = undefined; rmSync(dir, { recursive: true, force: true }); });

describe('the last run of a tool', () => {
  it('is kept, and read back by a page that did not start it', async () => {
    dir = mkdtempSync(join(tmpdir(), 'cleo-toolrun-'));
    const seed = Store.open(join(dir, 'cleopatra.sqlite'));
    seed.putGeneratedTool({ id: '00000000-0000-4000-8000-000000000001', name: 'say_hello', description: 'Says hello.', language: 'python',
      inputs: [], code: 'print("hello")', produces: 'text', createdAt: new Date().toISOString() });
    seed.close();
    gateway = await Gateway.start({ stateDir: dir, port: 0, silent: true, noSchedule: true });
    const base = gateway.baseUrl();
    const setup = await fetch(`${base}/api/setup/password`, { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ password: 'tool-last-run-password' }) });
    const cookie = setup.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
    const session = (method: string, path: string, body?: unknown) => fetch(`${base}${path}`, {
      method, headers: body === undefined ? { origin: base, cookie } : { 'content-type': 'application/json', origin: base, cookie },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });

    expect((await (await session('GET', '/api/tools/say_hello/last')).json() as { result: unknown }).result).toBeNull();
    const ran = await (await session('POST', '/api/tools/say_hello/run', { values: {} })).json() as { result: { ok: boolean; runId: string } };
    const last = await (await session('GET', '/api/tools/say_hello/last')).json() as { result: { ok: boolean; runId: string; at: string } };
    expect(last.result).toMatchObject({ ok: ran.result.ok, runId: ran.result.runId });
    expect(Date.parse(last.result.at)).not.toBeNaN();
    expect((await session('GET', '/api/tools/no_such/last')).status).toBe(404);
  }, 180_000);
});
