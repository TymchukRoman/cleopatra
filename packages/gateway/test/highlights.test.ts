import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/store/store.js';
import { HighlightBook, INTERVALS } from '../src/library/highlights.js';

/**
 * Keeping the passage, and being shown it again (ledger #116, #117).
 *
 * She could keep a whole document and nothing smaller. The two sentences that
 * were the reason for keeping it had nowhere to go, so the Library filled with
 * things whose point was inside them and invisible from the list.
 *
 * The second half is the one that changes anything. Everything kept was
 * written once and read never — nothing brought a note back at the moment it
 * would be useful. A Leitner schedule is the cheapest mechanism that works: a
 * passage seen and still wanted moves to a longer interval, one that no longer
 * earns its place is retired.
 */

const DAY = 86_400_000;
const NOW = Date.parse('2026-08-26T09:00:00Z');

let dir: string;
let store: Store;
let book: HighlightBook;
let clock: number;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'cleo-hl-'));
  store = Store.open(join(dir, 'cleopatra.sqlite'));
  clock = NOW;
  book = new HighlightBook(store, () => clock);
});
afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('keeping a passage', () => {
  it('keeps it against the thing it came from', () => {
    const h = book.add({
      sourceKind: 'artifact', sourceRef: 'notes/pricing.md',
      text: 'Three tiers, and the middle one is the product.',
    });
    expect(h.text).toContain('Three tiers');
    expect(book.forSource('artifact', 'notes/pricing.md')).toHaveLength(1);
  });

  it('refuses an empty passage', () => {
    expect(() => book.add({ sourceKind: 'artifact', sourceRef: 'a', text: '  ' })).toThrow();
  });

  it('carries the owner\'s own note beside the quote', () => {
    // The quote is what was said; the note is why it mattered. Keeping only
    // the first loses the reason, which is the part that decays.
    const h = book.add({
      sourceKind: 'link', sourceRef: 'https://example.com/a',
      text: 'Latency is a feature.', note: 'Use this for the pricing argument.',
    });
    expect(h.note).toBe('Use this for the pricing argument.');
  });

  it('keeps several from one source, in the order they were made', () => {
    book.add({ sourceKind: 'artifact', sourceRef: 'a.md', text: 'first' });
    clock += 1000;
    book.add({ sourceKind: 'artifact', sourceRef: 'a.md', text: 'second' });
    expect(book.forSource('artifact', 'a.md').map((h) => h.text)).toEqual(['first', 'second']);
  });

  it('forgets one', () => {
    const h = book.add({ sourceKind: 'artifact', sourceRef: 'a.md', text: 'first' });
    expect(book.remove(h.id)).toBe(true);
    expect(book.all()).toHaveLength(0);
  });
});

describe('bringing it back', () => {
  const add = (text: string) =>
    book.add({ sourceKind: 'artifact', sourceRef: 'a.md', text });

  it('shows a new passage the day after it was kept, not the same day', () => {
    /**
     * Resurfacing something an hour after keeping it is noise: it is still in
     * mind, which is why it was kept. The first interval is a day.
     */
    add('a passage');
    expect(book.due()).toEqual([]);
    clock = NOW + INTERVALS[0]! * DAY;
    expect(book.due()).toHaveLength(1);
  });

  it('waits longer each time it is kept', () => {
    const h = add('a passage');
    clock = NOW + INTERVALS[0]! * DAY;

    book.keep(h.id);
    // Box 1 now: the next showing is INTERVALS[1] days away, not one.
    expect(book.due()).toEqual([]);
    clock += (INTERVALS[1]! - 1) * DAY;
    expect(book.due()).toEqual([]);
    clock += 1 * DAY;
    expect(book.due()).toHaveLength(1);
  });

  it('retires one the owner is done with, without deleting what they wrote', () => {
    const h = add('a passage');
    clock = NOW + INTERVALS[0]! * DAY;
    book.retire(h.id);

    expect(book.due()).toEqual([]);
    // Still in the record — retiring is "stop showing me", not "forget it".
    expect(book.all()).toHaveLength(1);
    expect(book.get(h.id)?.retired).toBe(true);
  });

  it('stops on its own once the last interval is passed', () => {
    const h = add('a passage');
    for (let box = 0; box < INTERVALS.length; box += 1) {
      clock += INTERVALS[box]! * DAY;
      book.keep(h.id);
    }
    clock += 365 * DAY;
    // Something kept through every interval is known. Continuing to show it
    // for ever is what makes a review queue something people abandon.
    expect(book.due()).toEqual([]);
  });

  it('shows the oldest waiting first, and never more than asked for', () => {
    add('one');
    clock += 1000;
    add('two');
    clock += 1000;
    add('three');
    clock = NOW + INTERVALS[0]! * DAY + DAY;

    expect(book.due(2).map((h) => h.text)).toEqual(['one', 'two']);
  });

  it('counts what is waiting without listing it', () => {
    add('one');
    add('two');
    clock = NOW + INTERVALS[0]! * DAY;
    expect(book.dueCount()).toBe(2);
  });

  it('says nothing is waiting on an empty shelf', () => {
    expect(book.due()).toEqual([]);
    expect(book.dueCount()).toBe(0);
  });
});
