import { describe, it, expect, beforeEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  LocalOnly, GitMirror, resolveSync, encryptSnapshot, decryptSnapshot, redactRemote,
} from '../src/sync/storage-sync.js';
import { Store } from '../src/store/store.js';
import { SecretStore } from '../src/secrets/secret-store.js';
import { InMemoryProtector } from '../src/secrets/protector.js';

let secrets: SecretStore;
beforeEach(() => { secrets = new SecretStore(Store.open(':memory:'), new InMemoryProtector()); });

describe('LocalOnly (D-40 — a supported mode, not a stub)', () => {
  it('reports unconfigured, never failed', () => {
    const state = new LocalOnly().capability();
    expect(state.status).toBe('unconfigured');
  });

  it('accepts a push and reports it as a no-op rather than an error', async () => {
    const result = await new LocalOnly().push('nightly snapshot');
    expect(result.pushed).toBe(false);
    expect(result.reason).toMatch(/local/i);
  });

  it('says backups are off, never that they are broken', async () => {
    // Wording matters: "off" is a choice the owner made; "broken" is a lie.
    const { reason } = await new LocalOnly().push('x');
    expect(reason.toLowerCase()).not.toContain('error');
    expect(reason.toLowerCase()).not.toContain('fail');
  });
});

const STATE = mkdtempSync(join(tmpdir(), 'cleo-sync-state-'));

describe('resolveSync', () => {
  it('picks LocalOnly when no remote is configured — the default', () => {
    expect(resolveSync(secrets, STATE).kind).toBe('local');
  });

  it('picks GitMirror once a remote and key exist', () => {
    secrets.set('storage.gitRemote', 'git@github.com:me/state.git');
    secrets.set('storage.backupKey', 'a-long-backup-passphrase');
    expect(resolveSync(secrets, STATE).kind).toBe('git');
  });

  it('refuses GitMirror with a remote but no encryption key', () => {
    // Pushing transcripts in the clear is worse than not backing them up.
    secrets.set('storage.gitRemote', 'git@github.com:me/state.git');
    const sync = resolveSync(secrets, STATE);
    expect(sync.kind).toBe('local');
    expect(sync.capability().status).toBe('degraded');
  });
});


describe('snapshot encryption — the encrypted tier of D-06', () => {
  const passphrase = 'correct horse battery staple';

  it('round-trips, because an untested restore is not a backup', () => {
    const original = Buffer.from('SQLite format 3 …task records and the ledger…');
    expect(decryptSnapshot(encryptSnapshot(original, passphrase), passphrase)).toEqual(original);
  });

  it('produces different ciphertext for the same input', () => {
    // A fresh salt and IV every time. Identical nightly snapshots that encrypt
    // identically would leak "nothing changed" to anyone reading the repository.
    const a = encryptSnapshot(Buffer.from('x'), passphrase);
    const b = encryptSnapshot(Buffer.from('x'), passphrase);
    expect(a.equals(b)).toBe(false);
  });

  it('refuses the wrong passphrase rather than returning noise', () => {
    const blob = encryptSnapshot(Buffer.from('secret'), passphrase);
    expect(() => decryptSnapshot(blob, 'not the passphrase')).toThrow();
  });

  it('refuses a tampered snapshot', () => {
    // GCM authenticates. The file sits in a repository a third party can write to,
    // so "it decrypted" has to mean "nobody changed it".
    const blob = encryptSnapshot(Buffer.from('secret'), passphrase);
    blob[blob.length - 1] ^= 0xff;
    expect(() => decryptSnapshot(blob, passphrase)).toThrow();
  });

  it('refuses a file that is not a snapshot at all', () => {
    expect(() => decryptSnapshot(Buffer.from('just some bytes'), passphrase)).toThrow(/not a Cleopatra snapshot/);
  });
});

describe('GitMirror against a real repository', () => {
  const passphrase = 'a-long-backup-passphrase';

  function scratch(): { state: string; remote: string; work: string } {
    const root = mkdtempSync(join(tmpdir(), 'cleo-mirror-'));
    const state = join(root, 'state');
    const remote = join(root, 'remote.git');
    const work = join(root, 'work');

    mkdirSync(join(state, 'skills'), { recursive: true });
    writeFileSync(join(state, 'skills', 'owner.md'), '# Owner\n\nPrefers short answers.\n');
    writeFileSync(join(state, 'cleopatra.sqlite'), 'SQLite format 3 pretend database');
    execFileSync('git', ['init', '--bare', '--initial-branch=main', remote]);

    return { state, remote, work };
  }

  it('pushes skills in the clear and the database encrypted', async () => {
    const { state, remote, work } = scratch();
    const mirror = new GitMirror({ remote, passphrase, stateDir: state, workDir: work });

    const result = await mirror.push('test');
    expect(result.pushed).toBe(true);

    // Read the pushed tree back out of the bare repo — the only proof that
    // matters is what actually landed on the other end.
    const files = execFileSync('git', ['--git-dir', remote, 'ls-tree', '-r', '--name-only', 'main'], {
      encoding: 'utf8',
    }).split('\n').filter(Boolean);

    expect(files).toContain('skills/owner.md');
    expect(files).toContain('snapshot.enc');

    const plaintext = execFileSync('git', ['--git-dir', remote, 'show', 'main:skills/owner.md'], {
      encoding: 'utf8',
    });
    expect(plaintext).toContain('Prefers short answers');
  });

  it('never pushes anything that looks like a credential', async () => {
    const { state, remote, work } = scratch();
    // A secret sitting in the state directory must not be swept up by the copy.
    writeFileSync(join(state, 'secrets.json'), '{"telegram.botToken":"123:AAH"}');

    await new GitMirror({ remote, passphrase, stateDir: state, workDir: work }).push('test');
    const files = execFileSync('git', ['--git-dir', remote, 'ls-tree', '-r', '--name-only', 'main'], {
      encoding: 'utf8',
    });
    expect(files).not.toContain('secrets.json');
  });

  it('reports an unchanged run as nothing to do, not as a failure', async () => {
    const { state, remote, work } = scratch();
    const mirror = new GitMirror({ remote, passphrase, stateDir: state, workDir: work });

    await mirror.push('first');
    const second = await mirror.push('second');

    expect(second.pushed).toBe(false);
    expect(second.reason.toLowerCase()).toContain('nothing changed');
  });

  it('reports a broken remote without taking anything down', async () => {
    const { state, work } = scratch();
    const mirror = new GitMirror({
      remote: 'https://user:hunter2@example.invalid/nope.git',
      passphrase, stateDir: state, workDir: work,
    });

    const result = await mirror.push('test');
    expect(result.pushed).toBe(false);
    // And the token in the remote URL must not survive into the message.
    expect(result.reason).not.toContain('hunter2');
  });
});

describe('redactRemote', () => {
  it('strips credentials out of a git error', () => {
    expect(redactRemote("fatal: could not read from 'https://x-access-token:ghp_secret@github.com/me/s.git'"))
      .not.toContain('ghp_secret');
  });
});

/**
 * Two things the mirror got wrong, both found by running a real backup.
 *
 * The encrypted snapshot IS the backup. Trusting git's text heuristic to leave
 * it alone is a bet, and `core.autocrlf` is true by default on Windows — which
 * is the only platform this product runs on.
 *
 * And `.snapshot-hash` says in its own comment that it stays out of the
 * repository. It did not: it was committed on the first push, sending a
 * SHA-256 of the plaintext database to the remote. That is a fingerprint
 * against which a guess can be confirmed, attached to the encrypted thing it
 * fingerprints.
 */
describe('the mirror does not mangle or leak what it is backing up', () => {
  it('turns off line-ending translation in the backup clone', async () => {
    const stateDir = mkdtempSync(join(tmpdir(), 'cleo-state-'));
    const workDir = mkdtempSync(join(tmpdir(), 'cleo-work-'));
    writeFileSync(join(stateDir, 'cleopatra.sqlite'), Buffer.from([0, 1, 2, 3]));

    const mirror = new GitMirror({
      remote: 'file:///nowhere', passphrase: 'x', stateDir, workDir,
    });
    await mirror.push('probe');   // fails at push; staging still happened

    const configured = execFileSync('git', ['config', 'core.autocrlf'], {
      cwd: workDir, encoding: 'utf8',
    }).trim();
    expect(configured).toBe('false');
    // Belt and braces: an attributes file, so a clone elsewhere behaves too.
    expect(readFileSync(join(workDir, '.gitattributes'), 'utf8')).toMatch(/\* -text/);
  });

  it('keeps the plaintext hash marker out of the repository', async () => {
    const stateDir = mkdtempSync(join(tmpdir(), 'cleo-state-'));
    const workDir = mkdtempSync(join(tmpdir(), 'cleo-work-'));
    writeFileSync(join(stateDir, 'cleopatra.sqlite'), Buffer.from([0, 1, 2, 3]));

    const mirror = new GitMirror({
      remote: 'file:///nowhere', passphrase: 'x', stateDir, workDir,
    });
    await mirror.push('probe');

    const tracked = execFileSync('git', ['ls-files'], { cwd: workDir, encoding: 'utf8' });
    expect(tracked).not.toMatch(/snapshot-hash/);
    // The snapshot itself is very much meant to be there.
    expect(tracked).toMatch(/snapshot\.enc/);
  });
});
