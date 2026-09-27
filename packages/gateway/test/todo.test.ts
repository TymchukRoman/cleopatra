import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/store/store.js';
import { TodoBook, PRIORITIES, type Priority } from '../src/jobs/todo.js';

/**
 * A list of open work (ledger #132).
 *
 * She had reminders, follow-ups and watches — three shapes of "check this
 * later" — and no shape at all for "this is a thing I have to do". A reminder
 * fires once and is gone whether or not the thing happened; a follow-up asks
 * whether something arrived. Neither survives being missed, neither carries a
 * priority, and neither can be ordered against the rest of the day.
 *
 * That absence is why nothing else in planning could be built: you cannot fill
 * free time, defend a block, or reschedule around a busy day without a list of
 * what is actually outstanding.
 *
 * `todos`, not `tasks`. The `tasks` table is agent runs and has been since the
 * first migration; two things called tasks in one product is how the wrong one
 * gets read.
 */

let dir: string;
let store: Store;
let book: TodoBook;
let clock: number;

const MINUTE = 60_000;
const NOW = Date.parse('2026-08-26T09:00:00Z');

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'cleo-todo-'));
  store = Store.open(join(dir, 'cleopatra.sqlite'));
  clock = NOW;
  book = new TodoBook(store, () => clock);
});
afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('keeping a list of open work', () => {
  it('adds one and gives it back', () => {
    const todo = book.add({ title: 'Renew the domain' });
    expect(todo.title).toBe('Renew the domain');
    expect(todo.status).toBe('open');
    expect(book.open().map((t) => t.id)).toEqual([todo.id]);
  });

  it('survives a restart, which is the whole difference from a reminder', () => {
    book.add({ title: 'Renew the domain' });
    store.close();
    store = Store.open(join(dir, 'cleopatra.sqlite'));
    expect(new TodoBook(store, () => clock).open()).toHaveLength(1);
  });

  it('refuses an empty title rather than keeping a blank row', () => {
    expect(() => book.add({ title: '   ' })).toThrow();
  });

  it('takes a priority, a due date and an estimate', () => {
    const todo = book.add({
      title: 'File the accounts', priority: 'must', dueAt: new Date(NOW + 3 * 86_400_000),
      estimateMinutes: 90,
    });
    expect(todo.priority).toBe('must');
    expect(todo.estimateMinutes).toBe(90);
    expect(todo.dueAt).not.toBeNull();
  });

  it('defaults to the middle priority rather than guessing urgency', () => {
    // Everything arriving as "must" is the same as nothing having a priority.
    expect(book.add({ title: 'Something' }).priority).toBe('should');
    expect(PRIORITIES).toEqual(['must', 'should', 'could']);
  });
});

describe('finishing and dropping', () => {
  it('completes one, and records when', () => {
    const todo = book.add({ title: 'Renew the domain' });
    clock = NOW + 30 * MINUTE;
    const done = book.complete(todo.id)!;
    expect(done.status).toBe('done');
    expect(done.completedAt?.getTime()).toBe(NOW + 30 * MINUTE);
    expect(book.open()).toHaveLength(0);
  });

  it('drops one without pretending it was done', () => {
    /**
     * The same distinction D-60 drew for follow-ups: "done" and "never mind"
     * both close a row and only one of them is an achievement. Conflating them
     * makes every count of what you finished a lie.
     */
    const todo = book.add({ title: 'Read that paper' });
    const dropped = book.drop(todo.id)!;
    expect(dropped.status).toBe('dropped');
    expect(book.done()).toHaveLength(0);
  });

  it('refuses to close the same one twice', () => {
    const todo = book.add({ title: 'Renew the domain' });
    expect(book.complete(todo.id)).not.toBeNull();
    expect(book.complete(todo.id)).toBeNull();
  });

  it('reopens one closed by mistake', () => {
    const todo = book.add({ title: 'Renew the domain' });
    book.complete(todo.id);
    expect(book.reopen(todo.id)?.status).toBe('open');
    expect(book.open()).toHaveLength(1);
  });
});

describe('what is overdue, and what is next', () => {
  const day = 86_400_000;

  it('reports what is past its due date', () => {
    book.add({ title: 'Late thing', dueAt: new Date(NOW - day) });
    book.add({ title: 'Future thing', dueAt: new Date(NOW + day) });
    book.add({ title: 'No date at all' });
    expect(book.overdue().map((t) => t.title)).toEqual(['Late thing']);
  });

  it('never counts a finished one as overdue', () => {
    const todo = book.add({ title: 'Late thing', dueAt: new Date(NOW - day) });
    book.complete(todo.id);
    expect(book.overdue()).toEqual([]);
  });

  it('orders by priority first, then by when it is due', () => {
    /**
     * Due date alone puts a trivial dated errand above important undated work,
     * which is how a list stops being read. Priority alone ignores the deadline
     * that is tomorrow.
     */
    book.add({ title: 'Could, due today', priority: 'could', dueAt: new Date(NOW) });
    book.add({ title: 'Must, undated', priority: 'must' });
    book.add({ title: 'Must, due today', priority: 'must', dueAt: new Date(NOW) });
    book.add({ title: 'Should, undated', priority: 'should' });

    expect(book.open().map((t) => t.title)).toEqual([
      'Must, due today', 'Must, undated', 'Should, undated', 'Could, due today',
    ]);
  });

  it('changes its mind about one already on the list', () => {
    const todo = book.add({ title: 'File the accounts', priority: 'could' });
    const changed = book.update(todo.id, { priority: 'must' as Priority, estimateMinutes: 45 })!;
    expect(changed.priority).toBe('must');
    expect(changed.estimateMinutes).toBe(45);
  });

  it('says nothing about a list that is empty rather than inventing a next thing', () => {
    expect(book.open()).toEqual([]);
    expect(book.overdue()).toEqual([]);
  });
});
