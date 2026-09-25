import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { Store } from '../src/store/store.js';
import { GitMirror, decryptSnapshot } from '../src/sync/storage-sync.js';

/**
 * The nightly backup read `cleopatra.sqlite` off disk while the gateway held
 * it open in WAL mode (gateway audit A4). Everything since the last
 * checkpoint lives in `-wal`, so it was missing from the backup, and a
 * checkpoint during the read could tear the copy. A snapshot through
 * SQLite's own backup API is complete and consistent.
 */
describe('the backup snapshots the live database', () => {
  it('a write still in the WAL is in the pushed snapshot', async () => {
    const root = mkdtempSync(join(tmpdir(), 'cleo-snap-'));
    const state = join(root, 'state'); const remote = join(root, 'remote.git'); const work = join(root, 'work');
    mkdirSync(join(state, 'skills'), { recursive: true });
    writeFileSync(join(state, 'skills', 'owner.md'), '# Owner\n');
    execFileSync('git', ['init', '--bare', '--initial-branch=main', remote]);

    const store = Store.open(join(state, 'cleopatra.sqlite'));
    store.setSetting('backup.probe', 'written after the last checkpoint');
    const passphrase = 'a-long-backup-passphrase';
    const mirror = new GitMirror({ remote, passphrase, stateDir: state, workDir: work, snapshot: (dest) => store.snapshotTo(dest) });

    expect((await mirror.push('test')).pushed).toBe(true);
    const blob = execFileSync('git', ['--git-dir', remote, 'show', 'main:snapshot.enc']);
    const restored = join(root, 'restored.sqlite');
    writeFileSync(restored, decryptSnapshot(blob, passphrase));
    const db = new Database(restored, { readonly: true });
    const row = db.prepare("SELECT value FROM settings WHERE key = 'backup.probe'").get() as { value: string } | undefined;
    db.close();
    store.close();
    expect(row?.value).toBe('written after the last checkpoint');
  });
});
