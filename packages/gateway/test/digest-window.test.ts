import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Gateway } from '../src/gateway.js';

/**
 * The morning digest counts the whole last day, however busy (ledger 352).
 * It read the newest 500 ledger rows and kept those within 24 hours, so a
 * day with more than 500 entries lost its earliest, and a failure early in
 * a busy night was never mentioned.
 */
let dir: string; let gateway: Gateway | undefined;
afterEach(async () => { await gateway?.stop(); rmSync(dir, { recursive: true, force: true }); });

describe('the digest on a busy day', () => {
  it('still reports a failure that 600 later entries followed', async () => {
    dir = mkdtempSync(join(tmpdir(), 'cleo-digest-'));
    gateway = await Gateway.start({ stateDir: dir, port: 0, silent: true, noSchedule: true });
    const base = gateway.baseUrl();
    await fetch(`${base}/api/setup/password`, { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ password: 'digest-window-password' }) });
    const signIn = await fetch(`${base}/api/session`, { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ password: 'digest-window-password' }) });
    const cookie = signIn.headers.get('set-cookie')!.split(';')[0]!;

    gateway.store.appendAudit({ taskId: null, action: 'job.failed', detail: { job: 'nightly' } });
    for (let i = 0; i < 600; i++) gateway.store.appendAudit({ taskId: null, action: 'mcp.invoke', detail: { tool: 'x' } });

    const digest = await (await fetch(`${base}/api/jobs/digest/preview`, { headers: { cookie } })).json() as { items: { text: string }[]; footer: string };
    expect(digest.items.map((i) => i.text)).toContain('1 job failed overnight.');
    expect(digest.footer).toContain('600 jobs');
  }, 30_000);
});
