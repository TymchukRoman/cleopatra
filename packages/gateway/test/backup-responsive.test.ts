import { describe, it, expect } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { GitMirror } from '../src/sync/storage-sync.js';

/**
 * A backup does not stop the gateway (error-safety audit, round 3).
 *
 * The mirror ran its git commands one after another with execFileSync, each
 * allowed two minutes, on the gateway's only thread: at the nightly backup and
 * on every "Back up now", the UI, Telegram, approvals and the overlays all
 * stopped answering until the push was done. A local remote answers too fast
 * to show it; this one takes 800 ms, as a real one over the network does, and
 * the event loop must keep turning while git waits for it.
 */
describe('a backup and the rest of the gateway', () => {
  it('keeps the event loop turning while git waits on a slow remote', async () => {
    const slow = createServer((_req, res) => { setTimeout(() => { res.writeHead(500); res.end(); }, 800); });
    await new Promise<void>((r) => slow.listen(0, '127.0.0.1', r));
    const remote = `http://127.0.0.1:${(slow.address() as AddressInfo).port}/backup.git`;

    const root = mkdtempSync(join(tmpdir(), 'cleo-backup-loop-'));
    const state = join(root, 'state');
    mkdirSync(join(state, 'skills'), { recursive: true });
    writeFileSync(join(state, 'skills', 'owner.md'), '# Owner\n');
    writeFileSync(join(state, 'cleopatra.sqlite'), 'SQLite format 3 pretend database');
    const mirror = new GitMirror({ remote, passphrase: 'correct horse battery staple', stateDir: state, workDir: join(root, 'work') });

    let last = performance.now();
    let longest = 0;
    const tick = setInterval(() => { const t = performance.now(); longest = Math.max(longest, t - last); last = t; }, 5);
    const result = await mirror.push('test');
    clearInterval(tick);
    slow.closeAllConnections();
    await new Promise<void>((r) => slow.close(() => r()));

    expect(result.pushed).toBe(false);   // the remote refused; what matters is how long it took to say so
    expect(longest).toBeLessThan(300);
  }, 60_000);
});
