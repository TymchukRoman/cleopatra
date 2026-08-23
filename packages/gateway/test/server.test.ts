import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Gateway } from '../src/gateway.js';
import { InstanceLock, AlreadyRunning } from '../src/http/lock.js';

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'cleo-')); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

describe('InstanceLock', () => {
  it('acquires when free', () => {
    const lock = new InstanceLock(join(dir, 'cleo.lock'));
    expect(() => lock.acquire()).not.toThrow();
    lock.release();
  });

  it('refuses a second holder while the first is alive', () => {
    const a = new InstanceLock(join(dir, 'cleo.lock'));
    a.acquire();
    expect(() => new InstanceLock(join(dir, 'cleo.lock')).acquire()).toThrow(AlreadyRunning);
    a.release();
  });

  it('steals a stale lock left by a crash — a PID file must not lie', () => {
    const path = join(dir, 'cleo.lock');
    writeFileSync(path, '999999');   // a pid that cannot be alive
    expect(() => new InstanceLock(path).acquire()).not.toThrow();
  });
});

describe('Gateway boot with zero credentials (D-36 — the Phase 0 gate)', () => {
  let gateway: Gateway;
  afterEach(async () => { await gateway?.stop(); });

  it('starts, binds loopback, and serves — with no secrets at all', async () => {
    gateway = await Gateway.start({ stateDir: dir, port: 0, silent: true });
    expect(gateway.boundAddresses()).toEqual(['127.0.0.1']);
    const res = await fetch(`${gateway.baseUrl()}/api/health`);
    expect(res.status).toBe(200);
    expect((await res.json() as { ok: boolean }).ok).toBe(true);
  });

  it('reports every capability as unconfigured, none failed', async () => {
    gateway = await Gateway.start({ stateDir: dir, port: 0, silent: true });
    const res = await fetch(`${gateway.baseUrl()}/api/capabilities`);
    const body = await res.json() as { summary: { failed: number; healthy: boolean }; capabilities: unknown[] };
    expect(body.capabilities.length).toBeGreaterThan(0);
    expect(body.summary.failed).toBe(0);
    expect(body.summary.healthy).toBe(true);   // unconfigured is not unhealthy
  });

  it('says it needs a password before it will consider the tailnet', async () => {
    gateway = await Gateway.start({ stateDir: dir, port: 0, silent: true });
    const res = await fetch(`${gateway.baseUrl()}/api/health`);
    const body = await res.json() as { setupRequired: boolean; bind: { health: string } };
    expect(body.setupRequired).toBe(true);
    expect(body.bind.health).toBe('amber');
  });

  it('rejects a cross-origin request even on loopback (Concerns §6)', async () => {
    gateway = await Gateway.start({ stateDir: dir, port: 0, silent: true });
    const res = await fetch(`${gateway.baseUrl()}/api/capabilities`, {
      headers: { origin: 'http://evil.example' },
    });
    expect(res.status).toBe(403);
  });
});
