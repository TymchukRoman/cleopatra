import { describe, it, expect } from 'vitest';
import { Store } from '../src/store/store.js';

/**
 * Every automation run and dry run opens a session with a key of its own
 * (`automation:<name>:<time>`), which nothing ever uses again, and nothing
 * pruned them (gateway audit B2).
 */
describe('sessions age out', () => {
  it('drops sessions unused past the cutoff, but keeps the newest of each key', () => {
    const store = Store.open(':memory:');
    store.createSession('old-run', 'automation:digest:1', '2026-01-01T00:00:00.000Z');
    store.createSession('chat-old', 'chat:telegram', '2026-01-01T00:00:00.000Z');
    store.createSession('chat-new', 'chat:telegram', '2026-02-01T00:00:00.000Z');
    store.createSession('recent-run', 'automation:digest:2', '2026-09-20T00:00:00.000Z');
    expect(store.pruneSessions('2026-06-01T00:00:00.000Z')).toBe(2);
    expect(store.latestSession('automation:digest:1')).toBeNull();
    expect(store.latestSession('chat:telegram')?.['id']).toBe('chat-new');
    expect(store.latestSession('automation:digest:2')).not.toBeNull();
  });
});
