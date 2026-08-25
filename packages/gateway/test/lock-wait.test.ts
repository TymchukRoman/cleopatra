import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { InstanceLock, AlreadyRunning } from '../src/http/lock.js';

/**
 * Waiting for the lock.
 *
 * A restart spawns the successor *before* the current process exits, so for a
 * moment there are legitimately two gateways and the newer one must not take
 * `AlreadyRunning` as a final answer. Spawning after the exit instead would be
 * worse: nothing would be left alive to report that the spawn failed.
 *
 * The wait is bounded. A successor that sits there forever because the old
 * process wedged is a machine with no gateway and no error either.
 */

let dir: string;
const lockPath = (): string => join(dir, 'cleopatra.lock');

beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'cleo-lockwait-')); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

describe('acquireWithin', () => {
  it('takes a free lock immediately', async () => {
    const lock = new InstanceLock(lockPath());
    await lock.acquireWithin(1_000);
    lock.release();
  });

  it('waits for the holder to let go, then takes it', async () => {
    const held = new InstanceLock(lockPath());
    held.acquire();

    const waiting = new InstanceLock(lockPath());
    // Released between polls, exactly as a predecessor shutting down would.
    setTimeout(() => held.release(), 40);
    await waiting.acquireWithin(2_000, 10);

    waiting.release();
  });

  it('gives up rather than waiting forever', async () => {
    const held = new InstanceLock(lockPath());
    held.acquire();

    const waiting = new InstanceLock(lockPath());
    await expect(waiting.acquireWithin(60, 10)).rejects.toBeInstanceOf(AlreadyRunning);

    held.release();
  });

  it('reports which process it gave up waiting for', async () => {
    const held = new InstanceLock(lockPath());
    held.acquire();

    const waiting = new InstanceLock(lockPath());
    await waiting.acquireWithin(60, 10).then(
      () => expect.unreachable('should not have acquired'),
      (err: unknown) => {
        // The pid is the only thing that makes the failure actionable.
        expect((err as AlreadyRunning).pid).toBe(process.pid);
      },
    );

    held.release();
  });
});
