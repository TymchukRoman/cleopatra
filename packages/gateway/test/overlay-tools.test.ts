import { describe, it, expect, beforeEach } from 'vitest';
import { Store } from '../src/store/store.js';
import { registerOverlayTools } from '../src/overlays/tools.js';
import { ToolRegistry, PROFILES } from '../src/mcp/tools.js';
import { RESERVED_TOOL_NAMES } from '../src/tools-creator/spec.js';
import { chooseProfile } from '../src/agent/agent.js';

/**
 * Overlays from chat (D-150): "create an overlay with a todo list containing
 * research tech, try to implement" becomes a panel on the desktop, kept to
 * open again. The tools answer with typed fields, never with the content.
 */
const NAMES = ['create_overlay', 'update_overlay', 'list_overlays', 'show_overlay'];
let store: Store;
let registry: ToolRegistry;
let synced: number;

beforeEach(() => {
  store = Store.open(':memory:');
  registry = new ToolRegistry();
  synced = 0;
  registerOverlayTools({ registry, overlays: store.overlays, host: { sync: () => { synced += 1; } }, audit: () => {} });
});

const call = (name: string, input: Record<string, unknown>) =>
  registry.invoke(name, input, { taskId: 't', profile: 'host-work' }) as Promise<Record<string, unknown>>;

describe('who has them', () => {
  it('host-work only, never a profile that reads pages; the names are reserved', () => {
    for (const name of NAMES) {
      expect(PROFILES['host-work'].tools, name).toContain(name);
      for (const [p, profile] of Object.entries(PROFILES)) if (profile.readsUntrusted) expect(profile.tools, `${p} ${name}`).not.toContain(name);
      expect(RESERVED_TOOL_NAMES as readonly string[], name).toContain(name);
    }
  });

  it('an overlay request goes to host-work, even with a link in the line', () => {
    expect(chooseProfile('create an overlay with a todo list', null)).toBe('host-work');
    expect(chooseProfile('put https://status.example.com in an overlay', null)).toBe('host-work');
  });
});

describe('making and changing one', () => {
  it('creates a to-do overlay from lines, shows it, and answers with typed fields only', async () => {
    const out = await call('create_overlay', { title: 'Today', kind: 'todo', lines: ['research tech', 'try to implement'] });
    expect(out).toEqual({ id: expect.any(String), title: 'Today', kind: 'todo', open: true, items: 2 });
    expect(JSON.stringify(out)).not.toContain('research tech');
    expect(synced).toBe(1);
    const kept = store.overlays.list()[0]!;
    expect(kept.content).toMatchObject({ kind: 'todo', items: [{ text: 'research tech', done: false }, { text: 'try to implement', done: false }] });
  });

  it('makes a note from text, and metric rows from label: value lines', async () => {
    await call('create_overlay', { title: 'Standup', kind: 'note', text: 'At ten.' });
    await call('create_overlay', { title: 'PC', kind: 'metrics', lines: ['CPU: 61 °C', 'GPU: 55 °C'] });
    const byTitle = Object.fromEntries(store.overlays.list().map((o) => [o.title, o.content]));
    expect(byTitle['Standup']).toEqual({ kind: 'note', text: 'At ten.' });
    expect(byTitle['PC']).toEqual({ kind: 'metrics', rows: [{ label: 'CPU', value: '61 °C' }, { label: 'GPU', value: '55 °C' }] });
  });

  it('appends to a list by title, keeping what was ticked', async () => {
    await call('create_overlay', { title: 'Today', kind: 'todo', lines: ['[x] research tech'] });
    const out = await call('update_overlay', { overlay: 'today', lines: ['write it up'], append: true });
    expect(out).toMatchObject({ title: 'Today', kind: 'todo', items: 2 });
    expect(store.overlays.list()[0]!.content).toMatchObject({ items: [{ text: 'research tech', done: true }, { text: 'write it up', done: false }] });
  });

  it('updates metric rows by label when appending, and replaces everything otherwise', async () => {
    await call('create_overlay', { title: 'PC', kind: 'metrics', lines: ['CPU: 61', 'GPU: 55'] });
    await call('update_overlay', { overlay: 'PC', lines: ['CPU: 64', 'Fan: 1200 rpm'], append: true });
    expect(store.overlays.list()[0]!.content).toEqual({ kind: 'metrics', rows: [{ label: 'CPU', value: '64' }, { label: 'GPU', value: '55' }, { label: 'Fan', value: '1200 rpm' }] });
    await call('update_overlay', { overlay: 'PC', lines: ['Only: this'] });
    expect(store.overlays.list()[0]!.content).toEqual({ kind: 'metrics', rows: [{ label: 'Only', value: 'this' }] });
  });

  it('says so, in a sentence, when there is no such overlay', async () => {
    await expect(call('update_overlay', { overlay: 'nothing', lines: ['x'] })).rejects.toThrow(/no overlay called "nothing"/i);
  });
});

describe('showing and listing', () => {
  it('hides and shows one again, and lists them without their content', async () => {
    const { id } = await call('create_overlay', { title: 'Today', kind: 'list', lines: ['a'] });
    expect(await call('show_overlay', { overlay: 'Today', open: false })).toEqual({ id, title: 'Today', open: false });
    expect(store.overlays.get(String(id))!.open).toBe(false);
    await call('show_overlay', { overlay: String(id), open: true });
    const listed = await call('list_overlays', {});
    expect(listed).toEqual({ overlays: [{ id, title: 'Today', kind: 'list', open: true, items: 1 }] });
  });
});
