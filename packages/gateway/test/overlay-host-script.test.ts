import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Gateway } from '../src/gateway.js';
import { OVERLAY_HOST_SCRIPT } from '../src/overlays/host.js';

/**
 * The real overlay host script against a real gateway (D-150).
 *
 * The script runs in its self-test mode: it reads what is open, builds every
 * panel without showing it, reports a frame and ticks the first to-do through
 * the real routes with the real token, writes what it built, and exits.
 * Nothing appears on the screen. Windows only; elsewhere there is nothing to
 * draw with.
 */
const onWindows = process.platform === 'win32';
let dir: string;
let gateway: Gateway | undefined;
let exited: Promise<number | null>;
let report: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'cleo-overlay-script-'));
  report = join(dir, 'selftest.json');
});
afterEach(async () => {
  await gateway?.stop();
  gateway = undefined;
  rmSync(dir, { recursive: true, force: true });
});

describe.runIf(onWindows)('the overlay host script', () => {
  it('parses, with nothing outside ASCII in it', () => {
    const text = readFileSync(OVERLAY_HOST_SCRIPT, 'utf8');
    expect([...text].filter((c) => c.charCodeAt(0) > 127)).toEqual([]);
    const errors = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      '$e=$null; $t=$null; [System.Management.Automation.Language.Parser]::ParseFile($env:CLEO_SCRIPT,[ref]$t,[ref]$e) | Out-Null; $e.Count'],
    { encoding: 'utf8', windowsHide: true, env: { ...process.env, CLEO_SCRIPT: OVERLAY_HOST_SCRIPT } }).trim();
    expect(errors).toBe('0');
  }, 60_000);

  it('builds every kind of panel, reports a frame and ticks a to-do through the real routes', async () => {
    gateway = await Gateway.start({
      stateDir: dir, port: 0, silent: true, noSchedule: true,
      overlaySpawn: (command, args, env) => {
        const child = spawn(command, args, { windowsHide: true, stdio: 'ignore', env: { ...env, CLEO_OVERLAY_SELFTEST: report } });
        exited = new Promise((resolve) => child.once('exit', (code) => resolve(code)));
        return child;
      },
    });
    const base = gateway.baseUrl();
    const setup = await fetch(`${base}/api/setup/password`, {
      method: 'POST', headers: { 'content-type': 'application/json', origin: base },
      body: JSON.stringify({ password: 'correct-horse-battery' }),
    });
    const cookie = setup.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
    const create = (body: unknown) => fetch(`${base}/api/overlays`, {
      method: 'POST', headers: { 'content-type': 'application/json', origin: base, cookie }, body: JSON.stringify(body),
    });

    // Closed first, so the host starts once, with all four there.
    for (const [title, content] of [
      ['Today', { kind: 'todo', items: [{ id: 'a', text: 'research tech', done: false }, { id: 'b', text: 'try to implement', done: false }] }],
      ['Standup', { kind: 'note', text: 'At ten, in the small room.' }],
      ['Shopping', { kind: 'list', items: ['milk', 'bread'] }],
      ['PC temperature', { kind: 'metrics', rows: [{ label: 'CPU', value: '61 °C' }, { label: 'GPU', value: '55 °C' }] }],
    ] as const) {
      await create({ title, content, open: false });
    }
    const listed = await (await fetch(`${base}/api/overlays`, { headers: { cookie } })).json() as { overlays: { id: string }[] };
    for (const o of listed.overlays) {
      await fetch(`${base}/api/overlays/${o.id}`, { method: 'PATCH', headers: { 'content-type': 'application/json', origin: base, cookie }, body: JSON.stringify({ open: true }) });
    }

    const code = await Promise.race([exited, new Promise<'timeout'>((r) => setTimeout(() => r('timeout'), 45_000))]);
    expect(existsSync(report), 'the script wrote no report').toBe(true);
    const said = JSON.parse(readFileSync(report, 'utf8').replace(/^﻿/, '')) as { built?: { title: string; rows: number }[]; frames?: number; toggled?: boolean; unchanged?: boolean; error?: string };
    expect(said.error).toBeUndefined();
    expect(code).toBe(0);
    expect(said.built!.map((b) => b.title).sort()).toEqual(['PC temperature', 'Shopping', 'Standup', 'Today']);
    expect(Object.fromEntries(said.built!.map((b) => [b.title, b.rows]))).toEqual({ Today: 2, Standup: 1, Shopping: 2, 'PC temperature': 2 });
    expect(said.frames).toBe(4);
    expect(said.toggled).toBe(true);
    // Its second ask, with the ETag it was given, came back "nothing changed" (round 3).
    expect(said.unchanged).toBe(true);

    const after = await (await fetch(`${base}/api/overlays`, { headers: { cookie } })).json() as { overlays: { title: string; content: { items?: { done: boolean }[] } }[] };
    const today = after.overlays.find((o) => o.title === 'Today')!;
    expect(today.content.items!.map((i) => i.done)).toEqual([true, false]);
  }, 90_000);
});
