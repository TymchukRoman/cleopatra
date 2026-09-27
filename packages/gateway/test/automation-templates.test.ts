import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Gateway } from '../src/gateway.js';
import { AUTOMATION_TEMPLATES } from '@cleo/shared';

/**
 * A template has to land as an ordinary automation (D-80).
 *
 * That is the whole design constraint. If installing one produced something
 * special — a row the editor could not open, a prompt the owner could not read
 * — it would be a one-click agent whose contents are hidden, which is precisely
 * the shape this product's approval model exists to refuse. So the test that
 * matters is not "does it install" but "is what it installed indistinguishable
 * from something typed by hand".
 */

let dir: string;
let gateway: Gateway;
let base: string;
let cookie: string;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'cleo-tpl-'));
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

const install = (id: string, body: unknown = {}): Promise<Response> =>
  fetch(`${base}/api/automations/templates/${id}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: base, cookie },
    body: JSON.stringify(body),
  });

const listing = async (): Promise<{
  templates: { id: string; name: string; prompt: string; expression: string }[];
  installed: string[];
}> => (await fetch(`${base}/api/automations/templates`, { headers: { cookie } })).json() as never;

describe('the templates themselves', () => {
  it('gives every one a readable schedule and a prompt', () => {
    for (const t of AUTOMATION_TEMPLATES) {
      // Five fields, which is what the scheduler parses. A template that
      // cannot be scheduled is a template that fails on install.
      expect(t.expression.trim().split(/\s+/), `${t.id} is not a cron expression`).toHaveLength(5);
      expect(t.prompt.length, `${t.id} has no prompt worth running`).toBeGreaterThan(60);
      expect(t.about).toMatch(/\S/);
    }
  });

  it('gives every id a shape the job book will accept as a name', () => {
    // The name appears in the schedule and in the ledger, so JobBook holds it
    // to lowercase letters, digits and hyphens. A template whose id breaks that
    // rule is one that 400s on install and nowhere earlier.
    for (const t of AUTOMATION_TEMPLATES) {
      expect(t.id, `${t.id} is not a usable job name`).toMatch(/^[a-z0-9-]+$/);
    }
  });

  it('keeps ids and names unique, so installing two is not ambiguous', () => {
    expect(new Set(AUTOMATION_TEMPLATES.map((t) => t.id)).size).toBe(AUTOMATION_TEMPLATES.length);
    expect(new Set(AUTOMATION_TEMPLATES.map((t) => t.name)).size).toBe(AUTOMATION_TEMPLATES.length);
  });

  it('never ships one that messages anybody or spends money', () => {
    // The risky half of automation is the half that should stay hand-written,
    // where the owner reads it once before it runs unattended.
    for (const t of AUTOMATION_TEMPLATES) {
      expect(t.prompt, `${t.id} reaches outside`).not.toMatch(/\b(email|send|post|buy|pay|delete|install)\b/i);
    }
  });
});

describe('installing one', () => {
  it('offers them all, and says none is installed on a fresh machine', async () => {
    const seen = await listing();
    expect(seen.templates.length).toBe(AUTOMATION_TEMPLATES.length);
    expect(seen.installed).toEqual([]);
  });

  it('lands as an ordinary automation, prompt and all', async () => {
    const res = await install('week-ahead');
    expect(res.status).toBe(200);

    // Read back through /api/jobs, which is the screen the owner actually
    // looks at — a template that installs into a table nothing lists would
    // pass a narrower test and still be invisible.
    const jobs = await (await fetch(`${base}/api/jobs`, { headers: { cookie } }))
      .json() as { automations: { name: string; prompt: string; expression: string }[] };
    const made = jobs.automations.find((j) => j.name === 'week-ahead');

    expect(made, 'the template did not land in the automations list').toBeTruthy();
    // Readable and editable, exactly like one typed by hand — nothing hidden.
    expect(made!.prompt).toBe(AUTOMATION_TEMPLATES[0]!.prompt);
    expect(made!.expression).toBe('0 8 * * 1');
  });

  it('reports it as installed afterwards', async () => {
    await install('week-ahead');
    expect((await listing()).installed).toContain('week-ahead');
  });

  it('refuses a second copy under the same name', async () => {
    await install('week-ahead');
    // Two copies of a weekly job is a job that runs twice and an owner who
    // cannot tell which one to edit.
    expect((await install('week-ahead')).status).toBe(409);
  });

  it('takes a different name and time before it lands', async () => {
    const res = await install('week-ahead', { name: 'monday-brief', expression: '0 7 * * 1' });
    expect(res.status).toBe(200);

    const jobs = await (await fetch(`${base}/api/jobs`, { headers: { cookie } }))
      .json() as { automations: { name: string; expression: string }[] };
    expect(jobs.automations.find((j) => j.name === 'monday-brief')?.expression).toBe('0 7 * * 1');
  });

  it('refuses a schedule it cannot parse rather than guessing one', async () => {
    expect((await install('week-ahead', { expression: 'whenever' })).status).toBe(400);
  });

  it('says so for a template that does not exist', async () => {
    expect((await install('make-me-rich')).status).toBe(404);
  });
});
