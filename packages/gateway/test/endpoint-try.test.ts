import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createServer, type Server } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { Gateway } from '../src/gateway.js';

/**
 * "Try the address" (D-68) against a server that never answers HEAD — the
 * Apple chart feed the workflow author proposed (2026-09-26) is one: GET
 * answers 200 at once, HEAD hangs until it times out, so Try said "no
 * answer" about an address that works. A GET follows, its body never read.
 */
let dir: string; let gateway: Gateway | undefined; let base: string; let cookie: string;
let server: Server; let target: string;

beforeEach(async () => {
  server = createServer((req, res) => {
    if (req.method === 'HEAD') return;   // never answers
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ feed: 'ok' }));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  target = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  dir = mkdtempSync(join(tmpdir(), 'cleo-try-'));
  gateway = await Gateway.start({ stateDir: dir, port: 0, silent: true, noSchedule: true });
  base = gateway.baseUrl();
  const setup = await fetch(`${base}/api/setup/password`, {
    method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ password: 'correct-horse-battery' }),
  });
  cookie = setup.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
});
afterEach(async () => {
  await gateway?.stop(); gateway = undefined;
  server.closeAllConnections(); await new Promise<void>((r) => server.close(() => r()));
  rmSync(dir, { recursive: true, force: true });
});

const tryIt = async (url: string) => (await fetch(`${base}/api/endpoints/try`, {
  method: 'POST', headers: { 'content-type': 'application/json', origin: base, cookie }, body: JSON.stringify({ url }),
})).json() as Promise<{ answered: boolean; status?: number; ok?: boolean }>;

describe('trying an address', () => {
  it('asks with a GET when HEAD gets no answer, and reports the status', async () => {
    const t0 = Date.now();
    expect(await tryIt(`${target}/songs.json`)).toMatchObject({ answered: true, status: 200, ok: true });
    expect(Date.now() - t0).toBeLessThan(15_000);
  }, 30_000);
});
