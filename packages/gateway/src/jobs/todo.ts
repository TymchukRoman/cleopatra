import { randomUUID } from 'node:crypto';
import type { Store, TodoRow } from '../store/store.js';

/**
 * A list of open work (ledger #132).
 *
 * She had three shapes of "check this later" — reminders, follow-ups and
 * watches — and no shape for "this is a thing I have to do". A reminder fires
 * once and is gone whether or not the thing happened. A follow-up asks whether
 * something arrived. Neither survives being missed, neither carries a priority,
 * and neither can be weighed against the rest of the day.
 *
 * That absence is what blocked everything else in planning: free time cannot be
 * filled, a block cannot be defended, and nothing can be rescheduled around a
 * busy day without a list of what is actually outstanding.
 *
 * ## Named `todos`, deliberately
 *
 * `tasks` is agent runs and has been since the first migration. Two things
 * called tasks in one product is how the wrong one gets read — and this one is
 * the owner's, not hers.
 */

/**
 * Three levels, not five.
 *
 * A scale with more rungs than a person can hold is a scale where everything
 * drifts to the top. "Must" means today is wrong without it; "could" means it
 * would be nice. The middle is the default so that arriving on the list is not
 * itself a claim about urgency.
 */
export const PRIORITIES = ['must', 'should', 'could'] as const;
export type Priority = (typeof PRIORITIES)[number];

const RANK: Record<Priority, number> = { must: 0, should: 1, could: 2 };

export type TodoStatus = 'open' | 'done' | 'dropped';

export interface Todo {
  id: string;
  title: string;
  notes: string;
  priority: Priority;
  dueAt: Date | null;
  /** The day the owner meant to do it, `YYYY-MM-DD`. Not when it is due (D-124). */
  doOn: string | null;
  /** Minutes, for scheduling it into a gap. Null when nobody guessed. */
  estimateMinutes: number | null;
  status: TodoStatus;
  createdAt: Date;
  /** When it was finished or dropped. Null while it is still open. */
  completedAt: Date | null;
}

export class EmptyTodo extends Error {}

function fromRow(r: TodoRow): Todo {
  return {
    id: r.id,
    title: r.title,
    notes: r.notes,
    priority: (PRIORITIES as readonly string[]).includes(r.priority)
      ? r.priority as Priority : 'should',
    dueAt: r.dueAt ? new Date(r.dueAt) : null,
    doOn: r.doOn,
    estimateMinutes: r.estimateMinutes,
    status: (['open', 'done', 'dropped'] as string[]).includes(r.status)
      ? r.status as TodoStatus : 'open',
    createdAt: new Date(r.createdAt),
    completedAt: r.completedAt ? new Date(r.completedAt) : null,
  };
}

export class TodoBook {
  private readonly now: () => number;

  constructor(private readonly store: Store, now?: () => number) {
    this.now = now ?? Date.now;
  }

  add(input: {
    title: string; notes?: string; priority?: Priority; dueAt?: Date; doOn?: string;
    estimateMinutes?: number;
  }): Todo {
    const title = input.title.trim().slice(0, 200);
    // A blank row is worse than a missing one: it takes a line on the list and
    // says nothing, and nobody can tell later what it was meant to be.
    if (!title) throw new EmptyTodo('A thing to do needs a name.');

    const todo: Todo = {
      id: randomUUID(),
      title,
      notes: (input.notes ?? '').slice(0, 2000),
      priority: input.priority ?? 'should',
      dueAt: input.dueAt ?? null,
      doOn: input.doOn ?? null,
      estimateMinutes: input.estimateMinutes ?? null,
      status: 'open',
      createdAt: new Date(this.now()),
      completedAt: null,
    };
    this.save(todo);
    return todo;
  }

  get(id: string): Todo | null {
    const row = this.store.getTodo(id);
    return row ? fromRow(row) : null;
  }

  all(): Todo[] {
    return this.store.listTodos().map(fromRow);
  }

  /**
   * Everything still outstanding, in the order it should be done.
   *
   * Priority first, then the due date. Due date alone puts a trivial dated
   * errand above important undated work, which is how a list stops being read;
   * priority alone ignores the deadline that is tomorrow. Undated sorts after
   * dated within a priority, because a date is information and its absence is
   * not.
   */
  open(): Todo[] {
    return this.all()
      .filter((t) => t.status === 'open')
      .sort((a, b) => {
        const byRank = RANK[a.priority] - RANK[b.priority];
        if (byRank !== 0) return byRank;
        const at = a.dueAt?.getTime() ?? Number.POSITIVE_INFINITY;
        const bt = b.dueAt?.getTime() ?? Number.POSITIVE_INFINITY;
        if (at !== bt) return at - bt;
        return a.createdAt.getTime() - b.createdAt.getTime();
      });
  }

  /** Finished, newest first. Dropped ones are not achievements and stay out. */
  done(limit = 50): Todo[] {
    return this.all()
      .filter((t) => t.status === 'done')
      .sort((a, b) => (b.completedAt?.getTime() ?? 0) - (a.completedAt?.getTime() ?? 0))
      .slice(0, limit);
  }

  /** Open, dated, and past it. What the morning and the attention band raise. */
  overdue(at = this.now()): Todo[] {
    return this.open().filter((t) => t.dueAt !== null && t.dueAt.getTime() < at);
  }

  update(id: string, patch: {
    title?: string; notes?: string; priority?: Priority;
    dueAt?: Date | null; doOn?: string | null;
    estimateMinutes?: number | null;
  }): Todo | null {
    const todo = this.get(id);
    if (!todo) return null;

    if (patch.title !== undefined) {
      const title = patch.title.trim().slice(0, 200);
      if (!title) throw new EmptyTodo('A thing to do needs a name.');
      todo.title = title;
    }
    if (patch.notes !== undefined) todo.notes = patch.notes.slice(0, 2000);
    if (patch.priority !== undefined) todo.priority = patch.priority;
    if (patch.dueAt !== undefined) todo.dueAt = patch.dueAt;
    if (patch.doOn !== undefined) todo.doOn = patch.doOn;
    if (patch.estimateMinutes !== undefined) todo.estimateMinutes = patch.estimateMinutes;

    this.save(todo);
    return todo;
  }

  /**
   * Closes one as achieved.
   *
   * Refuses a second close: a row that could be completed twice would count
   * twice in every total, and the second close has no idea the first happened.
   */
  complete(id: string): Todo | null {
    return this.settle(id, 'done');
  }

  /**
   * Closes one as never mind.
   *
   * Kept apart from `complete` for the reason D-60 gave about follow-ups: both
   * close a row and only one is an achievement. Conflating them makes every
   * count of what you finished a lie.
   */
  drop(id: string): Todo | null {
    return this.settle(id, 'dropped');
  }

  reopen(id: string): Todo | null {
    const todo = this.get(id);
    if (!todo || todo.status === 'open') return null;
    todo.status = 'open';
    todo.completedAt = null;
    this.save(todo);
    return todo;
  }

  remove(id: string): boolean {
    return this.store.deleteTodo(id);
  }

  private settle(id: string, status: 'done' | 'dropped'): Todo | null {
    const todo = this.get(id);
    if (!todo || todo.status !== 'open') return null;
    todo.status = status;
    todo.completedAt = new Date(this.now());
    this.save(todo);
    return todo;
  }

  private save(todo: Todo): void {
    this.store.putTodo({
      id: todo.id,
      title: todo.title,
      notes: todo.notes,
      priority: todo.priority,
      dueAt: todo.dueAt?.toISOString() ?? null,
      doOn: todo.doOn,
      estimateMinutes: todo.estimateMinutes,
      status: todo.status,
      createdAt: todo.createdAt.toISOString(),
      completedAt: todo.completedAt?.toISOString() ?? null,
    });
  }
}
