import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Store } from '../store/store.js';
import { LINK_CATEGORIES } from './link-extract.js';
import { openInBrowser, parseBookmarks, parseUrlList, importLinks, type Launch } from './hub.js';

/**
 * The navigation hub's routes (round 2): open, count, correct, import.
 * Session routes, like every link route; registered from gateway.ts in one line.
 */
export interface LinkHubDeps { store: Store; launch?: Launch }

/** More than this in one press is a mistake, not a morning routine. */
export const OPEN_AT_ONCE = 30;

const OpenBody = z.object({ ids: z.array(z.string().min(1).max(64)).min(1) });
const CategoryBody = z.object({ category: z.enum(LINK_CATEGORIES) });
const ImportBody = z.object({
  /** A browser bookmark export, or any text with addresses in it. */
  text: z.string().min(1).max(20_000_000),
  tags: z.union([z.string().max(400), z.array(z.string().max(40)).max(20)]).optional(),
});

export function registerLinkHubRoutes(app: FastifyInstance, deps: LinkHubDeps): void {
  const { store } = deps;

  /**
   * Open all: a group, a tag, a selection. Each goes to the default browser
   * from here, because a page may open only one window per click.
   */
  app.post('/api/links/open', async (req, reply) => {
    const body = OpenBody.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'Say which links to open.' });
    if (body.data.ids.length > OPEN_AT_ONCE) {
      return reply.code(400).send({ error: `That is ${body.data.ids.length} links; open at most ${OPEN_AT_ONCE} at once.` });
    }
    const kept = new Map(store.listLinks().map((l) => [l.id, l]));
    let opened = 0; const missing: string[] = [];
    for (const id of body.data.ids) {
      const link = kept.get(id);
      if (!link || !openInBrowser(link.url, deps.launch)) { missing.push(id); continue; }
      store.recordLinkOpen(id);
      opened += 1;
    }
    return { opened, missing };
  });

  /** A link opened in the page itself, counted so the hub can sort by use. */
  app.post('/api/links/:id/opened', async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!store.recordLinkOpen(id)) return reply.code(404).send({ error: 'No link by that id.' });
    return { ok: true };
  });

  /** The category was the model's guess; the owner may correct it. */
  app.patch('/api/links/:id/category', async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = CategoryBody.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: `A category is one of: ${LINK_CATEGORIES.join(', ')}.` });
    if (!store.setLinkCategory(id, body.data.category)) return reply.code(404).send({ error: 'No link by that id.' });
    return { ok: true };
  });

  /**
   * A browser's bookmark file, or a pasted list of addresses. Kept unsorted
   * and unfetched; folders become tags, and `tags` go on every one.
   */
  app.post('/api/links/import', async (req, reply) => {
    const body = ImportBody.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'Paste a bookmark file or a list of addresses.' });
    const items = /<\s*dl\b/i.test(body.data.text) ? parseBookmarks(body.data.text) : parseUrlList(body.data.text);
    if (items.length === 0) return reply.code(400).send({ error: 'There were no web addresses in that.' });
    return importLinks(store, items, body.data.tags ?? []);
  });
}
