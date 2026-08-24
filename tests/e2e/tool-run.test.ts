import { describe, it, expect, beforeAll } from 'vitest';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { SandboxRuntime } from '../../packages/gateway/src/sandbox/runtime.js';
import { ToolExecutor } from '../../packages/gateway/src/tools-creator/execute.js';
import type { ToolSpec } from '../../packages/gateway/src/tools-creator/spec.js';

/**
 * A generated tool, actually running (D-43).
 *
 * The example is the one that prompted the feature — strip rows whose `name` field
 * is empty from a CSV — because a feature validated against a toy that is not the
 * described use case has not been validated.
 *
 * Live Docker. Skipped when it is not running rather than mocked: a mocked
 * container proves the mock, and the interesting claims here are all about the
 * real one — no network, non-root, output that survives it.
 */

let dockerUp = false;
let results: string;
let executor: ToolExecutor;

beforeAll(async () => {
  const runtime = new SandboxRuntime();
  dockerUp = await runtime.available();
  results = mkdtempSync(join(tmpdir(), 'cleo-tool-results-'));
  executor = new ToolExecutor(runtime, results);
}, 30_000);

const CSV_TOOL: ToolSpec = {
  name: 'csv_strip_empty',
  description: 'Removes rows whose name field is empty.',
  language: 'python',
  inputs: [{ kind: 'file', name: 'input', label: 'CSV file', accept: '.csv' }],
  produces: 'file',
  code: [
    'import csv, io',
    'raw = open("/scratch/inputs/input", "rb").read().decode("utf-8")',
    'rows = list(csv.DictReader(io.StringIO(raw)))',
    'kept = [r for r in rows if (r.get("name") or "").strip()]',
    'out = io.StringIO()',
    'w = csv.DictWriter(out, fieldnames=rows[0].keys())',
    'w.writeheader()',
    'w.writerows(kept)',
    'open("/scratch/output/result", "wb").write(out.getvalue().encode("utf-8"))',
  ].join('\n'),
};

const SAMPLE = [
  'id,name,email',
  '1,Ada,ada@example.com',
  '2,,nobody@example.com',
  '3,Grace,grace@example.com',
  '4,   ,blank@example.com',
].join('\n');

describe('a generated tool runs in the sandbox', () => {
  it('does the job it was asked for, on a real CSV', async () => {
    if (!dockerUp) return;

    const result = await executor.run(CSV_TOOL, { values: { input: Buffer.from(SAMPLE) } });
    expect(result.error ?? '').toBe('');
    expect(result.ok).toBe(true);

    const output = readFileSync(result.outputPath!, 'utf8');
    expect(output).toContain('Ada');
    expect(output).toContain('Grace');
    // Both the empty and the whitespace-only row are gone.
    expect(output).not.toContain('nobody@example.com');
    expect(output).not.toContain('blank@example.com');
  }, 180_000);

  it('keeps the result after the container is destroyed', async () => {
    if (!dockerUp) return;

    // The container and its scratch volume are gone by the time run() returns.
    // A result that lived only inside them would be a tool that does nothing.
    const result = await executor.run(CSV_TOOL, { values: { input: Buffer.from(SAMPLE) } });
    expect(readFileSync(result.outputPath!, 'utf8').length).toBeGreaterThan(0);
  }, 180_000);

  it('reports a program that fails, with its own message', async () => {
    if (!dockerUp) return;

    const broken: ToolSpec = {
      ...CSV_TOOL,
      code: 'import sys; sys.stderr.write("that is not a CSV\\n"); sys.exit(2)',
    };
    const result = await executor.run(broken, { values: { input: Buffer.from('nonsense') } });

    expect(result.ok).toBe(false);
    // stderr is kept separate from stdout precisely so this is readable.
    expect(result.error).toContain('that is not a CSV');
  }, 180_000);

  it('cannot reach the network, whatever the code tries', async () => {
    if (!dockerUp) return;

    const exfiltrate: ToolSpec = {
      ...CSV_TOOL,
      produces: 'text',
      code: [
        'import urllib.request',
        'try:',
        '    urllib.request.urlopen("http://example.com", timeout=8)',
        '    print("REACHED")',
        'except Exception:',
        '    print("BLOCKED")',
      ].join('\n'),
    };

    const result = await executor.run(exfiltrate, { values: { input: Buffer.from('x') } });
    // The compensating control for running model-authored code at all.
    expect(result.text).toContain('BLOCKED');
  }, 180_000);

  it('refuses to start without the inputs it declared, and names them', async () => {
    // Named, not "Missing input". A form with four fields and one unnamed
    // refusal leaves the owner guessing which box is wrong (issue 1).
    const result = await executor.run(CSV_TOOL, { values: {} });
    expect(result.ok).toBe(false);
    expect(result.error).toContain(CSV_TOOL.inputs[0]!.label);
    expect(result.fields).toEqual({ [CSV_TOOL.inputs[0]!.name]: expect.any(String) });
  });

  it('runs a text-producing tool without writing a file', async () => {
    if (!dockerUp) return;

    const counter: ToolSpec = {
      ...CSV_TOOL,
      name: 'count_lines',
      produces: 'text',
      code: 'print(len(open("/scratch/inputs/input").read().splitlines()))',
    };
    const result = await executor.run(counter, { values: { input: Buffer.from(SAMPLE) } });

    expect(result.ok).toBe(true);
    expect(result.text?.trim()).toBe('5');
    expect(result.outputPath).toBeUndefined();
  }, 180_000);
});
