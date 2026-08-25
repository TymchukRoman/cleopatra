import { openSync, writeSync, closeSync, readFileSync, writeFileSync, unlinkSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

/**
 * Single-instance lock (Concerns §12).
 *
 * Two copies of the gateway double-process the queue. The classic mistake is a bare
 * PID file, which survives a hard kill and then lies — so this checks whether the
 * recorded PID is actually alive before honouring the lock, and steals it if not.
 *
 * `signal 0` does not kill anything; it only asks whether the process exists and is
 * signalable, which is exactly the liveness question.
 *
 * The file holds JSON rather than a bare number so that `cleo stop` can *confirm*
 * the recorded process is Cleopatra before signalling it — a stale lock plus a
 * reused pid would otherwise have it terminate a stranger. Bare-pid files from
 * older versions are still read, because upgrades happen with a gateway running.
 */

export class AlreadyRunning extends Error {
  readonly pid: number;
  constructor(pid: number) {
    super(`Cleopatra is already running (pid ${pid}).`);
    this.name = 'AlreadyRunning';
    this.pid = pid;
  }
}

/** Reads the JSON form, falling back to a bare pid from an older version. */
function readRecordedPid(path: string): number | null {
  let raw: string;
  try { raw = readFileSync(path, 'utf8').trim(); } catch { return null; }

  if (raw.startsWith('{')) {
    try {
      const pid = (JSON.parse(raw) as { pid?: unknown }).pid;
      return typeof pid === 'number' && Number.isInteger(pid) && pid > 0 ? pid : null;
    } catch {
      return null;
    }
  }
  const pid = Number(raw);
  return Number.isInteger(pid) && pid > 0 ? pid : null;
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // EPERM means it exists but belongs to someone else — still alive.
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

export class InstanceLock {
  private held = false;

  constructor(private readonly path: string) {}

  acquire(): void {
    mkdirSync(dirname(this.path), { recursive: true });
    try {
      const fd = openSync(this.path, 'wx');
      writeSync(fd, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }));
      closeSync(fd);
      this.held = true;
      return;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
    }

    const recorded = readRecordedPid(this.path);
    if (recorded !== null && isAlive(recorded)) {
      throw new AlreadyRunning(recorded);
    }

    // Stale lock from a crash. Take it.
    unlinkSync(this.path);
    this.acquire();
  }

  /**
   * Acquires, tolerating a predecessor that is still on its way out.
   *
   * A restart spawns the successor *before* the current process exits, so for a
   * moment there are legitimately two gateways and `AlreadyRunning` is a
   * temporary condition rather than a refusal. Spawning after the exit instead
   * would remove the overlap and remove something far more valuable with it:
   * nothing would still be alive to report that the spawn had failed.
   *
   * Bounded, because a successor waiting forever on a wedged predecessor is a
   * machine with no gateway and no error either.
   */
  async acquireWithin(ms: number, pollMs = 250): Promise<void> {
    const deadline = Date.now() + ms;
    for (;;) {
      try {
        this.acquire();
        return;
      } catch (err) {
        if (!(err instanceof AlreadyRunning) || Date.now() + pollMs > deadline) throw err;
        await new Promise((resolve) => setTimeout(resolve, pollMs));
      }
    }
  }

  /**
   * Adds what was only knowable after listening.
   *
   * The port is chosen by `listen()` — and with `--port 0` it is not even
   * predictable — so it cannot go in at acquire time. `cleo stop` needs it to
   * confirm the process before signalling, which is the whole reason this exists.
   */
  annotate(details: { port: number }): void {
    if (!this.held) return;
    try {
      const current = readFileSync(this.path, 'utf8').trim();
      const base = current.startsWith('{') ? JSON.parse(current) as Record<string, unknown> : {};
      writeFileSync(this.path, JSON.stringify({
        ...base,
        pid: process.pid,
        port: details.port,
      }));
    } catch { /* the lock still holds; only the annotation is missing */ }
  }

  release(): void {
    if (!this.held) return;
    try { unlinkSync(this.path); } catch { /* already gone */ }
    this.held = false;
  }
}
