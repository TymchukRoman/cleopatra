import { describe, it, expect } from 'vitest';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { InstanceLock, AlreadyRunning } from '../src/http/lock.js';

/**
 * A lock left by a crash, read after a reboot (gateway audit A9). Windows
 * reuses process ids, so the recorded one can be alive and belong to
 * something else, and she refused to start at logon. A lock written before
 * the machine last started cannot have a living holder.
 */
describe('a lock from before the last boot', () => {
  const boot = Date.parse('2026-09-26T08:00:00.000Z');

  it('is taken even when its process id is in use again', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'cleo-lock-')), 'cleopatra.lock');
    writeFileSync(path, JSON.stringify({ pid: process.pid, startedAt: '2026-09-25T20:00:00.000Z' }));
    const lock = new InstanceLock(path, { bootTime: () => boot });
    expect(() => lock.acquire()).not.toThrow();
  });

  it('one written since the boot, by a live process, is still honoured', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'cleo-lock-')), 'cleopatra.lock');
    writeFileSync(path, JSON.stringify({ pid: process.pid, startedAt: '2026-09-26T09:00:00.000Z' }));
    const lock = new InstanceLock(path, { bootTime: () => boot });
    expect(() => lock.acquire()).toThrow(AlreadyRunning);
  });
});
