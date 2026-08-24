import { describe, it, expect, beforeEach } from 'vitest';

import { TrackerBook } from '../src/jobs/followups.js';
import { Store } from '../src/store/store.js';

/**
 * A reminder survives a restart (D-47, D-49).
 *
 * `TrackerBook` held everything in a `Map` and never touched the store. So every
 * reminder, follow-up and watch the owner set was gone the moment the service
 * bounced — and the dashboard went on listing them under "Waiting on" until it
 * did, which is worse than not offering the feature: the product was making a
 * promise it had no way to keep.
 *
 * This is exactly the bug D-47 was written about. Approvals lived in a Map, a
 * decision raised at 22:00 vanished on restart, and the fix was to make it a
 * row. The same reasoning was never applied here, and monitoring is *the*
 * primary surface under D-49 — "tell me when this changes" is the single thing
 * a personal workspace most has to be trusted with.
 *
 * The heartbeat is a weekly-restart machine's clock. A tracker that cannot cross
 * a restart is a tracker that only works when nothing happens.
 */

let store: Store;

beforeEach(() => {
  store = Store.open(':memory:');
});

/** What a fresh process does: open the same database, build a new book. */
const reopen = (now?: () => number): TrackerBook =>
  new TrackerBook(store, now);

describe('trackers are rows, not a Map', () => {
  it('keeps a reminder across a restart', () => {
    const before = reopen();
    const made = before.add({ kind: 'reminder', what: 'call the plumber', dueAt: new Date('2026-09-01T09:00:00Z') });

    const after = reopen();
    const found = after.open().find((t) => t.id === made.id);

    expect(found).toBeDefined();
    expect(found!.what).toBe('call the plumber');
    expect(found!.dueAt?.toISOString()).toBe('2026-09-01T09:00:00.000Z');
  });

  it('keeps a watch and the value it last saw', () => {
    // Losing `lastValue` is subtler than losing the watch: the tracker comes
    // back, sees the page for the "first" time, and stays silent about a change
    // that already happened.
    const before = reopen();
    const watch = before.add({ kind: 'watch', what: 'the pricing page' });
    before.observe(watch.id, 'v1');

    const after = reopen();
    expect(after.observe(watch.id, 'v2')).toEqual({ changed: true });
  });

  it('remembers that a follow-up was satisfied', () => {
    // A follow-up that fires anyway is worse than no follow-up, because it
    // teaches you to ignore them — and forgetting `satisfied` is how it fires.
    const before = reopen();
    const t = before.add({ kind: 'follow-up', what: 'Mark has not replied', dueAt: new Date(0) });
    before.satisfy(t.id);

    expect(reopen().due()).toEqual([]);
  });

  it('remembers that a reminder already fired', () => {
    // Otherwise every restart re-raises everything overdue, which on a machine
    // that restarts weekly is a pile of duplicate nudges.
    const clock = Date.parse('2026-09-02T00:00:00Z');
    const before = reopen(() => clock);
    const t = before.add({ kind: 'reminder', what: 'x', dueAt: new Date('2026-09-01T09:00:00Z') });

    expect(before.due()).toHaveLength(1);
    before.markFired(t.id);

    expect(reopen(() => clock).due()).toEqual([]);
  });

  it('drops one for good when it is dropped', () => {
    const before = reopen();
    const t = before.add({ kind: 'reminder', what: 'x', dueAt: new Date() });

    expect(before.remove(t.id)).toBe(true);
    expect(reopen().all().find((x) => x.id === t.id)).toBeUndefined();
  });

  it('reports an unknown id rather than pretending', () => {
    expect(reopen().remove('no-such-tracker')).toBe(false);
  });
});

describe('what it does has not changed', () => {
  const clock = Date.parse('2026-09-02T00:00:00Z');

  it('raises a reminder that is due', () => {
    const book = reopen(() => clock);
    book.add({ kind: 'reminder', what: 'call the plumber', dueAt: new Date(clock - 60_000) });
    expect(book.due().map((d) => d.reason)).toEqual(['call the plumber']);
  });

  it('does not raise one that is not due yet', () => {
    const book = reopen(() => clock);
    book.add({ kind: 'reminder', what: 'later', dueAt: new Date(clock + 60_000) });
    expect(book.due()).toEqual([]);
  });

  it('never raises a watch on a schedule', () => {
    // Watches fire from observe(), not from the clock. Silence is the normal case.
    const book = reopen(() => clock);
    book.add({ kind: 'watch', what: 'a page', dueAt: new Date(clock - 60_000) });
    expect(book.due()).toEqual([]);
  });

  it('treats a first observation as no change', () => {
    const book = reopen();
    const w = book.add({ kind: 'watch', what: 'a page' });
    expect(book.observe(w.id, 'first')).toEqual({ changed: false });
    expect(book.observe(w.id, 'first')).toEqual({ changed: false });
    expect(book.observe(w.id, 'second')).toEqual({ changed: true });
  });
});
