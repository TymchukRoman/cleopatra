import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { Gateway } from '../src/gateway.js';

/**
 * The brief on coming back, end to end (D-72).
 *
 * `away.ts` composes it and is tested on its own; this is the half that has
 * gone wrong here before — a mechanism that works and is wired to nothing.
 * `restartPending`, `setupHref` and `checkedAt` were all computed correctly and
 * rendered nowhere, so what this asserts is that the route exists, that the
 * moment it measures from is actually recorded by the owner *doing* something,
 * and that a poll does not count as being here.
 */

let dir: string;
let gateway: Gateway;
let cookie: string;

async function start(): Promise<void> {
  gateway = await Gateway.start({ stateDir: dir, port: 0, silent: true, noSchedule: true });
}

async function signIn(): Promise<void> {
  const setup = await fetch(`${gateway.baseUrl()}/api/setup/password`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: gateway.baseUrl() },
    body: JSON.stringify({ password: 'correct-horse-battery' }),
  });
  cookie = setup.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
}

function setting(key: string): string | null {
  const db = new Database(join(dir, 'cleopatra.sqlite'));
  try {
    const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as
      { value: string } | undefined;
    return row?.value ?? null;
  } finally {
    db.close();
  }
}

/** Rewrites history so a long absence can be tested without waiting for one. */
function backdate(hoursAgo: number, ranHoursAgo: number): void {
  const db = new Database(join(dir, 'cleopatra.sqlite'));
  try {
    db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)')
      .run('seen.at', new Date(Date.now() - hoursAgo * 3_600_000).toISOString());

    const at = new Date(Date.now() - ranHoursAgo * 3_600_000).toISOString();
    db.prepare(`
      INSERT INTO activities (id, kind, label, state, detail, ref, project_id, steps,
                              receipt, task_id, created_at, updated_at)
      VALUES ('a1', 'job', 'Weekly sweep', 'failed', NULL, NULL, NULL, '[]',
              NULL, NULL, ?, ?)
    `).run(at, at);
  } finally {
    db.close();
  }
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'cleo-away-'));
  await start();
  await signIn();
});

afterEach(async () => {
  await gateway?.stop();
  rmSync(dir, { recursive: true, force: true });
});

describe('the away brief over HTTP', () => {
  it('says nothing on a machine nobody has been away from', async () => {
    const res = await fetch(`${gateway.baseUrl()}/api/away`, { headers: { cookie } });
    expect(res.status).toBe(200);
    expect((await res.json() as { brief: { show: boolean } }).brief.show).toBe(false);
  });

  it('records the owner being here when they do something, not when the page polls', async () => {
    // Signing in was a write, so there is a moment on record already.
    const afterWrite = setting('seen.at');
    expect(afterWrite).not.toBeNull();

    // A read is the dashboard's four-second poll. If this moved the moment,
    // the gap would always be four seconds and the brief would never appear.
    await fetch(`${gateway.baseUrl()}/api/jobs`, { headers: { cookie } });
    expect(setting('seen.at')).toBe(afterWrite);
  });

  it('reports what happened once the gap is real', async () => {
    await gateway.stop();
    backdate(5, 2);
    await start();

    const body = await (await fetch(`${gateway.baseUrl()}/api/away`, { headers: { cookie } }))
      .json() as { brief: { show: boolean; headline: string; lines: string[] } };

    expect(body.brief.show).toBe(true);
    expect(body.brief.headline).toMatch(/5 hours/);
    // Named rather than counted, because it is the one that needs looking at.
    expect(body.brief.lines.join(' ')).toContain('Weekly sweep');
  });

  it('stops reporting it once the owner says they have read it', async () => {
    await gateway.stop();
    backdate(5, 2);
    await start();

    const seen = await fetch(`${gateway.baseUrl()}/api/away/seen`, {
      method: 'POST',
      headers: { origin: gateway.baseUrl(), cookie },
    });
    expect(seen.status).toBe(200);

    const body = await (await fetch(`${gateway.baseUrl()}/api/away`, { headers: { cookie } }))
      .json() as { brief: { show: boolean } };
    expect(body.brief.show).toBe(false);
  });
});
