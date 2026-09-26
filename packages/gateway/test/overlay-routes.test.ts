import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Gateway } from '../src/gateway.js';
import type { HostChild } from '../src/overlays/host.js';

/**
 * Overlays through the gateway (D-150).
 *
 * The screen and chat reach them with a session; the host process that draws
 * them reaches its own routes with a token it was handed at spawn, and with
 * nothing else. No real window opens here: the spawn is replaced by one that
 * records what the host would have been given.
 */
let dir: string;
let gateway: Gateway | undefined;
let base: string;
let cookie: string;
const spawned: { env: NodeJS.ProcessEnv; child: FakeChild }[] = [];

class FakeChild extends EventEmitter implements HostChild {
  killed = false;
  pid = 4242;
  kill(): boolean { this.killed = true; this.emit('exit'); return true; }
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'cleo-overlays-'));
  spawned.length = 0;
  gateway = await Gateway.start({
    stateDir: dir, port: 0, silent: true, noSchedule: true,
    overlaySpawn: (_command, _args, env) => { const child = new FakeChild(); spawned.push({ env, child }); return child; },
  });
  base = gateway.baseUrl();
  const setup = await fetch(`${base}/api/setup/password`, {
    method: 'POST', headers: { 'content-type': 'application/json', origin: base },
    body: JSON.stringify({ password: 'correct-horse-battery' }),
  });
  cookie = setup.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
});

afterEach(async () => {
  await gateway?.stop();
  gateway = undefined;
  rmSync(dir, { recursive: true, force: true });
});

const asOwner = (path: string, method = 'GET', body?: unknown) => fetch(`${base}${path}`, {
  method,
  headers: body === undefined ? { origin: base, cookie } : { 'content-type': 'application/json', origin: base, cookie },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});
const asHost = (token: string, path: string, method = 'GET', body?: unknown) => fetch(`${base}${path}`, {
  method,
  headers: body === undefined ? { authorization: `Bearer ${token}` } : { 'content-type': 'application/json', authorization: `Bearer ${token}` },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});

const todo = { kind: 'todo', items: [{ id: 'a', text: 'research tech', done: false }, { id: 'b', text: 'try to implement', done: false }] };

describe('the owner’s routes', () => {
  it('creates, lists, edits and removes an overlay', async () => {
    const created = await asOwner('/api/overlays', 'POST', { title: 'Today', content: todo });
    expect(created.status).toBe(200);
    const { overlay } = await created.json() as { overlay: { id: string; open: boolean } };
    expect(overlay.open).toBe(true);

    const listed = await (await asOwner('/api/overlays')).json() as { overlays: { title: string }[] };
    expect(listed.overlays.map((o) => o.title)).toEqual(['Today']);

    const hidden = await asOwner(`/api/overlays/${overlay.id}`, 'PATCH', { open: false });
    expect((await hidden.json() as { overlay: { open: boolean } }).overlay.open).toBe(false);

    expect((await asOwner(`/api/overlays/${overlay.id}`, 'DELETE')).status).toBe(200);
    expect(((await (await asOwner('/api/overlays')).json()) as { overlays: unknown[] }).overlays).toEqual([]);
  });

  it('refuses content that is not one of the four kinds, by field', async () => {
    const res = await asOwner('/api/overlays', 'POST', { title: 'x', content: { kind: 'html', html: '<script>' } });
    expect(res.status).toBe(400);
  });
});

describe('the host process', () => {
  it('is started once when something opens, and handed the address and its own token', async () => {
    await asOwner('/api/overlays', 'POST', { title: 'A', content: todo });
    await asOwner('/api/overlays', 'POST', { title: 'B', content: { kind: 'note', text: 'hi' } });
    expect(spawned).toHaveLength(1);
    expect(spawned[0]!.env['CLEO_OVERLAY_URL']).toBe(base);
    expect(spawned[0]!.env['CLEO_OVERLAY_TOKEN']).toMatch(/^[A-Za-z0-9_-]{40,}$/);
  });

  it('reads what is open, moves a panel without a redraw, ticks an item and closes a panel', async () => {
    const { overlay } = await (await asOwner('/api/overlays', 'POST', { title: 'Today', content: todo })).json() as { overlay: { id: string; frame: Record<string, number> } };
    const token = spawned[0]!.env['CLEO_OVERLAY_TOKEN']!;

    const state = await (await asHost(token, '/api/overlay-host/state')).json() as { overlays: { id: string; revision: number }[] };
    expect(state.overlays.map((o) => o.id)).toEqual([overlay.id]);

    const moved = await asHost(token, `/api/overlay-host/overlays/${overlay.id}/frame`, 'PATCH', { ...overlay.frame, x: 500, opacity: 0.6 });
    expect(moved.status).toBe(200);
    const after = await (await asHost(token, '/api/overlay-host/state')).json() as { overlays: { revision: number; frame: { x: number; opacity: number } }[] };
    expect(after.overlays[0]!.frame).toMatchObject({ x: 500, opacity: 0.6 });
    expect(after.overlays[0]!.revision).toBe(1);

    await asHost(token, `/api/overlay-host/overlays/${overlay.id}/toggle`, 'POST', { item: 'b' });
    const ticked = await (await asOwner('/api/overlays')).json() as { overlays: { content: { items: { done: boolean }[] } }[] };
    expect(ticked.overlays[0]!.content.items.map((i) => i.done)).toEqual([false, true]);

    await asHost(token, `/api/overlay-host/overlays/${overlay.id}/close`, 'POST');
    const closed = await (await asHost(token, '/api/overlay-host/state')).json() as { overlays: unknown[] };
    expect(closed.overlays).toEqual([]);
  });

  it('tells a host that already has the latest that nothing changed, cheaply (performance audit, round 3)', async () => {
    // The host asks every 700 ms, all day; each answer parsed and validated
    // every open overlay to say what it already had.
    const { overlay } = await (await asOwner('/api/overlays', 'POST', { title: 'Today', content: todo })).json() as { overlay: { id: string; frame: Record<string, number> } };
    const token = spawned[0]!.env['CLEO_OVERLAY_TOKEN']!;
    const again = (etag: string) => fetch(`${base}/api/overlay-host/state`, { headers: { authorization: `Bearer ${token}`, 'if-none-match': etag } });

    const first = await asHost(token, '/api/overlay-host/state');
    const etag = first.headers.get('etag')!;
    expect(etag).toMatch(/^"[0-9a-f]{16}"$/);
    expect((await again(etag)).status).toBe(304);

    // The host moving a panel is not news to the host.
    await asHost(token, `/api/overlay-host/overlays/${overlay.id}/frame`, 'PATCH', { ...overlay.frame, x: 500 });
    expect((await again(etag)).status).toBe(304);

    // The owner changing it is.
    await asOwner(`/api/overlays/${overlay.id}`, 'PATCH', { title: 'Today, again' });
    const changed = await again(etag);
    expect(changed.status).toBe(200);
    expect(changed.headers.get('etag')).not.toBe(etag);
    expect(((await changed.json()) as { overlays: { title: string }[] }).overlays[0]!.title).toBe('Today, again');
  });

  it('gets nothing without its token, and its token opens nothing else', async () => {
    await asOwner('/api/overlays', 'POST', { title: 'A', content: todo });
    const token = spawned[0]!.env['CLEO_OVERLAY_TOKEN']!;
    expect((await fetch(`${base}/api/overlay-host/state`)).status).toBe(401);
    expect((await asHost('not-the-token', '/api/overlay-host/state')).status).toBe(401);
    // A session is not the host either.
    expect((await asOwner('/api/overlay-host/state')).status).toBe(401);
    // And the host's token is not a session.
    expect((await asHost(token, '/api/overlays')).status).toBe(401);
    expect((await asHost(token, '/api/approvals')).status).toBe(401);
  });

  it('is stopped with the gateway', async () => {
    await asOwner('/api/overlays', 'POST', { title: 'A', content: todo });
    await gateway!.stop();
    gateway = undefined;
    expect(spawned[0]!.child.killed).toBe(true);
  });

  it('brings back what was open when the gateway starts again', async () => {
    await asOwner('/api/overlays', 'POST', { title: 'A', content: todo });
    await gateway!.stop();
    spawned.length = 0;
    gateway = await Gateway.start({
      stateDir: dir, port: 0, silent: true, noSchedule: true,
      overlaySpawn: (_c, _a, env) => { const child = new FakeChild(); spawned.push({ env, child }); return child; },
    });
    expect(spawned).toHaveLength(1);
  });
});
