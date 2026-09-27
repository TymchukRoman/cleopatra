/**
 * Filling the day rather than only reading it (ledger #133, #134, #135).
 *
 * She read the calendar for the morning and wrote an event when asked, and
 * never *placed* anything: free time was reported and never used, a recurring
 * reminder fired whether or not the hour existed, and nothing defended a block
 * for work that needs an uninterrupted stretch.
 *
 * All three are the same arithmetic, so they are one module:
 *
 *   **Time blocking** puts a thing that needs an hour into an hour that exists.
 *   **A habit** is the same, with a time it prefers and permission to move.
 *   **Focus time** is a block claimed before anything else can erode it.
 *
 * ## Pure, and in minutes
 *
 * It takes what is busy and returns what to put where. No calendar client, no
 * clock, no database — so it can be tested without an account and cannot fail
 * because a credential is missing (D-36). Everything is minutes from midnight
 * in the owner's own zone, which is how the quiet-hours code already reasons (`sched/schedule.ts`), and it keeps the whole file free of
 * date arithmetic and its DST traps.
 *
 * ## It reports what it could not do
 *
 * `unplaced` is the important half. A planner that silently drops what would
 * not fit is worse than one that places nothing, because the owner comes away
 * believing the day is handled.
 */

/** A span already claimed — a meeting, or a block placed earlier in this pass. */
export interface Busy {
  from: number;
  to: number;
  what?: string;
  /**
   * Somewhere you have to *be* (D-83, ledger #234).
   *
   * An event with a location is not the same commitment as a call: it starts
   * before it starts and ends after it ends, and a planner that treats the two
   * alike schedules half an hour of deep work into the walk to the dentist.
   */
  where?: string;
}

export interface Slot {
  from: number;
  to: number;
}

/** The window the owner is willing to have work placed in. */
export interface Hours {
  start: number;
  end: number;
}

export interface Plannable {
  id: string;
  title: string;
  minutes: number;
  kind: 'todo' | 'habit';
  /**
   * For a habit: when it usually happens.
   *
   * Honoured when the hour is free and abandoned when it is not, which is the
   * entire difference between a habit and a recurring reminder.
   */
  preferredAt?: number;
}

export interface Block {
  id: string;
  title: string;
  kind: Plannable['kind'] | 'focus';
  from: number;
  to: number;
}

export interface Plan {
  day: string;
  blocks: Block[];
  /** What there was no room for, named rather than dropped. */
  unplaced: { id: string; title: string; minutes: number }[];
  /**
   * When to set off, for anything with a somewhere (D-83).
   *
   * The one output of this module that is a *sentence* rather than a block:
   * "leave at 08:20" is the thing a person acts on, and it is nowhere on a
   * calendar that says the appointment is at nine.
   */
  leaveBy: {
    what: string; at: number; eventAt: number;
    /** Why it is earlier than usual, when a delay was reported (D-136). */
    because?: string;
  }[];
}

/**
 * Travel and settling time around anything with a location (D-83).
 *
 * The default is deliberately modest and deliberately symmetric. Guessing a
 * real journey would need a route, a mode and a departure point — none of which
 * Cleo has, and inventing them would produce a confident wrong time, which is
 * worse than a padded one. What this claims is only that **being somewhere
 * costs more than the appointment**, which is true of every appointment.
 *
 * Applied to the *busy* list rather than to the event, so the effect is that
 * nothing gets scheduled into the journey — which is the actual complaint.
 */
export function padTravel(busy: Busy[], minutes: number): Busy[] {
  if (minutes <= 0) return busy;
  return busy.map((b) => (b.where
    ? { ...b, from: Math.max(0, b.from - minutes), to: b.to + minutes }
    : b));
}

/**
 * When to set off for each located commitment, from the unpadded list.
 *
 * Empty when no travel time is configured. "Set off at the time it starts" is
 * not advice, it is the calendar read back — and a line that says nothing is
 * how a plan stops being read.
 */
export function departures(
  busy: Busy[],
  minutes: number,
  /**
   * A delay the owner — or an automation reading a status page — reported
   * (D-136).
   *
   * Cleo cannot know that a line is down: there is no transit API without an
   * account and D-24 forbids logging into one. What she can do is hold what she
   * is told and apply it, which is the half of the problem that was missing —
   * "leave at 08:20" is confidently wrong on exactly the days it matters.
   */
  delay?: { minutes: number; note: string },
): Plan['leaveBy'] {
  if (minutes <= 0) return [];

  // A delay of zero is not a delay, and a note with no minutes is a worry
  // rather than an instruction.
  const extra = delay && delay.minutes > 0 ? delay : null;

  return busy
    .filter((b) => b.where)
    .map((b) => ({
      what: b.what ?? 'an appointment',
      at: Math.max(0, b.from - minutes - (extra?.minutes ?? 0)),
      eventAt: b.from,
      ...(extra ? { because: extra.note } : {}),
    }))
    .sort((a, b) => a.at - b.at);
}

/**
 * The gaps in a day, clipped to working hours and merged.
 *
 * Overlapping and abutting meetings are merged first. Without that, two
 * back-to-back meetings leave a zero-minute gap between them and a naive
 * planner will schedule work into a moment that does not exist.
 */
export function freeSlots(busy: Busy[], hours: Hours): Slot[] {
  const clipped = busy
    .map((b) => ({ from: Math.max(b.from, hours.start), to: Math.min(b.to, hours.end) }))
    .filter((b) => b.to > b.from)
    .sort((a, b) => a.from - b.from);

  const merged: Slot[] = [];
  for (const span of clipped) {
    const last = merged.at(-1);
    // `>=` rather than `>`: two meetings that touch are one busy stretch.
    if (last && span.from <= last.to) last.to = Math.max(last.to, span.to);
    else merged.push({ ...span });
  }

  const free: Slot[] = [];
  let cursor = hours.start;
  for (const span of merged) {
    if (span.from > cursor) free.push({ from: cursor, to: span.from });
    cursor = Math.max(cursor, span.to);
  }
  if (cursor < hours.end) free.push({ from: cursor, to: hours.end });
  return free;
}

/** Takes `minutes` out of the slots, at or after `notBefore`. Null when it will not fit. */
function claim(free: Slot[], minutes: number, notBefore = -Infinity): Slot | null {
  for (const slot of free) {
    const from = Math.max(slot.from, notBefore);
    if (slot.to - from >= minutes) return { from, to: from + minutes };
  }
  return null;
}

/** Removes a claimed span from the free list, leaving whatever is left either side. */
function without(free: Slot[], taken: Slot): Slot[] {
  const out: Slot[] = [];
  for (const slot of free) {
    if (taken.to <= slot.from || taken.from >= slot.to) {
      out.push(slot);
      continue;
    }
    if (taken.from > slot.from) out.push({ from: slot.from, to: taken.from });
    if (taken.to < slot.to) out.push({ from: taken.to, to: slot.to });
  }
  return out;
}

export function planDay(input: {
  day: string;
  hours: Hours;
  busy: Busy[];
  wants: Plannable[];
  /** A stretch defended before anything else claims it. */
  focus?: { minutes: number; title: string };
  /**
   * Minutes to keep clear either side of anything with a location (D-83).
   *
   * Zero is the old behaviour and stays the default: a caller that has not
   * thought about travel gets exactly the plan it got before.
   */
  travelMinutes?: number;
  /**
   * A delay somebody reported for today (D-136).
   *
   * Applied to when to set off and to nothing else: the appointment has not
   * moved, only the journey to it.
   */
  delay?: { minutes: number; note: string };
}): Plan {
  const pad = input.travelMinutes ?? 0;
  // Padded for the purpose of finding gaps, unpadded for saying when to set
  // off — the journey is not the appointment, and the sentence is about the
  // appointment.
  let free = freeSlots(padTravel(input.busy, pad), input.hours);
  const blocks: Block[] = [];
  const unplaced: Plan['unplaced'] = [];

  const place = (id: string, title: string, kind: Block['kind'], minutes: number, notBefore?: number): void => {
    const slot = claim(free, minutes, notBefore);
    if (!slot) {
      unplaced.push({ id, title, minutes });
      return;
    }
    blocks.push({ id, title, kind, from: slot.from, to: slot.to });
    free = without(free, slot);
  };

  /**
   * Focus first (ledger #135).
   *
   * It is the thing every other commitment erodes, so it is claimed before
   * anything else can take the morning. Scheduling it last is scheduling it
   * never.
   */
  if (input.focus && input.focus.minutes > 0) {
    place('focus', input.focus.title, 'focus', input.focus.minutes);
  }

  /**
   * Habits next, at their usual time when the hour exists (ledger #134).
   *
   * Before ordinary work regardless of the order they arrived in, or a long
   * task listed first swallows the lunch hour. A habit whose preferred time is
   * taken falls through to the first slot after it rather than being dropped —
   * that is what makes it a habit and not a reminder.
   */
  for (const want of input.wants.filter((w) => w.kind === 'habit')) {
    place(want.id, want.title, 'habit', want.minutes, want.preferredAt);
  }

  // Then everything else, in the order given — which is the to-do list's own
  // order, so priority has already been decided (`jobs/todo.ts`).
  for (const want of input.wants.filter((w) => w.kind !== 'habit')) {
    place(want.id, want.title, want.kind, want.minutes);
  }

  return {
    day: input.day, blocks, unplaced,
    leaveBy: departures(input.busy, pad, input.delay),
  };
}

/**
 * The plan, after the day has already gone wrong (D-91, ledger #247).
 *
 * `planDay` answers "what should today look like" from an empty start. Nobody's
 * day survives contact with itself: a meeting overruns, a call is added at
 * eleven, and from that moment the plan is a description of a morning that did
 * not happen. Re-running `planDay` at two in the afternoon would helpfully
 * schedule work into the hours that have gone.
 *
 * ## Only forwards, and never into the past
 *
 * Everything before `now` is history. Blocks that have already been and gone
 * are reported as `missed` rather than quietly re-placed — the owner decides
 * whether a thing they skipped still matters, and a planner that silently moves
 * it to five o'clock is one that fills every evening with the morning's
 * failures.
 *
 * `done` is what the owner says they finished. Anything in it disappears rather
 * than being carried, because the commonest reason a block is "missed" is that
 * it happened and nobody told the machine in the right order.
 */
export interface Replan {
  /** What still fits in the day that is left, in order. */
  blocks: Block[];
  /** Blocks whose time went by, in the past, not carried forward silently. */
  missed: { id: string; title: string; minutes: number }[];
  /** Carried forward and there was no room. */
  unplaced: { id: string; title: string; minutes: number }[];
  /** True when the day is over — say so rather than returning a plan of one. */
  dayOver: boolean;
}

export function replan(input: {
  plan: Plan;
  /** Minutes from midnight, in the owner's zone. */
  now: number;
  hours: Hours;
  /** The calendar as it stands *now*, including whatever was added since. */
  busy: Busy[];
  /** Ids the owner has said are done. */
  done?: string[];
  travelMinutes?: number;
}): Replan {
  const finished = new Set(input.done ?? []);
  const pad = input.travelMinutes ?? 0;

  // Only the part of the day that is left, and never the part that is not.
  const remaining: Hours = { start: Math.max(input.hours.start, input.now), end: input.hours.end };
  if (remaining.start >= remaining.end) {
    return {
      blocks: [],
      missed: input.plan.blocks
        .filter((b) => !finished.has(b.id) && b.kind !== 'focus')
        .map((b) => ({ id: b.id, title: b.title, minutes: b.to - b.from })),
      unplaced: input.plan.unplaced,
      dayOver: true,
    };
  }

  const missed: Replan['missed'] = [];
  const carry: Plannable[] = [];

  for (const block of input.plan.blocks) {
    if (finished.has(block.id)) continue;
    const minutes = block.to - block.from;
    // Started already: it either happened or it did not, and only the owner
    // knows which. Either way it is not a thing to schedule again today.
    if (block.from < input.now) {
      missed.push({ id: block.id, title: block.title, minutes });
      continue;
    }
    carry.push({
      id: block.id, title: block.title, minutes,
      kind: block.kind === 'focus' ? 'todo' : block.kind,
    });
  }

  // Anything that never fitted still wants a slot, and after the carried work:
  // something already placed once has a claim the unplaced never had.
  for (const item of input.plan.unplaced) {
    carry.push({ id: item.id, title: item.title, minutes: item.minutes, kind: 'todo' });
  }

  const fresh = planDay({
    day: input.plan.day,
    hours: remaining,
    busy: input.busy,
    wants: carry,
    ...(pad > 0 ? { travelMinutes: pad } : {}),
  });

  return {
    blocks: fresh.blocks,
    missed,
    unplaced: fresh.unplaced,
    dayOver: false,
  };
}

/** What the re-plan amounts to, in one line. Null when nothing moved. */
export function sayReplan(result: Replan): string | null {
  if (result.dayOver) {
    return result.missed.length > 0
      ? `The day is over and ${result.missed.length} thing${result.missed.length === 1 ? '' : 's'} did not happen.`
      : null;
  }
  if (result.missed.length === 0 && result.unplaced.length === 0) return null;

  const parts: string[] = [];
  if (result.missed.length > 0) parts.push(`${result.missed.length} went by`);
  // Named separately: "went by" is a thing that happened, "no room" is a thing
  // about to, and only one of them is still a decision.
  if (result.unplaced.length > 0) parts.push(`${result.unplaced.length} no longer fits today`);
  return `${parts.join(', ')}.`;
}
