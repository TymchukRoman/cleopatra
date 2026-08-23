import { openSync, writeSync, closeSync, readFileSync, unlinkSync, mkdirSync } from 'node:fs';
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
 */

export class AlreadyRunning extends Error {
  readonly pid: number;
  constructor(pid: number) {
    super(`Cleopatra is already running (pid ${pid}).`);
    this.name = 'AlreadyRunning';
    this.pid = pid;
  }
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
      writeSync(fd, String(process.pid));
      closeSync(fd);
      this.held = true;
      return;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
    }

    const recorded = Number(readFileSync(this.path, 'utf8').trim());
    if (Number.isInteger(recorded) && recorded > 0 && isAlive(recorded)) {
      throw new AlreadyRunning(recorded);
    }

    // Stale lock from a crash. Take it.
    unlinkSync(this.path);
    this.acquire();
  }

  release(): void {
    if (!this.held) return;
    try { unlinkSync(this.path); } catch { /* already gone */ }
    this.held = false;
  }
}
