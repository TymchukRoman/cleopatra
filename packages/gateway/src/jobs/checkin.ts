import type { Store, CheckinRow } from '../store/store.js';

/**
 * Noticing how the owner is doing (ledger #147, #148, #149, #150).
 *
 * She tracked jobs, links, endpoints and watches — everything about herself and
 * nothing about the person she works for. Every proactive message *reported*;
 * none of them asked. So there was no "how did that go", no week-over-week
 * anything, and no way to notice that a thing kept up for six weeks had been
 * dropped three times.
 *
 * ## One store, four features
 *
 * A short daily record with a mood, an energy level and a note. The streak and
 * the weekly reflection are both *derived* from it rather than tracked
 * alongside it, so they cannot drift out of agreement with the entries — which
 * is exactly how habit trackers end up claiming a streak the user knows they
 * broke.
 *
 * ## It is allowed to say nothing
 *
 * Two entries is not a pattern. `reflect` refuses to average a week it barely
 * has, because a reflection that confidently reports noise is one the owner
 * learns to disbelieve — and then the real one is disbelieved too.
 */

/** One to five. More rungs than that and nobody uses the middle ones. */
const MIN_SCALE = 1;
const MAX_SCALE = 5;

/** Below this many scored days, a week is not enough to average. */
const ENOUGH = 3;

export interface Checkin {
  /** `YYYY-MM-DD`, in the owner's own day. One entry per day. */
  day: string;
  mood: number | null;
  energy: number | null;
  note: string;
  at: Date;
}

export class BadCheckin extends Error {}

function fromRow(r: CheckinRow): Checkin {
  return {
    day: r.day,
    mood: r.mood,
    energy: r.energy,
    note: r.note,
    at: new Date(r.at),
  };
}

function scale(name: string, value: number | undefined): number | null {
  if (value === undefined) return null;
  if (!Number.isInteger(value) || value < MIN_SCALE || value > MAX_SCALE) {
    throw new BadCheckin(`${name} is ${MIN_SCALE} to ${MAX_SCALE}.`);
  }
  return value;
}

export class CheckinBook {
  private readonly now: () => number;

  constructor(private readonly store: Store, now?: () => number) {
    this.now = now ?? Date.now;
  }

  /**
   * Records a day, replacing whatever was there.
   *
   * One entry per day on purpose: answering twice is a correction, not a second
   * data point, and appending both would quietly weight that day double in
   * every average.
   */
  record(input: { day: string; mood?: number; energy?: number; note?: string }): Checkin {
    const mood = scale('Mood', input.mood);
    const energy = scale('Energy', input.energy);
    const note = (input.note ?? '').trim().slice(0, 2000);

    if (mood === null && energy === null && !note) {
      throw new BadCheckin('A check-in needs a mood, an energy level, or something written.');
    }

    const entry: Checkin = { day: input.day, mood, energy, note, at: new Date(this.now()) };
    this.store.putCheckin({
      day: entry.day, mood, energy, note, at: entry.at.toISOString(),
    });
    return entry;
  }

  forDay(day: string): Checkin | null {
    const row = this.store.getCheckin(day);
    return row ? fromRow(row) : null;
  }

  /** Newest first. */
  recent(days = 60): Checkin[] {
    return this.store.listCheckins(days).map(fromRow);
  }

  /** What stops the evening asking a second time. */
  answeredOn(day: string): boolean {
    return this.forDay(day) !== null;
  }
}

/**
 * Consecutive days answered, counting back.
 *
 * Today not being answered yet does **not** break it. The check-in is an
 * evening thing, so for most of the day it has not happened — a streak that
 * reset at midnight would report zero every morning, which is the opposite of
 * encouraging.
 */
export function streakOf(days: string[], today: string): number {
  const have = new Set(days);
  const cursor = new Date(`${today}T12:00:00Z`);

  // Start on today when it is answered, and on yesterday when it is not.
  if (!have.has(today)) cursor.setUTCDate(cursor.getUTCDate() - 1);

  let count = 0;
  for (;;) {
    const day = cursor.toISOString().slice(0, 10);
    if (!have.has(day)) return count;
    count += 1;
    cursor.setUTCDate(cursor.getUTCDate() - 1);
  }
}

export interface Reflection {
  /** False when the week is too thin to say anything about. */
  enough: boolean;
  days: number;
  mood: number | null;
  energy: number | null;
  /** Mood against the week before. Null when there was not one. */
  change: number | null;
  best: string | null;
  worst: string | null;
}

const NOTHING: Reflection = {
  enough: false, days: 0, mood: null, energy: null, change: null, best: null, worst: null,
};

/** Entries within `span` days back from `today`, inclusive. */
function window(entries: Checkin[], today: string, from: number, to: number): Checkin[] {
  const end = Date.parse(`${today}T12:00:00Z`);
  return entries.filter((e) => {
    const at = Date.parse(`${e.day}T12:00:00Z`);
    const back = Math.round((end - at) / 86_400_000);
    return back >= from && back <= to;
  });
}

function averageMood(entries: Checkin[]): number | null {
  const scored = entries.filter((e) => e.mood !== null);
  if (scored.length === 0) return null;
  return scored.reduce((sum, e) => sum + e.mood!, 0) / scored.length;
}

/**
 * The week, read back.
 *
 * Averages, the best and worst day, and the move against the week before —
 * which is the only one of the four that turns a number into something worth
 * knowing.
 */
export function reflect(entries: Checkin[], today: string): Reflection {
  const week = window(entries, today, 0, 6);
  const scored = week.filter((e) => e.mood !== null || e.energy !== null);
  if (scored.length < ENOUGH) return { ...NOTHING, days: scored.length };

  const moods = week.filter((e) => e.mood !== null);
  const energies = week.filter((e) => e.energy !== null);

  const previous = averageMood(window(entries, today, 7, 13));
  const mood = averageMood(week);

  const ranked = [...moods].sort((a, b) => b.mood! - a.mood!);

  return {
    enough: true,
    days: scored.length,
    mood,
    energy: energies.length > 0
      ? energies.reduce((sum, e) => sum + e.energy!, 0) / energies.length
      : null,
    change: previous === null || mood === null ? null : mood - previous,
    best: ranked.at(0)?.day ?? null,
    worst: ranked.at(-1)?.day ?? null,
  };
}
