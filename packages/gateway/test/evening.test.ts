import { describe, it, expect } from 'vitest';
import { shutdown, estimateHabit, weekAhead, dueVsDo } from '../src/jobs/evening.js';

/**
 * The end of the day, and the shape of the week (D-121 to D-124).
 *
 * Everything proactive in Cleo is one day wide and points forwards: the digest,
 * the planner, the overdue sweep. There was no **evening** — no moment where a
 * plan gets corrected — and `checkins` records how the day *felt*, never what
 * became of it.
 *
 * The claim under test: **it reports, it does not grade.** A shutdown review
 * that tells somebody they got less done than they meant to is one they stop
 * opening. What is useful is what moved, what did not, and what tomorrow holds.
 */

const todo = (over: Partial<{
  id: string; title: string; status: string; dueAt: string | null;
  doOn: string | null; estimateMinutes: number | null;
  createdAt: string; completedAt: string | null;
}> = {}) => ({
  id: 't1', title: 'A thing', status: 'open', dueAt: null, doOn: null,
  estimateMinutes: null, createdAt: '2026-08-26T09:00:00.000Z', completedAt: null,
  ...over,
});

const TODAY = '2026-08-26';

describe('the evening', () => {
  it('says what was finished today', () => {
    const found = shutdown([
      todo({ id: 'a', status: 'done', completedAt: '2026-08-26T14:00:00.000Z' }),
      todo({ id: 'b' }),
    ], TODAY);
    expect(found.finished.map((t) => t.id)).toEqual(['a']);
  });

  it('says what was meant for today and is still open', () => {
    const found = shutdown([todo({ id: 'a', doOn: TODAY })], TODAY);
    expect(found.slipped.map((t) => t.id)).toEqual(['a']);
  });

  it('does not call something slipped that was never meant for today', () => {
    // Otherwise every open to-do in the system is "slipped" every evening,
    // which is the version people close after two days.
    expect(shutdown([todo({ id: 'a' })], TODAY).slipped).toEqual([]);
  });

  it('counts something due today but not scheduled as slipped too', () => {
    expect(shutdown([todo({ id: 'a', dueAt: `${TODAY}T23:00:00.000Z` })], TODAY)
      .slipped.map((t) => t.id)).toEqual(['a']);
  });

  it('says nothing happened rather than nothing at all', () => {
    // A blank evening reads as a failure of the feature.
    const found = shutdown([], TODAY);
    expect(found.said).toContain('Nothing');
  });

  it('never says how much was left undone as a score', () => {
    /**
     * It reports; it does not grade. A review that tells somebody they managed
     * two of nine is one they stop opening, and then the correcting moment goes
     * with it.
     */
    const said = shutdown([
      todo({ id: 'a', status: 'done', completedAt: '2026-08-26T14:00:00.000Z' }),
      todo({ id: 'b', doOn: TODAY }), todo({ id: 'c', doOn: TODAY }),
    ], TODAY).said;
    expect(said).not.toMatch(/\bonly\b|\bfailed\b|%/);
  });
});

describe('whether the estimates are any good', () => {
  const done = (estimate: number, minutes: number) => todo({
    status: 'done',
    estimateMinutes: estimate,
    createdAt: '2026-08-26T09:00:00.000Z',
    completedAt: new Date(Date.parse('2026-08-26T09:00:00.000Z') + minutes * 60_000).toISOString(),
  });

  it('says nothing until there is enough to say it from', () => {
    /**
     * Two data points is an anecdote. The whole value of this line is that it
     * is true, and "you underestimate by 80%" from two tasks is not.
     */
    expect(estimateHabit([done(30, 60), done(30, 60)])).toBeNull();
  });

  it('reports a consistent underestimate once there is', () => {
    const found = estimateHabit(Array.from({ length: 6 }, () => done(30, 60)))!;
    expect(found.ratio).toBeCloseTo(2, 1);
    expect(found.said).toContain('twice');
  });

  it('says so when the estimates are about right', () => {
    const found = estimateHabit(Array.from({ length: 6 }, () => done(30, 31)))!;
    expect(found.said).toContain('about right');
  });

  it('ignores a task with no estimate, and one finished on another day', () => {
    // Elapsed time across a night is not how long something took.
    const overnight = todo({
      status: 'done', estimateMinutes: 30,
      createdAt: '2026-08-25T09:00:00.000Z', completedAt: '2026-08-26T09:00:00.000Z',
    });
    expect(estimateHabit([...Array.from({ length: 5 }, () => done(30, 60)), overnight])!.of)
      .toBe(5);
  });
});

describe('the week', () => {
  it('lays out seven days with what falls on each', () => {
    const week = weekAhead([
      todo({ id: 'a', doOn: '2026-08-27' }),
      todo({ id: 'b', dueAt: '2026-08-29T12:00:00.000Z' }),
    ], TODAY);

    expect(week).toHaveLength(7);
    expect(week[0]!.day).toBe(TODAY);
    expect(week[1]!.items.map((i) => i.id)).toEqual(['a']);
    expect(week[3]!.items.map((i) => i.id)).toEqual(['b']);
  });

  it('puts something overdue on today rather than in the past', () => {
    // A week view that shows nothing on a day you have three overdue things is
    // a week view that lies by omission.
    const week = weekAhead([todo({ id: 'a', dueAt: '2026-08-01T12:00:00.000Z' })], TODAY);
    expect(week[0]!.items.map((i) => i.id)).toEqual(['a']);
  });

  it('leaves a finished thing off entirely', () => {
    const week = weekAhead([
      todo({ id: 'a', doOn: '2026-08-27', status: 'done', completedAt: 'x' }),
    ], TODAY);
    expect(week.flatMap((d) => d.items)).toEqual([]);
  });
});

describe('due against do', () => {
  it('separates when it must be done from when you meant to do it', () => {
    /**
     * One date doing two jobs is why every to-do list eventually shows a wall
     * of things "due today" that are not.
     */
    const found = dueVsDo([todo({
      id: 'a', dueAt: '2026-08-31T12:00:00.000Z', doOn: '2026-08-27',
    })], TODAY);
    expect(found.today.map((t) => t.id)).toEqual([]);
    expect(found.soon.map((t) => t.id)).toEqual(['a']);
  });

  it('warns when the day you meant to do it is after it is due', () => {
    const found = dueVsDo([todo({
      id: 'a', dueAt: '2026-08-27T12:00:00.000Z', doOn: '2026-08-30',
    })], TODAY);
    expect(found.tooLate.map((t) => t.id)).toEqual(['a']);
  });

  it('has a defined answer for an empty list', () => {
    expect(dueVsDo([], TODAY)).toMatchObject({ today: [], soon: [], tooLate: [] });
  });
});
