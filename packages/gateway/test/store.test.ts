import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { InvalidTransition } from '@cleo/shared';
import { Store } from '../src/store/store.js';

let store: Store;
beforeEach(() => { store = Store.open(':memory:'); });
afterEach(() => { store.close(); });

describe('Store migrations', () => {
  it('brings a fresh database to the current schema version', () => {
    expect(store.schemaVersion()).toBeGreaterThan(0);
  });

  it('is idempotent — reopening does not re-run migrations', () => {
    const v = store.schemaVersion();
    store.migrate();
    expect(store.schemaVersion()).toBe(v);
  });

  it('enables WAL and foreign keys', () => {
    expect(store.pragma('journal_mode')).toMatch(/wal|memory/i);
    expect(String(store.pragma('foreign_keys'))).toBe('1');
  });

  it('drops the tables of the removed features, and keeps the one still referenced', () => {
    /**
     * D-148 took twelve surfaces out. Their tables go with them, except
     * `projects`, which `conversations` and `todos` still reference — dropping
     * it would refuse every chat and every to-do, so it is emptied instead.
     */
    for (const table of ['records', 'drafts', 'facts', 'saved_queries', 'feed_items', 'repos']) {
      expect(() => store.rawExec(`SELECT 1 FROM ${table}`), table).toThrow(/no such table/);
    }
    expect(() => store.rawExec('SELECT 1 FROM projects')).not.toThrow();
    // And a to-do still inserts against the emptied table.
    expect(() => store.putTodo({
      id: 't1', title: 'still works', notes: '', priority: 'should', dueAt: null, doOn: null,
      estimateMinutes: null, status: 'open', createdAt: new Date().toISOString(), completedAt: null,
    })).not.toThrow();
  });
});

describe('Store tasks', () => {
  it('creates a task in queued state', () => {
    const t = store.createTask({ source: 'telegram', payload: { text: 'hi' } });
    expect(t.state).toBe('queued');
    expect(t.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(t.attempts).toBe(0);
  });

  it('round-trips the payload', () => {
    const t = store.createTask({ source: 'telegram', payload: { text: 'hi', n: 1 } });
    expect(store.getTask(t.id)?.payload).toEqual({ text: 'hi', n: 1 });
  });

  it('enforces the state machine at the persistence boundary', () => {
    const t = store.createTask({ source: 'cron', payload: {} });
    store.transition(t.id, 'routing');
    store.transition(t.id, 'running');
    expect(store.getTask(t.id)?.state).toBe('running');
    // queued -> running would skip routing; running -> queued is not a legal move.
    expect(() => store.transition(t.id, 'queued')).toThrow(InvalidTransition);
  });

  it('refuses to resurrect a terminal task', () => {
    const t = store.createTask({ source: 'cron', payload: {} });
    store.transition(t.id, 'routing');
    store.transition(t.id, 'running');
    store.transition(t.id, 'awaiting_approval');
    store.transition(t.id, 'expired');
    expect(() => store.transition(t.id, 'running')).toThrow(InvalidTransition);
  });

  it('dedupes by key so at-least-once delivery cannot double-process', () => {
    const a = store.createTask({ source: 'telegram', payload: {}, dedupeKey: 'msg-42' });
    const b = store.createTask({ source: 'telegram', payload: {}, dedupeKey: 'msg-42' });
    expect(b.id).toBe(a.id);
    expect(store.listTasks({}).length).toBe(1);
  });

  it('filters by state', () => {
    const a = store.createTask({ source: 'cron', payload: {} });
    store.createTask({ source: 'cron', payload: {} });
    store.transition(a.id, 'routing');
    expect(store.listTasks({ state: 'queued' })).toHaveLength(1);
    expect(store.listTasks({ state: 'routing' })).toHaveLength(1);
  });
});

describe('audit ledger', () => {
  it('accepts appends', () => {
    store.appendAudit({ taskId: null, action: 'service.start', detail: { pid: 1 } });
    expect(store.readAudit()).toHaveLength(1);
  });

  it('cannot be rewritten — the agent process must not edit its own history', () => {
    store.appendAudit({ taskId: null, action: 'tier3.approved', detail: {} });
    expect(() => store.rawExec("UPDATE audit_ledger SET action='nope'")).toThrow(/append-only/i);
    expect(() => store.rawExec('DELETE FROM audit_ledger')).toThrow(/append-only/i);
  });
});
