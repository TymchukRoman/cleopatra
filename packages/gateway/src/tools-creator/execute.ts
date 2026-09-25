import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { SandboxUnavailable, type SandboxRuntime } from '../sandbox/runtime.js';
import { validateValues, type ToolSpec, type ToolValue } from './spec.js';

/**
 * Running a generated tool (D-43).
 *
 * The code was written by a model, so it is treated exactly like code from
 * anywhere else Cleopatra does not control: it runs in `cleo-exec` — no network,
 * non-root, read-only root filesystem, one scratch volume destroyed with the run.
 *
 * Inputs are written **into the container's own scratch volume** before it
 * starts, and the result comes back on **stdout**. The obvious alternative —
 * bind-mounting a directory of inputs — would trade away "no host directory is
 * reachable from inside at all", which is the property the whole sandbox tier
 * rests on.
 *
 * Inputs first went in on stdin, which needs a hijacked bidirectional attach —
 * and closing the write half of a hijacked socket closes the read half with it,
 * so the program's output vanished. It failed as an empty result rather than an
 * error, which is the worst way for a transport to fail.
 *
 * A file result comes back base64-encoded, because stdout is decoded as UTF-8 and
 * a binary payload would be silently mangled by that. It is worth stating rather
 * than discovering.
 */

export interface ToolRunInput {
  /**
   * Keyed by the input's declared name. Files carry their bytes.
   *
   * Absent is a legal value: an optional input the owner skipped simply is not
   * here, and `validateValues` decides whether that is allowed.
   */
  values: Record<string, ToolValue>;
  /** Stop, from a workflow run: the container is killed and the result says Stopped (D-149). */
  signal?: AbortSignal;
}

export interface ToolRunResult {
  ok: boolean;
  /** Where the result was written, for a file-producing tool. */
  outputPath?: string;
  /** The answer, for a text-producing tool. */
  text?: string;
  /** Owner-facing, when it did not work. */
  error?: string;
  /** Keyed by input name, so a form can put each message on its own field. */
  fields?: Record<string, string>;
  durationMs: number;
  runId: string;
}

const TIMEOUT_MS = 120_000;

/**
 * How a declared input reaches the program: as bytes in a file it can open.
 *
 * Text, number and select values are written as UTF-8 so a program can read
 * them the same way it reads a file — one contract instead of two.
 */
function encodeValue(value: Exclude<ToolValue, null | undefined>): Buffer {
  return Buffer.isBuffer(value) ? value : Buffer.from(String(value), 'utf8');
}

export class ToolExecutor {
  constructor(
    private readonly runtime: SandboxRuntime,
    /** Where results are kept, so they outlive the container. */
    private readonly resultsDir: string,
  ) {}

  /** Where a given run's result lives. Callers check it exists. */
  resultPathFor(toolName: string, runId: string): string {
    return join(this.resultsDir, toolName, runId, 'result');
  }

  async run(spec: ToolSpec, input: ToolRunInput): Promise<ToolRunResult> {
    const runId = randomUUID();
    const started = Date.now();

    /**
     * Validated once, against the same rules the run endpoint uses.
     *
     * The message names the fields. "Missing input" named none, which on a
     * four-field form left the owner with nothing to act on — the reported bug.
     */
    const problems = validateValues(spec, input.values);
    if (!problems.ok) {
      return {
        ok: false, runId, durationMs: 0,
        error: Object.values(problems.fields).join(' '),
        fields: problems.fields,
      };
    }

    const inputFiles: { name: string; content: Buffer }[] = [];
    for (const declared of spec.inputs) {
      const value = input.values[declared.name];
      // An optional input nobody filled in arrives EMPTY rather than absent, so
      // the brief's promise — every declared input is a file under
      // /scratch/inputs — holds for exactly the case a program is most likely to
      // get wrong. A missing file would make each generated tool reinvent the
      // check, and get it subtly wrong.
      inputFiles.push({
        name: `inputs/${declared.name}`,
        content: value === undefined || value === null ? Buffer.alloc(0) : encodeValue(value),
      });
    }

    // argv, not cmd: the image's entrypoint is `/bin/sh -c`, so a `cmd` array
    // would be read as shell strings and the program would never run. Passing
    // argv clears the entrypoint, which is also what makes interpolating a
    // generated program into an argument safe — there is no shell to confuse.
    const argv = spec.language === 'python'
      ? ['python3', '-c', RUNNER_PY, spec.code]
      : ['node', '-e', RUNNER_JS, '--', spec.code];

    try {
      const result = await this.runtime.run({
        image: 'cleo-exec',
        taskId: `tool-${spec.name}`,
        argv,
        inputFiles,
        timeoutMs: TIMEOUT_MS,
        ...(input.signal ? { signal: input.signal } : {}),
      });

      const durationMs = Date.now() - started;

      if (result.killedBecause === 'timeout') {
        return { ok: false, runId, durationMs, error: `It ran longer than ${TIMEOUT_MS / 1000}s and was stopped.` };
      }
      if (result.killedBecause === 'stopped') return { ok: false, runId, durationMs, error: 'Stopped.' };
      if (result.exitCode !== 0) {
        // stderr is where a program says what went wrong, and it is kept
        // separate from the payload precisely so this can be read.
        return {
          ok: false, runId, durationMs,
          error: result.stderr.trim().slice(0, 2000) || `It exited with code ${result.exitCode}.`,
        };
      }
      if (result.truncated) {
        return { ok: false, runId, durationMs, error: 'It produced more output than a result should be.' };
      }

      if (spec.produces === 'text') {
        return { ok: true, runId, durationMs, text: result.stdout.slice(0, 200_000) };
      }

      const dir = join(this.resultsDir, spec.name, runId);
      mkdirSync(dir, { recursive: true });
      const outputPath = join(dir, 'result');
      writeFileSync(outputPath, Buffer.from(result.stdout.trim(), 'base64'));

      return { ok: true, runId, durationMs, outputPath };
    } catch (err) {
      if (err instanceof SandboxUnavailable) {
        return {
          ok: false, runId, durationMs: Date.now() - started,
          error: 'Docker is not running, so there is nowhere safe to run this.',
        };
      }
      throw err;
    }
  }
}

/**
 * The shim each generated program runs inside.
 *
 * It exists so the brief can promise a stable contract — inputs as files under
 * `/scratch/inputs`, a result written to `/scratch/output/result` — while the
 * transport underneath stays a tar into the volume and base64 on stdout. Without
 * it every generated tool would reimplement the encoding and get it subtly wrong.
 */
const RUNNER_PY = `
import sys, os, base64
os.makedirs("/scratch/output", exist_ok=True)
code = sys.argv[1]
exec(compile(code, "<tool>", "exec"), {"__name__": "__main__"})
out = "/scratch/output/result"
if os.path.exists(out):
    sys.stdout.write(base64.b64encode(open(out, "rb").read()).decode("ascii"))
`.trim();

const RUNNER_JS = `
const fs = require('fs');
fs.mkdirSync('/scratch/output', { recursive: true });
const code = process.argv[process.argv.indexOf('--') + 1];
(0, eval)(code);
if (fs.existsSync('/scratch/output/result')) {
  process.stdout.write(fs.readFileSync('/scratch/output/result').toString('base64'));
}
`.trim();
