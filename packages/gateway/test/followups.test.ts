import { describe, it, expect } from 'vitest';
import { TrackerBook } from '../src/jobs/followups.js';
import { SteerableRun } from '../src/jobs/steering.js';
import { Store } from '../src/store/store.js';

const T0 = new Date('2026-08-24T10:00:00+03:00').getTime();
const HOUR = 3_600_000;

/**
 * Trackers are rows now (D-47), so a book needs somewhere to put them. An
 * in-memory database keeps these tests as fast as they were while exercising the
 * path that actually runs — `trackers-persist.test.ts` covers surviving a
 * restart, which is the reason for the change.
 */
function book(): { book: TrackerBook; advance: (ms: number) => void } {
  let clock = T0;
  const store = Store.open(':memory:');
  return { book: new TrackerBook(store, () => clock), advance: (ms) => { clock += ms; } };
}

describe('TrackerBook', () => {
  it('raises a reminder once it is due', () => {
    const ctx = book();
    ctx.book.add({ kind: 'reminder', what: 'Call the dentist', dueAt: new Date(T0 + HOUR) });
    expect(ctx.book.due()).toHaveLength(0);
    ctx.advance(2 * HOUR);
    expect(ctx.book.due()).toHaveLength(1);
  });

  it('does not raise the same reminder twice', () => {
    const ctx = book();
    const t = ctx.book.add({ kind: 'reminder', what: 'x', dueAt: new Date(T0) });
    ctx.book.markFired(t.id);
    expect(ctx.book.due()).toHaveLength(0);
  });

  it('cancels a follow-up silently once its condition is met', () => {
    // A follow-up that fires anyway is worse than none — it teaches you to
    // ignore them.
    const ctx = book();
    const t = ctx.book.add({ kind: 'follow-up', what: 'Mark to reply', dueAt: new Date(T0 + HOUR) });
    ctx.book.satisfy(t.id);
    ctx.advance(2 * HOUR);
    expect(ctx.book.due()).toHaveLength(0);
  });

  it('phrases an unmet follow-up as the absence it is', () => {
    const ctx = book();
    ctx.book.add({ kind: 'follow-up', what: 'Mark to reply', dueAt: new Date(T0) });
    expect(ctx.book.due()[0]?.reason).toMatch(/no sign of this yet/i);
  });

  it('never raises a watch on a timer', () => {
    const ctx = book();
    ctx.book.add({ kind: 'watch', what: 'Price page', dueAt: new Date(T0) });
    ctx.advance(10 * HOUR);
    expect(ctx.book.due()).toHaveLength(0);
  });

  it('reports a watch change, but not the first observation', () => {
    const ctx = book();
    const t = ctx.book.add({ kind: 'watch', what: 'Price page' });
    expect(ctx.book.observe(t.id, '£10').changed).toBe(false);
    expect(ctx.book.observe(t.id, '£10').changed).toBe(false);
    expect(ctx.book.observe(t.id, '£12').changed).toBe(true);
  });

  it('lists what is still open', () => {
    const ctx = book();
    const a = ctx.book.add({ kind: 'reminder', what: 'a', dueAt: new Date(T0) });
    ctx.book.add({ kind: 'reminder', what: 'b', dueAt: new Date(T0) });
    ctx.book.markFired(a.id);
    expect(ctx.book.open()).toHaveLength(1);
  });
});

describe('SteerableRun (Blueprint §8)', () => {
  it('queues a note rather than interrupting', () => {
    const run = new SteerableRun('t1');
    run.steer('actually, focus on the second option');
    // Not delivered until a turn boundary asks for it.
    expect(run.progress().pendingNotes).toBe(1);
  });

  it('delivers each note exactly once', () => {
    const run = new SteerableRun('t1');
    run.steer('one');
    expect(run.collectNotes()).toEqual(['one']);
    expect(run.collectNotes()).toEqual([]);
  });

  it('answers what it is doing right now', () => {
    const run = new SteerableRun('t1');
    run.recordStep('fetching the page');
    run.recordStep('summarising');
    expect(run.progress().currentStep).toBe('summarising');
    expect(run.progress().steps).toHaveLength(2);
  });

  it('keeps partial output after a stop', () => {
    // Stopping with nothing to show for it is just a failure with extra steps.
    const run = new SteerableRun('t1');
    run.recordPartial('half a report');
    run.stop();
    expect(run.shouldStop()).toBe(true);
    expect(run.partialOutput()).toBe('half a report');
  });

  it('reports elapsed time from the first step', () => {
    let clock = T0;
    const run = new SteerableRun('t1', () => clock);
    run.recordStep('start');
    clock += 5000;
    expect(run.progress().elapsedMs).toBe(5000);
  });
});
