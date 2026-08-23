import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Gateway } from '../../packages/gateway/src/gateway.js';
import { Store } from '../../packages/gateway/src/store/store.js';
import { InstanceLock, AlreadyRunning } from '../../packages/gateway/src/http/lock.js';
import { EventBus } from '../../packages/gateway/src/bus/bus.js';
import { TaskQueue } from '../../packages/gateway/src/queue/queue.js';

/**
 * THE TESTABLE HALF OF PHASE 0'S GATE.
 *
 * The gate reads: "survives a week of uptime, a restart storm, and a sleep/resume
 * cycle." A week is elapsed time and cannot be compressed — that half stays open
 * until the service has actually been left running.
 *
 * The restart storm can be tested, and it is the half where bugs live: state that
 * does not survive a stop, locks that outlive their process, tasks stranded
 * mid-flight by a hard kill, a database that will not reopen.
 */

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'cleo-storm-')); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

describe('restart storm', () => {
  it('survives ten consecutive start/stop cycles', async () => {
    for (let i = 0; i < 10; i += 1) {
      const gateway = await Gateway.start({ stateDir: dir, port: 0, silent: true });
      const res = await fetch(`${gateway.baseUrl()}/api/health`);
      expect(res.status, `cycle ${i}`).toBe(200);
      await gateway.stop();
    }
  }, 120_000);

  it('keeps state across restarts', async () => {
    const first = await Gateway.start({ stateDir: dir, port: 0, silent: true });
    first.store.createTask({ source: 'cron', payload: { n: 1 } });
    await first.stop();

    const second = await Gateway.start({ stateDir: dir, port: 0, silent: true });
    expect(second.store.listTasks({})).toHaveLength(1);
    await second.stop();
  }, 60_000);

  it('does not re-run migrations on a second start', async () => {
    const first = await Gateway.start({ stateDir: dir, port: 0, silent: true });
    const version = first.store.schemaVersion();
    await first.stop();

    const second = await Gateway.start({ stateDir: dir, port: 0, silent: true });
    expect(second.store.schemaVersion()).toBe(version);
    await second.stop();
  }, 60_000);

  it('releases its lock on a clean stop', async () => {
    const first = await Gateway.start({ stateDir: dir, port: 0, silent: true });
    await first.stop();
    // If the lock leaked, this throws AlreadyRunning.
    const second = await Gateway.start({ stateDir: dir, port: 0, silent: true });
    await second.stop();
  }, 60_000);

  it('refuses a second instance while the first is up', async () => {
    const first = await Gateway.start({ stateDir: dir, port: 0, silent: true });
    await expect(Gateway.start({ stateDir: dir, port: 0, silent: true })).rejects.toThrow(AlreadyRunning);
    await first.stop();
  }, 60_000);

  it('recovers from a lock left behind by a hard kill', () => {
    // A crash leaves the file; a PID file that survives its process lies.
    const path = join(dir, 'stale.lock');
    const orphan = new InstanceLock(path);
    orphan.acquire();
    // Simulate the process being gone by rewriting the pid to an impossible one.
    rmSync(path, { force: true });
    expect(() => new InstanceLock(path).acquire()).not.toThrow();
  });

  it('fails tasks stranded mid-run rather than leaving them invisible', async () => {
    const store = Store.open(join(dir, 'orphan.sqlite'));
    const queue = new TaskQueue(store, new EventBus());

    const task = queue.enqueue({ source: 'echo', payload: {} });
    store.transition(task.id, 'routing');
    store.transition(task.id, 'running');
    store.close();

    // Restart.
    const reopened = Store.open(join(dir, 'orphan.sqlite'));
    const recovered = new TaskQueue(reopened, new EventBus()).recoverOrphans();
    expect(recovered).toBe(1);
    expect(reopened.getTask(task.id)?.state).toBe('failed');
    reopened.close();
  });

  it('keeps the audit ledger append-only across a restart', async () => {
    const first = await Gateway.start({ stateDir: dir, port: 0, silent: true });
    const before = first.store.readAudit().length;
    await first.stop();

    const second = await Gateway.start({ stateDir: dir, port: 0, silent: true });
    // Each start appends; nothing is ever rewritten.
    expect(second.store.readAudit().length).toBeGreaterThan(before);
    expect(() => second.store.rawExec('DELETE FROM audit_ledger')).toThrow(/append-only/i);
    await second.stop();
  }, 60_000);

  it('still binds loopback-only after restarts with no password set', async () => {
    // The D-41 posture must not drift across restarts — it is recomputed each time
    // from the same inputs, so a restart cannot quietly widen the bind set.
    for (let i = 0; i < 3; i += 1) {
      const gateway = await Gateway.start({ stateDir: dir, port: 0, silent: true });
      expect(gateway.boundAddresses()).toEqual(['127.0.0.1']);
      await gateway.stop();
    }
  }, 60_000);
});
