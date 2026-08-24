import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { z } from 'zod';
import { ToolSpec, type StoredTool } from './spec.js';
import type { ToolExecutor } from './execute.js';
import type { ToolRegistry } from '../mcp/tools.js';
import type { Store } from '../store/store.js';

/**
 * Generated tools, kept and made callable (D-43).
 *
 * The half `ideas.md` did not ask for: a created tool is not only something the
 * owner clicks, it is registered as an MCP tool so **Cleopatra can reach for it
 * herself**. That is what makes it a capability rather than a page — a model
 * wrote it once, and no model is involved when it runs.
 *
 * Which profiles get it is the security question, and the answer is narrow:
 * `code-work` only. A generated tool executes code, and `web-research` exists to
 * read attacker-authored pages. Putting code execution behind the profile whose
 * whole job is reading hostile input is the exact shape D-02 forbids, and the
 * profile table's own invariant would no longer mean anything.
 */

export const GENERATED_TOOL_PROFILE = 'code-work' as const;

export interface ToolRegistryDeps {
  store: Store;
  registry: ToolRegistry;
  executor: ToolExecutor;
}

/** Builds the Zod schema a generated tool's declared inputs imply. */
export function inputSchema(spec: ToolSpec): z.ZodType {
  const shape: Record<string, z.ZodType> = {};

  for (const input of spec.inputs) {
    let field: z.ZodType;
    switch (input.kind) {
      case 'number':
        field = z.number().describe(input.label);
        break;
      case 'select':
        field = z.enum(input.options as [string, ...string[]]).describe(input.label);
        break;
      case 'file':
        // A model calling this has no file picker. It passes contents, and the
        // bound is what stops a tool call from becoming a memory problem.
        field = z.string().max(2_000_000).describe(`${input.label} (contents)`);
        break;
      default:
        field = z.string().max(100_000).describe(input.label);
    }
    // Cleopatra calls her own generated tools. A schema that still demanded a
    // field the owner is allowed to skip would refuse her the same freedom, and
    // the two callers would disagree about what the tool needs.
    shape[input.name] = input.optional ? field.optional() : field;
  }
  return z.object(shape);
}

export class GeneratedTools {
  constructor(private readonly deps: ToolRegistryDeps) {}

  /** Loads what was saved and makes every tool callable again. */
  load(): number {
    const tools = this.deps.store.listGeneratedTools();
    for (const tool of tools) this.define(tool);
    return tools.length;
  }

  list(): StoredTool[] {
    return this.deps.store.listGeneratedTools();
  }

  get(name: string): StoredTool | null {
    return this.deps.store.listGeneratedTools().find((t) => t.name === name) ?? null;
  }

  /** Saves a validated spec and registers it. */
  save(spec: ToolSpec): StoredTool {
    const stored: StoredTool = { ...spec, id: randomUUID(), createdAt: new Date().toISOString() };
    this.deps.store.putGeneratedTool(stored);
    this.define(stored);
    return stored;
  }

  remove(name: string): boolean {
    // Revoked immediately so it stops being offered, then deleted so it does not
    // come back at the next boot.
    this.deps.registry.revoke(GENERATED_TOOL_PROFILE, name);
    return this.deps.store.deleteGeneratedTool(name);
  }

  /** Runs a saved tool directly — what the Tools view calls. */
  async run(
    name: string,
    values: Record<string, import('./spec.js').ToolValue>,
  ): Promise<import('./execute.js').ToolRunResult> {
    const spec = this.get(name);
    if (!spec) return { ok: false, runId: '', durationMs: 0, error: `No tool called "${name}".` };
    return this.deps.executor.run(spec, { values });
  }

  /** Where a run's result was written, or null when there is nothing there. */
  resultPath(name: string, runId: string): string | null {
    // Both parts are checked against what was stored rather than trusted: they
    // arrive from a URL, and joining a caller's string into a path is how a
    // download endpoint becomes a file-read primitive.
    if (!this.get(name)) return null;
    if (!/^[0-9a-f-]{36}$/i.test(runId)) return null;

    const file = this.deps.executor.resultPathFor(name, runId);
    return existsSync(file) ? file : null;
  }

  private define(spec: StoredTool): void {
    // Granted to code-work and nowhere else. `grant` refuses any profile with
    // host execution outright, so this cannot be widened by a later edit here.
    this.deps.registry.grant(GENERATED_TOOL_PROFILE, spec.name);
    this.deps.registry.define({
      name: spec.name,
      description: `${spec.description} (a tool you made; it runs sandboxed and uses no model)`,
      // Tier 1: it reads its inputs and returns a result. It cannot reach the
      // network, the host, or anything outside its own scratch volume.
      tier: 1,
      input: inputSchema(spec) as never,
      run: async (raw: Record<string, unknown>) => {
        const values: Record<string, import('./spec.js').ToolValue> = {};
        for (const declared of spec.inputs) {
          const value = raw[declared.name];
          // Skipped stays skipped, so the executor sees the same absence the
          // owner's empty form field produces and applies one rule to both.
          if (value === undefined || value === null) continue;
          values[declared.name] = declared.kind === 'file'
            ? Buffer.from(String(value), 'utf8')
            : (value as string | number);
        }

        const result = await this.deps.executor.run(spec, { values });
        if (!result.ok) return { ran: false, error: result.error };

        return spec.produces === 'text'
          ? { ran: true, text: result.text }
          : { ran: true, savedTo: result.outputPath, note: 'The result is a file, saved for the owner.' };
      },
    });
  }
}

/** Registered generated tools, for the profile table to include. */
export function generatedToolNames(store: Store): string[] {
  return store.listGeneratedTools().map((t) => t.name);
}
