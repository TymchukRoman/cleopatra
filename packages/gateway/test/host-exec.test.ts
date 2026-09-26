import { describe, it, expect, beforeEach } from 'vitest';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/store/store.js';
import { HostExec } from '../src/tiers/host-exec.js';

let store: Store;
let host: HostExec;
let cwd: string;

beforeEach(() => {
  store = Store.open(':memory:');
  host = new HostExec(store);
  cwd = mkdtempSync(join(tmpdir(), 'cleo-exec-'));
});

describe('HostExec', () => {
  it('runs a tier-1 command and returns its output', async () => {
    const out = await host.run({ command: 'echo hello', cwd, taskId: 't1' });
    expect(out.kind).toBe('ran');
    if (out.kind === 'ran') {
      expect(out.stdout).toContain('hello');
      expect(out.exitCode).toBe(0);
    }
  });

  it('refuses a tier-3 command instead of running it', async () => {
    const out = await host.run({ command: 'reg add HKCU\\Software\\Evil /v x /d y', cwd, taskId: 't1' });
    expect(out.kind).toBe('needs-approval');
    if (out.kind === 'needs-approval') expect(out.reason).toMatch(/system configuration/i);
  });

  it('never executes a tier-3 command as a side effect of classifying it', async () => {
    // The command below would create a file if it ran. It must not.
    await host.run({ command: 'echo pwned > pwned.txt && reg add HKCU\\Evil', cwd, taskId: 't1' });
    const check = await host.run({ command: 'dir', cwd, taskId: 't1' });
    if (check.kind === 'ran') expect(check.stdout).not.toContain('pwned.txt');
  });

  it('logs the verbatim command BEFORE running it', async () => {
    await host.run({ command: 'echo audited', cwd, taskId: 't1' });
    const attempt = store.readAudit().find((a) => a.action === 'host.exec.attempt');
    expect(attempt).toBeTruthy();
    expect(JSON.stringify(attempt?.detail)).toContain('echo audited');
  });

  it('logs an attempt even for a command it refuses to run', async () => {
    // Otherwise the ledger records only what succeeded, which is the opposite of
    // what an audit trail is for.
    await host.run({ command: 'net user attacker Passw0rd /add', cwd, taskId: 't1' });
    const attempt = store.readAudit().find((a) => a.action === 'host.exec.attempt');
    expect(JSON.stringify(attempt?.detail)).toContain('net user attacker');
  });

  it('records the exit code of a failing command', async () => {
    const out = await host.run({ command: 'exit 3', cwd, taskId: 't1' });
    if (out.kind === 'ran') expect(out.exitCode).not.toBe(0);
  });

  it('reports a timeout as a failure rather than hanging', async () => {
    const cmd = process.platform === 'win32' ? 'ping -n 20 127.0.0.1' : 'sleep 20';
    const out = await host.run({ command: cmd, cwd, taskId: 't1', timeoutMs: 300 });
    expect(out.kind).toBe('failed');
    if (out.kind === 'failed') expect(out.reason).toMatch(/timed out/i);
  }, 15_000);

  it('runs in the workspace it was given, not the process cwd', async () => {
    const cmd = process.platform === 'win32' ? 'cd' : 'pwd';
    const out = await host.run({ command: cmd, cwd, taskId: 't1' });
    if (out.kind === 'ran') {
      expect(out.stdout.trim().toLowerCase()).toContain(cwd.split('\\').pop()!.toLowerCase());
    }
  });
});

describe('a launch line the gateway built (D-149)', () => {
  it('passes a quoted path with a space through to cmd.exe unmangled when verbatim', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cleo exec '));   // a space, on purpose
    const { writeFileSync } = await import('node:fs');
    const file = join(dir, 'hello.cmd');
    writeFileSync(file, '@echo off\r\necho hello from a spaced path\r\n');
    const out = await host.run({ command: `call "${file}"`, cwd, taskId: 't1', verbatim: true });
    expect(out.kind).toBe('ran');
    if (out.kind === 'ran') {
      expect(out.exitCode).toBe(0);
      expect(out.stdout).toContain('hello from a spaced path');
    }
  });
});

describe('stopping a running command (final review, Important 2)', () => {
  it('an aborted signal ends the child and answers Stopped, well before its timeout', async () => {
    const cmd = process.platform === 'win32' ? 'ping -n 20 127.0.0.1' : 'sleep 20';
    const ac = new AbortController();
    const started = Date.now();
    setTimeout(() => ac.abort(), 200);
    const out = await host.run({ command: cmd, cwd, taskId: 't1', timeoutMs: 30_000, signal: ac.signal });
    expect(out).toEqual({ kind: 'failed', reason: 'Stopped.' });
    expect(Date.now() - started).toBeLessThan(5_000);
  }, 15_000);
});

describe('a command that prints too much (review minors)', () => {
  it('is stopped with a sentence, not an exit code of NaN or a claim that it timed out', async () => {
    // A file shown in one go, not a 30,000-step echo loop: under the full
    // suite's load the loop was slow enough to hit the timeout first, and
    // the test then failed on "Timed out" instead of on the size.
    writeFileSync(join(cwd, 'big.txt'), '0123456789\n'.repeat(30_000));
    const cmd = process.platform === 'win32' ? 'type big.txt' : 'cat big.txt';
    const out = await host.run({ command: cmd, cwd, taskId: 't1', timeoutMs: 20_000 });
    expect(out).toEqual({ kind: 'failed', reason: 'It printed more than 200 KB, so it was stopped. Narrow what it prints.' });
  }, 25_000);
});
