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

  it('locks the API once a password exists', async () => {
    gateway = await Gateway.start({ stateDir: dir, port: 0, silent: true });

    // Before setup: open, because there is nothing to authenticate against and the
    // bind is loopback-only anyway (D-41).
    expect((await fetch(`${gateway.baseUrl()}/api/capabilities`)).status).toBe(200);

    const setup = await fetch(`${gateway.baseUrl()}/api/setup/password`, {
      method: 'POST',
      // A browser always sends Origin on a state-changing request; the gateway now
      // requires it, so the test has to behave like one.
      headers: { 'content-type': 'application/json', origin: gateway.baseUrl() },
      body: JSON.stringify({ password: 'correct-horse-battery' }),
    });
    expect(setup.status).toBe(200);
    // Setting the password signs you in — no bounce to a login form.
    expect(setup.headers.getSetCookie().join(';')).toContain('cleo_session');

    // A fresh client with no cookie is now refused.
    expect((await fetch(`${gateway.baseUrl()}/api/capabilities`)).status).toBe(401);
  });

  it('refuses a second password once one is set', async () => {
    gateway = await Gateway.start({ stateDir: dir, port: 0, silent: true });
    const body = JSON.stringify({ password: 'correct-horse-battery' });
    const headers = { 'content-type': 'application/json', origin: gateway.baseUrl() };
    await fetch(`${gateway.baseUrl()}/api/setup/password`, { method: 'POST', headers, body });
    const second = await fetch(`${gateway.baseUrl()}/api/setup/password`, { method: 'POST', headers, body });
    expect(second.status).toBe(409);
  });

  it('signs in with the right password and refuses the wrong one', async () => {
    gateway = await Gateway.start({ stateDir: dir, port: 0, silent: true });
    const headers = { 'content-type': 'application/json', origin: gateway.baseUrl() };
    await fetch(`${gateway.baseUrl()}/api/setup/password`, {
      method: 'POST', headers, body: JSON.stringify({ password: 'correct-horse-battery' }),
    });

    const bad = await fetch(`${gateway.baseUrl()}/api/session`, {
      method: 'POST', headers, body: JSON.stringify({ password: 'wrong' }),
    });
    expect(bad.status).toBe(401);

    const good = await fetch(`${gateway.baseUrl()}/api/session`, {
      method: 'POST', headers, body: JSON.stringify({ password: 'correct-horse-battery' }),
    });
    expect(good.status).toBe(200);

    const cookie = good.headers.getSetCookie()[0]?.split(';')[0] ?? '';
    const authed = await fetch(`${gateway.baseUrl()}/api/capabilities`, { headers: { cookie } });
    expect(authed.status).toBe(200);
    /**
     * Longer than the 5s default, on purpose.
     *
     * This hashes a password twice with argon2id, which is *meant* to be
     * expensive (D-34) — so the default budget is the wrong one for it. It sat
     * just inside 5s until enough other suites ran alongside it, and then
     * failed as a timeout that read like a broken sign-in.
     */
  }, 30_000);

  it('refuses a state-changing request with no Origin header at all', async () => {
    // The hole a security review caught: an absent Origin used to skip the check
    // entirely, leaving the password bootstrap and credential writes reachable by
    // anything that simply omitted the header.
    gateway = await Gateway.start({ stateDir: dir, port: 0, silent: true });
    const res = await fetch(`${gateway.baseUrl()}/api/setup/password`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password: 'correct-horse-battery' }),
    });
    expect(res.status).toBe(403);
  });

  it('refuses an unauthenticated credential write even before a password is set', async () => {
    // The pre-password bypass is for READS only — it exists so the first-run UI can
    // render, never so a stranger on loopback can plant a bot token.
    gateway = await Gateway.start({ stateDir: dir, port: 0, silent: true });
    const res = await fetch(`${gateway.baseUrl()}/api/secrets`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: gateway.baseUrl() },
      body: JSON.stringify({ name: 'telegram.botToken', value: 'planted' }),
    });
    expect(res.status).toBe(401);
  });

  it('rejects a cross-origin request even on loopback (Concerns §6)', async () => {
    gateway = await Gateway.start({ stateDir: dir, port: 0, silent: true });
    const res = await fetch(`${gateway.baseUrl()}/api/capabilities`, {
      headers: { origin: 'http://evil.example' },
    });
    expect(res.status).toBe(403);
  });
});
