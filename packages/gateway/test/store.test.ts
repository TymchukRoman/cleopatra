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

  it('records every transition, so a task row explains itself', () => {
    const t = store.createTask({ source: 'cron', payload: {} });
    // Deferral happens from queued, before routing — the governor checks before
    // dequeue (D-09), so a task that has reached routing already passed the gate.
    store.transition(t.id, 'deferred_quota', { reason: 'below reserve floor' });
    store.transition(t.id, 'queued', { reason: 'window reset' });
    store.transition(t.id, 'routing', { reason: 'dequeued' });
    const history = store.taskHistory(t.id);
    expect(history.map((h) => h.toState)).toEqual(['deferred_quota', 'queued', 'routing']);
    expect(history[0]?.reason).toBe('below reserve floor');
    expect(history[0]?.fromState).toBe('queued');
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
