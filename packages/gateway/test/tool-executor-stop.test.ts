import { describe, it, expect } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ToolExecutor } from '../src/tools-creator/execute.js';
import type { SandboxRuntime, RunInSandboxOptions } from '../src/sandbox/runtime.js';

/** Stop on a workflow run must reach a generated tool's container (final review, Important 2). */
describe('stopping a generated tool', () => {
  const spec = { name: 'csv_report', description: 'x', language: 'python' as const, code: 'print(1)', produces: 'text' as const, inputs: [] };

  it('passes the signal to the sandbox and reports a stopped container as Stopped', async () => {
    const seen: RunInSandboxOptions[] = [];
    const runtime = { run: async (o: RunInSandboxOptions) => { seen.push(o); return { exitCode: 137, stdout: '', stderr: '', killedBecause: 'stopped' }; } } as unknown as SandboxRuntime;
    const ac = new AbortController();
    const out = await new ToolExecutor(runtime, mkdtempSync(join(tmpdir(), 'tool-stop-'))).run(spec, { values: {}, signal: ac.signal });
    expect(seen[0]!.signal).toBe(ac.signal);
    expect(out).toMatchObject({ ok: false, error: 'Stopped.' });
  });
});
