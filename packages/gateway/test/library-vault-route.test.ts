import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Gateway } from '../src/gateway.js';

/**
 * Pointing her at a notes folder takes effect at once (ledger #157).
 *
 * The roots were built once at boot, so a vault chosen in Settings listed
 * nothing until the next restart, while the comment beside it promised the
 * opposite. The Library screen said the folder was readable and showed none
 * of it.
 */
let dir: string;
let gateway: Gateway | undefined;

beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'cleo-vault-')); });
afterEach(async () => {
  await gateway?.stop();
  gateway = undefined;
  rmSync(dir, { recursive: true, force: true });
});

describe('a vault chosen while she runs', () => {
  it('is listed without a restart', async () => {
    const vault = join(dir, 'vault');
    mkdirSync(join(vault, 'Daily'), { recursive: true });
    writeFileSync(join(vault, 'Daily', 'vault-only-note.md'), '# today');

    gateway = await Gateway.start({ stateDir: join(dir, 'state'), port: 0, silent: true });
    const base = gateway.baseUrl();
    const setup = await fetch(`${base}/api/setup/password`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: base },
      body: JSON.stringify({ password: 'correct-horse-battery' }),
    });
    const cookie = setup.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');

    const put = await fetch(`${base}/api/library/vault`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json', origin: base, cookie },
      body: JSON.stringify({ path: vault }),
    });
    expect(put.status).toBe(200);

    const listed = await (await fetch(`${base}/api/library`, { headers: { cookie } })).json() as { artifacts: { name: string; source: string }[] };
    expect(listed.artifacts.filter((a) => a.source === 'vault').map((a) => a.name)).toEqual(['vault-only-note.md']);
  });
});
