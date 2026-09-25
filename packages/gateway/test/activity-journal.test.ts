import { describe, it, expect } from 'vitest';
import { Store } from '../src/store/store.js';
import { ActivityBook } from '../src/activity/activity.js';

/**
 * The narration survives the run (D-50).
 *
 * `settle()` blanked `steps` so a finished card would read as one sentence,
 * which is right for the card and wrong for everything else: a scheduled job
 * that died at 04:12 left a single line of detail and no trace of what it had
 * actually been doing. The one moment you most want the story is the one moment
 * it had already been thrown away.
 *
 * So the card keeps its sentence and the journal keeps the story. They are
 * different objects with different jobs, and conflating them cost the record.
 */

const book = (): { store: Store; activities: ActivityBook } => {
  const store = Store.open(':memory:');
  return { store, activities: new ActivityBook(store) };
};

describe('a finished run can still say what it did', () => {
  it('keeps the narration after the card has been cleared', async () => {
    const { activities } = book();

    const started = activities.run({ kind: 'job', label: 'Nightly backup' }, async (report) => {
      report('Reading the state directory');
      report('Encrypting the archive');
      throw new Error('the remote refused the push');
    });
    await activities.settled(started.id);

    const card = activities.get(started.id);
    // The card is unchanged: one sentence, no competing narration.
    expect(card?.state).toBe('failed');
    expect(card?.steps).toEqual([]);
    expect(card?.detail).toBe('the remote refused the push');

    // The story is still there.
    expect(activities.journal(started.id).map((s) => s.text)).toEqual([
      'Reading the state directory',
      'Encrypting the archive',
    ]);
  });

  it('keeps every step, not only the last forty a card can hold', () => {
    const { activities } = book();
    const started = activities.start({ kind: 'chat', label: 'A long one' });
    for (let i = 0; i < 60; i++) activities.step(started.id, `step ${i}`);

    // The card still shows the tail, which is the part worth glancing at.
    expect(activities.get(started.id)?.steps).toHaveLength(40);
    expect(activities.get(started.id)?.steps[0]?.text).toBe('step 20');

    // The journal has the head as well, which is where a run goes wrong.
    const journal = activities.journal(started.id);
    expect(journal).toHaveLength(60);
    expect(journal[0]?.text).toBe('step 0');
  });

  it('has nothing to say about a run that never reported anything', () => {
    const { activities } = book();
    const started = activities.start({ kind: 'chat', label: 'Silent' });
    expect(activities.journal(started.id)).toEqual([]);
  });

  it('forgets journals older than the cutoff, and keeps the rest', () => {
    const { store, activities } = book();
    const old = activities.start({ kind: 'job', label: 'Last month' });
    const fresh = activities.start({ kind: 'job', label: 'This morning' });

    // Written through the ordinary writer, with the clock the caller chose.
    // A test-only ager would be a second way of writing the same row, and the
    // one under test would stop being the one exercised.
    store.appendJournal(old.id, {
      at: new Date(Date.now() - 40 * 86_400_000).toISOString(),
      text: 'something from a while ago',
    });
    activities.step(fresh.id, 'something recent');

    const cutoff = new Date(Date.now() - 30 * 86_400_000).toISOString();
    expect(store.pruneJournal(cutoff)).toBe(1);
    expect(activities.journal(old.id)).toEqual([]);
    expect(activities.journal(fresh.id)).toHaveLength(1);
  });
});
