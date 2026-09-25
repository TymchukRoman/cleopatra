import { openSync, writeSync, closeSync, readFileSync, writeFileSync, unlinkSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { execFileSync } from 'node:child_process';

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
 *
 * A live pid is not enough (gateway audit A9). Windows reuses process ids, so
 * after a crash and a reboot the recorded one could belong to some other
 * program, and she refused to start at logon with nothing on screen to say
 * why. The question is whether the live process is the one that wrote the
 * lock, and one created after the lock was written cannot be. Both times come
 * from the same clock a moment apart, so a clock corrected later cannot fool
 * it. (The first version of this fix compared the lock with the boot time on
 * today's clock, and a forward correction, as on a dual-boot machine, made a
 * live lock look older than the boot: two gateways. Replaced the same day.)
 * When the creation time cannot be read, the lock is honoured, as before.
 */

/** Rounding between the two clocks' readings; a real holder is created seconds before it writes. */
const CREATION_SLACK_MS = 1_000;

export interface InstanceLockOptions {
  /** When a process was created, in epoch ms, or null when that cannot be read. Injectable for tests. */
  processStartedAt?: (pid: number) => number | null;
}

/**
 * The creation time Windows keeps for a process.
 *
 * CIM rather than Get-Process: Get-Process cannot read the start time of a
 * process owned by the system, and a reused pid is as likely to be one of
 * those as anything. About half a second, and only asked when a lock names
 * a live pid, which is rare. `child_process` only (D-26).
 */
function windowsProcessStartedAt(pid: number): number | null {
  if (process.platform !== 'win32' || !Number.isInteger(pid) || pid <= 0) return null;
  try {
    const out = execFileSync('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-Command',
      `$p = Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}'; if ($p) { $p.CreationDate.ToUniversalTime().ToString('o') }`,
    ], { encoding: 'utf8', windowsHide: true, timeout: 15_000, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    const at = Date.parse(out);
    return Number.isFinite(at) ? at : null;
  } catch {
    return null;
  }
}

export class AlreadyRunning extends Error {
  readonly pid: number;
  constructor(pid: number) {
    super(`Cleopatra is already running (pid ${pid}).`);
    this.name = 'AlreadyRunning';
    this.pid = pid;
  }
}

interface Recorded { pid: number | null; startedAt: number | null }

/** Reads the JSON form, falling back to a bare pid from an older version. */
function readRecorded(path: string): Recorded {
  let raw: string;
  try { raw = readFileSync(path, 'utf8').trim(); } catch { return { pid: null, startedAt: null }; }

  if (raw.startsWith('{')) {
    try {
      const parsed = JSON.parse(raw) as { pid?: unknown; startedAt?: unknown };
      const pid = typeof parsed.pid === 'number' && Number.isInteger(parsed.pid) && parsed.pid > 0 ? parsed.pid : null;
      const at = typeof parsed.startedAt === 'string' ? Date.parse(parsed.startedAt) : NaN;
      return { pid, startedAt: Number.isFinite(at) ? at : null };
    } catch {
      return { pid: null, startedAt: null };
    }
  }
  const pid = Number(raw);
  return { pid: Number.isInteger(pid) && pid > 0 ? pid : null, startedAt: null };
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

  private readonly processStartedAt: (pid: number) => number | null;
  /** Asked once per pid: a restart polls its predecessor several times a second. */
  private readonly created = new Map<number, number | null>();

  constructor(private readonly path: string, options: InstanceLockOptions = {}) {
    this.processStartedAt = options.processStartedAt ?? windowsProcessStartedAt;
  }

  /** The live process holding this pid was created after the lock was written. */
  private someoneElse(pid: number, startedAt: number | null): boolean {
    if (startedAt === null) return false;
    if (!this.created.has(pid)) {
      let at: number | null;
      try { at = this.processStartedAt(pid); } catch { at = null; }
      this.created.set(pid, at);
    }
    const at = this.created.get(pid);
    return typeof at === 'number' && at > startedAt + CREATION_SLACK_MS;
  }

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

    const recorded = readRecorded(this.path);
    if (recorded.pid !== null && isAlive(recorded.pid) && !this.someoneElse(recorded.pid, recorded.startedAt)) {
      throw new AlreadyRunning(recorded.pid);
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
