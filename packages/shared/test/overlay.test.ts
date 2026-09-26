import { describe, it, expect } from 'vitest';
import {
  OverlayInputSchema, OverlayFrameSchema, contentFromLines, linesFromContent, DEFAULT_FRAME,
  type OverlayContent,
} from '../src/overlay.js';

/**
 * Overlays (D-150): panels that sit over other apps, made from chat or the
 * Overlays screen and kept to reopen. One schema for the gateway, the chat
 * tools, the UI and the host process that draws them.
 */
describe('what an overlay may hold', () => {
  it('takes a todo list, a note, a list or metric rows, and nothing else', () => {
    for (const content of [
      { kind: 'todo', items: [{ id: 'a', text: 'research tech', done: false }] },
      { kind: 'note', text: 'Standup at 10.' },
      { kind: 'list', items: ['one', 'two'] },
      { kind: 'metrics', rows: [{ label: 'CPU', value: '61 °C' }] },
    ]) {
      expect(OverlayInputSchema.safeParse({ title: 'x', content }).success, content.kind).toBe(true);
    }
    expect(OverlayInputSchema.safeParse({ title: 'x', content: { kind: 'html', html: '<b>' } }).success).toBe(false);
  });

  it('keeps a title short and a list bounded', () => {
    expect(OverlayInputSchema.safeParse({ title: '', content: { kind: 'note', text: 'a' } }).success).toBe(false);
    expect(OverlayInputSchema.safeParse({ title: 'x'.repeat(81), content: { kind: 'note', text: 'a' } }).success).toBe(false);
    const many = Array.from({ length: 51 }, (_, i) => `item ${i}`);
    expect(OverlayInputSchema.safeParse({ title: 'x', content: { kind: 'list', items: many } }).success).toBe(false);
  });

  it('keeps the frame on a sensible size and the transparency where the panel can still be seen', () => {
    expect(OverlayFrameSchema.safeParse({ ...DEFAULT_FRAME, opacity: 0.1 }).success).toBe(false);
    expect(OverlayFrameSchema.safeParse({ ...DEFAULT_FRAME, opacity: 1 }).success).toBe(true);
    expect(OverlayFrameSchema.safeParse({ ...DEFAULT_FRAME, width: 60 }).success).toBe(false);
    expect(OverlayFrameSchema.safeParse({ ...DEFAULT_FRAME, x: -20000 }).success).toBe(false);
  });
});

describe('content from lines, as typed in the app or said in chat', () => {
  it('makes one todo per line, ids stable for the same text', () => {
    const a = contentFromLines('todo', 'research tech\ntry to implement\n\n') as Extract<OverlayContent, { kind: 'todo' }>;
    expect(a.items.map((i) => i.text)).toEqual(['research tech', 'try to implement']);
    expect(a.items.every((i) => !i.done)).toBe(true);
    const b = contentFromLines('todo', 'research tech') as Extract<OverlayContent, { kind: 'todo' }>;
    expect(b.items[0]!.id).toBe(a.items[0]!.id);
  });

  it('reads a ticked line as done, so a list survives a round trip', () => {
    const c = contentFromLines('todo', '[x] shipped\n[ ] next');
    expect(linesFromContent(c)).toBe('[x] shipped\n[ ] next');
    expect((c as Extract<OverlayContent, { kind: 'todo' }>).items.map((i) => i.done)).toEqual([true, false]);
  });

  it('reads metric rows as label and value either side of the first colon', () => {
    const m = contentFromLines('metrics', 'CPU: 61 °C\nGPU temp: 55: peak\nno colon here') as Extract<OverlayContent, { kind: 'metrics' }>;
    expect(m.rows).toEqual([{ label: 'CPU', value: '61 °C' }, { label: 'GPU temp', value: '55: peak' }, { label: 'no colon here', value: '' }]);
  });

  it('keeps a note as it was typed', () => {
    expect(contentFromLines('note', '  Line one\nLine two  ')).toEqual({ kind: 'note', text: 'Line one\nLine two' });
  });
});
