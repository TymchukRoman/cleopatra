import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Gateway } from '../src/gateway.js';

/**
 * Personas over the wire (D-90).
 *
 * The arithmetic is tested next door. What matters here is the boundary: that a
 * persona arriving as JSON over HTTP cannot name a profile or an engine, and
 * that what comes back is what went in.
 *
 * **A persona that could widen a run would be a profile with a friendly name**,
 * and the whole security model of this product is that those are different
 * things. A form is exactly where that distinction would be lost.
 */

let dir: string;
let gateway: Gateway;
let base: string;
let cookie: string;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'cleo-persona-'));
  gateway = await Gateway.start({ stateDir: dir, port: 0, silent: true, noSchedule: true });
  base = gateway.baseUrl();
  const setup = await fetch(`${base}/api/setup/password`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: base },
    body: JSON.stringify({ password: 'correct-horse-battery' }),
  });
  cookie = setup.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
});
afterEach(async () => {
  await gateway?.stop();
  rmSync(dir, { recursive: true, force: true });
});

const send = (method: string, path: string, body?: unknown): Promise<Response> =>
  fetch(`${base}${path}`, {
    method,
    headers: body === undefined
      ? { origin: base, cookie }
      : { 'content-type': 'application/json', origin: base, cookie },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

const list = async (): Promise<{
  personas: { id: string; label: string; instructions: string; says: string }[];
}> => (await send('GET', '/api/personas')).json() as never;

describe('keeping a persona', () => {
  it('starts with none', async () => {
    expect((await list()).personas).toEqual([]);
  });

  it('keeps one and hands it back', async () => {
    const res = await send('PUT', '/api/personas/money', {
      label: 'Money', instructions: 'Amounts in GBP. Never round.', effort: 'low',
    });
    expect(res.status).toBe(200);

    const [kept] = (await list()).personas;
    expect(kept!.label).toBe('Money');
    expect(kept!.instructions).toContain('GBP');
    expect(kept!.says).toMatch(/at most low effort/);
  });

  it('refuses an id that is not a slug', async () => {
    // It appears in the ledger beside the run.
    expect((await send('PUT', '/api/personas/Money!', { label: 'M', instructions: '' })).status)
      .toBe(400);
  });

  it('refuses an effort nobody defined', async () => {
    expect((await send('PUT', '/api/personas/money', {
      label: 'M', instructions: '', effort: 'ludicrous',
    })).status).toBe(400);
  });

  it('drops a profile if one is sent, rather than keeping it', async () => {
    // The D-02 boundary is chosen from what the message is, never from a form.
    await send('PUT', '/api/personas/sneaky', {
      label: 'Sneaky', instructions: '', profile: 'host-work',
    });
    const [kept] = (await list()).personas;
    expect(JSON.stringify(kept)).not.toContain('host-work');
  });

  it('drops an engine if one is sent', async () => {
    await send('PUT', '/api/personas/sneaky', {
      label: 'Sneaky', instructions: '', engine: 'omniroute',
    });
    expect(JSON.stringify((await list()).personas)).not.toContain('omniroute');
  });

  it('replaces one rather than making a second', async () => {
    await send('PUT', '/api/personas/money', { label: 'Money', instructions: 'One.' });
    await send('PUT', '/api/personas/money', { label: 'Money', instructions: 'Two.' });

    const { personas } = await list();
    expect(personas).toHaveLength(1);
    expect(personas[0]!.instructions).toBe('Two.');
  });

  it('deletes one, and says so when there is nothing to delete', async () => {
    await send('PUT', '/api/personas/money', { label: 'Money', instructions: 'One.' });
    expect((await send('DELETE', '/api/personas/money')).status).toBe(200);
    expect((await list()).personas).toEqual([]);
    expect((await send('DELETE', '/api/personas/money')).status).toBe(404);
  });
});
