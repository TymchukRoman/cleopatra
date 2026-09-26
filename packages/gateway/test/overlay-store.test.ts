import { describe, it, expect, beforeEach } from 'vitest';
import { DEFAULT_FRAME, contentFromLines } from '@cleo/shared';
import { Store } from '../src/store/store.js';

/** Overlays are kept (D-150): a closed one opens again where it was. */
let store: Store;
beforeEach(() => { store = Store.open(':memory:'); });

const todo = (text: string) => contentFromLines('todo', text);

describe('keeping overlays', () => {
  it('creates one open, on the default frame, at revision 1', () => {
    const o = store.overlays.create({ title: 'Today', content: todo('research tech\ntry to implement') });
    expect(o.open).toBe(true);
    expect(o.revision).toBe(1);
    expect(o.frame.width).toBe(DEFAULT_FRAME.width);
    expect(store.overlays.get(o.id)?.content).toEqual(o.content);
  });

  it('staggers a new one so it does not land exactly on the last', () => {
    const a = store.overlays.create({ title: 'A', content: todo('x') });
    const b = store.overlays.create({ title: 'B', content: todo('y') });
    expect(b.frame.x).not.toBe(a.frame.x);
  });

  it('bumps the revision when the content changes, and not when the host only moved it', () => {
    const o = store.overlays.create({ title: 'Today', content: todo('a') });
    const edited = store.overlays.update(o.id, { content: todo('a\nb') })!;
    expect(edited.revision).toBe(2);
    const moved = store.overlays.update(o.id, { frame: { ...o.frame, x: 400 } }, { fromHost: true })!;
    expect(moved.revision).toBe(2);
    expect(moved.frame.x).toBe(400);
  });

  it('ticks a to-do by its id, and says so when there is no such item', () => {
    const o = store.overlays.create({ title: 'Today', content: todo('a\nb') });
    const id = (o.content as { items: { id: string }[] }).items[1]!.id;
    const ticked = store.overlays.toggle(o.id, id)!;
    expect((ticked.content as { items: { done: boolean }[] }).items.map((i) => i.done)).toEqual([false, true]);
    expect(store.overlays.toggle(o.id, 'nope')).toBeNull();
  });

  it('finds one by title, ignoring case, for the chat tools', () => {
    const o = store.overlays.create({ title: 'PC temperature', content: contentFromLines('metrics', 'CPU: 50') });
    expect(store.overlays.find('pc TEMPERATURE')?.id).toBe(o.id);
    expect(store.overlays.find(o.id)?.id).toBe(o.id);
    expect(store.overlays.find('nothing')).toBeNull();
  });

  it('lists the open ones for the host, and removes one for good', () => {
    const a = store.overlays.create({ title: 'A', content: todo('x') });
    store.overlays.create({ title: 'B', content: todo('y'), open: false });
    expect(store.overlays.openOnes().map((o) => o.title)).toEqual(['A']);
    expect(store.overlays.remove(a.id)).toBe(true);
    expect(store.overlays.get(a.id)).toBeNull();
  });
});
