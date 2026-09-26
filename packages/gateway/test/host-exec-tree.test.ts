import { describe, it, expect } from 'vitest';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { Store } from '../src/store/store.js';
import { HostExec } from '../src/tiers/host-exec.js';

/**
 * A timeout or a stop ends the whole command, not only cmd.exe (error-safety
 * audit, round 3). Node's own timeout killed the shell and left the program
 * it had started running: a workflow step reported "timed out" or "stopped"
 * while its script carried on doing whatever it did, on the owner's PC.
 */
const windows = process.platform === 'win32';
const ws = mkdtempSync(join(tmpdir(), 'cleo-exec-'));

/** A script that sleeps, under a name no other process has, and the command that runs it. */
function sleeper(seconds: number): { command: string; marker: string } {
  const marker = `cleo-sleep-${randomUUID()}`;
  const file = join(ws, `${marker}.ps1`);
  writeFileSync(file, `Start-Sleep ${seconds}\r\nWrite-Output done\r\n`);
  return { command: `powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "${file}"`, marker };
}

/** Processes whose command line names the marker, not counting the one asking. */
function alive(marker: string): number {
  const query = `@(Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -ne $PID -and $_.CommandLine -like '*${marker}*' }).Count`;
  return Number(execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', query], { windowsHide: true }).toString().trim());
}

const settle = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe.skipIf(!windows)('ending a command and everything it started', () => {
  it('a timeout ends the script too, not only the shell', async () => {
    const exec = new HostExec(Store.open(':memory:'));
    const { command, marker } = sleeper(30);
    const started = Date.now();
    const out = await exec.run({ command, cwd: ws, taskId: null, timeoutMs: 2_000, verbatim: true });
    expect(out).toMatchObject({ kind: 'failed', reason: expect.stringMatching(/Timed out/) });
    expect(Date.now() - started).toBeLessThan(10_000);
    await settle(500);
    expect(alive(marker)).toBe(0);
  }, 60_000);

  it('a stop ends it too', async () => {
    const exec = new HostExec(Store.open(':memory:'));
    const { command, marker } = sleeper(30);
    const ctl = new AbortController();
    setTimeout(() => ctl.abort(), 1_500);
    const out = await exec.run({ command, cwd: ws, taskId: null, timeoutMs: 60_000, verbatim: true, signal: ctl.signal });
    expect(out).toEqual({ kind: 'failed', reason: 'Stopped.' });
    await settle(500);
    expect(alive(marker)).toBe(0);
  }, 60_000);

  it('a quick command still runs and reports what it printed', async () => {
    const exec = new HostExec(Store.open(':memory:'));
    const out = await exec.run({ command: 'echo hello', cwd: ws, taskId: null, timeoutMs: 10_000, verbatim: true });
    expect(out).toMatchObject({ kind: 'ran', exitCode: 0 });
    expect((out as { stdout: string }).stdout).toContain('hello');
  });
});

describe.skipIf(!windows)('a result that arrives after the store has closed (round 3)', () => {
  // Found by the suite: a command stopped at shutdown now answers a moment
  // later, after the store is closed; writing its result to the ledger threw
  // "The database connection is not open" as an uncaught exception.
  it('is let go quietly instead of throwing', async () => {
    const store = Store.open(':memory:');
    const exec = new HostExec(store);
    const running = exec.run({ command: 'ping -n 2 127.0.0.1', cwd: ws, taskId: null, timeoutMs: 30_000, verbatim: true });
    store.close();
    await expect(running).resolves.toMatchObject({ kind: 'ran' });
  }, 30_000);
});
