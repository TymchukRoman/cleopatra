import { describe, it, expect } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Gateway } from '../src/gateway.js';

/**
 * Stopping must not wait on a dashboard (gateway audit A8). The live activity
 * stream never ends on its own, so with the dashboard open `app.close()`
 * waited for a client that was not going to leave, and every restart fell
 * through to the forced path after five seconds, skipping the database close
 * and the lock release.
 */
describe('stopping with a dashboard open', () => {
  it('closes the live stream and finishes promptly', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cleo-stop-'));
    const gateway = await Gateway.start({ stateDir: dir, port: 0, silent: true, noSchedule: true });
    const base = gateway.baseUrl();
    const PASSWORD = 'stop-drain-password';
    await fetch(`${base}/api/setup/password`, { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ password: PASSWORD }) });
    const signIn = await fetch(`${base}/api/session`, { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ password: PASSWORD }) });
    const cookie = signIn.headers.get('set-cookie')!.split(';')[0]!;
    // Not awaited: the route sends its headers with its first write, which may be
    // the 25 s keepalive. Holding the connection open is the case being tested.
    const stream = fetch(`${base}/api/activities/stream`, { headers: { cookie, origin: base } }).catch(() => null);
    await new Promise((r) => setTimeout(r, 300));

    const started = Date.now();
    await gateway.stop();
    expect(Date.now() - started).toBeLessThan(3_000);
    await stream;
    rmSync(dir, { recursive: true, force: true });
  }, 20_000);
});
