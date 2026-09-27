import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/store/store.js';
import { OptionBook, NotAShortlist, MAX_OUTSTANDING } from '../src/tiers/options.js';

/**
 * A shortlist is written by a profile that reads the open web (ledger #106).
 *
 * `offer_options` is tier 1 and lives in `web-research`, which is right — it is
 * how a run that has been reading hostile pages *stops* short of deciding. But
 * it writes a row, and it was the only growing table in the product that joined
 * neither of the two controls its neighbours have: the weekly retention sweep
 * that prunes activities, the journal, automation runs and watch checks, and
 * any ceiling at all on how many can be outstanding at once.
 *
 * A page that fully owns the container could therefore call it in a loop and
 * bury the owner's Approvals screen under shortlists nobody asked for.
 *
 * The two halves are deliberately different:
 *
 *   - **Outstanding sets are capped, never pruned.** An undecided shortlist is
 *     a question waiting on the owner. Deleting it on a timer would delete the
 *     question, so the answer is to refuse the *next* offer instead.
 *   - **Decided sets age out**, on the same cutoff as every other record of
 *     something that already happened.
 */

let dir: string;
let store: Store;
let book: OptionBook;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'cleo-opt-ret-'));
  store = Store.open(join(dir, 'cleopatra.sqlite'));
  book = new OptionBook(store);
});
afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

const TWO = [
  { label: 'The first', url: null, facts: [] },
  { label: 'The second', url: null, facts: [] },
];

const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();

/** Writes a set directly, so its age and outcome can be chosen. */
function aged(id: string, createdAt: string, decidedAt: string | null): void {
  store.putOptionSet({
    id, question: 'Flights', options: TWO, chosen: decidedAt ? 0 : null,
    declined: false, claudeSessionId: null, taskId: null, createdAt, decidedAt,
  });
}

describe('forgetting old shortlists', () => {
  it('removes one that was answered long ago', () => {
    aged('old', ago(40), ago(39));
    expect(store.pruneOptionSets(ago(30))).toBe(1);
    expect(store.getOptionSet('old')).toBeNull();
  });

  it('keeps one answered recently', () => {
    aged('recent', ago(2), ago(1));
    expect(store.pruneOptionSets(ago(30))).toBe(0);
    expect(store.getOptionSet('recent')).not.toBeNull();
  });

  it('never removes one still waiting on the owner, however old', () => {
    /**
     * The important one. An unanswered shortlist is a question, and a timer
     * that deletes questions is worse than a table that grows: the owner would
     * watch work they asked for disappear without ever being told what it
     * found.
     */
    aged('unanswered', ago(400), null);
    expect(store.pruneOptionSets(ago(30))).toBe(0);
    expect(store.getOptionSet('unanswered')).not.toBeNull();
  });

  it('prunes on when it was answered, not when it was offered', () => {
    // Offered a year ago and answered yesterday is a fresh decision.
    aged('slow', ago(400), ago(1));
    expect(store.pruneOptionSets(ago(30))).toBe(0);
  });
});

describe('how many can be outstanding at once', () => {
  it('refuses to offer another once the cap is reached', () => {
    for (let n = 0; n < MAX_OUTSTANDING; n += 1) {
      book.offer({ question: `Round ${n}`, options: TWO });
    }
    expect(book.open()).toHaveLength(MAX_OUTSTANDING);
    expect(() => book.offer({ question: 'One too many', options: TWO }))
      .toThrow(NotAShortlist);
  });

  it('says why, in words a run can act on', () => {
    for (let n = 0; n < MAX_OUTSTANDING; n += 1) {
      book.offer({ question: `Round ${n}`, options: TWO });
    }
    expect(() => book.offer({ question: 'One too many', options: TWO }))
      .toThrow(/already waiting/i);
  });

  it('frees a slot when one is answered', () => {
    const first = book.offer({ question: 'First', options: TWO });
    for (let n = 1; n < MAX_OUTSTANDING; n += 1) {
      book.offer({ question: `Round ${n}`, options: TWO });
    }
    book.decide(first.id, 0);
    expect(() => book.offer({ question: 'Now there is room', options: TWO })).not.toThrow();
  });

  it('counts only what is outstanding, not the whole history', () => {
    // Answered sets stay in the record and must not hold the cap down.
    for (let n = 0; n < MAX_OUTSTANDING * 3; n += 1) {
      const set = book.offer({ question: `Round ${n}`, options: TWO });
      book.decide(set.id, 0);
    }
    expect(() => book.offer({ question: 'Still allowed', options: TWO })).not.toThrow();
  });
});
