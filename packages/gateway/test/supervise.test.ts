import { describe, it, expect } from 'vitest';
import { mkdtempSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { supervise, markStopRequested, stopRequestedSince } from '../src/cli/supervise.js';

/**
 * The gateway a restart leaves behind is watched (error-safety audit, round 3).
 *
 * The logon task restarts her on a crash, but a restart from the UI or the CLI
 * started a detached successor the task never saw: the next crash left her
 * down until the next logon. A restart now starts `cleo start --supervise`,
 * which runs the gateway and starts it again when it crashes — three times a
 * minute at most, as the task does. An exit of 0 is a stop she chose; a stop
 * the owner asked for leaves a mark, since on Windows it ends the process
 * with a code of 1.
 */
function children(codes: (number | null)[], clock: { t: number }) {
  const started: number[] = [];
  return {
    started,
    start: () => { started.push(clock.t); const code = codes.shift(); return { startedAt: clock.t, exit: Promise.resolve(code === undefined ? 0 : code) }; },
  };
}

describe('supervising the gateway', () => {
  it('a stop she chose (exit 0) ends the watch', async () => {
    const clock = { t: 0 };
    const c = children([0], clock);
    expect(await supervise({ start: c.start, stopRequestedSince: () => false, now: () => clock.t, sleep: async (ms) => { clock.t += ms; }, log: () => {} })).toBe(0);
    expect(c.started).toHaveLength(1);
  });

  it('a crash is started again, after a pause', async () => {
    const clock = { t: 0 };
    const said: string[] = [];
    const c = children([1, 0], clock);
    expect(await supervise({ start: c.start, stopRequestedSince: () => false, now: () => clock.t, sleep: async (ms) => { clock.t += ms; }, log: (l) => said.push(l) })).toBe(0);
    expect(c.started).toEqual([0, 5_000]);
    expect(said.join(' ')).toMatch(/exited with 1/);
  });

  it('gives up after three crashes in a minute, rather than looping forever', async () => {
    const clock = { t: 0 };
    const c = children([1, 1, 1, 1, 0], clock);
    expect(await supervise({ start: c.start, stopRequestedSince: () => false, now: () => clock.t, sleep: async (ms) => { clock.t += ms; }, log: () => {} })).toBe(1);
    expect(c.started).toHaveLength(4);
  });

  it('a stop the owner asked for is not a crash, whatever its code', async () => {
    const clock = { t: 0 };
    const c = children([1], clock);
    expect(await supervise({ start: c.start, stopRequestedSince: () => true, now: () => clock.t, sleep: async (ms) => { clock.t += ms; }, log: () => {} })).toBe(0);
    expect(c.started).toHaveLength(1);
  });
});

describe('the mark a requested stop leaves', () => {
  it('counts only when made after the gateway started, and is used up', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cleo-sup-'));
    const before = Date.now() - 10_000;
    markStopRequested(dir);
    // A mark from before this gateway started is stale, and goes.
    expect(stopRequestedSince(dir, Date.now() + 60_000)).toBe(false);
    expect(existsSync(join(dir, 'stop-requested'))).toBe(false);
    markStopRequested(dir);
    expect(stopRequestedSince(dir, before)).toBe(true);
    expect(existsSync(join(dir, 'stop-requested'))).toBe(false);
    expect(stopRequestedSince(dir, before)).toBe(false);
  });
});

describe('a mark made for the gateway before (found live, round 3)', () => {
  // `cleo restart` marks the stop of the old gateway and starts the new one
  // a fraction of a second later; a tolerance of a second made the new
  // supervisor take its own gateway's crash for that stop.
  it('does not count for a gateway started after it, however soon', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cleo-sup-'));
    markStopRequested(dir);
    await new Promise((r) => setTimeout(r, 20));
    expect(stopRequestedSince(dir, Date.now())).toBe(false);
  });
});

describe('what a restart starts (round 3)', () => {
  it('is supervised, and waits for the lock of the one it replaces', async () => {
    const { detachedArgv } = await import('../src/cli/restart.js');
    const argv = detachedArgv({ stateDir: 'x', port: 8787, waitForLockMs: 45_000 });
    expect(argv.slice(1)).toEqual(['start', '--supervise', '--port', '8787', '--wait-for-lock', '45']);
  });

  it('the CLI runs the supervisor for --supervise, and the gateway under it without', async () => {
    const { readFileSync } = await import('node:fs');
    const source = readFileSync(new URL('../src/cli/index.ts', import.meta.url), 'utf8');
    expect(source).toContain("argv.includes('--supervise')");
    expect(source).toMatch(/supervise\(\{/);
  });
});
