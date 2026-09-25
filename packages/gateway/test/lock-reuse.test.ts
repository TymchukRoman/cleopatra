import { describe, it, expect } from 'vitest';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { InstanceLock, AlreadyRunning } from '../src/http/lock.js';

/**
 * A lock whose pid now belongs to someone else (gateway audit A9).
 *
 * Windows reuses process ids. After a crash and a reboot the pid in the lock
 * could belong to another program, the liveness check said alive, and she
 * refused to start at logon with nothing on screen to say why.
 *
 * The question is whether the live process is the one that wrote the lock,
 * and a process created after the lock was written cannot be. Both times come
 * from the same clock at nearly the same moment, so a clock corrected later
 * (a dual-boot machine, a flat CMOS battery) cannot make a live lock look
 * stale. An earlier version compared the lock with the boot time on today's
 * clock, which such a correction could fool into taking a live lock.
 */
const lockAt = (startedAt: string, pid = process.pid): string => {
  const path = join(mkdtempSync(join(tmpdir(), 'cleo-lock-')), 'cleopatra.lock');
  writeFileSync(path, JSON.stringify({ pid, startedAt }));
  return path;
};

describe('a live pid in the lock', () => {
  it('is taken when the process was created after the lock was written', () => {
    const path = lockAt('2026-09-25T20:00:00.000Z');
    const lock = new InstanceLock(path, { processStartedAt: () => Date.parse('2026-09-26T08:01:00.000Z') });
    expect(() => lock.acquire()).not.toThrow();
  });

  it('is honoured when the process is the one that wrote the lock', () => {
    const path = lockAt('2026-09-26T09:00:02.000Z');
    const lock = new InstanceLock(path, { processStartedAt: () => Date.parse('2026-09-26T09:00:00.000Z') });
    expect(() => lock.acquire()).toThrow(AlreadyRunning);
  });

  it('is honoured after the clock was corrected forward, however far', () => {
    // Written three hours "ago" by a clock that was three hours slow; the
    // holder is alive and wrote it.
    const path = lockAt(new Date(Date.now() - 3 * 3_600_000).toISOString());
    const lock = new InstanceLock(path, { processStartedAt: () => Date.now() - 3 * 3_600_000 - 2_000 });
    expect(() => lock.acquire()).toThrow(AlreadyRunning);
  });

  it('is honoured when the creation time cannot be read', () => {
    const path = lockAt('2026-09-25T20:00:00.000Z');
    const lock = new InstanceLock(path, { processStartedAt: () => null });
    expect(() => lock.acquire()).toThrow(AlreadyRunning);
  });

  it('asks about one pid once, however long it waits for it', async () => {
    const path = lockAt(new Date().toISOString());
    let asked = 0;
    const lock = new InstanceLock(path, { processStartedAt: () => { asked += 1; return Date.now() - 60_000; } });
    await expect(lock.acquireWithin(600, 100)).rejects.toThrow(AlreadyRunning);
    expect(asked).toBe(1);
  });
});

describe.runIf(process.platform === 'win32')('on this machine, with the real probe', () => {
  it('honours a lock this process wrote', () => {
    const path = lockAt(new Date().toISOString());
    expect(() => new InstanceLock(path).acquire()).toThrow(AlreadyRunning);
  });

  it('takes a lock written before this process existed, although its pid is alive', () => {
    const path = lockAt(new Date(Date.now() - 86_400_000 * 30).toISOString());
    expect(() => new InstanceLock(path).acquire()).not.toThrow();
  });
});
