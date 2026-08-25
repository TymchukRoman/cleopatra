import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  restartGateway, formatRestartResult, detachedLogPath, logTarget,
} from '../src/cli/restart.js';
import type { StopResult } from '../src/cli/stop.js';

/**
 * `cleo restart`, and the button in the UI that ends up here.
 *
 * A restart is a stop the caller cannot watch: whoever asked for it is either a
 * terminal that will not be told, or a browser tab served by the process that is
 * about to die. So the two things this has to get right are **not stopping her
 * when the stop was refused**, and **proving the successor came up** rather than
 * reporting success because a spawn call returned.
 *
 * The detached spawn is what keeps ownership straight. If she was started by the
 * logon task, a foreground restart would quietly re-parent her to the terminal
 * that ran the command, and she would die when that window closed.
 */

let stateDir: string;

beforeEach(() => { stateDir = mkdtempSync(join(tmpdir(), 'cleo-restart-')); });
afterEach(() => { rmSync(stateDir, { recursive: true, force: true }); });

function writeLock(pid: number, port = 8787): void {
  writeFileSync(join(stateDir, 'cleopatra.lock'), JSON.stringify({ pid, port }));
}

/** A restart whose every side effect is recorded instead of performed. */
function harness(over: {
  stop?: StopResult;
  launched?: number | null;
  up?: number | null;
} = {}) {
  const calls = { stopped: 0, launched: 0, waitFor: [] as (number | null)[] };
  return {
    calls,
    options: {
      stateDir,
      stop: async (): Promise<StopResult> => {
        calls.stopped += 1;
        return over.stop ?? { kind: 'stopped' as const, pid: 4242, graceful: true };
      },
      launch: (): number | null => {
        calls.launched += 1;
        return over.launched === undefined ? 5150 : over.launched;
      },
      awaitUp: async (_port: number, notPid: number | null): Promise<number | null> => {
        calls.waitFor.push(notPid);
        return over.up === undefined ? 5150 : over.up;
      },
    },
  };
}

describe('restarting a running gateway', () => {
  it('stops the old one before launching the new one', async () => {
    writeLock(4242);
    const h = harness();
    const result = await restartGateway(h.options);

    expect(result.kind).toBe('restarted');
    expect(h.calls.stopped).toBe(1);
    expect(h.calls.launched).toBe(1);
  });

  it('proves the successor answered, rather than trusting the spawn', async () => {
    writeLock(4242);
    const h = harness();
    await restartGateway(h.options);
    // It waits for a pid that is *not* the one it just killed. Anything else
    // would report success the instant a stale process answered one last time.
    expect(h.calls.waitFor).toEqual([4242]);
  });

  it('reports the new pid, not the old one', async () => {
    writeLock(4242);
    const result = await restartGateway(harness().options);
    expect(result).toMatchObject({ kind: 'restarted', oldPid: 4242, newPid: 5150 });
  });
});

describe('when the stop is refused', () => {
  it('does not launch a second gateway on top of the first', async () => {
    /**
     * The dangerous case. `unconfirmed` means the lock points at a process that
     * did not answer as Cleopatra — usually a crash plus a reused pid. Launching
     * anyway would leave two gateways double-processing the same queue, which is
     * exactly what the instance lock exists to prevent.
     */
    writeLock(4242);
    const h = harness({ stop: { kind: 'unconfirmed', pid: 4242, port: 8787 } });
    const result = await restartGateway(h.options);

    expect(result.kind).toBe('refused');
    expect(h.calls.launched).toBe(0);
  });

  it('says how to override, because a wedged gateway still has to be restartable', async () => {
    writeLock(4242);
    const h = harness({ stop: { kind: 'unconfirmed', pid: 4242, port: 8787 } });
    const result = await restartGateway(h.options);
    expect(formatRestartResult(result)).toContain('cleo restart --force');
  });

  it('does not launch when the stop outright failed', async () => {
    writeLock(4242);
    const h = harness({ stop: { kind: 'failed', pid: 4242, reason: 'permission was refused' } });
    const result = await restartGateway(h.options);

    expect(result.kind).toBe('failed');
    expect(h.calls.launched).toBe(0);
  });
});

describe('when nothing was running', () => {
  it('starts her anyway — that is what the owner meant', async () => {
    const h = harness({ stop: { kind: 'not-running', clearedStaleLock: false } });
    const result = await restartGateway(h.options);

    expect(result.kind).toBe('started');
    expect(h.calls.launched).toBe(1);
  });

  it('waits for any pid at all, having none to exclude', async () => {
    const h = harness({ stop: { kind: 'not-running', clearedStaleLock: false } });
    await restartGateway(h.options);
    expect(h.calls.waitFor).toEqual([null]);
  });
});

describe('where a detached start writes its output', () => {
  it('never uses the log the startup script is holding', () => {
    /**
     * Found by restarting her for real while she was running under the logon
     * task. `cmd`'s `>` redirection holds `startup.log` open with no write
     * sharing for as long as she runs, so opening it to append threw — and the
     * restart reported "the replacement could not be started" *after* stopping
     * her. A restart that stops and does not start is the worst outcome
     * available, and it was reachable from the button.
     */
    expect(detachedLogPath(stateDir)).not.toContain('startup.log');
  });

  it('gives up the log rather than the launch', () => {
    // Belt and braces for the same failure: a log that cannot be opened, for
    // any reason at all, must cost the output and never the restart.
    const impossible = join(stateDir, 'a-file-not-a-directory');
    writeFileSync(impossible, 'in the way');
    expect(logTarget(impossible)).toBe('ignore');
  });
});

describe('when the successor does not come back', () => {
  it('says so instead of reporting a restart', async () => {
    writeLock(4242);
    const result = await restartGateway(harness({ up: null }).options);

    expect(result.kind).toBe('failed');
    // The owner has just lost the gateway. The one useful thing to say is where
    // the successor's own output went, and how to start her by hand.
    const message = formatRestartResult(result);
    expect(message).toContain('restart.log');
    expect(message).toContain('cleo start');
  });

  it('says so when the spawn itself never produced a process', async () => {
    writeLock(4242);
    const result = await restartGateway(harness({ launched: null }).options);
    expect(result.kind).toBe('failed');
  });
});
