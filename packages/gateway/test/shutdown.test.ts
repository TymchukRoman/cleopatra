import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { get as httpGet } from 'node:http';

import { shutdownWithin, SHUTDOWN_DEADLINE_MS } from '../src/cli/restart.js';
import { Gateway } from '../src/gateway.js';

/**
 * Going down on a deadline.
 *
 * Found by pressing Restart in the browser and watching nothing happen. The
 * route answered, the successor spawned, and then the old process **stayed
 * alive forever** — holding the lock, so the successor waited its forty-five
 * seconds and died, leaving a gateway that was not serving and not gone.
 *
 * The cause is that `app.close()` waits for open connections, and the page that
 * pressed the button is holding one: the dashboard subscribes to an SSE event
 * stream for the whole time it is open. So the shutdown was waiting on a
 * connection owned by the tab waiting on the shutdown.
 *
 * `cleo restart` never showed it, because on Windows a signal is a hard
 * terminate — the CLI path kills, it does not ask.
 *
 * Waiting is therefore the wrong default for a process that has already decided
 * to exit. Everything here is built to survive a hard kill anyway: SQLite runs
 * in WAL mode, the queue recovers orphaned tasks at boot, the audit ledger is
 * appended before actions rather than after, and the instance lock detects and
 * steals a lock whose owner is gone (Concerns §12). Which is to say the
 * graceful path is a courtesy, and a courtesy is not allowed to be unbounded.
 */

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'cleo-shutdown-')); });
afterEach(() => {
  /**
   * Tolerant on purpose.
   *
   * A *forced* shutdown is one where `store.close()` was never reached, so
   * SQLite still holds the file and Windows refuses to delete the directory.
   * In the real thing `process.exit(0)` follows immediately and the handle dies
   * with the process; in a test the handle outlives the case. Failing cleanup
   * here would be the suite complaining about the behaviour it just asserted.
   */
  try { rmSync(dir, { recursive: true, force: true }); } catch { /* see above */ }
});

describe('shutdownWithin', () => {
  it('reports a clean stop when the stop actually finishes', async () => {
    expect(await shutdownWithin(async () => { /* went quietly */ }, 1_000)).toBe('clean');
  });

  it('gives up on a stop that never finishes', async () => {
    const never = (): Promise<void> => new Promise(() => { /* never resolves */ });
    const started = Date.now();

    expect(await shutdownWithin(never, 200)).toBe('forced');
    // Bounded by the deadline, not by the hung stop.
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it('gives up on a stop that throws, rather than propagating', async () => {
    // A shutdown path that can throw is a process that stays up on an error
    // during the one operation whose entire purpose is to end it.
    const angry = (): Promise<void> => Promise.reject(new Error('adapter refused'));
    expect(await shutdownWithin(angry, 200)).toBe('forced');
  });
});

describe('with the dashboard watching', () => {
  it('still completes while an event stream is open', async () => {
    /**
     * The regression test for the actual bug, against the actual server.
     *
     * An SSE subscriber is exactly what the browser is while the Settings page
     * is open — which is to say, always, at the moment Restart is pressed.
     */
    const gateway = await Gateway.start({ stateDir: dir, port: 0, silent: true, noSchedule: true });

    /**
     * Wait for the socket, not for the response.
     *
     * The stream writes its headers and then whatever activities are already
     * running — and on a fresh database there are none, so nothing flushes
     * until the 25-second keepalive frame. Waiting for a response here cost
     * exactly that, and timed the test out before it reached what it was
     * testing.
     *
     * A connected socket with a request in flight is the whole precondition
     * anyway: it is what `app.close()` sits and waits for.
     */
    const request = httpGet(`${gateway.baseUrl()}/api/activities/stream`, () => { /* never read */ });
    await new Promise<void>((resolve, reject) => {
      request.on('error', reject);
      request.on('socket', (socket) => {
        if (!socket.connecting) resolve();
        else socket.once('connect', () => resolve());
      });
    });

    const started = Date.now();
    const how = await shutdownWithin(() => gateway.stop(), 3_000);
    const took = Date.now() - started;

    request.destroy();

    // Either outcome is honest; waiting forever is not.
    expect(['clean', 'forced']).toContain(how);
    expect(took).toBeLessThan(5_000);
  }, 20_000);
});

describe('the deadline itself', () => {
  it('is short enough that a restart feels like one', () => {
    // The successor is already spawned and waiting for the lock, so this is
    // dead time on screen with an overlay up.
    expect(SHUTDOWN_DEADLINE_MS).toBeLessThanOrEqual(10_000);
  });
});
