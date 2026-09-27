import { describe, it, expect } from 'vitest';
import { Store } from '../src/store/store.js';
import { TrackerBook } from '../src/jobs/followups.js';

/**
 * Holding one, and ending one honestly (D-60).
 *
 * Two defects with one cause: a tracker had exactly two states, and both of the
 * owner's real intentions collapsed into the same one.
 *
 *   **Pause.** A watch could be deleted and not held. A site under maintenance
 *   for a week meant deleting the watch and remembering to recreate it, which
 *   is how a monitor quietly stops monitoring.
 *
 *   **Done versus never mind.** `DELETE /api/trackers/:id` called `satisfy()`,
 *   so the one × on the row recorded "the thing happened" whichever the owner
 *   meant. A follow-up exists precisely to tell those apart.
 */

const book = (): { store: Store; trackers: TrackerBook } => {
  const store = Store.open(':memory:');
  return { store, trackers: new TrackerBook(store) };
};

describe('a tracker can be held without being destroyed', () => {
  it('drops out of the open list while paused, and comes back', () => {
    const { trackers } = book();
    const watch = trackers.add({ kind: 'watch', what: 'https://example.com' });

    expect(trackers.open().map((t) => t.id)).toContain(watch.id);

    trackers.pause(watch.id, true);
    expect(trackers.open().map((t) => t.id)).not.toContain(watch.id);
    // Still there — held, not deleted. That is the whole point.
    expect(trackers.all().map((t) => t.id)).toContain(watch.id);

    trackers.pause(watch.id, false);
    expect(trackers.open().map((t) => t.id)).toContain(watch.id);
  });

  it('remembers it was paused, so a screen can say so', () => {
    const { trackers } = book();
    const watch = trackers.add({ kind: 'watch', what: 'https://example.com' });
    trackers.pause(watch.id, true);
    expect(trackers.all().find((t) => t.id === watch.id)?.paused).toBe(true);
  });

  it('keeps a paused watch on the screen, so it can be resumed', () => {
    // `watches()` must not be built on `open()`: the sweep needs paused ones
    // gone, and the screen needs them present. A paused watch that vanished
    // from the list is one nobody can ever bring back.
    const { trackers } = book();
    const watch = trackers.add({ kind: 'watch', what: 'https://example.com' });
    trackers.pause(watch.id, true);
    expect(trackers.watches().map((w) => w.id)).toContain(watch.id);
    expect(trackers.open().map((t) => t.id)).not.toContain(watch.id);
  });

  it('does not resurrect one that was already finished', () => {
    const { trackers } = book();
    const followUp = trackers.add({ kind: 'follow-up', what: 'Mark replies' });
    trackers.satisfy(followUp.id);
    trackers.pause(followUp.id, false);
    expect(trackers.open().map((t) => t.id)).not.toContain(followUp.id);
  });
});

describe('how a tracker ended is recorded, not guessed', () => {
  it('records that the thing happened', () => {
    const { trackers } = book();
    const followUp = trackers.add({ kind: 'follow-up', what: 'Mark replies' });
    trackers.satisfy(followUp.id);

    const row = trackers.all().find((t) => t.id === followUp.id);
    expect(row?.outcome).toBe('satisfied');
    expect(trackers.open().map((t) => t.id)).not.toContain(followUp.id);
  });

  it('records that the owner changed their mind, which is not the same thing', () => {
    const { trackers } = book();
    const followUp = trackers.add({ kind: 'follow-up', what: 'Mark replies' });
    trackers.cancel(followUp.id);

    const row = trackers.all().find((t) => t.id === followUp.id);
    expect(row?.outcome).toBe('cancelled');
    // Both stop it firing. Only the record tells them apart.
    expect(trackers.open().map((t) => t.id)).not.toContain(followUp.id);
  });

  it('leaves an untouched tracker with no outcome at all', () => {
    const { trackers } = book();
    const followUp = trackers.add({ kind: 'follow-up', what: 'Mark replies' });
    expect(trackers.all().find((t) => t.id === followUp.id)?.outcome).toBeNull();
  });
});

/**
 * Pausing must reach the thing that fires (D-64).
 *
 * D-60 added `paused` and filtered it in `open()`. `due()` — the method the
 * heartbeat actually calls to raise reminders — reads `all()` and never looked
 * at it. So a paused reminder went on nudging the owner from a row that had
 * disappeared off the screen: worse than either half alone.
 *
 * The same mistake was caught for watches at the time (`watches()` is built on
 * `all()` for exactly this reason) and its neighbour was not checked.
 */
describe('a paused tracker is paused everywhere', () => {
  it('does not come due while it is held', () => {
    const { trackers } = book();
    const past = new Date(Date.now() - 60_000);
    const reminder = trackers.add({ kind: 'reminder', what: 'Call the plumber', dueAt: past });

    expect(trackers.due().map((d) => d.tracker.id)).toContain(reminder.id);

    trackers.pause(reminder.id, true);
    expect(trackers.due().map((d) => d.tracker.id)).not.toContain(reminder.id);
  });

  it('comes due again the moment it is resumed', () => {
    const { trackers } = book();
    const past = new Date(Date.now() - 60_000);
    const reminder = trackers.add({ kind: 'reminder', what: 'Call the plumber', dueAt: past });

    trackers.pause(reminder.id, true);
    trackers.pause(reminder.id, false);
    // Held, not cancelled: the time it was waiting for has still passed.
    expect(trackers.due().map((d) => d.tracker.id)).toContain(reminder.id);
  });

  it('still lists a paused one, so it can be found and resumed', () => {
    // The other half of the bug: `open()` excludes it, so a screen built on
    // `open()` loses the only control that could bring it back.
    const { trackers } = book();
    const reminder = trackers.add({ kind: 'reminder', what: 'Call the plumber', dueAt: new Date() });
    trackers.pause(reminder.id, true);

    expect(trackers.outstanding().map((t) => t.id)).toContain(reminder.id);
    expect(trackers.open().map((t) => t.id)).not.toContain(reminder.id);
  });
});

/**
 * How a tracker ended, kept where it can be read (D-64).
 *
 * D-60 split `satisfied` from `cancelled` because telling them apart is the
 * whole reason a follow-up is not a reminder. It then stored the answer in a
 * column that never crossed the wire, on a row that leaves `open()` the moment
 * it settles — so the distinction was unobservable, permanently.
 */
describe('a settled tracker can still be looked at', () => {
  it('lists what was decided, newest first', () => {
    const { trackers } = book();
    const done = trackers.add({ kind: 'follow-up', what: 'Mark replies' });
    const dropped = trackers.add({ kind: 'follow-up', what: 'Chase the quote' });

    trackers.satisfy(done.id);
    trackers.cancel(dropped.id);

    const settled = trackers.settled();
    expect(settled.map((t) => t.id)).toEqual(expect.arrayContaining([done.id, dropped.id]));
    expect(settled.find((t) => t.id === done.id)?.outcome).toBe('satisfied');
    expect(settled.find((t) => t.id === dropped.id)?.outcome).toBe('cancelled');
  });

  it('leaves the live ones out of it', () => {
    const { trackers } = book();
    const live = trackers.add({ kind: 'reminder', what: 'Still waiting', dueAt: new Date() });
    expect(trackers.settled().map((t) => t.id)).not.toContain(live.id);
  });
});

describe('the settled list reads in the order it shows', () => {
  it('puts what ended most recently first, not what was made most recently', () => {
    /**
     * Driven by an injected clock, because the first version of this test
     * created both rows in the same millisecond and passed on the stable
     * sort's insertion order — green while asserting nothing.
     */
    const store = Store.open(':memory:');
    let clock = Date.parse('2026-08-01T09:00:00Z');
    const trackers = new TrackerBook(store, () => clock);

    const old = trackers.add({ kind: 'follow-up', what: 'Made weeks ago' });
    clock += 60_000;
    const recent = trackers.add({ kind: 'follow-up', what: 'Made a minute later' });

    // The one made *first* is settled *last*, so it must sort to the top.
    clock += 60_000;
    trackers.satisfy(recent.id);
    clock += 60_000;
    trackers.satisfy(old.id);

    expect(trackers.settled().map((t) => t.id)).toEqual([old.id, recent.id]);
  });

  it('records when it was settled, not only which way', () => {
    const { trackers } = book();
    const followUp = trackers.add({ kind: 'follow-up', what: 'Mark replies' });
    trackers.satisfy(followUp.id);
    expect(trackers.settled()[0]?.settledAt).toBeInstanceOf(Date);
  });
});
