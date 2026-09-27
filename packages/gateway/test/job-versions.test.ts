import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Gateway } from '../src/gateway.js';

/**
 * What an automation used to say (D-82).
 *
 * `automation_runs` has kept what a job *produced* since D-64. What it *was*
 * lived in one row, overwritten on every edit — so "this has been behaving
 * oddly since I changed it" was a sentence with no evidence anywhere in the
 * product, and the only way to alter a prompt at all was to delete the job and
 * write it again, which threw its run history away with it.
 *
 * The ordering is the part worth pinning: a version is written **before** the
 * change, so the newest version row is the *previous* configuration. Recorded
 * after instead, every restore is an off-by-one and the newest row is a
 * duplicate of the live one.
 */

let dir: string;
let gateway: Gateway;
let base: string;
let cookie: string;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'cleo-ver-'));
  gateway = await Gateway.start({ stateDir: dir, port: 0, silent: true, noSchedule: true });
  base = gateway.baseUrl();
  const setup = await fetch(`${base}/api/setup/password`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: base },
    body: JSON.stringify({ password: 'correct-horse-battery' }),
  });
  cookie = setup.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');

  const made = await fetch(`${base}/api/automations`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: base, cookie },
    body: JSON.stringify({ name: 'weekly', expression: '0 9 * * 1', prompt: 'The first prompt.' }),
  });
  expect(made.status, 'the fixture automation did not save').toBeLessThan(300);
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

const versions = async (): Promise<{ at: string; prompt: string; note: string; id: string }[]> =>
  ((await (await send('GET', '/api/automations/weekly/versions')).json()) as {
    versions: { at: string; prompt: string; note: string; id: string }[];
  }).versions;

const job = async (): Promise<{ prompt: string; expression: string }> => {
  const body = await (await send('GET', '/api/jobs')).json() as {
    automations: { name: string; prompt: string; expression: string }[];
  };
  return body.automations.find((j) => j.name === 'weekly')!;
};

describe('an automation that has been edited', () => {
  it('starts with no history, because nothing has been replaced', async () => {
    expect(await versions()).toEqual([]);
  });

  it('keeps the previous text, not the new one', async () => {
    await send('PATCH', '/api/automations/weekly/text', { prompt: 'The second prompt.' });

    const kept = await versions();
    expect(kept).toHaveLength(1);
    // The version row is what was *replaced*. If this said "The second
    // prompt." the ordering would be wrong and every restore off by one.
    expect(kept[0]!.prompt).toBe('The first prompt.');
    expect((await job()).prompt).toBe('The second prompt.');
  });

  it('stacks up, newest first', async () => {
    await send('PATCH', '/api/automations/weekly/text', { prompt: 'Second.' });
    await send('PATCH', '/api/automations/weekly/text', { prompt: 'Third.' });

    expect((await versions()).map((v) => v.prompt))
      .toEqual(['Second.', 'The first prompt.']);
  });

  it('records nothing when the edit changes nothing', async () => {
    await send('PATCH', '/api/automations/weekly/text', { prompt: 'The first prompt.' });
    expect(await versions()).toEqual([]);
  });

  it('refuses a schedule it cannot read, and writes no version for it', async () => {
    const res = await send('PATCH', '/api/automations/weekly/text', { expression: 'whenever' });
    expect(res.status).toBe(400);
    // The refusal has to come before the snapshot, or the history records a
    // change that never happened.
    expect(await versions()).toEqual([]);
    expect((await job()).expression).toBe('0 9 * * 1');
  });

  it('notes a guardrail change as its own version', async () => {
    await send('PUT', '/api/automations/weekly/guardrails', { effort: 'low' });
    const kept = await versions();
    expect(kept).toHaveLength(1);
    expect(kept[0]!.note).toMatch(/limits/i);
  });
});

describe('putting one back', () => {
  it('restores the earlier text', async () => {
    await send('PATCH', '/api/automations/weekly/text', { prompt: 'The second prompt.' });
    const [first] = await versions();

    const res = await send('POST', `/api/automations/weekly/restore/${first!.id}`);
    expect(res.status).toBe(200);
    expect((await job()).prompt).toBe('The first prompt.');
  });

  it('is itself undoable', async () => {
    // A one-way restore is how somebody loses the version they meant to keep
    // while trying to look at an old one.
    await send('PATCH', '/api/automations/weekly/text', { prompt: 'The second prompt.' });
    const [first] = await versions();
    await send('POST', `/api/automations/weekly/restore/${first!.id}`);

    const after = await versions();
    expect(after.some((v) => v.prompt === 'The second prompt.')).toBe(true);
  });

  it('says so for a version that does not exist', async () => {
    expect((await send('POST', '/api/automations/weekly/restore/nope')).status).toBe(404);
  });

  it('says so for an automation that does not exist', async () => {
    expect((await send('GET', '/api/automations/ghost/versions')).status).toBe(404);
  });
});

describe('deleting the automation', () => {
  it('takes its history with it', async () => {
    await send('PATCH', '/api/automations/weekly/text', { prompt: 'The second prompt.' });
    expect(await versions()).toHaveLength(1);

    await send('DELETE', '/api/automations/weekly');
    // A version list for a job that no longer exists is a row nothing can
    // reach and nothing will ever prune.
    expect((await send('GET', '/api/automations/weekly/versions')).status).toBe(404);
  });
});
