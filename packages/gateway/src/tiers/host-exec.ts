import { execFile } from 'node:child_process';
import { classifyCommand, type Tier } from './danger.js';
import type { Store } from '../store/store.js';

/**
 * Host command execution (D-02, D-03, D-26).
 *
 * The capability that makes Cleopatra an assistant on *your* machine rather than
 * one on a server — and the single most consequential thing in the codebase.
 *
 * Two properties it must have, and one it must not:
 *
 *   It runs **command lines only** (D-26). No GUI automation, no synthetic
 *   clicks. Not merely because that is simpler, but because a command line is the
 *   only form that can be logged verbatim and shown *exactly* in an approval card
 *   — "she will click near here" is not a payload a human can approve.
 *
 *   Every invocation lands in the **audit ledger** with its full command line,
 *   before it runs. A ledger written afterwards loses precisely the commands that
 *   crashed the process.
 *
 *   It must **never be reachable from a profile that has read untrusted content**.
 *   That is enforced upstream by the profile table, and asserted by the boundary
 *   suite; nothing in this file should be the only thing standing in the way.
 */

export interface HostExecRequest {
  command: string;
  /** Absolute path. Commands run here, never in the repo or the user's home. */
  cwd: string;
  taskId: string;
  timeoutMs?: number;
  /**
   * Set only by a redeemed tier-3 grant (tiers/approvals.ts), never by a caller
   * deciding for itself that a command is fine. The classifier still runs and the
   * ledger still records the tier — an approved dangerous command is dangerous,
   * and the record has to say so.
   */
  approvedBy?: string;
  /**
   * A launch line the gateway built, passed to cmd.exe as written (D-149).
   *
   * Node quotes each argument on Windows and escapes any quote inside it, so
   * `powershell -File "C:\a b\x.ps1"` reaches cmd.exe as `-File \"C:\a b\x.ps1\"`
   * and the path is refused. Set only by the workflow runner, whose line is
   * built by the workflow shell runner (workflows/runners.ts) from fixed text
   * and a path it chose, never typed by a model; `host_exec` keeps the old shape.
   */
  verbatim?: boolean;
  /** Stop, from the workflow run this belongs to: the child is killed and the answer is failed, Stopped (D-149). */
  signal?: AbortSignal;
}

export type HostExecOutcome =
  | { kind: 'ran'; tier: Tier; stdout: string; stderr: string; exitCode: number }
  | { kind: 'needs-approval'; tier: 3; reason: string }
  | { kind: 'failed'; reason: string };

const DEFAULT_TIMEOUT_MS = 60_000;
const MAX_OUTPUT = 200_000;

export class HostExec {
  constructor(private readonly store: Store) {}

  /**
   * Classifies first, then either runs or returns an approval requirement.
   * It never runs a tier-3 command; producing the request is the whole job.
   */
  async run(req: HostExecRequest): Promise<HostExecOutcome> {
    const classification = classifyCommand(req.command, req.cwd);

    // Logged before execution, with the verbatim command line, so a command that
    // takes the process down still leaves a record that it was attempted.
    this.store.appendAudit({
      taskId: req.taskId,
      action: 'host.exec.attempt',
      detail: { command: req.command, tier: classification.tier, cwd: req.cwd },
    });

    if (classification.tier === 3 && !req.approvedBy) {
      return { kind: 'needs-approval', tier: 3, reason: classification.reason };
    }
    if (req.approvedBy) {
      this.store.appendAudit({
        taskId: req.taskId,
        action: 'host.exec.approved',
        detail: { command: req.command, approval: req.approvedBy, tier: classification.tier },
      });
    }

    return new Promise<HostExecOutcome>((resolve) => {
      // shell:false. Phase S found that spawning through cmd.exe mangles quoted
      // arguments, and here it would also mean the classifier examined one string
      // while the shell executed a different one.
      const child = execFile(
        process.platform === 'win32' ? 'cmd.exe' : '/bin/sh',
        process.platform === 'win32' ? ['/d', '/s', '/c', req.command] : ['-c', req.command],
        {
          cwd: req.cwd,
          timeout: req.timeoutMs ?? DEFAULT_TIMEOUT_MS,
          maxBuffer: MAX_OUTPUT,
          windowsHide: true,
          ...(req.verbatim ? { windowsVerbatimArguments: true } : {}),
          ...(req.signal ? { signal: req.signal } : {}),
        },
        (error, stdout, stderr) => {
          // `code` is the exit status for a process that ran, and a string
          // such as ERR_CHILD_PROCESS_STDIO_MAXBUFFER when Node itself stopped
          // it; Number() of the second is NaN, which the ledger then recorded.
          const code = error && 'code' in error ? error.code : 0;
          const exitCode = typeof code === 'number' ? code : error ? 1 : 0;

          this.store.appendAudit({
            taskId: req.taskId,
            action: 'host.exec.result',
            detail: { command: req.command, exitCode, killed: error?.killed === true },
          });

          if (req.signal?.aborted) {
            resolve({ kind: 'failed', reason: 'Stopped.' });
            return;
          }
          if (code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') {
            resolve({ kind: 'failed', reason: `It printed more than ${MAX_OUTPUT / 1000} KB, so it was stopped. Narrow what it prints.` });
            return;
          }
          if (error && error.killed) {
            resolve({ kind: 'failed', reason: `Timed out after ${req.timeoutMs ?? DEFAULT_TIMEOUT_MS}ms.` });
            return;
          }

          resolve({
            kind: 'ran',
            tier: classification.tier,
            stdout: String(stdout).slice(0, MAX_OUTPUT),
            stderr: String(stderr).slice(0, MAX_OUTPUT),
            exitCode,
          });
        },
      );
      child.on('error', (err) => {
        resolve({ kind: 'failed', reason: err.message });
      });
    });
  }
}
