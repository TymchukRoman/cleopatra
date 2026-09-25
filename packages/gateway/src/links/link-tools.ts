import { z } from 'zod';
import type { ToolRegistry } from '../mcp/tools.js';
import type { LinkBook } from './links.js';

/**
 * Keeping a link from chat (round 2): "bookmark this" in Telegram files it
 * the same way the Links screen does, fetched in the sandbox and classified.
 *
 * Host-work only, for the reason the to-do list is: a page that could write
 * to the owner's links would be putting its own address among the ones they
 * trust. And the answer is typed fields only, the category (one of a fixed
 * list) and the host (parsed from the address the owner gave): never the
 * title or service, which a page's text shaped and which would otherwise be
 * a sentence of a stranger's arriving in a profile that can run commands
 * (Concerns §2).
 */
export interface LinkToolDeps { registry: ToolRegistry; links: Pick<LinkBook, 'add'> }

export function registerLinkTools(deps: LinkToolDeps): void {
  deps.registry.define({
    name: 'keep_link',
    description:
      'Keep a web link the owner asked you to keep: it is filed on the Links screen, fetched and ' +
      'classified. Pass the owner\'s own words as tags when they gave any. Only when they asked.',
    tier: 1,
    input: z.object({
      url: z.string().min(1).max(2_000),
      tags: z.array(z.string().max(40)).max(10).optional(),
      label: z.string().max(120).optional(),
    }),
    run: async ({ url, tags, label }, ctx) => {
      const record = await deps.links.add({ url, tags: tags ?? [], ...(label ? { label } : {}), taskId: ctx.taskId });
      return { kept: true, id: record.id, category: record.category, host: new URL(record.url).host.replace(/^www\./, '') };
    },
  });
}
