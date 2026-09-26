import { rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * `cleo start --supervise`: the gateway a restart leaves behind is watched
 * (error-safety audit, round 3).
 *
 * The logon task restarts her on a crash (D-37's service install), but a
 * restart from the UI or `cleo restart` starts a detached successor the task
 * never saw, and the next crash left her down until the next logon. A
 * restart now starts this: a small parent that runs `cleo start` and starts
 * it again when it crashes, at most three times a minute, as the task does.
 *
 * An exit of 0 is a stop she chose (the UI's Stop and Restart both end that
 * way). A stop the owner asked for from a terminal is different on Windows:
 * `process.kill` ends the process with a code of 1, which reads as a crash,
 * so `cleo stop` leaves a mark first and the supervisor honours a mark made
 * after its gateway started.
 */

export interface SuperviseDeps {
  /** Starts the gateway; its exit code arrives when it ends. */
  start: () => { startedAt: number; exit: Promise<number | null> };
  /** Whether a stop was asked for since this time; a mark is used up when read. */
  stopRequestedSince: (since: number) => boolean;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  log: (line: string) => void;
}

export const RESTARTS_PER_MINUTE = 3;
export const RESTART_PAUSE_MS = 5_000;

export async function supervise(deps: SuperviseDeps): Promise<number> {
  let restarts: number[] = [];
  for (;;) {
    const child = deps.start();
    const code = await child.exit;
    if (code === 0) return 0;
    if (deps.stopRequestedSince(child.startedAt)) {
      deps.log('she was stopped on request; not starting her again');
      return 0;
    }
    const t = deps.now();
    restarts = restarts.filter((at) => t - at < 60_000);
    if (restarts.length >= RESTARTS_PER_MINUTE) {
      deps.log(`she exited with ${code ?? 'a signal'} ${RESTARTS_PER_MINUTE + 1} times in a minute; giving up until she is started again`);
      return code ?? 1;
    }
    restarts.push(t);
    deps.log(`she exited with ${code ?? 'a signal'}; starting her again in ${RESTART_PAUSE_MS / 1000} s`);
    await deps.sleep(RESTART_PAUSE_MS);
  }
}

const MARK = 'stop-requested';

/** Left by `cleo stop` before it ends the process, so a supervisor does not start her again. */
export function markStopRequested(stateDir: string): void {
  try { writeFileSync(join(stateDir, MARK), new Date().toISOString()); } catch { /* a stop without its mark is still a stop */ }
}

/** Whether a stop was asked for at or after `since`; the mark is removed when read. */
export function stopRequestedSince(stateDir: string, since: number): boolean {
  const file = join(stateDir, MARK);
  let madeAt: number;
  try { madeAt = statSync(file).mtimeMs; } catch { return false; }
  try { rmSync(file, { force: true }); } catch { /* read once either way */ }
  // Exactly: `cleo restart` marks the old gateway's stop and starts the new
  // one moments later, and a tolerance took the new one's crash for that stop.
  return madeAt >= since;
}
