import { describe, it, expect } from 'vitest';
import {
  freeSlots, planDay, replan, sayReplan, type Busy, type Plannable, departures } from '../src/jobs/planner.js';

/**
 * Filling the day rather than only reading it (ledger #133, #134, #135).
 *
 * She read the calendar for the morning and wrote an event when asked. She
 * never *placed* anything: free time was reported and never used, a recurring
 * reminder fired whether or not the hour existed, and nothing defended a block
 * for work that needs an uninterrupted hour.
 *
 * All three are the same arithmetic, so they are one module. It is pure on
 * purpose — the planner takes what is busy and what wants doing and returns
 * blocks, so it can be tested without a calendar account and reports honestly
 * when there is nowhere to put something (D-36).
 */

const day = '2026-08-26';
/** Minutes from midnight, in the owner's zone — the unit the planner works in. */
const at = (h: number, m = 0) => h * 60 + m;
const hours = { start: at(9), end: at(17, 30) };

const busy = (from: number, to: number, what = 'Meeting'): Busy => ({ from, to, what });

describe('finding the gaps in a day', () => {
  it('returns the whole working day when nothing is booked', () => {
    expect(freeSlots([], hours)).toEqual([{ from: at(9), to: at(17, 30) }]);
  });

  it('splits around what is booked', () => {
    expect(freeSlots([busy(at(11), at(12))], hours)).toEqual([
      { from: at(9), to: at(11) },
      { from: at(12), to: at(17, 30) },
    ]);
  });

  it('merges overlapping and touching meetings rather than inventing a gap between them', () => {
    /**
     * Two meetings that abut leave no gap, and two that overlap leave one
     * block. A planner that reported a zero-minute slot between them would
     * schedule work into a moment that does not exist.
     */
    const slots = freeSlots([
      busy(at(11), at(12)), busy(at(12), at(13)), busy(at(12, 30), at(14)),
    ], hours);
    expect(slots).toEqual([{ from: at(9), to: at(11) }, { from: at(14), to: at(17, 30) }]);
  });

  it('ignores anything outside working hours', () => {
    const slots = freeSlots([busy(at(7), at(8)), busy(at(20), at(21))], hours);
    expect(slots).toEqual([{ from: at(9), to: at(17, 30) }]);
  });

  it('clips a meeting that starts before the day or runs past it', () => {
    expect(freeSlots([busy(at(8), at(10))], hours)).toEqual([{ from: at(10), to: at(17, 30) }]);
    expect(freeSlots([busy(at(17), at(19))], hours)).toEqual([{ from: at(9), to: at(17) }]);
  });

  it('reports no free time rather than a negative slot on a full day', () => {
    expect(freeSlots([busy(at(9), at(17, 30))], hours)).toEqual([]);
  });
});

describe('placing work into the gaps', () => {
  const work = (title: string, minutes: number, over: Partial<Plannable> = {}): Plannable => ({
    id: title, title, minutes, kind: 'todo', ...over,
  });

  it('puts the most important thing in the first slot that fits', () => {
    const plan = planDay({
      day, hours, busy: [busy(at(9), at(10))],
      wants: [work('Draft the memo', 60), work('Reply to Ana', 30)],
    });
    expect(plan.blocks.map((b) => [b.title, b.from])).toEqual([
      ['Draft the memo', at(10)],
      ['Reply to Ana', at(11)],
    ]);
  });

  it('skips a slot too small and uses the next one that fits', () => {
    const plan = planDay({
      day, hours,
      busy: [busy(at(9, 30), at(10)), busy(at(10, 20), at(15))],
      wants: [work('Long thing', 90)],
    });
    // The 30 and 20 minute gaps cannot hold 90 minutes; the afternoon can.
    expect(plan.blocks[0]?.from).toBe(at(15));
  });

  it('says what it could not place instead of dropping it silently', () => {
    /**
     * The failure that matters. A planner that quietly loses the thing it
     * could not fit is worse than one that places nothing, because the owner
     * believes the day is handled.
     */
    const plan = planDay({
      day, hours, busy: [busy(at(9), at(17))],
      wants: [work('Draft the memo', 60)],
    });
    expect(plan.blocks).toEqual([]);
    expect(plan.unplaced.map((u) => u.title)).toEqual(['Draft the memo']);
  });

  it('defends a block of focus time before anything else claims the morning', () => {
    // Focus is placed first because it is the thing every other commitment
    // erodes; scheduling it last means scheduling it never (ledger #135).
    const plan = planDay({
      day, hours, busy: [],
      wants: [work('Small errand', 30)],
      focus: { minutes: 120, title: 'Focus' },
    });
    expect(plan.blocks[0]).toMatchObject({ title: 'Focus', from: at(9), to: at(11) });
    expect(plan.blocks[1]?.from).toBe(at(11));
  });

  it('does not force focus time into a day that has no room for it', () => {
    const plan = planDay({
      day, hours, busy: [busy(at(9), at(16, 30))],
      wants: [], focus: { minutes: 120, title: 'Focus' },
    });
    expect(plan.blocks).toEqual([]);
    expect(plan.unplaced.map((u) => u.title)).toEqual(['Focus']);
  });

  it('moves a habit rather than dropping it when its usual time is taken', () => {
    /**
     * The point of a habit over a recurring reminder (ledger #134): the
     * reminder fires at 12:30 whether or not you are in a meeting. This finds
     * the next time the hour actually exists.
     */
    const plan = planDay({
      day, hours, busy: [busy(at(12, 30), at(13, 30), 'Client call')],
      wants: [work('Lunch', 30, { kind: 'habit', preferredAt: at(12, 30) })],
    });
    expect(plan.blocks[0]?.title).toBe('Lunch');
    expect(plan.blocks[0]?.from).toBe(at(13, 30));
  });

  it('keeps a habit at its usual time when nothing is in the way', () => {
    const plan = planDay({
      day, hours, busy: [],
      wants: [work('Lunch', 30, { kind: 'habit', preferredAt: at(12, 30) })],
    });
    expect(plan.blocks[0]?.from).toBe(at(12, 30));
  });

  it('places habits before ordinary work, whatever order they arrive in', () => {
    const plan = planDay({
      day, hours, busy: [],
      wants: [
        work('Draft the memo', 120),
        work('Lunch', 30, { kind: 'habit', preferredAt: at(12, 30) }),
      ],
    });
    // The memo must not swallow the lunch hour just by being listed first.
    expect(plan.blocks.find((b) => b.title === 'Lunch')?.from).toBe(at(12, 30));
  });

  it('never overlaps two blocks it placed itself', () => {
    const plan = planDay({
      day, hours, busy: [],
      wants: [work('A', 120), work('B', 120), work('C', 120)],
    });
    const sorted = [...plan.blocks].sort((a, b) => a.from - b.from);
    for (let i = 1; i < sorted.length; i += 1) {
      expect(sorted[i]!.from).toBeGreaterThanOrEqual(sorted[i - 1]!.to);
    }
  });

  it('carries the day through, so a block can become a real event', () => {
    const plan = planDay({ day, hours, busy: [], wants: [work('Draft', 60)] });
    expect(plan.day).toBe(day);
  });
});

/**
 * Being somewhere costs more than the appointment (D-83).
 *
 * An event with a location starts before it starts and ends after it ends, and
 * a planner that treats it like a call schedules half an hour of deep work into
 * the walk to the dentist. Cleo has the event *and* the forecast and joined
 * neither of them to "leave at 08:20", which is the only part a person acts on.
 *
 * What this deliberately does not do is guess a real journey. That needs a
 * route, a mode and a departure point, none of which are here — and a
 * confident wrong time is worse than a padded one.
 */
describe('travel around anything with a location', () => {
  const HOURS = { start: 9 * 60, end: 17 * 60 };

  it('keeps work out of the journey', () => {
    const plan = planDay({
      day: '2026-08-26',
      hours: HOURS,
      busy: [{ from: 11 * 60, to: 12 * 60, what: 'Dentist', where: 'Rynok 4' }],
      wants: [{ id: 'a', title: 'Deep work', minutes: 100, kind: 'todo' }],
      travelMinutes: 30,
    });

    const block = plan.blocks.find((b) => b.id === 'a');
    expect(block, 'the work was not placed at all').toBeTruthy();
    // 9:00–10:30 is only 90 minutes once the journey is claimed, so 100 has to
    // land after the appointment plus its return leg.
    expect(block!.from).toBeGreaterThanOrEqual(12 * 60 + 30);
  });

  it('leaves an ordinary meeting alone', () => {
    // A call has no journey, and padding one would silently shorten the day.
    const plan = planDay({
      day: '2026-08-26',
      hours: HOURS,
      busy: [{ from: 11 * 60, to: 12 * 60, what: 'A call' }],
      wants: [{ id: 'a', title: 'Deep work', minutes: 90, kind: 'todo' }],
      travelMinutes: 30,
    });
    expect(plan.blocks.find((b) => b.id === 'a')!.from).toBeLessThan(11 * 60);
  });

  it('says when to set off, from the appointment and not the padding', () => {
    const plan = planDay({
      day: '2026-08-26',
      hours: HOURS,
      busy: [{ from: 9 * 60 + 30, to: 10 * 60, what: 'Dentist', where: 'Rynok 4' }],
      wants: [],
      travelMinutes: 25,
    });

    expect(plan.leaveBy).toHaveLength(1);
    expect(plan.leaveBy[0]!.at).toBe(9 * 60 + 5);
    expect(plan.leaveBy[0]!.eventAt).toBe(9 * 60 + 30);
    expect(plan.leaveBy[0]!.what).toBe('Dentist');
  });

  it('says nothing about setting off for a call', () => {
    const plan = planDay({
      day: '2026-08-26', hours: HOURS,
      busy: [{ from: 10 * 60, to: 11 * 60, what: 'A call' }],
      wants: [], travelMinutes: 25,
    });
    expect(plan.leaveBy).toEqual([]);
  });

  it('never puts a departure before the day started', () => {
    const plan = planDay({
      day: '2026-08-26', hours: HOURS,
      busy: [{ from: 10, to: 60, what: 'Very early', where: 'Somewhere' }],
      wants: [], travelMinutes: 45,
    });
    expect(plan.leaveBy[0]!.at).toBe(0);
  });

  it('plans exactly as before when travel is not configured', () => {
    // The default is zero, so a caller that has not thought about travel gets
    // the plan it got before this existed.
    const busy = [{ from: 11 * 60, to: 12 * 60, what: 'Dentist', where: 'Rynok 4' }];
    const wants = [{ id: 'a', title: 'Work', minutes: 60, kind: 'todo' as const }];
    const before = planDay({ day: '2026-08-26', hours: HOURS, busy, wants });
    const zero = planDay({ day: '2026-08-26', hours: HOURS, busy, wants, travelMinutes: 0 });
    expect(zero.blocks).toEqual(before.blocks);
    expect(before.leaveBy).toEqual([]);
  });

  it('sorts departures by when to go, so the next one is first', () => {
    const plan = planDay({
      day: '2026-08-26', hours: HOURS,
      busy: [
        { from: 15 * 60, to: 16 * 60, what: 'Later', where: 'A' },
        { from: 10 * 60, to: 11 * 60, what: 'Sooner', where: 'B' },
      ],
      wants: [], travelMinutes: 20,
    });
    expect(plan.leaveBy.map((l) => l.what)).toEqual(['Sooner', 'Later']);
  });
});

/**
 * The plan after the day has already gone wrong (D-91).
 *
 * Nobody's day survives contact with itself. From the first overrun the plan is
 * a description of a morning that did not happen — and re-running `planDay` at
 * two in the afternoon would helpfully schedule work into the hours that have
 * gone.
 *
 * The judgement call this encodes: **a block whose time went by is reported,
 * not silently moved.** Only the owner knows whether it happened, and a planner
 * that quietly pushes it to five o'clock is one that fills every evening with
 * the morning's failures.
 */
describe('re-planning a day that slipped', () => {
  const HOURS = { start: 9 * 60, end: 17 * 60 };

  const morning = (): ReturnType<typeof planDay> => planDay({
    day: '2026-08-26',
    hours: HOURS,
    busy: [],
    wants: [
      { id: 'a', title: 'Early thing', minutes: 60, kind: 'todo' },
      { id: 'b', title: 'Later thing', minutes: 60, kind: 'todo' },
    ],
  });

  it('does not schedule anything into hours that have gone', () => {
    const after = replan({ plan: morning(), now: 14 * 60, hours: HOURS, busy: [] });
    for (const block of after.blocks) {
      expect(block.from).toBeGreaterThanOrEqual(14 * 60);
    }
  });

  it('reports what went by rather than moving it', () => {
    const after = replan({ plan: morning(), now: 14 * 60, hours: HOURS, busy: [] });
    // Both blocks were in the morning, so both went by — and neither is
    // silently rescheduled into the evening.
    expect(after.missed.map((m) => m.id).sort()).toEqual(['a', 'b']);
    expect(after.blocks).toEqual([]);
  });

  it('drops what the owner says they finished', () => {
    // The commonest reason a block looks missed is that it happened and nobody
    // told the machine in the right order.
    const after = replan({
      plan: morning(), now: 14 * 60, hours: HOURS, busy: [], done: ['a'],
    });
    expect(after.missed.map((m) => m.id)).toEqual(['b']);
  });

  it('carries forward what has not started yet', () => {
    // At 09:30 the second block is still ahead, so it is re-placed rather than
    // reported as missed.
    const after = replan({ plan: morning(), now: 9 * 60 + 30, hours: HOURS, busy: [] });
    expect(after.blocks.map((b) => b.id)).toContain('b');
    expect(after.missed.map((m) => m.id)).toEqual(['a']);
  });

  it('respects a meeting that was added since', () => {
    const after = replan({
      plan: morning(),
      now: 9 * 60,
      hours: HOURS,
      busy: [{ from: 9 * 60, to: 16 * 60, what: 'The overrun' }],
    });
    // One hour left, two hours of work: one fits and the other is named.
    expect(after.blocks).toHaveLength(1);
    expect(after.unplaced).toHaveLength(1);
  });

  it('says the day is over rather than planning one minute of it', () => {
    const after = replan({ plan: morning(), now: 23 * 60, hours: HOURS, busy: [] });
    expect(after.dayOver).toBe(true);
    expect(after.blocks).toEqual([]);
  });

  it('gives back what never fitted, after the work that was already placed', () => {
    const plan = planDay({
      day: '2026-08-26', hours: { start: 9 * 60, end: 10 * 60 }, busy: [],
      wants: [
        { id: 'placed', title: 'Placed', minutes: 60, kind: 'todo' },
        { id: 'never', title: 'Never fitted', minutes: 60, kind: 'todo' },
      ],
    });
    expect(plan.unplaced.map((u) => u.id)).toEqual(['never']);

    // A whole day to re-place into: something already placed once has a claim
    // the unplaced never had, so it goes first.
    const after = replan({ plan, now: 8 * 60, hours: HOURS, busy: [] });
    expect(after.blocks[0]!.id).toBe('placed');
    expect(after.blocks.map((b) => b.id)).toContain('never');
  });

  it('says nothing when nothing moved', () => {
    const after = replan({ plan: morning(), now: 8 * 60, hours: HOURS, busy: [] });
    expect(sayReplan(after)).toBeNull();
  });

  it('separates what went by from what no longer fits', () => {
    // One is a thing that happened; the other is a decision still to make.
    const said = sayReplan({
      blocks: [], dayOver: false,
      missed: [{ id: 'a', title: 'A', minutes: 30 }],
      unplaced: [{ id: 'b', title: 'B', minutes: 30 }],
    })!;
    expect(said).toMatch(/1 went by/);
    expect(said).toMatch(/1 no longer fits/);
  });
});

describe('a delay the owner was told about (D-136)', () => {
  const busy = [{ what: 'Dentist', from: 600, to: 660, where: 'town' }];

  it('sets off earlier by whatever the delay is', () => {
    /**
     * Cleo cannot know that a line is down — no transit API without an account,
     * and D-24 forbids logging into one. What she *can* do is hold what she is
     * told and apply it, which is the half of the problem that was missing.
     */
    const normal = departures(busy, 20);
    const delayed = departures(busy, 20, { minutes: 25, note: 'District line part-suspended' });
    expect(normal[0]!.at - delayed[0]!.at).toBe(25);
  });

  it('carries the reason, so the earlier time is not mysterious', () => {
    const delayed = departures(busy, 20, { minutes: 25, note: 'District line part-suspended' });
    expect(delayed[0]!.because).toContain('District line');
  });

  it('changes nothing when there is no delay', () => {
    expect(departures(busy, 20)[0]!.because).toBeUndefined();
  });

  it('ignores a delay for something with no journey configured', () => {
    // No travel time set means no departure line at all, and a delay cannot
    // make one appear out of nothing.
    expect(departures(busy, 0, { minutes: 25, note: 'x' })).toEqual([]);
  });
});
