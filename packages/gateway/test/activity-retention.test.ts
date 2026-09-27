import { describe, it, expect } from 'vitest';
import { Store } from '../src/store/store.js';

/**
 * The ledger is swept on the same clock as its narration (D-70).
 *
 * D-50 gave the journal a thirty-day window and D-64 gave automation answers
 * one; the `activities` rows they hang off never got either. The watch sweep
 * alone writes ninety-six a day, so the table every screen reads grew without
 * limit while its own children were forgotten — one table got the sweep and its
 * neighbour did not.
 */

const row = (store: Store, id: string, createdAt: string, state: 'done' | 'running') => {
  store.putActivity({
    id, kind: 'job', label: 'A sweep', state, detail: null, ref: null,
    steps: [], receipt: null, taskId: null,
    createdAt, updatedAt: createdAt,
  });
};

const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();

describe('forgetting old activity', () => {
  it('removes what is past the cutoff and keeps what is not', () => {
    const store = Store.open(':memory:');
    row(store, 'old', ago(40), 'done');
    row(store, 'recent', ago(2), 'done');

    expect(store.pruneActivities(ago(30))).toBe(1);
    const kept = store.listActivities(50).map((a) => a.id);
    expect(kept).toContain('recent');
    expect(kept).not.toContain('old');
  });

  it('never removes one that is still running', () => {
    /**
     * A long job is not a stale one. Deleting a row mid-flight would strand a
     * card the UI is still updating, which is worse than an old row.
     */
    const store = Store.open(':memory:');
    row(store, 'still-going', ago(40), 'running');

    expect(store.pruneActivities(ago(30))).toBe(0);
    expect(store.listActivities(50).map((a) => a.id)).toContain('still-going');
  });

  it('reports nothing to forget as nothing, rather than failing', () => {
    const store = Store.open(':memory:');
    expect(store.pruneActivities(ago(30))).toBe(0);
  });
});
