import { describe, it, expect, beforeEach } from 'vitest';
import { Store } from '../src/store/store.js';
import { overlayRunner } from '../src/workflows/runners.js';

/**
 * The overlay step (D-150): lines rendered from earlier nodes, written to the
 * panel with its title, which is made the first time. How a workflow keeps a
 * panel on the desktop up to date.
 */
let store: Store;
let synced: number;
beforeEach(() => { store = Store.open(':memory:'); synced = 0; });

const run = (params: Record<string, unknown>, rendered: string) => overlayRunner({ store, overlayHost: { sync: () => { synced += 1; } } }).run({
  node: { id: 'show', kind: 'overlay', label: 'Show it', position: { x: 0, y: 0 }, params: { overlayKind: 'metrics', mode: 'replace', ...params } },
  workflow: { name: 'pc-temp' },
  render: () => rendered,
} as never);

describe('the overlay step', () => {
  it('makes the panel the first time, open, as its kind, and says what it wrote', async () => {
    const out = await run({ overlay: 'PC temperature', text: '…' }, 'CPU: 61 °C\nGPU: 55 °C');
    expect(out).toMatchObject({ kind: 'ran', ok: true, output: 'PC temperature: 2 rows' });
    const o = store.overlays.find('PC temperature')!;
    expect(o.open).toBe(true);
    expect(o.content).toEqual({ kind: 'metrics', rows: [{ label: 'CPU', value: '61 °C' }, { label: 'GPU', value: '55 °C' }] });
    expect(synced).toBe(1);
  });

  it('replaces what it shows on the next run, or adds to it', async () => {
    await run({ overlay: 'PC temperature', text: '…' }, 'CPU: 61\nGPU: 55');
    await run({ overlay: 'PC temperature', text: '…' }, 'CPU: 64');
    expect(store.overlays.find('PC temperature')!.content).toEqual({ kind: 'metrics', rows: [{ label: 'CPU', value: '64' }] });
    await run({ overlay: 'PC temperature', text: '…', mode: 'append' }, 'GPU: 57');
    expect(store.overlays.find('PC temperature')!.content).toEqual({ kind: 'metrics', rows: [{ label: 'CPU', value: '64' }, { label: 'GPU', value: '57' }] });
  });

  it('keeps a panel the owner closed closed, and says so (workflow test, 2026-09-26)', async () => {
    // The owner closed "PC health"; the next run wrote to it and answered
    // "PC health: 2 rows", which read as if it were on screen.
    const made = store.overlays.create({ title: 'PC health', content: { kind: 'metrics', rows: [] } });
    store.overlays.update(made.id, { open: false });
    const out = await run({ overlay: 'PC health', text: '…' }, 'CPU: 61\nGPU: 55');
    expect(out).toMatchObject({ kind: 'ran', ok: true, output: 'PC health: 2 rows (closed; open it on Overlays to see it)' });
    expect(store.overlays.find('PC health')!.open).toBe(false);
  });

  it('writes in the kind the panel already is', async () => {
    store.overlays.create({ title: 'Today', content: { kind: 'todo', items: [] } });
    await run({ overlay: 'Today', text: '…', overlayKind: 'metrics', mode: 'append' }, 'call the plumber');
    expect(store.overlays.find('Today')!.content).toMatchObject({ kind: 'todo', items: [{ text: 'call the plumber', done: false }] });
  });

  it('fails the step with a sentence when the lines do not fit a panel', async () => {
    const out = await run({ overlay: 'Big', text: '…', overlayKind: 'list' }, Array.from({ length: 60 }, (_, i) => `line ${i}`).join('\n'));
    expect(out).toMatchObject({ kind: 'ran', ok: false });
    expect((out as { error: string }).error).toMatch(/fifty/i);
  });
});
