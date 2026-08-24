import { describe, it, expect, beforeEach } from 'vitest';
import { GeneratedTools, inputSchema, GENERATED_TOOL_PROFILE } from '../src/tools-creator/registry.js';
import { ToolRegistry, PROFILES } from '../src/mcp/tools.js';
import { Store } from '../src/store/store.js';
import type { ToolSpec } from '../src/tools-creator/spec.js';
import type { ToolExecutor } from '../src/tools-creator/execute.js';

const spec: ToolSpec = {
  name: 'csv_strip_empty',
  description: 'Removes rows whose name field is empty.',
  language: 'python',
  inputs: [{ kind: 'file', name: 'input', label: 'CSV file', accept: '.csv' }],
  code: 'pass',
  produces: 'file',
};

const fakeExecutor = {
  run: async () => ({ ok: true, runId: 'r', durationMs: 1, outputPath: 'C:\out' }),
} as unknown as ToolExecutor;

let store: Store;
let registry: ToolRegistry;
let tools: GeneratedTools;

beforeEach(() => {
  store = Store.open(':memory:');
  registry = new ToolRegistry();
  tools = new GeneratedTools({ store, registry, executor: fakeExecutor });
});

describe('a generated tool becomes something Cleopatra can call (D-43)', () => {
  it('offers it to code-work', () => {
    tools.save(spec);
    expect(registry.qualifiedNames('code-work')).toContain('mcp__cleo__csv_strip_empty');
  });

  it('never offers it to a profile that reads the web', () => {
    /**
     * A generated tool runs code. `web-research` exists to read pages written by
     * strangers. Putting code execution behind that profile is the exact shape
     * D-02 forbids, and it would make the profile table's invariant meaningless.
     */
    tools.save(spec);
    expect(registry.qualifiedNames('web-research')).not.toContain('mcp__cleo__csv_strip_empty');
  });

  it('refuses to grant one to a profile with host execution', () => {
    // Not left to the call site's discretion. host-work can already run
    // anything; granting it a sandboxed tool would only make "what can this
    // profile do" unanswerable from the table.
    expect(PROFILES['host-work'].hostExec).toBe(true);
    expect(() => registry.grant('host-work', 'anything')).toThrow(/host execution/i);
  });

  it('cannot be invoked from a profile it was not granted to', async () => {
    tools.save(spec);
    await expect(registry.invoke('csv_strip_empty', { input: 'x' }, { profile: 'web-research', taskId: 't' }))
      .rejects.toThrow(/not available/i);
  });

  it('can be invoked from code-work', async () => {
    tools.save(spec);
    const result = await registry.invoke(
      'csv_strip_empty', { input: 'a,b' }, { profile: GENERATED_TOOL_PROFILE, taskId: 't' },
    ) as { ran: boolean };
    expect(result.ran).toBe(true);
  });
});

describe('surviving a restart', () => {
  it('re-registers everything that was saved', () => {
    tools.save(spec);

    // A whole new process: same database, new registry.
    const fresh = new ToolRegistry();
    const count = new GeneratedTools({ store, registry: fresh, executor: fakeExecutor }).load();

    expect(count).toBe(1);
    expect(fresh.qualifiedNames('code-work')).toContain('mcp__cleo__csv_strip_empty');
  });

  it('stops offering one that was removed', () => {
    tools.save(spec);
    expect(tools.remove('csv_strip_empty')).toBe(true);
    expect(registry.qualifiedNames('code-work')).not.toContain('mcp__cleo__csv_strip_empty');
  });

  it('updates rather than duplicating when a name is reused', () => {
    tools.save(spec);
    tools.save({ ...spec, description: 'Now it does something else.' });

    expect(tools.list()).toHaveLength(1);
    expect(tools.list()[0]?.description).toContain('something else');
  });
});

describe('the schema a generated tool exposes', () => {
  it('turns declared inputs into a validating schema', () => {
    const schema = inputSchema({
      ...spec,
      inputs: [
        { kind: 'number', name: 'limit', label: 'Limit' },
        { kind: 'select', name: 'mode', label: 'Mode', options: ['fast', 'thorough'] },
      ],
    });

    expect(schema.safeParse({ limit: 5, mode: 'fast' }).success).toBe(true);
    expect(schema.safeParse({ limit: 'five', mode: 'fast' }).success).toBe(false);
    // A select is an enum, so a value outside the options is refused rather than
    // passed through to a program that will not understand it.
    expect(schema.safeParse({ limit: 5, mode: 'sideways' }).success).toBe(false);
  });

  it('bounds a file input, so a tool call cannot become a memory problem', () => {
    const schema = inputSchema(spec);
    expect(schema.safeParse({ input: 'x'.repeat(3_000_000) }).success).toBe(false);
  });
});
