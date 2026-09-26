import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, writeFileSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { stopGateway, formatStopResult } from '../src/cli/stop.js';
import { InstanceLock } from '../src/http/lock.js';

/**
 * `cleo stop`.
 *
 * The hazard that shapes this suite is PID reuse. A lock is only stale because
 * the gateway died without releasing it — and by the time anyone runs `stop`,
 * the operating system may well have handed that number to something else.
 * Terminating a stranger's process because a crashed service left a note behind
 * is a far worse outcome than declining to stop anything, so the default path
 * proves the process is Cleopatra before it signals it.
 */

let stateDir: string;
const lockPath = (): string => join(stateDir, 'cleopatra.lock');

beforeEach(() => {
  stateDir = mkdtempSync(join(tmpdir(), 'cleo-stop-'));
});

afterEach(() => {
  rmSync(stateDir, { recursive: true, force: true });
});

/** Records what would have been signalled, without signalling anything. */
function spy(alive: number[] = []) {
  const killed: { pid: number; signal: string }[] = [];
  const living = new Set(alive);
  return {
    killed,
    living,
    kill: (pid: number, signal: NodeJS.Signals | 0): void => {
      if (signal === 0) {
        if (!living.has(pid)) {
          const err = new Error('no such process') as NodeJS.ErrnoException;
          err.code = 'ESRCH';
          throw err;
        }
        return;
      }
      killed.push({ pid, signal: String(signal) });
      living.delete(pid);   // a cooperative process exits
    },
  };
}

describe('when nothing is running', () => {
  it('reports it plainly and does not fail', async () => {
    const result = await stopGateway({ stateDir });
    // Stopping something already stopped is not an error. A CLI that exits
    // non-zero here breaks every script that tries to stop before starting.
    expect(result.kind).toBe('not-running');
  });

  it('clears a lock left behind by a crash', async () => {
    writeFileSync(lockPath(), '999999');
    const s = spy([]);   // that pid is not alive

    const result = await stopGateway({ stateDir, kill: s.kill });

    expect(result.kind).toBe('not-running');
    expect(existsSync(lockPath())).toBe(false);
    // Nothing was signalled: the process was already gone.
    expect(s.killed).toHaveLength(0);
  });

  it('clears a lock whose contents make no sense', async () => {
    writeFileSync(lockPath(), 'not a pid at all');
    const result = await stopGateway({ stateDir, kill: spy().kill });

    expect(result.kind).toBe('not-running');
    expect(existsSync(lockPath())).toBe(false);
  });
});

describe('refusing to kill a stranger', () => {
  it('will not signal a live pid it cannot confirm is Cleopatra', async () => {
    // The dangerous shape: a stale lock, and the operating system has since
    // reused that pid for something else entirely.
    writeFileSync(lockPath(), JSON.stringify({ pid: 4242, port: 8787 }));
    const s = spy([4242]);

    const result = await stopGateway({
      stateDir,
      kill: s.kill,
      probe: async () => false,   // whatever is on that pid, it is not answering as Cleopatra
    });

    expect(result.kind).toBe('unconfirmed');
    expect(s.killed).toHaveLength(0);
    // And the lock stays: removing it would hide the situation from the next run.
    expect(existsSync(lockPath())).toBe(true);
  });

  it('names the escape hatch rather than just refusing', async () => {
    writeFileSync(lockPath(), JSON.stringify({ pid: 4242, port: 8787 }));
    const result = await stopGateway({ stateDir, kill: spy([4242]).kill, probe: async () => false });

    expect(formatStopResult(result)).toMatch(/--force/);
  });

  it('signals anyway with force, because a wedged gateway still has to be stoppable', async () => {
    writeFileSync(lockPath(), JSON.stringify({ pid: 4242, port: 8787 }));
    const s = spy([4242]);

    const result = await stopGateway({ stateDir, kill: s.kill, probe: async () => false, force: true });

    expect(result.kind).toBe('stopped');
    expect(s.killed[0]?.pid).toBe(4242);
  });
});

describe('stopping a confirmed gateway', () => {
  it('asks it to stop and reports that it did', async () => {
    writeFileSync(lockPath(), JSON.stringify({ pid: 1234, port: 8787 }));
    const s = spy([1234]);

    const result = await stopGateway({ stateDir, kill: s.kill, probe: async () => true });

    expect(result.kind).toBe('stopped');
    expect(s.killed[0]).toEqual({ pid: 1234, signal: 'SIGTERM' });
  });

  it('leaves a mark first, so a supervisor does not start her again (round 3)', async () => {
    // On Windows the signal ends the process with a code of 1, which a
    // supervisor would take for a crash.
    writeFileSync(lockPath(), JSON.stringify({ pid: 1234, port: 8787 }));
    const s = spy([1234]);
    const before = Date.now() - 1_000;
    await stopGateway({ stateDir, kill: s.kill, probe: async () => true });
    const { stopRequestedSince } = await import('../src/cli/supervise.js');
    expect(stopRequestedSince(stateDir, before)).toBe(true);
  });

  it('removes the lock, because a hard kill never gets to', async () => {
    writeFileSync(lockPath(), JSON.stringify({ pid: 1234, port: 8787 }));

    await stopGateway({ stateDir, kill: spy([1234]).kill, probe: async () => true });
    expect(existsSync(lockPath())).toBe(false);
  });

  it('escalates when a polite request is ignored', async () => {
    writeFileSync(lockPath(), JSON.stringify({ pid: 1234, port: 8787 }));
    const killed: { pid: number; signal: string }[] = [];

    const result = await stopGateway({
      stateDir,
      probe: async () => true,
      graceMs: 20,
      // Alive forever until SIGKILL — a process ignoring SIGTERM.
      kill: (pid, signal) => {
        if (signal === 0) {
          if (killed.some((k) => k.signal === 'SIGKILL')) {
            const err = new Error('gone') as NodeJS.ErrnoException;
            err.code = 'ESRCH';
            throw err;
          }
          return;
        }
        killed.push({ pid, signal: String(signal) });
      },
    });

    expect(killed.map((k) => k.signal)).toEqual(['SIGTERM', 'SIGKILL']);
    expect(result.kind).toBe('stopped');
    if (result.kind === 'stopped') expect(result.graceful).toBe(false);
  });

  it('gives up rather than lying when the process will not die', async () => {
    writeFileSync(lockPath(), JSON.stringify({ pid: 1234, port: 8787 }));

    const result = await stopGateway({
      stateDir,
      probe: async () => true,
      graceMs: 20,
      kill: () => { /* nothing dies here */ },
    });

    expect(result.kind).toBe('failed');
    // The lock is left alone: it is still telling the truth.
    expect(existsSync(lockPath())).toBe(true);
  });

  it('reports a permission failure as itself', async () => {
    writeFileSync(lockPath(), JSON.stringify({ pid: 1234, port: 8787 }));

    const result = await stopGateway({
      stateDir,
      probe: async () => true,
      kill: (_pid, signal) => {
        if (signal === 0) return;
        const err = new Error('operation not permitted') as NodeJS.ErrnoException;
        err.code = 'EPERM';
        throw err;
      },
    });

    expect(result.kind).toBe('failed');
    expect(formatStopResult(result)).toMatch(/permission|not permitted/i);
  });
});

describe('the lock records enough to find the gateway again', () => {
  it('keeps working with a bare pid from an older version', async () => {
    // Upgrades happen with a gateway already running under the old format.
    writeFileSync(lockPath(), '1234');
    const s = spy([1234]);

    const result = await stopGateway({ stateDir, kill: s.kill, probe: async () => true });
    expect(result.kind).toBe('stopped');
  });

  it('writes pid and port once the port is known', () => {
    const lock = new InstanceLock(lockPath());
    lock.acquire();
    lock.annotate({ port: 8787 });

    const recorded = JSON.parse(readFileSync(lockPath(), 'utf8')) as { pid: number; port: number };
    expect(recorded.pid).toBe(process.pid);
    expect(recorded.port).toBe(8787);
    lock.release();
  });

  it('still refuses a second instance after annotation', () => {
    const lock = new InstanceLock(lockPath());
    lock.acquire();
    lock.annotate({ port: 8787 });

    // The whole point of the lock survives the format change (Concerns §12).
    expect(() => new InstanceLock(lockPath()).acquire()).toThrow(/already running/i);
    lock.release();
  });
});

afterEach(() => {
  rmSync(stateDir, { recursive: true, force: true });
});

describe('stopping a gateway older than this command', () => {
  it('accepts a health response with no pid, rather than demanding --force', async () => {
    /**
     * Seen on the upgrade that introduced `cleo stop`: the running gateway
     * predated the pid field, so an exact match was impossible and the command
     * refused — sending the owner to --force on their first ever use. Teaching
     * that habit is worse than what the guard prevents.
     */
    writeFileSync(lockPath(), '1234');
    const s = spy([1234]);

    const result = await stopGateway({
      stateDir,
      kill: s.kill,
      // An older gateway: Cleopatra-shaped, but silent about which pid it is.
      probe: async (_port, _pid) => true,
    });

    expect(result.kind).toBe('stopped');
  });
});
