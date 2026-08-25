import { z } from 'zod';
import { randomUUID } from 'node:crypto';

import { GenerationFailed, type ToolGenerator } from './generate.js';
import type { GeneratedTools } from './registry.js';
import type { ToolRegistry } from '../mcp/tools.js';
import type { RevertBook } from '../tiers/revert.js';

/**
 * Making a tool from the chat box (D-43, D-49).
 *
 * Creating a tool was a screen: go to Tools, describe it, wait. Saying "make me
 * something that totals a column of numbers" in conversation got a description
 * of how to do it by hand, because she had no way to actually do it — the whole
 * `tools-creator` package was reachable from the dashboard and from nowhere she
 * could reach herself.
 *
 * That is the same gap the calendar had: built, tested, and not wired to the
 * thing that would use it.
 *
 * ## Non-reentrant, deliberately
 *
 * `ToolGenerator.generate()` runs a turn, and that turn is `host-work`, which is
 * the profile this tool is offered to. Left alone, a generation could ask for a
 * generation — a loop that spends the week's quota and produces nothing. There
 * is one flag, and a nested call is refused with a sentence rather than an
 * exception, because a model handed an exception retries.
 *
 * ## Tier 2
 *
 * A created tool is code that will run later, which sounds like tier 3 — and the
 * code runs in `cleo-exec`: no network, non-root, read-only root filesystem, one
 * scratch volume destroyed with the run (D-43). Nothing it produces escapes that
 * box without the owner asking for it. The inverse is exact: delete the tool,
 * before it has ever been run.
 */

export interface ToolCreationDeps {
  registry: ToolRegistry;
  generator: ToolGenerator;
  tools: GeneratedTools;
  reverts: RevertBook;
  notifyOwner: (text: string) => Promise<void>;
}

export function registerToolCreationTools(deps: ToolCreationDeps): void {
  const { registry, generator, tools, reverts, notifyOwner } = deps;

  /** One generation at a time. See the header: a generation can request one. */
  let generating = false;

  registry.define({
    name: 'list_tools',
    description:
      'List the tools the owner has had made, with what each one does. Check here ' +
      'before creating something — a second tool that does the same job is worse ' +
      'than none, because now there are two and neither is obviously the right one.',
    tier: 1,
    input: z.object({}),
    run: async () => ({
      tools: tools.list().map((tool) => ({
        name: tool.name,
        description: tool.description,
        inputs: tool.inputs.map((i) => ({ name: i.name, label: i.label, optional: i.optional ?? false })),
        produces: tool.produces,
      })),
    }),
  });

  registry.define({
    name: 'create_tool',
    description:
      'Build a small tool the owner can run again later — a converter, a ' +
      'calculator, something that reshapes a file. Describe what it should do ' +
      'and it is written, saved, and appears under Tools. It runs sandboxed with ' +
      'no network and no model, so it is fast and costs nothing to use.',
    tier: 2,
    input: z.object({
      request: z.string().min(4).max(2000)
        .describe('What the tool should do, in the owner’s terms. Include the inputs it needs.'),
      why: z.string().min(1).max(400)
        .describe('Why this is worth keeping as a tool. The owner reads this.'),
    }),
    run: async ({ request, why }) => {
      if (generating) {
        return {
          created: false,
          reason: 'I am already building a tool. Finish that one before starting another.',
        };
      }

      generating = true;
      try {
        const spec = await generator.generate({
          request,
          existing: tools.list().map((t) => t.name),
          taskId: randomUUID(),
        });

        const stored = tools.save(spec);
        const handle = reverts.record<{ name: string }>({
          receipt: { name: stored.name },
          describes: `Delete the "${stored.name}" tool`,
          revert: async ({ name }) => { tools.remove(name); },
        });

        await notifyOwner(
          `🔧 New tool "${stored.name}" — ${stored.description}\n${why}`,
        );

        return {
          created: true,
          name: stored.name,
          description: stored.description,
          inputs: stored.inputs.map((i) => i.label),
          revertId: handle.id,
          // What to tell the owner. Naming the screen is the difference between
          // "I made it" and them being able to find it.
          note: `Saved. The owner can run it from the Tools page, and I can call it by name.`,
        };
      } catch (err) {
        if (err instanceof GenerationFailed) return { created: false, reason: err.message };
        return { created: false, reason: err instanceof Error ? err.message : String(err) };
      } finally {
        generating = false;
      }
    },
  });
}
