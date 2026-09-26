import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Gateway } from '../src/gateway.js';
import { OperatorToken } from '../src/http/operator-token.js';
import { cannedAuthorModel } from '../src/workflows/author-canned.js';

/**
 * The draft routes through a real gateway (workflow author spec §6): a
 * prompt in, a draft to poll, nothing saved; the owner's session only.
 */
let dir: string; let gateway: Gateway | undefined; let base: string; let cookie: string;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'cleo-drafts-'));
  gateway = await Gateway.start({ stateDir: dir, port: 0, silent: true, noSchedule: true, authorModel: () => cannedAuthorModel() });
  base = gateway.baseUrl();
  const setup = await fetch(`${base}/api/setup/password`, {
    method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ password: 'correct-horse-battery' }),
  });
  cookie = setup.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
});
afterEach(async () => { await gateway?.stop(); gateway = undefined; rmSync(dir, { recursive: true, force: true }); });

const session = (method: string, path: string, body?: unknown) => fetch(`${base}${path}`, {
  method, headers: body === undefined ? { origin: base, cookie } : { 'content-type': 'application/json', origin: base, cookie },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});

async function until(id: string): Promise<Record<string, unknown>> {
  for (let i = 0; i < 100; i++) {
    const { draft } = await (await session('GET', `/api/workflow-drafts/${id}`)).json() as { draft: Record<string, unknown> };
    if (draft['status'] !== 'working') return draft;
    await new Promise((r) => setTimeout(r, 30));
  }
  throw new Error('still working');
}

describe('drafting through the gateway', () => {
  it('makes a draft to poll, with its assumptions and proposed endpoint, and saves nothing', async () => {
    const posted = await session('POST', '/api/workflow-drafts', { prompt: 'check music charts -> give a top 10 songs of the day' });
    expect(posted.status).toBe(202);
    const { draft } = await posted.json() as { draft: { id: string; status: string } };
    const done = await until(draft.id);
    expect(done).toMatchObject({ status: 'ready', kind: 'create', result: { ok: true, assumptions: ['The US chart', 'Every day at 09:00', 'Sent to Telegram'] } });
    expect((done['result'] as { endpoints: { name: string }[] }).endpoints.map((e) => e.name)).toEqual(['apple-top-songs']);
    expect((await (await session('GET', '/api/workflows')).json() as { workflows: unknown[] }).workflows).toEqual([]);
    expect((await (await session('GET', '/api/endpoints')).json() as { endpoints: unknown[] }).endpoints).toEqual([]);
  });

  it('changes a workflow and says what changed', async () => {
    const spec = {
      name: 'release-watch', description: 'Latest release.', inputs: [],
      nodes: [
        { id: 'start', kind: 'start', label: 'Start', position: { x: 0, y: 0 }, params: { trigger: { kind: 'schedule', expression: '0 9 * * *' } } },
        { id: 'wait', kind: 'wait', label: 'Wait', position: { x: 260, y: 0 }, params: { seconds: 1 } },
      ],
      edges: [{ from: 'start', port: 'out', to: 'wait' }],
    };
    expect((await session('PUT', '/api/workflows/release-watch', { spec })).status).toBe(200);
    const posted = await session('POST', '/api/workflow-drafts', { prompt: 'this runs too often, make it once a week', name: 'release-watch' });
    const { draft } = await posted.json() as { draft: { id: string } };
    const done = await until(draft.id);
    expect(done).toMatchObject({ status: 'ready', kind: 'change', workflow: 'release-watch', result: { ok: true, changes: ['Runs every Monday at 09:00, not every day at 09:00.'] } });
    const stored = await (await session('GET', '/api/workflows/release-watch')).json() as { version: number };
    expect(stored.version).toBe(1);
  });

  it('the latest draft for a screen is found again, and the card on Home can stop one (review, 2026-09-26)', async () => {
    // A model that never answers, so the draft is still being made.
    await gateway!.stop();
    gateway = await Gateway.start({ stateDir: dir, port: 0, silent: true, noSchedule: true,
      authorModel: () => ({ engine: 'local', ask: ({ signal }) => new Promise<string>((_r, reject) => signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true })) }) });
    base = gateway.baseUrl();
    const signIn = await fetch(`${base}/api/session`, { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ password: 'correct-horse-battery' }) });
    cookie = signIn.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
    const { draft } = await (await session('POST', '/api/workflow-drafts', { prompt: 'top 10 songs' })).json() as { draft: { id: string } };
    const found = await (await session('GET', '/api/workflow-drafts?kind=create')).json() as { draft: { id: string; status: string } | null };
    expect(found.draft).toMatchObject({ id: draft.id, status: 'working' });
    expect((await (await session('GET', '/api/workflow-drafts?workflow=other')).json() as { draft: unknown }).draft).toBeNull();
    const stop = await session('POST', `/api/tasks/workflow-draft:${draft.id}/stop`, {});
    expect(stop.status).toBe(200);
    await until(draft.id);
    expect((await (await session('GET', `/api/workflow-drafts/${draft.id}`)).json() as { draft: { status: string } }).draft.status).toBe('stopped');
  });

  it('refuses an empty prompt, an unknown workflow and an unknown draft with sentences', async () => {
    expect((await session('POST', '/api/workflow-drafts', { prompt: '  ' })).status).toBe(400);
    expect((await session('POST', '/api/workflow-drafts', { prompt: 'x', name: 'ghost' })).status).toBe(404);
    expect((await session('GET', '/api/workflow-drafts/nope')).status).toBe(404);
    expect((await session('DELETE', '/api/workflow-drafts/nope')).status).toBe(404);
  });

  it('is the owner\'s session only: the CLI\'s operator token does not open it', async () => {
    const token = OperatorToken.read(dir)!;
    // A GET, so no origin check stands in front: 401 is the token refused,
    // where a 404 would have meant it was let in.
    const res = await fetch(`${base}/api/workflow-drafts/any`, { headers: { authorization: `Bearer ${token}` } });
    expect(res.status).toBe(401);
    const allowed = await fetch(`${base}/api/workflows`, { headers: { authorization: `Bearer ${token}` } });
    expect(allowed.status).toBe(200);
  });
});

describe('drafts the Workflows list shows (owner report, round 3)', () => {
  // "I ran the creation, refreshed the page: the loading disappeared and
  // the item never appeared in the list."
  it('lists a made one until it is dismissed, and it outlives a restart', async () => {
    const { draft } = await (await session('POST', '/api/workflow-drafts', { prompt: 'check music charts -> give a top 10 songs of the day' })).json() as { draft: { id: string } };
    await until(draft.id);
    const listed = await (await session('GET', '/api/workflow-drafts?all=1')).json() as { drafts: { id: string; status: string }[] };
    expect(listed.drafts).toMatchObject([{ id: draft.id, status: 'ready' }]);

    await gateway!.stop();
    gateway = await Gateway.start({ stateDir: dir, port: 0, silent: true, noSchedule: true, authorModel: () => cannedAuthorModel() });
    base = gateway.baseUrl();
    const signIn = await fetch(`${base}/api/session`, { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ password: 'correct-horse-battery' }) });
    cookie = signIn.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
    expect((await (await session('GET', '/api/workflow-drafts?all=1')).json() as { drafts: { id: string }[] }).drafts.map((d) => d.id)).toEqual([draft.id]);

    expect((await session('POST', `/api/workflow-drafts/${draft.id}/dismiss`)).status).toBe(200);
    expect((await (await session('GET', '/api/workflow-drafts?all=1')).json() as { drafts: unknown[] }).drafts).toEqual([]);
  });
});
