import { readFileSync, unlinkSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { markStopRequested } from './supervise.js';

/**
 * `cleo stop` (D-38).
 *
 * The lock file records which process is Cleopatra, so stopping her is a matter
 * of signalling it. What makes this more than three lines is **PID reuse**.
 *
 * A lock is only left behind because the gateway died without releasing it — a
 * crash, a hard kill, a power cut. By the time anyone runs `stop`, the operating
 * system may well have handed that number to something else, and Windows recycles
 * PIDs briskly. Terminating a stranger's process because a crashed service left a
 * note behind is a far worse outcome than declining to stop anything.
 *
 * So the default path *confirms* before it signals: the lock also records the
 * port, and the gateway on that port has to answer as Cleopatra. If it does not,
 * this refuses and says how to override, because a wedged gateway that has stopped
 * answering still has to be stoppable.
 *
 * **On Windows every signal is a hard terminate.** Node cannot deliver SIGTERM to
 * another process there; it maps to TerminateProcess. That is survivable by
 * design rather than by luck: SQLite runs in WAL mode, the queue recovers orphaned
 * tasks at boot, the audit ledger is appended before actions rather than after,
 * and `InstanceLock` was written to detect and steal a lock whose owner is gone
 * (Concerns §12). The one visible consequence is a Telegram long-poll cut
 * mid-flight, which the next start resolves on its own.
 */

export interface LockContents {
  pid: number;
  port?: number | undefined;
  startedAt?: string | undefined;
}

/** Reads either the current JSON form or the bare PID an older version wrote. */
export function readLock(path: string): LockContents | null {
  if (!existsSync(path)) return null;

  let raw: string;
  try { raw = readFileSync(path, 'utf8').trim(); } catch { return null; }
  if (!raw) return null;

  if (raw.startsWith('{')) {
    try {
      const parsed = JSON.parse(raw) as Partial<LockContents>;
      return Number.isInteger(parsed.pid) && (parsed.pid ?? 0) > 0
        ? { pid: parsed.pid!, port: parsed.port, startedAt: parsed.startedAt }
        : null;
    } catch {
      return null;
    }
  }

  // Upgrades happen with a gateway already running under the old format.
  const pid = Number(raw);
  return Number.isInteger(pid) && pid > 0 ? { pid } : null;
}

export type StopResult =
  | { kind: 'not-running'; clearedStaleLock: boolean }
  | { kind: 'unconfirmed'; pid: number; port: number | undefined }
  | { kind: 'stopped'; pid: number; graceful: boolean }
  | { kind: 'failed'; pid: number; reason: string };

export interface StopOptions {
  stateDir: string;
  /** Signal even when the process cannot be confirmed as Cleopatra. */
  force?: boolean;
  /** How long to wait for a polite exit before escalating. */
  graceMs?: number;
  /** Injected in tests. Defaults to `process.kill`. */
  kill?: (pid: number, signal: NodeJS.Signals | 0) => void;
  /** Injected in tests. Answers "is Cleopatra on this port, running as this pid?" */
  probe?: (port: number, expectedPid: number) => Promise<boolean>;
  sleep?: (ms: number) => Promise<void>;
}

/** Where a lock from before the port was recorded is most likely listening. */
const DEFAULT_PORT = 8787;

const DEFAULT_GRACE_MS = 10_000;
const POLL_MS = 200;
/** After SIGKILL there is nothing left to negotiate; this is just the OS catching up. */
const KILL_WAIT_MS = 3_000;

function defaultKill(pid: number, signal: NodeJS.Signals | 0): void {
  process.kill(pid, signal);
}

/**
 * Asks the gateway whether it is Cleopatra, running as the pid in the lock.
 *
 * `/api/health` is the one route reachable without a session — it has to be,
 * since the first-run UI reads it before a password exists — and it reports its
 * own pid. Comparing that with the lock turns a circumstantial match ("something
 * Cleopatra-shaped is on the expected port") into an exact one, which is what
 * makes signalling safe in the face of pid reuse.
 */
async function defaultProbe(port: number, expectedPid: number): Promise<boolean> {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/health`, {
      signal: AbortSignal.timeout(3_000),
    });
    if (!res.ok) return false;

    const body = await res.json() as { ok?: unknown; pid?: unknown; bind?: unknown };
    const isCleopatra = body.ok === true && typeof body.bind === 'object' && body.bind !== null;
    if (!isCleopatra) return false;

    /**
     * A gateway older than this command does not report its pid.
     *
     * Seen on the upgrade that introduced `cleo stop`: the running gateway
     * predated the field, so an exact match was impossible and the command
     * refused, telling the owner to reach for --force on their very first use.
     * Teaching that habit is worse than what the guard prevents.
     *
     * Falling back to "Cleopatra is answering on the port the lock points at" is
     * weaker than a pid match but far from nothing: an unrelated service that
     * happens to occupy the port and returns `{ok: true, bind: {...}}` is not a
     * realistic accident. Once she has been restarted on this build, the exact
     * check applies and this branch stops being reachable.
     */
    if (body.pid === undefined) return true;

    return body.pid === expectedPid;
  } catch {
    return false;
  }
}

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export async function stopGateway(options: StopOptions): Promise<StopResult> {
  const kill = options.kill ?? defaultKill;
  const probe = options.probe ?? defaultProbe;
  const sleep = options.sleep ?? wait;
  const graceMs = options.graceMs ?? DEFAULT_GRACE_MS;
  const lockPath = join(options.stateDir, 'cleopatra.lock');

  const alive = (pid: number): boolean => {
    try {
      // Signal 0 kills nothing; it only asks whether the process exists and is
      // signalable, which is exactly the liveness question.
      kill(pid, 0);
      return true;
    } catch (err) {
      // EPERM means it exists but belongs to someone else — still alive.
      return (err as NodeJS.ErrnoException).code === 'EPERM';
    }
  };

  const clearLock = (): void => {
    try { unlinkSync(lockPath); } catch { /* already gone */ }
  };

  const lock = readLock(lockPath);
  if (!lock) {
    // A lock that exists but says nothing usable is worse than none: the next
    // start would have to reason about it too.
    const hadFile = existsSync(lockPath);
    if (hadFile) clearLock();
    return { kind: 'not-running', clearedStaleLock: hadFile };
  }

  if (!alive(lock.pid)) {
    clearLock();
    return { kind: 'not-running', clearedStaleLock: true };
  }

  /**
   * The pid-reuse guard. Skipped under --force, which is the only way to stop a
   * gateway that is alive but no longer answering.
   *
   * A lock written by an older version has no port. Rather than making every
   * first upgrade demand --force — which teaches exactly the habit this guard
   * exists to prevent — the default port is tried as well. Confirmation is still
   * exact: whatever answers has to report the pid from the lock.
   */
  if (!options.force) {
    const ports = lock.port !== undefined ? [lock.port] : [DEFAULT_PORT];
    // A lock with no port is from a version that also had no `annotate`, so the
    // default is the only place left to look.
    let confirmed = false;
    for (const port of ports) {
      if (await probe(port, lock.pid)) { confirmed = true; break; }
    }
    if (!confirmed) {
      return { kind: 'unconfirmed', pid: lock.pid, port: lock.port };
    }
  }

  // First, so a supervisor does not take the stop for a crash (round 3).
  markStopRequested(options.stateDir);
  try {
    kill(lock.pid, 'SIGTERM');
  } catch (err) {
    const e = err as NodeJS.ErrnoException;
    // ESRCH means it exited between the liveness check and the signal, which is
    // the outcome we wanted anyway.
    if (e.code === 'ESRCH') {
      clearLock();
      return { kind: 'stopped', pid: lock.pid, graceful: true };
    }
    return { kind: 'failed', pid: lock.pid, reason: describeKillError(e) };
  }

  for (let waited = 0; waited < graceMs; waited += POLL_MS) {
    if (!alive(lock.pid)) {
      clearLock();
      return { kind: 'stopped', pid: lock.pid, graceful: true };
    }
    await sleep(POLL_MS);
  }

  // Ignored the polite request. Escalate rather than leave the owner with a
  // command that reported nothing and changed nothing.
  try {
    kill(lock.pid, 'SIGKILL');
  } catch (err) {
    const e = err as NodeJS.ErrnoException;
    if (e.code !== 'ESRCH') return { kind: 'failed', pid: lock.pid, reason: describeKillError(e) };
  }

  for (let waited = 0; waited < KILL_WAIT_MS; waited += POLL_MS) {
    if (!alive(lock.pid)) {
      clearLock();
      return { kind: 'stopped', pid: lock.pid, graceful: false };
    }
    await sleep(POLL_MS);
  }

  // The lock is left in place: it is still telling the truth.
  return {
    kind: 'failed',
    pid: lock.pid,
    reason: 'it is still running after being asked twice',
  };
}

function describeKillError(err: NodeJS.ErrnoException): string {
  if (err.code === 'EPERM') {
    return 'permission was refused — it may be running as another user, or as a service';
  }
  return err.message;
}

export function formatStopResult(result: StopResult): string {
  switch (result.kind) {
    case 'not-running':
      return result.clearedStaleLock
        ? 'Cleopatra was not running. Cleared a lock left behind by a previous crash.'
        : 'Cleopatra is not running.';

    case 'unconfirmed':
      return [
        `Something is running as pid ${result.pid}, but it is not answering as Cleopatra` +
          `${result.port === undefined ? ' and the lock does not say which port to check' : ` on port ${result.port}`}.`,
        '',
        'That usually means she crashed and the system reused the process id, so',
        'stopping it would kill something unrelated. If you are sure it is her —',
        'a gateway can be alive and wedged — run:',
        '',
        '    cleo stop --force',
      ].join('\n');

    case 'stopped':
      return result.graceful
        ? `Stopped Cleopatra (pid ${result.pid}).`
        : `Stopped Cleopatra (pid ${result.pid}) — she ignored the first request, so it was forced.`;

    case 'failed':
      return `Could not stop pid ${result.pid}: ${result.reason}.`;
  }
}
