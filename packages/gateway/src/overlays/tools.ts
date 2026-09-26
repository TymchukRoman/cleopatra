import { z } from 'zod';
import {
  OVERLAY_KINDS, OverlayContentSchema, contentFromLines,
  type Overlay, type OverlayContent, type OverlayKind,
} from '@cleo/shared';
import type { ToolRegistry } from '../mcp/tools.js';
import type { OverlayStore } from '../store/overlays.js';

/**
 * Overlays from chat (D-150).
 *
 * "Create an overlay with a todo list containing research tech, try to
 * implement" is a `create_overlay` call, and the panel appears over the
 * owner's other windows. Host-work only, like the to-do list and links: a
 * page that could write here would put its own words on the owner's desktop,
 * above everything, all day.
 *
 * Every answer is typed fields and counts, never the content: the model wrote
 * the content, and it does not need it read back to know it was kept.
 */

export interface OverlayToolDeps {
  registry: ToolRegistry;
  overlays: OverlayStore;
  host: { sync(): void };
  audit: (action: string, detail: Record<string, unknown>) => void;
}

const Lines = z.array(z.string().max(200)).max(50);

function size(content: OverlayContent): number {
  switch (content.kind) {
    case 'todo': case 'list': return content.items.length;
    case 'metrics': return content.rows.length;
    case 'note': return content.text ? content.text.split('\n').length : 0;
  }
}

function summary(o: Overlay): { id: string; title: string; kind: OverlayKind; open: boolean; items: number } {
  return { id: o.id, title: o.title, kind: o.content.kind, open: o.open, items: size(o.content) };
}

function build(kind: OverlayKind, lines: string[] | undefined, text: string | undefined): OverlayContent {
  const raw = kind === 'note' ? (text ?? (lines ?? []).join('\n')) : (lines ?? []).join('\n') || (text ?? '');
  const parsed = OverlayContentSchema.safeParse(contentFromLines(kind, raw));
  if (!parsed.success) {
    throw new Error(`That does not fit an overlay: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}.`);
  }
  return parsed.data;
}

/** Appending: to-dos keep their ticks and skip a repeat, metric rows update by label. */
function append(current: OverlayContent, added: OverlayContent): OverlayContent {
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

export function registerOverlayTools(deps: OverlayToolDeps): void {
  const { registry, overlays } = deps;
  const find = (name: string): Overlay => {
    const o = overlays.find(name);
    if (!o) throw new Error(`There is no overlay called "${name}". list_overlays says which there are.`);
    return o;
  };

  registry.define({
    name: 'create_overlay',
    description:
      'Put a small panel over the owner\'s other windows, kept to open again from the Overlays screen. ' +
      'kind: todo (one item per line; "[x] " marks one done), list (one per line), metrics ("label: value" per line), ' +
      'or note (text). The owner drags, resizes and sets its transparency themselves. Only when they asked for an overlay.',
    tier: 1,
    input: z.object({
      title: z.string().trim().min(1).max(80),
      kind: z.enum(OVERLAY_KINDS),
      lines: Lines.optional(),
      text: z.string().max(4_000).optional(),
      open: z.boolean().optional(),
    }),
    run: async ({ title, kind, lines, text, open }, ctx) => {
      const overlay = overlays.create({ title, content: build(kind, lines, text), open: open ?? true });
      deps.audit('overlay.created', { id: overlay.id, title, kind, by: 'chat', taskId: ctx.taskId });
      deps.host.sync();
      return summary(overlay);
    },
  });

  registry.define({
    name: 'update_overlay',
    description:
      'Change what an overlay shows, by its title or id. With append, adds to it: to-dos and list lines are added, ' +
      'metric rows with the same label get the new value, a note gets another line. Without append, replaces the content.',
    tier: 1,
    input: z.object({
      overlay: z.string().min(1).max(80),
      title: z.string().trim().min(1).max(80).optional(),
      lines: Lines.optional(),
      text: z.string().max(4_000).optional(),
      append: z.boolean().optional(),
    }),
    run: async ({ overlay: name, title, lines, text, append: adding }) => {
      const current = find(name);
      const content = lines === undefined && text === undefined
        ? current.content
        : adding ? append(current.content, build(current.content.kind, lines, text)) : build(current.content.kind, lines, text);
      const checked = OverlayContentSchema.safeParse(content);
      if (!checked.success) throw new Error('That would make the overlay longer than it can hold (fifty lines).');
      const updated = overlays.update(current.id, { content: checked.data, ...(title ? { title } : {}) })!;
      deps.host.sync();
      return summary(updated);
    },
  });

  registry.define({
    name: 'list_overlays',
    description: 'The overlays kept: title, kind, whether each is on the desktop now, and how many lines it has.',
    tier: 1,
    input: z.object({}),
    run: async () => ({ overlays: overlays.list().map(summary) }),
  });

  registry.define({
    name: 'show_overlay',
    description: 'Put a kept overlay back on the desktop (open: true) or take it off (open: false), by title or id. Nothing is deleted.',
    tier: 1,
    input: z.object({ overlay: z.string().min(1).max(80), open: z.boolean() }),
    run: async ({ overlay: name, open }) => {
      const updated = overlays.update(find(name).id, { open })!;
      deps.host.sync();
      return { id: updated.id, title: updated.title, open: updated.open };
    },
  });
}
