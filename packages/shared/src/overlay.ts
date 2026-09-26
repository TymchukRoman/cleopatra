import { z } from 'zod';

/**
 * Overlays (D-150): small panels that sit over other apps.
 *
 * Draggable, resizable, as transparent as the owner likes, with content that
 * can change while they sit there: a to-do list ticked off, a note, a list, or
 * metric rows a workflow keeps up to date. Made from chat ("create an overlay
 * with a todo list…") or the Overlays screen, and kept, so a closed one opens
 * again where it was.
 *
 * Content is typed, never markup. The host draws text with native controls,
 * so a line of an overlay can say anything and still cannot run anything.
 *
 * Pure on purpose: no Node imports, so the UI bundles it.
 */

export const OVERLAY_KINDS = ['todo', 'note', 'list', 'metrics'] as const;
export type OverlayKind = typeof OVERLAY_KINDS[number];

export const OVERLAY_KIND_LABEL: Record<OverlayKind, string> = {
  todo: 'To-do list', note: 'Note', list: 'List', metrics: 'Metrics',
};

const line = (max: number) => z.string().trim().min(1).max(max);

export const TodoItemSchema = z.object({
  id: z.string().min(1).max(40),
  text: line(200),
  done: z.boolean(),
});

export const OverlayContentSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('todo'), items: z.array(TodoItemSchema).max(50) }),
  z.object({ kind: z.literal('note'), text: z.string().max(4_000) }),
  z.object({ kind: z.literal('list'), items: z.array(line(200)).max(50) }),
  z.object({ kind: z.literal('metrics'), rows: z.array(z.object({ label: line(60), value: z.string().max(60) })).max(20) }),
]);
export type OverlayContent = z.infer<typeof OverlayContentSchema>;

/**
 * Where it sits, how big, how see-through.
 *
 * Coordinates may be negative (a monitor left of the main one). Opacity stops
 * at a fifth: below that a panel is a smudge nobody can find to move back.
 */
export const OverlayFrameSchema = z.object({
  x: z.number().int().min(-8_000).max(16_000),
  y: z.number().int().min(-8_000).max(16_000),
  width: z.number().int().min(120).max(2_400),
  height: z.number().int().min(60).max(1_600),
  opacity: z.number().min(0.2).max(1),
});
export type OverlayFrame = z.infer<typeof OverlayFrameSchema>;

export const DEFAULT_FRAME: OverlayFrame = { x: 80, y: 80, width: 300, height: 220, opacity: 0.92 };

export const OverlayInputSchema = z.object({
  title: line(80),
  content: OverlayContentSchema,
  frame: OverlayFrameSchema.optional(),
  open: z.boolean().optional(),
});
export type OverlayInput = z.infer<typeof OverlayInputSchema>;

export interface Overlay {
  id: string;
  title: string;
  content: OverlayContent;
  frame: OverlayFrame;
  /** Shown on the desktop now. A closed overlay is kept, to open again. */
  open: boolean;
  /** Bumped on every change, so the host redraws only what changed. */
  revision: number;
  createdAt: string;
  updatedAt: string;
}

/** FNV-1a, base 36: a short id that stays the same for the same words. */
function stableId(text: string): string {
  let h = 0x811c9dc5;
  for (const ch of text.toLowerCase()) {
    h ^= ch.codePointAt(0)!;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(36);
}

const BULLET = /^\s*(?:[-*•]\s+)?/;
const TICK = /^\[( |x|X)\]\s*/;

function lines(text: string): string[] {
  return text.split(/\r?\n/).map((l) => l.replace(BULLET, '').trim()).filter(Boolean);
}

/**
 * Content from what a person typed: one item per line.
 *
 * `[x] ` marks a finished to-do, and a to-do's id comes from its words, so
 * editing the list in a text box keeps the ticks on the lines that did not
 * change. A metric is `label: value`, split at the first colon.
 */
export function contentFromLines(kind: OverlayKind, text: string): OverlayContent {
  switch (kind) {
    case 'note':
      return { kind, text: text.trim() };
    case 'list':
      return { kind, items: lines(text) };
    case 'metrics':
      return {
        kind,
        rows: lines(text).map((l) => {
          const at = l.indexOf(':');
          return at < 0 ? { label: l, value: '' } : { label: l.slice(0, at).trim(), value: l.slice(at + 1).trim() };
        }),
      };
    case 'todo': {
      const seen = new Map<string, number>();
      return {
        kind,
        items: lines(text).map((l) => {
          const tick = TICK.exec(l);
          const words = tick ? l.slice(tick[0].length).trim() : l;
          const base = stableId(words);
          const n = (seen.get(base) ?? 0) + 1;
          seen.set(base, n);
          return { id: n === 1 ? base : `${base}-${n}`, text: words, done: tick ? tick[1] !== ' ' : false };
        }),
      };
    }
  }
}

/**
 * Adding to what an overlay shows, as a workflow step or a chat tool does:
 * to-dos keep their ticks and skip a repeat, list lines are added, a metric
 * row with the same label (ignoring case) takes the new value, and a note
 * gets another line. Content of a different kind replaces what was there.
 */
export function appendContent(current: OverlayContent, added: OverlayContent): OverlayContent {
  if (current.kind === 'todo' && added.kind === 'todo') {
    const have = new Set(current.items.map((i) => i.id));
    return { kind: 'todo', items: [...current.items, ...added.items.filter((i) => !have.has(i.id))] };
  }
  if (current.kind === 'list' && added.kind === 'list') return { kind: 'list', items: [...current.items, ...added.items] };
  if (current.kind === 'metrics' && added.kind === 'metrics') {
    const rows = current.rows.map((r) => ({ ...r }));
    for (const row of added.rows) {
      const at = rows.findIndex((r) => r.label.toLowerCase() === row.label.toLowerCase());
      if (at >= 0) rows[at] = { label: rows[at]!.label, value: row.value };
      else rows.push(row);
    }
    return { kind: 'metrics', rows };
  }
  if (current.kind === 'note' && added.kind === 'note') {
    return { kind: 'note', text: [current.text, added.text].filter(Boolean).join('\n') };
  }
  return added;
}

/** The inverse of `contentFromLines`, for the edit box. */
export function linesFromContent(content: OverlayContent): string {
  switch (content.kind) {
    case 'note': return content.text;
    case 'list': return content.items.join('\n');
    case 'metrics': return content.rows.map((r) => (r.value ? `${r.label}: ${r.value}` : r.label)).join('\n');
    case 'todo': return content.items.map((i) => `${i.done ? '[x]' : '[ ]'} ${i.text}`).join('\n');
  }
}
