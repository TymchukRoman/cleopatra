import type Database from 'better-sqlite3';
import { createHash, randomUUID } from 'node:crypto';
import {
  DEFAULT_FRAME, OverlayContentSchema, OverlayFrameSchema,
  type Overlay, type OverlayContent, type OverlayFrame, type OverlayInput,
} from '@cleo/shared';

/**
 * Every query on the overlays table (D-150). The handle stays in the store
 * (Concerns §9); this class is how everything else reaches it.
 */

const now = (): string => new Date().toISOString();

/** How far each new panel steps from the last, so two never sit exactly on top of each other. */
const STAGGER = 28;

function parse<T>(raw: unknown, schema: { safeParse(v: unknown): { success: true; data: T } | { success: false } }, fallback: T): T {
  try {
    const parsed = schema.safeParse(JSON.parse(String(raw)));
    return parsed.success ? parsed.data : fallback;
  } catch {
    return fallback;
  }
}

function rowToOverlay(r: Record<string, unknown>): Overlay {
  return {
    id: String(r['id']),
    title: String(r['title']),
    // A row damaged by hand is shown as an empty note rather than breaking the list.
    content: parse<OverlayContent>(r['content'], OverlayContentSchema, { kind: 'note', text: '' }),
    frame: parse<OverlayFrame>(r['frame'], OverlayFrameSchema, DEFAULT_FRAME),
    open: Number(r['open']) === 1,
    revision: Number(r['revision']),
    createdAt: String(r['created_at']),
    updatedAt: String(r['updated_at']),
  };
}

export interface OverlayPatch {
  title?: string;
  content?: OverlayContent;
  frame?: OverlayFrame;
  open?: boolean;
}

export class OverlayStore {
  constructor(private readonly db: Database.Database) {}

  list(): Overlay[] {
    return (this.db.prepare('SELECT * FROM overlays ORDER BY updated_at DESC').all() as Record<string, unknown>[]).map(rowToOverlay);
  }

  /**
   * What is open, as a short stamp: the ids and revisions only, no JSON read
   * (performance audit, round 3). The host asks every 700 ms; the stamp says
   * whether anything it draws has changed. A move the host reported does not
   * bump a revision, so it is not news to the host.
   */
  openStamp(): string {
    const rows = this.db.prepare('SELECT id, revision FROM overlays WHERE open = 1 ORDER BY created_at').all() as { id: string; revision: number }[];
    return createHash('sha1').update(rows.map((r) => `${r.id}:${r.revision}`).join(',')).digest('hex').slice(0, 16);
  }

  openOnes(): Overlay[] {
    return (this.db.prepare('SELECT * FROM overlays WHERE open = 1 ORDER BY created_at').all() as Record<string, unknown>[]).map(rowToOverlay);
  }

  get(id: string): Overlay | null {
    const row = this.db.prepare('SELECT * FROM overlays WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    return row ? rowToOverlay(row) : null;
  }

  /** By id, or by title ignoring case (the most recently changed wins), for the chat tools. */
  find(idOrTitle: string): Overlay | null {
    const byId = this.get(idOrTitle);
    if (byId) return byId;
    const row = this.db.prepare('SELECT * FROM overlays WHERE lower(title) = lower(?) ORDER BY updated_at DESC LIMIT 1')
      .get(idOrTitle.trim()) as Record<string, unknown> | undefined;
    return row ? rowToOverlay(row) : null;
  }

  create(input: OverlayInput): Overlay {
    const id = randomUUID();
    const at = now();
    const count = (this.db.prepare('SELECT COUNT(*) AS n FROM overlays').get() as { n: number }).n;
    const step = (count % 8) * STAGGER;
    const frame = input.frame ?? { ...DEFAULT_FRAME, x: DEFAULT_FRAME.x + step, y: DEFAULT_FRAME.y + step };
    this.db.prepare(`
      INSERT INTO overlays (id, title, content, frame, open, revision, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 1, ?, ?)
    `).run(id, input.title, JSON.stringify(input.content), JSON.stringify(frame), input.open === false ? 0 : 1, at, at);
    return this.get(id)!;
  }

  /**
   * A change, bumping the revision the host redraws on.
   *
   * `fromHost` is a move or a resize the host itself reported: it already
   * shows that frame, and bumping would have it redraw the panel it is being
   * dragged by.
   */
  update(id: string, patch: OverlayPatch, opts: { fromHost?: boolean } = {}): Overlay | null {
    const current = this.get(id);
    if (!current) return null;
    const next = {
      title: patch.title ?? current.title,
      content: patch.content ?? current.content,
      frame: patch.frame ?? current.frame,
      open: patch.open ?? current.open,
    };
    this.db.prepare(`
      UPDATE overlays SET title = ?, content = ?, frame = ?, open = ?, revision = revision + ?, updated_at = ?
      WHERE id = ?
    `).run(next.title, JSON.stringify(next.content), JSON.stringify(next.frame), next.open ? 1 : 0, opts.fromHost ? 0 : 1, now(), id);
    return this.get(id);
  }

  /** Ticks or unticks one to-do. Null when the overlay or the item is not there. */
  toggle(id: string, itemId: string): Overlay | null {
    const current = this.get(id);
    if (!current || current.content.kind !== 'todo') return null;
    if (!current.content.items.some((i) => i.id === itemId)) return null;
    return this.update(id, {
      content: { kind: 'todo', items: current.content.items.map((i) => (i.id === itemId ? { ...i, done: !i.done } : i)) },
    });
  }

  remove(id: string): boolean {
    return this.db.prepare('DELETE FROM overlays WHERE id = ?').run(id).changes > 0;
  }
}
