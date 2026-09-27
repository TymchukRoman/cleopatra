import { spawn } from 'node:child_process';
import { openSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

import { stopGateway, readLock, type StopOptions, type StopResult } from './stop.js';
import { entrypoint } from './service.js';
import { HIDDEN_DETACHED } from '../util/hidden.js';

/**
 * `cleo restart`, and the button in the UI that ends up here.
 *
 * A restart is a stop whose caller cannot watch it happen: whoever asked is
 * either a terminal that will not be told, or — worse — a browser tab served by
 * the very process about to exit. So the two things this has to get right are
 * **not stopping her when the stop was refused**, and **proving the successor
 * came up** rather than reporting success because a spawn call returned a
 * number.
 *
 * **Why the successor is detached.** If she was started by the logon task, a
 * foreground restart would quietly re-parent her to the terminal that ran the
 * command, and she would die the moment that window closed. Detaching keeps
 * ownership where it was: nobody's child.
 *
 * **Why the successor waits for the lock** rather than the caller waiting for
 * the exit: the HTTP route spawns it *before* the current process is gone, so
 * that a spawn failure still has something alive to report it. That leaves a
 * moment with two gateways, which `InstanceLock.acquireWithin` is there to
 * absorb.
 */

/** Where a lock from before the port was recorded is most likely listening. */
const DEFAULT_PORT = 8787;

/** How long a successor waits for its predecessor to let go. */
export const LOCK_WAIT_MS = 45_000;

/** How long to wait for the successor to answer before calling it a failure. */
const UP_TIMEOUT_MS = 60_000;
const POLL_MS = 500;

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/**
 * How long a graceful shutdown gets before it is overruled.
 *
 * Dead time on screen with an overlay up — the successor is already spawned and
 * waiting for the lock by this point — so it is short on purpose.
 */
export const SHUTDOWN_DEADLINE_MS = 5_000;

/**
 * Stops, and then goes down whether or not the stop finished.
 *
 * `app.close()` waits for open connections, and the dashboard holds one for as
 * long as it is open: an SSE subscription to the activity stream. So a restart
 * pressed in the browser waited on a connection owned by the very tab waiting
 * on the restart — the old process stayed alive holding the lock, the successor
 * timed out and died, and what was left was a gateway that was neither serving
 * nor gone.
 *
 * Waiting is the wrong default for a process that has already decided to exit.
 * Everything here is built to survive a hard kill: SQLite in WAL mode, a queue
 * that recovers orphaned tasks at boot, an audit ledger appended before actions
 * rather than after, and a lock that is detected and stolen when its owner is
 * gone (Concerns §12). The graceful path is a courtesy, and a courtesy does not
 * get to be unbounded.
 */
export async function shutdownWithin(
  stop: () => Promise<void>,
  ms = SHUTDOWN_DEADLINE_MS,
): Promise<'clean' | 'forced'> {
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<'forced'>((resolve) => {
    timer = setTimeout(() => resolve('forced'), ms);
  });

  try {
    // A shutdown that can throw is a process that stays up because something
    // went wrong during the one operation whose purpose is to end it.
    return await Promise.race([stop().then(() => 'clean' as const, () => 'forced' as const), deadline]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Where a detached start writes what it could not say to a terminal.
 *
 * **Not `startup.log`.** That one belongs to the generated `.cmd`, and `cmd`'s
 * `>` redirection holds it open with no write sharing for as long as she runs.
 * Appending to it from here therefore throws on precisely the machines where
 * automatic start is configured — which is to say, the ones that matter.
 */
export function detachedLogPath(stateDir: string): string {
  return join(stateDir, 'logs', 'restart.log');
}

/**
 * The child's stdout, or a shrug.
 *
 * A log that cannot be opened costs the output. It must never cost the restart:
 * the failure this replaces stopped her and then declined to start her, which
 * is the one outcome worse than doing nothing at all.
 */
export function logTarget(stateDir: string): number | 'ignore' {
  try {
    mkdirSync(join(stateDir, 'logs'), { recursive: true });
    return openSync(detachedLogPath(stateDir), 'a');
  } catch {
    return 'ignore';
  }
}

export interface LaunchOptions {
  stateDir: string;
  port?: number | undefined;
  /** How long the child should wait for the lock before giving up. */
  waitForLockMs?: number;
}

/**
 * Starts a gateway that outlives this process.
 *
 * `detached` plus `unref` is the whole mechanism (D-26 — `child_process`, never
 * anything that drives a desktop). Its output goes to a file because a detached
 * child has nowhere else to put it, and because a restart that fails silently
 * is the one failure the owner cannot debug.
 */
/**
 * What a detached start runs: supervised (round 3), so the gateway a restart
 * leaves behind is started again when it crashes, as the logon task's is.
 */
export function detachedArgv(options: LaunchOptions): string[] {
  const argv = [entrypoint(), 'start', '--supervise'];
  if (options.port !== undefined) argv.push('--port', String(options.port));
  argv.push('--wait-for-lock', String(Math.round((options.waitForLockMs ?? LOCK_WAIT_MS) / 1000)));
  return argv;
}

export function launchDetached(options: LaunchOptions): number | null {
  const argv = detachedArgv(options);

  const out = logTarget(options.stateDir);
  try {
    const child = spawn(process.execPath, argv, {
      ...HIDDEN_DETACHED,
      stdio: ['ignore', out, out],
      env: { ...process.env, CLEOPATRA_STATE: options.stateDir },
    });
    // A failed launch arrives as an 'error' event; unheard, it is thrown into
    // this process. The health poll after it is what reports the failure.
    child.on('error', () => { /* the poll that follows says it did not come up */ });
    child.unref();
    return child.pid ?? null;
  } catch {
    return null;
  }
}

/**
 * Polls health until something answers that is not the process we just stopped.
 *
 * The pid comparison is the point. "Health returns 200" is satisfied by a dying
 * predecessor answering one last request, which would report a successful
 * restart at the exact moment one had not happened.
 */
export async function awaitUp(
  port: number,
  notPid: number | null,
  deps: { fetchPid?: (port: number) => Promise<number | null>; sleep?: (ms: number) => Promise<void> } = {},
): Promise<number | null> {
  const fetchPid = deps.fetchPid ?? defaultFetchPid;
  const sleep = deps.sleep ?? wait;

  for (let waited = 0; waited < UP_TIMEOUT_MS; waited += POLL_MS) {
    const pid = await fetchPid(port);
    if (pid !== null && pid !== notPid) return pid;
    await sleep(POLL_MS);
  }
  return null;
}

async function defaultFetchPid(port: number): Promise<number | null> {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/health`, {
      signal: AbortSignal.timeout(2_000),
    });
    if (!res.ok) return null;
    const body = await res.json() as { ok?: unknown; pid?: unknown };
    if (body.ok !== true) return null;
    return typeof body.pid === 'number' ? body.pid : null;
  } catch {
    return null;
  }
}

export type RestartResult =
  | { kind: 'restarted'; oldPid: number; newPid: number; port: number; stateDir: string }
  | { kind: 'started'; newPid: number; port: number; stateDir: string }
  | { kind: 'refused'; reason: string }
  | { kind: 'failed'; reason: string; stateDir: string };

export interface RestartOptions {
  stateDir: string;
  /** Skip the pid-reuse guard, exactly as `cleo stop --force` does. */
  force?: boolean;
  /** Injected in tests. */
  stop?: (o: StopOptions) => Promise<StopResult>;
  launch?: (o: LaunchOptions) => number | null;
  awaitUp?: (port: number, notPid: number | null) => Promise<number | null>;
}

export async function restartGateway(options: RestartOptions): Promise<RestartResult> {
  const stop = options.stop ?? stopGateway;
  const launch = options.launch ?? launchDetached;
  const up = options.awaitUp ?? awaitUp;

  const lock = readLock(join(options.stateDir, 'cleopatra.lock'));
  const port = lock?.port ?? DEFAULT_PORT;
  const oldPid = lock?.pid ?? null;

  const stopped = await stop({
    stateDir: options.stateDir,
    ...(options.force ? { force: true } : {}),
  });

  /**
   * A refused stop must not become a second gateway.
   *
   * `unconfirmed` means the lock points at a process that did not answer as
   * Cleopatra — nearly always a crash plus a reused pid. Launching anyway would
   * leave two gateways working the same queue, which is the exact outcome the
   * instance lock exists to prevent.
   */
  if (stopped.kind === 'unconfirmed') {
    return {
      kind: 'refused',
      reason: `Something is running as pid ${stopped.pid}, but it is not answering as Cleopatra`
        + `${stopped.port === undefined ? '' : ` on port ${stopped.port}`}.`,
    };
  }
  if (stopped.kind === 'failed') {
    return {
      kind: 'failed',
      reason: `Could not stop pid ${stopped.pid}: ${stopped.reason}.`,
      stateDir: options.stateDir,
    };
  }

  const newPid = launch({ stateDir: options.stateDir, port, waitForLockMs: LOCK_WAIT_MS });
  if (newPid === null) {
    return {
      kind: 'failed',
      reason: 'She was stopped, but the replacement could not be started.',
      stateDir: options.stateDir,
    };
  }

  // `oldPid` is what we must not mistake for the successor. When nothing was
  // running there is nothing to exclude, and any answer will do.
  const serving = await up(port, stopped.kind === 'not-running' ? null : oldPid);
  if (serving === null) {
    return {
      kind: 'failed',
      reason: 'The replacement was started but never answered.',
      stateDir: options.stateDir,
    };
  }

  return oldPid !== null && stopped.kind === 'stopped'
    ? { kind: 'restarted', oldPid, newPid: serving, port, stateDir: options.stateDir }
    : { kind: 'started', newPid: serving, port, stateDir: options.stateDir };
}

export function formatRestartResult(result: RestartResult): string {
  switch (result.kind) {
    case 'restarted':
      return `Restarted Cleopatra — pid ${result.newPid}, http://127.0.0.1:${result.port}`;

    case 'started':
      return `Cleopatra was not running. Started her — pid ${result.newPid}, http://127.0.0.1:${result.port}`;

    case 'refused':
      return [
        result.reason,
        '',
        'That usually means she crashed and the system reused the process id, so',
        'restarting would kill something unrelated and start a second gateway on',
        'top of it. If you are sure it is her — a gateway can be alive and wedged —',
        'run:',
        '',
        '    cleo restart --force',
      ].join('\n');

    case 'failed':
      return [
        result.reason,
        '',
        `Its own output went to ${detachedLogPath(result.stateDir)}.`,
        'Start her by hand with `cleo start` once you know why.',
      ].join('\n');
  }
}
