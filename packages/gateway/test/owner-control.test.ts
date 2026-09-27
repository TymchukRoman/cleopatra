import { describe, it, expect, afterEach, beforeEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Gateway } from '../src/gateway.js';

/**
 * What the owner can do about their own machine, from the dashboard (D-55).
 *
 * Each of these had a store method and no route, or a route and no screen — a
 * capability that exists everywhere except where someone would reach for it.
 * The security-shaped ones are here rather than in a UI test because the rule
 * has to hold whoever calls it: a credential that can be written and never
 * removed, and a sign-in that cannot be revoked, are both worse than the
 * feature they belong to.
 */

let dir: string;
let gateway: Gateway;

beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'cleo-owner-')); });
afterEach(async () => {
  await gateway?.stop();
  rmSync(dir, { recursive: true, force: true });
});

const PASSWORD = 'owner-control-password';

/**
 * Every case here signs in, and signing in hashes with argon2id — twice.
 *
 * That is deliberately expensive (D-34), so vitest's 5s default is the wrong
 * budget: these passed alone and failed under parallel load as timeouts that
 * read like broken routes. D-63 settled the rule; this is it applied.
 */

/** Signs in and returns the cookie header a request needs. */
async function signIn(base: string): Promise<string> {
  await fetch(`${base}/api/setup/password`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: base },
    body: JSON.stringify({ password: PASSWORD }),
  }, 30_000);
  const res = await fetch(`${base}/api/session`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: base },
    body: JSON.stringify({ password: PASSWORD }),
  }, 30_000);
  return res.headers.getSetCookie().join('; ');
}

describe('a stored credential can be removed, not only written', () => {
  it('lists a secret by name and deletes it', async () => {
    gateway = await Gateway.start({ stateDir: dir, port: 0, silent: true });
    const base = gateway.baseUrl();
    const cookie = await signIn(base);
    const headers = { 'content-type': 'application/json', origin: base, cookie };

    await fetch(`${base}/api/secrets`, {
      method: 'POST', headers,
      body: JSON.stringify({ name: 'telegram.botToken', value: 'a-token-value' }),
    });

    const before = await (await fetch(`${base}/api/secrets`, { headers })).json() as
      { secrets: { name: string }[] };
    expect(before.secrets.map((s) => s.name)).toContain('telegram.botToken');

    /**
     * No content-type on a bodyless DELETE.
     *
     * Fastify answers `FST_ERR_CTP_EMPTY_JSON_BODY` with a 400 when a request
     * claims JSON and sends nothing, which is why `api.ts` sets the header only
     * when there is a body. A test that sends it anyway is testing Fastify.
     */
    const gone = await fetch(`${base}/api/secrets/telegram.botToken`, {
      method: 'DELETE', headers: { origin: base, cookie },
    });
    expect(gone.status).toBe(200);

    const after = await (await fetch(`${base}/api/secrets`, { headers })).json() as
      { secrets: { name: string }[] };
    expect(after.secrets.map((s) => s.name)).not.toContain('telegram.botToken');
  }, 30_000);

  it('never returns the value, on the way in or the way out', async () => {
    gateway = await Gateway.start({ stateDir: dir, port: 0, silent: true });
    const base = gateway.baseUrl();
    const cookie = await signIn(base);
    const headers = { 'content-type': 'application/json', origin: base, cookie };

    await fetch(`${base}/api/secrets`, {
      method: 'POST', headers,
      body: JSON.stringify({ name: 'discord.botToken', value: 'super-secret-value' }),
    });

    const body = await (await fetch(`${base}/api/secrets`, { headers })).text();
    // Concerns §10. A list that leaks what it lists is not a list.
    expect(body).not.toContain('super-secret-value');
  }, 30_000);

  it('refuses a name it does not recognise rather than storing anything', async () => {
    gateway = await Gateway.start({ stateDir: dir, port: 0, silent: true });
    const base = gateway.baseUrl();
    const cookie = await signIn(base);
    const headers = { 'content-type': 'application/json', origin: base, cookie };

    const res = await fetch(`${base}/api/secrets/not.a.real.secret`, {
      method: 'DELETE', headers: { origin: base, cookie },
    });
    expect(res.status).toBe(400);
  }, 30_000);
});

describe('a sign-in can be revoked', () => {
  it('signs every session out, including the one that asked', async () => {
    gateway = await Gateway.start({ stateDir: dir, port: 0, silent: true });
    const base = gateway.baseUrl();
    const cookie = await signIn(base);
    const headers = { 'content-type': 'application/json', origin: base, cookie };

    // The session works before.
    expect((await fetch(`${base}/api/secrets`, { headers })).status).toBe(200);

    const res = await fetch(`${base}/api/sessions`, {
      method: 'DELETE', headers: { origin: base, cookie },
    });
    expect(res.status).toBe(200);

    /**
     * The caller's own cookie stops working too, and that is the point: "sign
     * out everywhere" that spares the browser you are holding is the one that
     * cannot help you when the browser you are worried about is elsewhere.
     */
    expect((await fetch(`${base}/api/secrets`, { headers })).status).toBe(401);
  }, 30_000);

  it('says how many sessions are active without revealing a token', async () => {
    gateway = await Gateway.start({ stateDir: dir, port: 0, silent: true });
    const base = gateway.baseUrl();
    const cookie = await signIn(base);
    const headers = { 'content-type': 'application/json', origin: base, cookie };

    const res = await fetch(`${base}/api/sessions`, { headers });
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(JSON.parse(body)).toMatchObject({ active: expect.any(Number) });
    // A count, never the tokens themselves.
    expect(body).not.toContain(cookie.split('=')[1]?.split(';')[0] ?? 'no-token');
  }, 30_000);
});

describe('quiet hours can be seen, not only obeyed', () => {
  it('reports what is being held back', async () => {
    gateway = await Gateway.start({ stateDir: dir, port: 0, silent: true });
    const base = gateway.baseUrl();
    const cookie = await signIn(base);
    const headers = { 'content-type': 'application/json', origin: base, cookie };

    const res = await fetch(`${base}/api/notifications/held`, { headers });
    expect(res.status).toBe(200);
    // Empty is the ordinary case and still an answer.
    expect(await res.json()).toMatchObject({ held: [] });
  }, 30_000);
});
