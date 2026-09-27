/**
 * The end of the day, and the shape of the week (D-121 to D-124).
 *
 * Everything proactive in Cleo is one day wide and points forwards: the digest
 * at breakfast, the planner, the overdue sweep. There is no **evening** — no
 * moment where a plan gets corrected — and `checkins` records how the day
 * *felt*, never what became of it.
 *
 * ## It reports; it does not grade
 *
 * A shutdown review that tells somebody they managed two of nine is one they
 * stop opening, and the correcting moment goes with it. So: what moved, what did
 * not, what tomorrow holds. No score, no percentage, no "only".
 *
 * ## Due is not do
 *
 * `todos.due_at` was one date doing two jobs. A tax return due on the 31st that
 * you intend to sit down with on the 12th is two different facts, and collapsing
 * them is why every to-do list eventually shows a wall of things "due today"
 * that are not.
 */

export interface Task {
  id: string;
  title: string;
  status: string;
  dueAt: string | null;
  /** The day the owner meant to do it. Separate from when it is due (D-124). */
  doOn: string | null;
  estimateMinutes: number | null;
  createdAt: string;
  completedAt: string | null;
}

const day = (at: string | null): string | null => (at ? at.slice(0, 10) : null);

const shift = (from: string, days: number): string => {
  const at = new Date(`${from}T12:00:00Z`);
  at.setUTCDate(at.getUTCDate() + days);
  return at.toISOString().slice(0, 10);
};

export interface Shutdown {
  finished: Task[];
  /** Meant for today, still open. Never every open task. */
  slipped: Task[];
  tomorrow: Task[];
  said: string;
}

/**
 * The evening review.
 *
 * `slipped` is only what was *meant* for today — scheduled for it, or due on it.
 * Counting every open task would mark the whole backlog as slipped every single
 * evening, which is the version people close after two days.
 */
export function shutdown(tasks: Task[], today: string): Shutdown {
  const open = tasks.filter((t) => t.status !== 'done');

  const finished = tasks.filter((t) => t.status === 'done' && day(t.completedAt) === today);
  const slipped = open.filter((t) => t.doOn === today || day(t.dueAt) === today);
  const next = shift(today, 1);
  const tomorrow = open.filter((t) => t.doOn === next || day(t.dueAt) === next);

  const parts: string[] = [];
  if (finished.length > 0) {
    parts.push(`${finished.length} finished`);
  }
  if (slipped.length > 0) {
    // "still open", not "not done" — the first is a state and the second is a
    // verdict about the person.
    parts.push(`${slipped.length} still open from today`);
  }
  if (tomorrow.length > 0) {
    parts.push(`${tomorrow.length} waiting for tomorrow`);
  }

  return {
    finished,
    slipped,
    tomorrow,
    // A blank evening reads as the feature having failed.
    said: parts.length === 0 ? 'Nothing on the list moved today.' : `${parts.join(', ')}.`,
  };
}

export interface EstimateHabit {
  /** Actual over estimated. 2 means everything takes twice as long. */
  ratio: number;
  /** How many finished tasks it is drawn from. */
  of: number;
  said: string;
}

/**
 * Fewer than this and it is an anecdote.
 *
 * The entire value of this line is that it is true, and "you underestimate by
 * 80%" drawn from two tasks is not.
 */
const ENOUGH = 5;

/**
 * Whether the owner's estimates are any good (D-122).
 *
 * `todos` has carried `estimate_minutes` and `completed_at` from the start and
 * nothing ever compared them. "You think these take forty minutes and they take
 * ninety" was available, unasked, from two columns that already existed.
 */
export function estimateHabit(tasks: Task[]): EstimateHabit | null {
  const measured = tasks.filter((t) => (
    t.status === 'done'
    && t.estimateMinutes !== null && t.estimateMinutes > 0
    && t.completedAt !== null
    // Elapsed time across a night is not how long something took, and a task
    // started on Monday and finished on Thursday would swamp every other one.
    && day(t.createdAt) === day(t.completedAt)
  ));

  if (measured.length < ENOUGH) return null;

  const ratios = measured.map((t) => {
    const minutes = (Date.parse(t.completedAt!) - Date.parse(t.createdAt)) / 60_000;
    return minutes / t.estimateMinutes!;
  });
  const ratio = ratios.reduce((a, b) => a + b, 0) / ratios.length;

  const said = ratio >= 1.8
    ? `Things take about twice as long as you expect, over ${measured.length} of them.`
    : ratio >= 1.25
      ? `Things take about a quarter longer than you expect, over ${measured.length} of them.`
      : ratio <= 0.75
        ? `You allow more time than things take, over ${measured.length} of them.`
        : `Your estimates are about right, over ${measured.length} of them.`;

  return { ratio, of: measured.length, said };
}

export interface Day {
  day: string;
  items: Task[];
}

/**
 * Seven days, starting today (D-123).
 *
 * Everything proactive is scoped to today, and the week is the horizon at which
 * something can still be moved. Anything overdue lands on **today** rather than
 * on the day it was due: a week view showing an empty Monday while three things
 * are overdue is one that lies by omission.
 */
export function weekAhead(tasks: Task[], today: string): Day[] {
  const open = tasks.filter((t) => t.status !== 'done');
  const days: Day[] = Array.from({ length: 7 }, (_, i) => ({ day: shift(today, i), items: [] }));

  for (const task of open) {
    const wanted = task.doOn ?? day(task.dueAt);
    if (!wanted) continue;
    const slot = wanted < today ? days[0]! : days.find((d) => d.day === wanted);
    if (slot) slot.items.push(task);
  }

  return days;
}

export interface DueVsDo {
  /** Meant for today. */
  today: Task[];
  /** Due soon but scheduled for another day — visible, not urgent. */
  soon: Task[];
  /** Scheduled after it is due. The one genuinely wrong combination. */
  tooLate: Task[];
}

/**
 * The two dates held apart (D-124).
 *
 * The only combination that is actually wrong is a do-date after the due date,
 * and it is one nothing could previously notice because there was one field.
 */
export function dueVsDo(tasks: Task[], today: string): DueVsDo {
  const open = tasks.filter((t) => t.status !== 'done');

  return {
    today: open.filter((t) => t.doOn === today || (!t.doOn && day(t.dueAt) === today)),
    soon: open.filter((t) => t.doOn !== null && t.doOn > today),
    tooLate: open.filter((t) => t.doOn !== null && t.dueAt !== null && t.doOn > day(t.dueAt)!),
  };
}
