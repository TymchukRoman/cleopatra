import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync } from 'node:crypto';
import { mkdirSync, cpSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { CapabilityState } from '@cleo/shared';
import type { SecretStore } from '../secrets/secret-store.js';

/**
 * Backups (D-06, amended by D-40).
 *
 * The repository is **optional**. Requiring a GitHub account to run software on
 * your own machine was an overreach in D-06, and this is the correction.
 *
 * The wording rule is deliberate and tested: "backups are off" is a choice the
 * owner made; "backups failed" would be a lie about a working install.
 *
 * What goes where (D-06):
 *
 *   **In the clear** — memory documents and skills. These are what git is
 *   genuinely good at: documents a human reviews as diffs. The weekly
 *   consolidation approving a memory rewrite *is* a git diff.
 *   **Encrypted** — the SQLite snapshot, which carries task records and the audit
 *   ledger. Opaque to GitHub's UI by design.
 *   **Never** — secrets, tokens, the Claude credential, the encryption key itself.
 */

export interface PushResult {
  pushed: boolean;
  reason: string;
}

export interface StorageSync {
  readonly kind: 'local' | 'git';
  capability(): CapabilityState;
  push(reason: string): Promise<PushResult>;
}

export class LocalOnly implements StorageSync {
  readonly kind = 'local' as const;

  constructor(private readonly note?: string) {}

  capability(): CapabilityState {
    if (this.note) return { status: 'degraded', reason: this.note };
    return {
      status: 'unconfigured',
      needs: ['storage.gitRemote'],
    };
  }

  async push(): Promise<PushResult> {
    return { pushed: false, reason: 'Backups are off — everything is kept locally.' };
  }
}

/** Local-only note of what has already been encrypted. Never committed. */
const HASH_MARKER = '.snapshot-hash';

const MAGIC = 'CLEOSNAP1';
const SALT_LEN = 16;
const IV_LEN = 12;
const TAG_LEN = 16;
/** N=2^15 — a nightly job can afford it; a guessing attacker cannot ignore it. */
const SCRYPT = { N: 32_768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 } as const;

/**
 * Encrypts a snapshot with AES-256-GCM under a key derived from the owner's
 * passphrase.
 *
 * D-06 originally specified `age`. That would have made a backup depend on a
 * binary being installed, which contradicts D-36 — a fresh clone reaches a
 * working install with nothing else on the machine — and would have left this
 * silently non-functional here, where no `age` exists. Node's crypto module has
 * the same primitives, vetted, in core. D-06 is amended to say so.
 *
 * Salt and IV sit beside the ciphertext because they are not secret. The
 * passphrase never leaves the DPAPI store, and keeping a copy somewhere the
 * repository is not remains the owner's job — that is D-06's key-management cost,
 * and no format choice removes it.
 */
export function encryptSnapshot(plaintext: Buffer, passphrase: string): Buffer {
  const salt = randomBytes(SALT_LEN);
  const iv = randomBytes(IV_LEN);
  const key = scryptSync(passphrase, salt, 32, SCRYPT);

  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([cipher.update(plaintext), cipher.final()]);

  // A self-describing header, so a restore never has to guess the parameters and
  // a format change is a visible version bump rather than a file that decrypts
  // to noise.
  return Buffer.concat([Buffer.from(MAGIC, 'utf8'), salt, iv, cipher.getAuthTag(), body]);
}

/**
 * The other half, because an untested restore is not a backup (D-06).
 *
 * GCM authenticates, so a tampered snapshot throws here rather than returning
 * plausible bytes — which matters when the file has been sitting in a repository
 * a third party can write to.
 */
export function decryptSnapshot(blob: Buffer, passphrase: string): Buffer {
  if (blob.subarray(0, MAGIC.length).toString('utf8') !== MAGIC) {
    throw new Error('That is not a Cleopatra snapshot.');
  }

  let offset = MAGIC.length;
  const salt = blob.subarray(offset, (offset += SALT_LEN));
  const iv = blob.subarray(offset, (offset += IV_LEN));
  const tag = blob.subarray(offset, (offset += TAG_LEN));
  const body = blob.subarray(offset);

  const decipher = createDecipheriv('aes-256-gcm', scryptSync(passphrase, salt, 32, SCRYPT), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(body), decipher.final()]);
}

/**
 * Strips a token out of a git error before it reaches a log.
 *
 * git prints the remote URL on failure, and with a token spliced into it that is
 * a credential in the logs — which Pino's `redact` cannot help with, because by
 * then it is inside a message string (Concerns §10).
 */
export function redactRemote(text: string): string {
  return text.replace(/\/\/[^@\s/]+:[^@\s/]+@/g, '//***:***@');
}

export interface GitMirrorOptions {
  remote: string;
  passphrase: string;
  /** What to back up. */
  stateDir: string;
  /** Working clone. Defaults to `<stateDir>/backup`. */
  workDir?: string;
  token?: string | undefined;
  /** The JSON note the last push left behind, so `capability()` can read it. */
  lastResult?: () => string | null;
  /**
   * Writes a consistent copy of the live database to `dest` (Store.snapshotTo).
   * Without it the file is read off disk, which is only safe when nothing has
   * it open.
   */
  snapshot?: (dest: string) => Promise<void>;
}

export class GitMirror implements StorageSync {
  readonly kind = 'git' as const;
  private readonly workDir: string;

  constructor(private readonly options: GitMirrorOptions) {
    this.workDir = options.workDir ?? join(options.stateDir, 'backup');
  }

  /**
   * What the last push actually did (issue 1).
   *
   * This used to return `ready` unconditionally, which meant a remote that had
   * never been reached and a remote whose last four pushes had failed for want
   * of a token both reported as a working backup. "Configured" and "working"
   * are different claims and a capability that cannot tell them apart is worse
   * than one that says nothing at all.
   *
   * A push that changed nothing is a success. Reporting a quiet night as
   * degraded is how the owner learns to ignore the one time it means something.
   */
  capability(): CapabilityState {
    const raw = this.options.lastResult?.() ?? null;
    if (!raw) {
      return {
        status: 'degraded',
        reason: 'Configured, but a backup has not run yet. Try one from Settings.',
      };
    }

    let last: { pushed?: unknown; reason?: unknown; at?: unknown };
    try {
      last = JSON.parse(raw) as typeof last;
    } catch {
      return { status: 'degraded', reason: 'Configured, but the last result could not be read.' };
    }

    // `pushed: false` with an ordinary reason is a quiet night; the failure
    // path writes a reason beginning "Backup did not go through".
    const failed = String(last.reason ?? '').startsWith('Backup did not go through');
    if (failed) return { status: 'failed', reason: String(last.reason) };
    return { status: 'ready' };
  }

  /**
   * Asynchronous (error-safety audit, round 3): with execFileSync each git
   * command held the gateway's only thread for as long as the remote took,
   * and at the nightly backup or "Back up now" the UI, Telegram, approvals
   * and the overlays stopped answering until the push was done.
   */
  private async git(args: string[]): Promise<string> {
    const { stdout } = await execFileAsync('git', args, {
      cwd: this.workDir,
      encoding: 'utf8',
      timeout: 120_000,
      windowsHide: true,
      // Never inherit an ambient askpass prompt: a backup job that blocks on a
      // credential dialog at 3 a.m. hangs forever and reports nothing.
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '' },
    });
    return stdout;
  }

  /** The remote with the token spliced in, so it never reaches disk or a log. */
  private authedRemote(): string {
    const { remote, token } = this.options;
    if (!token) return remote;
    try {
      const url = new URL(remote);
      url.username = 'x-access-token';
      url.password = token;
      return url.toString();
    } catch {
      return remote;   // ssh remotes carry their own auth
    }
  }

  private async ensureRepo(): Promise<void> {
    mkdirSync(this.workDir, { recursive: true });
    if (existsSync(join(this.workDir, '.git'))) return;

    await this.git(['init', '--initial-branch=main']);
    // Local identity only. Cleopatra is not the owner and should not sign as them.
    await this.git(['config', 'user.name', 'Cleopatra']);
    await this.git(['config', 'user.email', 'cleopatra@localhost']);
    /**
     * No line-ending translation, ever.
     *
     * `core.autocrlf` is true by default on Windows, which is the only platform
     * this runs on, and `snapshot.enc` IS the backup. Git's text/binary
     * heuristic would almost certainly leave it alone — and "almost certainly"
     * is not a standard to hold the restore path to.
     */
    await this.git(['config', 'core.autocrlf', 'false']);
  }

  /**
   * Assembles the working tree.
   *
   * Rebuilt from scratch each time rather than patched, so a document deleted
   * locally actually disappears from the backup instead of living on as a file
   * nothing updates any more.
   */
  private async stage(): Promise<{ plaintext: number; encrypted: boolean }> {
    const { stateDir, passphrase } = this.options;

    for (const dir of ['memory', 'skills']) {
      const target = join(this.workDir, dir);
      rmSync(target, { recursive: true, force: true });
      const source = join(stateDir, dir);
      if (existsSync(source)) cpSync(source, target, { recursive: true });
    }

    writeFileSync(
      join(this.workDir, '.gitignore'),
      // Nothing secret is ever written here. Saying so in the repo means anyone
      // reviewing a diff sees the rule as well as the files.
      //
      // `.snapshot-hash` is on this list because it is a SHA-256 of the
      // PLAINTEXT database. It was being committed despite its own comment
      // saying it stays local, which put a fingerprint of the plaintext beside
      // the ciphertext it fingerprints — and a fingerprint is what turns a
      // guess into a confirmation.
      ['*.key', '*.pem', '.env', 'secrets*', HASH_MARKER, ''].join('\n'),
      'utf8',
    );
    // Belt and braces over the local `core.autocrlf`: this one travels with the
    // repository, so a clone made anywhere else behaves the same way.
    writeFileSync(join(this.workDir, '.gitattributes'), '* -text\n', 'utf8');
    writeFileSync(
      join(this.workDir, 'README.md'),
      [
        '# Cleopatra backup',
        '',
        'Plaintext here is meant to be read as diffs: memory documents and skills.',
        '`snapshot.enc` holds the task records and the audit ledger, encrypted with',
        'your backup passphrase — Cleopatra restores it; GitHub cannot read it.',
        '',
        'Secrets, tokens and the passphrase itself are never committed (D-06).',
        '',
      ].join('\n'),
      'utf8',
    );

    /**
     * Re-encrypt only when the database actually changed.
     *
     * Found by a test: every encryption draws a fresh salt and IV, so an
     * unchanged database still produces a different `snapshot.enc` — and the
     * nightly job would commit a new multi-megabyte blob every single night
     * whether or not anything happened. That is precisely the unbounded repo
     * growth D-06 rejects git as a database for.
     *
     * The marker holds a hash of the PLAINTEXT and stays out of the repository:
     * it is a local "have I already encrypted this" note, not something the
     * remote has any business seeing.
     */
    let encrypted = false;
    const db = join(stateDir, 'cleopatra.sqlite');
    if (existsSync(db)) {
      // A snapshot, not the file: the gateway holds it open in WAL mode, and
      // the file alone misses everything since the last checkpoint (audit A4).
      let bytes: Buffer;
      if (this.options.snapshot) {
        const copy = join(stateDir, '.backup-snapshot.sqlite');
        try {
          await this.options.snapshot(copy);
          bytes = readFileSync(copy);
        } finally {
          rmSync(copy, { force: true });
        }
      } else {
        bytes = readFileSync(db);
      }
      const digest = createHash('sha256').update(bytes).digest('hex');
      const markerPath = join(this.workDir, HASH_MARKER);
      const previous = existsSync(markerPath) ? readFileSync(markerPath, 'utf8').trim() : '';
      const snapshot = join(this.workDir, 'snapshot.enc');

      if (digest !== previous || !existsSync(snapshot)) {
        writeFileSync(snapshot, encryptSnapshot(bytes, passphrase));
        writeFileSync(markerPath, digest, 'utf8');
      }
      encrypted = true;
    }

    const plaintext = ['memory', 'skills'].filter((d) => existsSync(join(this.workDir, d))).length;
    return { plaintext, encrypted };
  }

  async push(reason: string): Promise<PushResult> {
    try {
      await this.ensureRepo();
      const staged = await this.stage();

      /**
       * Untrack the hash marker if an older version committed it.
       *
       * `.gitignore` does not untrack a file that is already tracked, so a
       * repository created before the marker was ignored would keep pushing it
       * forever. `--ignore-unmatch` makes this a no-op everywhere else.
       */
      await this.git(['rm', '--cached', '--ignore-unmatch', '-q', HASH_MARKER]);
      await this.git(['add', '-A']);
      // Nothing changed is a normal night, not a failure.
      if (!(await this.git(['status', '--porcelain'])).trim()) {
        return { pushed: false, reason: 'Nothing changed since the last backup.' };
      }

      await this.git(['commit', '-m', `${reason} — ${new Date().toISOString()}`]);
      await this.git(['push', this.authedRemote(), 'HEAD:main']);

      return {
        pushed: true,
        reason: `Pushed ${staged.plaintext} document folder(s)` +
          `${staged.encrypted ? ' and an encrypted snapshot' : ''}.`,
      };
    } catch (err) {
      // A failed backup must never take down the thing being backed up.
      const detail = err instanceof Error ? err.message : String(err);
      return { pushed: false, reason: `Backup did not go through: ${redactRemote(detail)}` };
    }
  }
}

/**
 * Chooses the backend from what is configured.
 *
 * The case worth noticing: a remote configured **without** an encryption key falls
 * back to local and reports `degraded`. Pushing transcripts to GitHub in the clear
 * is worse than not backing them up at all, so a half-configured backup must not
 * quietly become a plaintext one.
 */
export function resolveSync(
  secrets: SecretStore,
  stateDir: string,
  /** Optional so the existing tests keep constructing it with two arguments. */
  store?: { getSetting: (key: string) => string | null; snapshotTo?: (dest: string) => Promise<void> },
): StorageSync {
  const remote = secrets.get('storage.gitRemote');
  if (!remote) return new LocalOnly();

  const passphrase = secrets.get('storage.backupKey');
  if (!passphrase) {
    return new LocalOnly(
      'A backup repository is set but no encryption key is. Staying local — ' +
        'transcripts will not be pushed in the clear.',
    );
  }

  return new GitMirror({
    remote,
    passphrase,
    stateDir,
    token: secrets.get('storage.gitToken') ?? undefined,
    lastResult: () => store?.getSetting('backup.last') ?? null,
    ...(store?.snapshotTo ? { snapshot: (dest: string) => store.snapshotTo!(dest) } : {}),
  });
}
