import { describe, it, expect } from 'vitest';
import { Store } from '../src/store/store.js';

/**
 * "Missed" on Settings counted only `notify.nowhere`, while the notifier
 * writes `<kind>.nowhere` for every kind: a watch alert or a digest that
 * reached nobody was never counted (gateway audit B6).
 */
describe('counting what reached nobody', () => {
  it('counts every kind that ends the same way, within the window', () => {
    const store = Store.open(':memory:');
    store.appendAudit({ taskId: null, action: 'notify.nowhere', detail: {} });
    store.appendAudit({ taskId: null, action: 'watch.nowhere', detail: {} });
    store.appendAudit({ taskId: null, action: 'digest.delivered', detail: {} });
    expect(store.countAuditEnding('.nowhere', 30)).toBe(2);
  });

  it('the ledger is indexed by time, so a thirty-day count is a range, not a scan', () => {
    const store = Store.open(':memory:');
    const plan = (store as unknown as { db: { prepare(s: string): { all(...a: unknown[]): { detail: string }[] } } }).db
      .prepare("EXPLAIN QUERY PLAN SELECT COUNT(*) FROM audit_ledger WHERE at >= ? AND action LIKE '%.nowhere'").all('2026-01-01');
    expect(plan.map((r) => r.detail).join(' ')).toContain('idx_audit_at');
  });
});
