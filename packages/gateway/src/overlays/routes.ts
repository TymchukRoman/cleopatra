import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { OverlayContentSchema, OverlayFrameSchema, OverlayInputSchema } from '@cleo/shared';
import type { Store } from '../store/store.js';
import type { OverlayHost } from './host.js';

/**
 * Overlays over HTTP (D-150).
 *
 * `/api/overlays` is the owner's, behind the session like every other screen.
 * `/api/overlay-host` is the host process's, behind the token it was handed at
 * spawn and nothing else: the global hooks let its requests through on the
 * token, and these handlers refuse anything that did not bring it, a session
 * included. The host reads what is open, reports where a panel was dragged,
 * ticks a to-do and closes a panel. It cannot create, edit or delete.
 */

export interface OverlayRouteDeps {
  store: Store;
  host: OverlayHost;
}

const PatchBody = z.object({
  title: z.string().trim().min(1).max(80).optional(),
  content: OverlayContentSchema.optional(),
  frame: OverlayFrameSchema.optional(),
  open: z.boolean().optional(),
}).strict();

const ToggleBody = z.object({ item: z.string().min(1).max(40) });

function problems(error: z.ZodError): { error: string; fields: Record<string, string> } {
  const fields: Record<string, string> = {};
  for (const issue of error.issues) fields[issue.path.join('.') || 'body'] = issue.message;
  return { error: 'That overlay does not fit: ' + Object.entries(fields).map(([k, v]) => `${k}: ${v}`).join('; '), fields };
}

export function registerOverlayRoutes(app: FastifyInstance, deps: OverlayRouteDeps): void {
  const overlays = deps.store.overlays;
  const audit = (action: string, detail: Record<string, unknown>): void => {
    deps.store.appendAudit({ taskId: null, action, detail });
  };

  app.get('/api/overlays', async () => ({ overlays: overlays.list(), available: deps.host.available }));

  app.post('/api/overlays', async (req, reply) => {
    const body = OverlayInputSchema.safeParse(req.body);
    if (!body.success) return reply.code(400).send(problems(body.error));
    const overlay = overlays.create(body.data);
    audit('overlay.created', { id: overlay.id, title: overlay.title, kind: overlay.content.kind, by: 'owner' });
    deps.host.sync();
    return { overlay };
  });

  app.patch('/api/overlays/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = PatchBody.safeParse(req.body);
    if (!body.success) return reply.code(400).send(problems(body.error));
    const overlay = overlays.update(id, body.data as Parameters<typeof overlays.update>[1]);
    if (!overlay) return reply.code(404).send({ error: 'There is no such overlay.' });
    deps.host.sync();
    return { overlay };
  });

  app.delete('/api/overlays/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const gone = overlays.get(id);
    if (!gone || !overlays.remove(id)) return reply.code(404).send({ error: 'There is no such overlay.' });
    audit('overlay.removed', { id, title: gone.title, by: 'owner' });
    return { ok: true };
  });

  // ── the host process's own routes ──────────────────────────────────────

  const hostOnly = (req: FastifyRequest, reply: FastifyReply): boolean => {
    if (deps.host.allows(req as never)) return true;
    void reply.code(401).send({ error: 'Only the overlay host reaches this.' });
    return false;
  };

  app.get('/api/overlay-host/state', async (req, reply) => {
    if (!hostOnly(req, reply)) return reply;
    // "Nothing changed" costs one small query (performance audit, round 3).
    const etag = `"${overlays.openStamp()}"`;
    reply.header('etag', etag);
    if (req.headers['if-none-match'] === etag) return reply.code(304).send();
    return { overlays: overlays.openOnes() };
  });

  app.patch('/api/overlay-host/overlays/:id/frame', async (req, reply) => {
    if (!hostOnly(req, reply)) return reply;
    const { id } = req.params as { id: string };
    const frame = OverlayFrameSchema.safeParse(req.body);
    if (!frame.success) return reply.code(400).send(problems(frame.error));
    const overlay = overlays.update(id, { frame: frame.data }, { fromHost: true });
    if (!overlay) return reply.code(404).send({ error: 'There is no such overlay.' });
    return { ok: true };
  });

  app.post('/api/overlay-host/overlays/:id/toggle', async (req, reply) => {
    if (!hostOnly(req, reply)) return reply;
    const { id } = req.params as { id: string };
    const body = ToggleBody.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'Say which item.' });
    const overlay = overlays.toggle(id, body.data.item);
    if (!overlay) return reply.code(404).send({ error: 'There is no such item.' });
    return { ok: true };
  });

  app.post('/api/overlay-host/overlays/:id/close', async (req, reply) => {
    if (!hostOnly(req, reply)) return reply;
    const { id } = req.params as { id: string };
    const overlay = overlays.update(id, { open: false });
    if (!overlay) return reply.code(404).send({ error: 'There is no such overlay.' });
    return { ok: true };
  });
}
