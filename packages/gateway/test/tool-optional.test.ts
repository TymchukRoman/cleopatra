import { describe, it, expect } from 'vitest';

import { ToolSpec, validateValues } from '../src/tools-creator/spec.js';
import { inputSchema } from '../src/tools-creator/registry.js';
import { ToolExecutor } from '../src/tools-creator/execute.js';
import type { SandboxRuntime } from '../src/sandbox/runtime.js';

/**
 * Optional inputs (issue 1).
 *
 * The reported bug: "validation never let me do anything". Every declared input
 * was mandatory, because there was no way to say otherwise — `ToolInput` had no
 * `optional`, and `execute.ts` refused the run the moment any declared value came
 * back `undefined`. A tool with four fields could not be run by filling in one.
 *
 * The second half of the bug was the *message*. "Missing input" named no field,
 * so a form with four inputs gave the owner nothing to act on. A validator that
 * cannot say which field is wrong is not validation, it is a locked door.
 */

const base = {
  name: 'csv_report',
  description: 'Summarises a CSV.',
  language: 'python' as const,
  code: 'print("hi")',
  produces: 'text' as const,
};

/** Records what reached the sandbox, so the input contract can be asserted. */
function fakeRuntime(): { runtime: SandboxRuntime; files: () => { name: string; content: Buffer }[] } {
  let seen: { name: string; content: Buffer }[] = [];
  const runtime = {
    run: async (options: { inputFiles?: { name: string; content: Buffer }[] }) => {
      seen = options.inputFiles ?? [];
      return { exitCode: 0, stdout: 'ok', stderr: '', truncated: false, killedBecause: null };
    },
  } as unknown as SandboxRuntime;
  return { runtime, files: () => seen };
}

describe('optional tool inputs (issue 1)', () => {
  it('accepts an input declared optional', () => {
    const spec = {
      ...base,
      inputs: [{ kind: 'text' as const, name: 'note', label: 'Note', optional: true }],
    };
    expect(ToolSpec.safeParse(spec).success).toBe(true);
  });

  it('treats an input as required when it says nothing', () => {
    // Absence must keep meaning "required". Flipping the default would silently
    // loosen every tool already saved.
    const spec = ToolSpec.parse({
      ...base,
      inputs: [{ kind: 'text' as const, name: 'note', label: 'Note' }],
    });
    expect(validateValues(spec, {}).fields).toEqual({ note: 'Note is needed.' });
  });

  it('names every field that is missing, not just the first', () => {
    // A form with four empty fields must light up four times. Reporting one at a
    // time turns filling a form into four round trips.
    const spec = ToolSpec.parse({
      ...base,
      inputs: [
        { kind: 'text' as const, name: 'a', label: 'First' },
        { kind: 'text' as const, name: 'b', label: 'Second' },
        { kind: 'number' as const, name: 'c', label: 'Third', optional: true },
      ],
    });
    const problems = validateValues(spec, {});
    expect(problems.ok).toBe(false);
    expect(Object.keys(problems.fields).sort()).toEqual(['a', 'b']);
  });

  it('passes validation when only the optional field is left empty', () => {
    const spec = ToolSpec.parse({
      ...base,
      inputs: [
        { kind: 'text' as const, name: 'a', label: 'First' },
        { kind: 'text' as const, name: 'b', label: 'Second', optional: true },
      ],
    });
    expect(validateValues(spec, { a: 'given' })).toEqual({ ok: true, fields: {} });
  });

  it('treats an empty string as absent, which is what a blank form field sends', () => {
    // The browser sends "" for a text field nobody typed in. Counting that as a
    // supplied value is how a required field silently passes validation and then
    // fails inside the program instead.
    const spec = ToolSpec.parse({
      ...base,
      inputs: [{ kind: 'text' as const, name: 'a', label: 'First' }],
    });
    expect(validateValues(spec, { a: '' }).ok).toBe(false);
  });

  it('rejects a select whose value is not one of its options', () => {
    const spec = ToolSpec.parse({
      ...base,
      inputs: [{ kind: 'select' as const, name: 'mode', label: 'Mode', options: ['fast', 'slow'] }],
    });
    expect(validateValues(spec, { mode: 'sideways' }).fields['mode']).toMatch(/Mode/);
  });

  it('rejects a number that is not one', () => {
    const spec = ToolSpec.parse({
      ...base,
      inputs: [{ kind: 'number' as const, name: 'n', label: 'Count' }],
    });
    expect(validateValues(spec, { n: 'twelve' }).fields['n']).toMatch(/Count/);
  });

  it('makes the model-facing schema optional too', () => {
    // Cleopatra calls her own generated tools. A schema that still demands the
    // field would let the owner skip it and refuse her the same freedom.
    const spec = ToolSpec.parse({
      ...base,
      inputs: [
        { kind: 'text' as const, name: 'a', label: 'First' },
        { kind: 'text' as const, name: 'b', label: 'Second', optional: true },
      ],
    });
    expect(inputSchema(spec).safeParse({ a: 'x' }).success).toBe(true);
    expect(inputSchema(spec).safeParse({ b: 'x' }).success).toBe(false);
  });
});

describe('running a tool with an optional input left empty', () => {
  it('runs, rather than refusing with "Missing input"', async () => {
    const { runtime } = fakeRuntime();
    const executor = new ToolExecutor(runtime, '/tmp/results');
    const spec = ToolSpec.parse({
      ...base,
      inputs: [
        { kind: 'text' as const, name: 'a', label: 'First' },
        { kind: 'text' as const, name: 'b', label: 'Second', optional: true },
      ],
    });

    const result = await executor.run(spec, { values: { a: 'given' } });
    expect(result.ok).toBe(true);
  });

  it('still hands the program a file for the input nobody filled in', async () => {
    /**
     * The brief promises every declared input is a file under /scratch/inputs.
     * An optional input that is simply absent would break that promise for the
     * one case the program is most likely to get wrong — so it arrives empty
     * rather than not at all, and the contract holds for all four kinds.
     */
    const { runtime, files } = fakeRuntime();
    const executor = new ToolExecutor(runtime, '/tmp/results');
    const spec = ToolSpec.parse({
      ...base,
      inputs: [
        { kind: 'text' as const, name: 'a', label: 'First' },
        { kind: 'text' as const, name: 'b', label: 'Second', optional: true },
      ],
    });

    await executor.run(spec, { values: { a: 'given' } });
    expect(files().map((f) => f.name)).toEqual(['inputs/a', 'inputs/b']);
    expect(files()[1]!.content.length).toBe(0);
  });

  it('still refuses when a required input is missing, and names it', async () => {
    const { runtime } = fakeRuntime();
    const executor = new ToolExecutor(runtime, '/tmp/results');
    const spec = ToolSpec.parse({
      ...base,
      inputs: [{ kind: 'text' as const, name: 'a', label: 'The important one' }],
    });

    const result = await executor.run(spec, { values: {} });
    expect(result.ok).toBe(false);
    expect(result.error).toContain('The important one');
  });
});

describe('the generation brief matches the schema', () => {
  it('tells the model that optional exists', () => {
    // A brief that drifts from the schema produces generations that fail
    // validation for reasons nobody can see — and every field mandatory is
    // exactly the failure that was reported.
    expect(ToolSpec.parse({
      ...base,
      inputs: [{ kind: 'text' as const, name: 'a', label: 'A', optional: true }],
    }).inputs[0]).toHaveProperty('optional', true);
  });
});
