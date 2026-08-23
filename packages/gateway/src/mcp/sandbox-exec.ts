import { z } from 'zod';
import { defineExtract, crossBoundary } from './extract.js';
import type { SandboxRuntime } from '../sandbox/runtime.js';

/**
 * Sandboxed code execution (Blueprint §5).
 *
 * Distinct from host execution, and the distinction is the whole point: this is
 * where code runs when the **data** is untrusted. Host exec is for the owner's
 * explicit instructions on the owner's machine; this is for crunching something
 * that arrived from outside.
 *
 * The container holds no credentials and its egress is default-deny
 * (`cleo-allowlist`, an internal Docker network with no route off the host), so
 * even a complete escape from the interpreter reaches nothing.
 */

/**
 * Output is bounded like any other extract. Code that produces a megabyte of
 * stdout is code whose output nobody was going to read anyway, and an unbounded
 * stdout field would be the exact prose channel `extract.ts` exists to forbid.
 */
export const ExecExtract = defineExtract(
  'sandbox-exec',
  z.object({
    exitCode: z.number().int(),
    stdout: z.string().max(2000),
    truncated: z.boolean(),
    durationMs: z.number().int().nonnegative(),
  }),
);

export interface SandboxExecInput {
  language: 'python' | 'node';
  code: string;
  taskId: string;
  timeoutMs?: number;
}

const MAX_STDOUT = 2000;

export class SandboxExec {
  constructor(private readonly runtime: SandboxRuntime) {}

  async run(input: SandboxExecInput): Promise<{
    exitCode: number; stdout: string; truncated: boolean; durationMs: number;
  }> {
    const started = Date.now();

    // The code is passed as an argument to the interpreter rather than
    // interpolated into a shell string — the container has no shell metacharacter
    // problem because there is no shell in the path.
    const cmd = input.language === 'python'
      ? ['python3', '-c', input.code]
      : ['node', '-e', input.code];

    const result = await this.runtime.run({
      image: 'cleo-exec',
      taskId: input.taskId,
      cmd,
      timeoutMs: input.timeoutMs ?? 30_000,
    });

    const full = result.stdout;
    const truncated = full.length > MAX_STDOUT;

    // Re-validated on the way out, exactly like a fetched page. The container is
    // contained, not trusted.
    return crossBoundary(ExecExtract, {
      exitCode: result.exitCode,
      stdout: full.slice(0, MAX_STDOUT),
      truncated,
      durationMs: Date.now() - started,
    });
  }
}
