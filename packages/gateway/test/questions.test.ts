import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/store/store.js';
import { QuestionBook, MAX_OPEN_QUESTIONS, NotAQuestion } from '../src/tiers/questions.js';

/**
 * A run that needs one fact should ask for it (ledger #128).
 *
 * There were two ways for a run to stop and wait, and neither fits the
 * commonest case:
 *
 *   an **approval** is permission — this exact payload, yes or no (D-11);
 *   a **shortlist** is preference — several things are allowed, pick one (D-72).
 *
 * Neither is "which of your two bank accounts did you mean". With no way to
 * ask, a run guesses, and a guess made halfway through unattended work is
 * discovered at the end or not at all.
 *
 * Same ceiling and the same reasoning as shortlists: it is reachable from the
 * profile that reads the open web, so a page that fully owns the container
 * could otherwise fill the owner's screen with questions.
 */

let dir: string;
let store: Store;
let book: QuestionBook;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'cleo-q-'));
  store = Store.open(join(dir, 'cleopatra.sqlite'));
  book = new QuestionBook(store);
});
afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('asking', () => {
  it('records the question and waits', () => {
    const q = book.ask({ question: 'Which account did you mean?' });
    expect(q.answer).toBeNull();
    expect(book.open().map((o) => o.id)).toEqual([q.id]);
  });

  it('survives a restart, or the answer has nowhere to go', () => {
    book.ask({ question: 'Which account?' });
    store.close();
    store = Store.open(join(dir, 'cleopatra.sqlite'));
    expect(new QuestionBook(store).open()).toHaveLength(1);
  });

  it('refuses an empty question', () => {
    expect(() => book.ask({ question: '   ' })).toThrow(NotAQuestion);
  });

  it('carries suggestions without turning them into the only answers', () => {
    /**
     * A question with options is still a question: the owner may type
     * something neither suggestion covers, which is the case a shortlist
     * cannot express and this one must.
     */
    const q = book.ask({ question: 'Which account?', suggestions: ['Current', 'Savings'] });
    expect(q.suggestions).toEqual(['Current', 'Savings']);
    const answered = book.answer(q.id, 'the joint one')!;
    expect(answered.answer).toBe('the joint one');
  });

  it('refuses to ask more than the ceiling allows', () => {
    for (let n = 0; n < MAX_OPEN_QUESTIONS; n += 1) book.ask({ question: `Q${n}` });
    expect(() => book.ask({ question: 'one too many' })).toThrow(NotAQuestion);
  });

  it('frees a slot once one is answered', () => {
    const first = book.ask({ question: 'Q0' });
    for (let n = 1; n < MAX_OPEN_QUESTIONS; n += 1) book.ask({ question: `Q${n}` });
    book.answer(first.id, 'yes');
    expect(() => book.ask({ question: 'now there is room' })).not.toThrow();
  });
});

describe('answering', () => {
  it('records the answer and closes it', () => {
    const q = book.ask({ question: 'Which account?' });
    const answered = book.answer(q.id, 'the current one')!;
    expect(answered.answer).toBe('the current one');
    expect(answered.answeredAt).not.toBeNull();
    expect(book.open()).toEqual([]);
  });

  it('takes a refusal as an answer, because it is one', () => {
    // "I would rather not say" has to end the wait, or the run is stuck for
    // ever on a question the owner has decided not to answer.
    const q = book.ask({ question: 'Which account?' });
    const answered = book.decline(q.id)!;
    expect(answered.declined).toBe(true);
    expect(book.open()).toEqual([]);
  });

  it('refuses a second answer', () => {
    const q = book.ask({ question: 'Which account?' });
    expect(book.answer(q.id, 'first')).not.toBeNull();
    expect(book.answer(q.id, 'second')).toBeNull();
  });

  it('refuses an empty answer rather than resuming with nothing', () => {
    const q = book.ask({ question: 'Which account?' });
    expect(book.answer(q.id, '   ')).toBeNull();
    expect(book.open()).toHaveLength(1);
  });

  it('keeps what was asked and answered in the record', () => {
    const q = book.ask({ question: 'Which account?' });
    book.answer(q.id, 'the current one');
    expect(book.recent().map((r) => r.question)).toContain('Which account?');
  });
});
