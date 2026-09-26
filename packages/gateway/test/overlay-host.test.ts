import { describe, it, expect } from 'vitest';
import { EventEmitter } from 'node:events';
import { OverlayHost, type HostChild } from '../src/overlays/host.js';

/** The overlay host's lifecycle and its token (D-150). */
class FakeChild extends EventEmitter implements HostChild {
  kill(): boolean { this.emit('exit'); return true; }
}

function host(open: () => number, spawned: { env: NodeJS.ProcessEnv; child: FakeChild }[], platform: NodeJS.Platform = 'win32', withSpawn = true) {
  return new OverlayHost({
    baseUrl: () => 'http://127.0.0.1:8787',
    openCount: open,
    platform,
    ...(withSpawn ? { spawn: (_c: string, _a: string[], env: NodeJS.ProcessEnv) => { const child = new FakeChild(); spawned.push({ env, child }); return child; } } : {}),
  });
}

const req = (token: string, path = '/api/overlay-host/state', address = '127.0.0.1') =>
  ({ url: path, headers: { authorization: `Bearer ${token}` }, socket: { remoteAddress: address } });

describe('the host token', () => {
  it('opens the host routes from loopback, and nothing from elsewhere or elsewhere on the API', () => {
    const spawned: { env: NodeJS.ProcessEnv; child: FakeChild }[] = [];
    const h = host(() => 1, spawned);
    h.sync();
    const token = spawned[0]!.env['CLEO_OVERLAY_TOKEN']!;
    expect(h.allows(req(token))).toBe(true);
    expect(h.allows(req(token, '/api/overlay-host/state', '192.168.1.5'))).toBe(false);
    expect(h.allows(req(token, '/api/overlays'))).toBe(false);
    expect(h.allows(req(token, '/api/overlay-hostile'))).toBe(false);
    expect(h.allows(req('x'.repeat(token.length)))).toBe(false);
  });

  it('is a new token at every start, and none while nothing runs', async () => {
    const spawned: { env: NodeJS.ProcessEnv; child: FakeChild }[] = [];
    let open = 1;
    const h = host(() => open, spawned);
    h.sync();
    const first = spawned[0]!.env['CLEO_OVERLAY_TOKEN']!;
    open = 0;
    spawned[0]!.child.emit('exit');
    expect(h.allows(req(first))).toBe(false);
    open = 1;
    h.sync();
    expect(spawned[1]!.env['CLEO_OVERLAY_TOKEN']).not.toBe(first);
  });
});

describe('the host’s life', () => {
  it('comes back when it left while something was still open', async () => {
    const spawned: { env: NodeJS.ProcessEnv; child: FakeChild }[] = [];
    const h = host(() => 1, spawned);
    h.sync();
    spawned[0]!.child.emit('exit');
    await new Promise((r) => setTimeout(r, 600));
    expect(spawned).toHaveLength(2);
    expect(h.running).toBe(true);
  });

  it('is given up on after three exits in a minute, rather than started forever', async () => {
    const spawned: { env: NodeJS.ProcessEnv; child: FakeChild }[] = [];
    const h = host(() => 1, spawned);
    h.sync();
    for (let i = 0; i < 4; i++) {
      spawned.at(-1)!.child.emit('exit');
      await new Promise((r) => setTimeout(r, 450));
    }
    expect(spawned).toHaveLength(3);
    expect(h.running).toBe(false);
  });

  it('does nothing where there is no Windows to draw on', () => {
    const spawned: { env: NodeJS.ProcessEnv; child: FakeChild }[] = [];
    const h = host(() => 1, spawned, 'linux', false);
    expect(h.available).toBe(false);
    h.sync();
    expect(h.running).toBe(false);
  });

  it('stays down once stopped', async () => {
    const spawned: { env: NodeJS.ProcessEnv; child: FakeChild }[] = [];
    const h = host(() => 1, spawned);
    h.sync();
    await h.stop();
    h.sync();
    await new Promise((r) => setTimeout(r, 450));
    expect(spawned).toHaveLength(1);
  });
});
