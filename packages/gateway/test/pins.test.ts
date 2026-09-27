import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Gateway } from '../src/gateway.js';

/**
 * The three places things are kept were the three you could not pin (D-72).
 *
 * Home's pinned rail is "the one place the owner decides what belongs" (D-49),
 * and the kinds it accepted were watches, links, jobs, projects, repos and
 * tools — every surface *except* the Library, Memory and a conversation, whose
 * entire purpose is keeping something. A pin button on those screens posts a
 * kind the schema rejects, so the feature is a 400 with a button on top of it.
 */

let dir: string;
let gateway: Gateway;
let cookie: string;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'cleo-pins-'));
  gateway = await Gateway.start({ stateDir: dir, port: 0, silent: true, noSchedule: true });

  // Every write needs a session, and setting the password creates one.
  const setup = await fetch(`${gateway.baseUrl()}/api/setup/password`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: gateway.baseUrl() },
    body: JSON.stringify({ password: 'correct-horse-battery' }),
  });
  cookie = setup.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
});
afterEach(async () => {
  await gateway?.stop();
  rmSync(dir, { recursive: true, force: true });
});

async function put(pins: unknown): Promise<Response> {
  const base = gateway.baseUrl();
  return fetch(`${base}/api/pins`, {
    method: 'PUT',
    // Same-origin, because a write from anywhere else is refused (D-33).
    headers: { 'content-type': 'application/json', origin: base, cookie },
    body: JSON.stringify({ pins }),
  });
}

describe('pinning the places things are kept', () => {
  it('accepts a kept document, a link and a conversation', async () => {
    const res = await put([
      { kind: 'artifact', label: 'The Q3 summary', href: '#/library' },
      { kind: 'link', label: 'Vercel', href: '#/links' },
      { kind: 'chat', label: 'Tuesday planning', href: '#/chat/abc123' },
    ]);
    expect(res.status).toBe(200);
    expect((await res.json() as { pins: unknown[] }).pins).toHaveLength(3);
  });

  it('reads them back after a round trip', async () => {
    await put([{ kind: 'chat', label: 'Tuesday planning', href: '#/chat/abc123' }]);
    const back = await (await fetch(`${gateway.baseUrl()}/api/pins`, {
      headers: { cookie },
    })).json() as {
      pins: { kind: string }[];
    };
    expect(back.pins[0]?.kind).toBe('chat');
  });

  it('drops a pin to a screen that no longer exists, and keeps the rest', async () => {
    /**
     * A pin is a row the owner made on a screen; screens get removed (D-148).
     * The old reader parsed the list as a whole and answered `[]` if any one
     * pin failed, so one pin to a removed screen took every other pin off
     * Home. The stale one goes, the rest stay.
     */
    gateway.store.setSetting('home.pins', JSON.stringify([
      { kind: 'memory', label: 'people/roman', href: '#/memory' },
      { kind: 'chat', label: 'Tuesday planning', href: '#/chat/abc123' },
    ]));
    const back = await (await fetch(`${gateway.baseUrl()}/api/pins`, {
      headers: { cookie },
    })).json() as { pins: { kind: string }[] };
    expect(back.pins.map((p) => p.kind)).toEqual(['chat']);
  });

  it('still refuses a pin that would leave the dashboard', async () => {
    // Widening the kinds must not widen where a pin can point (D-49).
    expect((await put([
      { kind: 'chat', label: 'elsewhere', href: 'https://example.com' },
    ])).status).toBe(400);
  });

  it('still refuses a kind that is not a surface', async () => {
    expect((await put([{ kind: 'email', label: 'no', href: '#/home' }])).status).toBe(400);
  });
});
