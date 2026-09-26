import { describe, it, expect, vi } from 'vitest';
import { Store } from '../src/store/store.js';
import { ActivityBook } from '../src/activity/activity.js';

/**
 * The activity ledger (issues 7 and 8).
 *
 * Two complaints share one cause. "I cannot see what is happening" and "it stops
 * when I reload" are both what you get when work lives inside the request that
 * asked for it: the progress has nowhere to be written and the work has nothing
 * holding it up once the socket closes.
 *
 * So work is a row before it is a promise. The HTTP handler returns the row; the
 * promise runs on regardless of who is still watching.
 */

const book = (): { store: Store; activities: ActivityBook } => {
  const store = Store.open(':memory:');
  return { store, activities: new ActivityBook(store) };
};

describe('an activity outlives the request that started it', () => {
  it('returns immediately and finishes in the background', async () => {
    const { activities } = book();

    let release: (() => void) | null = null;
    const blocked = new Promise<void>((resolve) => { release = resolve; });

    const started = activities.run({ kind: 'tool.generate', label: 'Writing a tool' }, async (report) => {
      report('Thinking about it');
      await blocked;
      return { detail: 'Done.', ref: 'csv_strip_empty' };
    });

    // The caller has a record before the work is anywhere near finished — which
    // is the whole point: this is what the page reloads back into.
    expect(started.state).toBe('running');
    expect(activities.get(started.id)?.steps.map((s) => s.text)).toEqual(['Thinking about it']);

    release!();
    await activities.settled(started.id);

    const done = activities.get(started.id);
    expect(done?.state).toBe('done');
    expect(done?.ref).toBe('csv_strip_empty');
  });

  it('records a failure as a failure, with the reason', async () => {
    const { activities } = book();
    const started = activities.run({ kind: 'link.add', label: 'Filing a link' }, async () => {
      throw new Error('the page never answered');
    });

    await activities.settled(started.id);
    const failed = activities.get(started.id);
    expect(failed?.state).toBe('failed');
    expect(failed?.detail).toMatch(/never answered/);
  });

  it('survives a restart as a failure rather than a spinner', () => {
    // A crash mid-generation leaves a row saying `running` that never will be.
    // Claiming it is still going is a worse lie than admitting it died.
    const { store, activities } = book();
    activities.start({ kind: 'tool.generate', label: 'Writing a tool' });

    const swept = store.failStaleActivities('The gateway restarted before this finished.');
    expect(swept).toBe(1);
    expect(activities.list()[0]?.state).toBe('failed');
  });
});

describe('watchers see it happen', () => {
  it('tells subscribers about every change', async () => {
    const { activities } = book();
    const seen = vi.fn();
    activities.subscribe(seen);

    const a = activities.start({ kind: 'chat', label: 'Answering' });
    activities.step(a.id, 'Reading the page');
    activities.finish(a.id, { detail: 'Answered.' });

    // start, step, finish — a UI that only hears about the last one shows a
    // spinner that jumps straight to a result, which is what it does today.
    expect(seen).toHaveBeenCalledTimes(3);
    expect(seen.mock.calls.at(-1)?.[0].state).toBe('done');
  });

  it('unsubscribes cleanly, so a closed page stops being written to', () => {
    const { activities } = book();
    const seen = vi.fn();
    const stop = activities.subscribe(seen);
    stop();

    activities.start({ kind: 'chat', label: 'Answering' });
    expect(seen).not.toHaveBeenCalled();
  });
});

describe('the ledger stays bounded', () => {
  it('keeps a step list short enough to render', () => {
    // A run that reports two hundred steps is a run whose card cannot be read.
    // The tail is what matters; the head is history nobody scrolls back to.
    const { activities } = book();
    const a = activities.start({ kind: 'workflow', label: 'Working' });
    for (let i = 0; i < 200; i++) activities.step(a.id, `step ${i}`);

    const steps = activities.get(a.id)?.steps ?? [];
    expect(steps.length).toBeLessThanOrEqual(40);
    expect(steps.at(-1)?.text).toBe('step 199');
  });

  it('ignores a step for an activity that has already finished', () => {
    const { activities } = book();
    const a = activities.start({ kind: 'chat', label: 'Answering' });
    activities.finish(a.id, { detail: 'Answered.' });
    activities.step(a.id, 'still going?');

    expect(activities.get(a.id)?.state).toBe('done');
    expect(activities.get(a.id)?.steps).toHaveLength(0);
  });
});

describe('what an activity is about, from the start (owner report, round 3)', () => {
  // A chat turn named its conversation only when it finished, so a page
  // reloaded mid-turn could not tell the turn going on was this one's.
  it('carries a ref given when it starts, and keeps it through its steps', () => {
    const book = new ActivityBook(Store.open(':memory:'));
    const row = book.start({ kind: 'chat', label: 'hello', taskId: 't1', ref: 'conversation-1' });
    expect(row.ref).toBe('conversation-1');
    book.step(row.id, 'Thinking');
    expect(book.get(row.id)?.ref).toBe('conversation-1');
  });
});
