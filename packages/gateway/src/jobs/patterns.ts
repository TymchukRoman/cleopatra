import type { Checkin } from './checkin.js';

/**
 * The join between how the owner said they were and what actually happened
 * (D-78, ledger #207).
 *
 * `reflect` reads the check-ins back — averages, best day, worst day, the move
 * against last week. All four are about the check-ins and nothing else, so the
 * one question a record of your own days is actually for went unanswered:
 * *does anything predict this?* Cleo holds both halves already — a mood and an
 * energy level per day on one side, and on the other a complete account of what
 * ran, what failed and when it finished. Nothing ever put them next to each
 * other.
 *
 * ## Two averages, and a great many refusals
 *
 * The arithmetic is deliberately the simplest thing that could work: split the
 * days into the ones with a property and the ones without, average the score on
 * each side, and report the gap. There is no regression here and there should
 * not be — a coefficient nobody can check, over one person's fourteen days, is
 * a horoscope with a decimal point.
 *
 * What earns its place is the refusing. `reflect` already declines to average a
 * week it barely has, for the reason that a confident number over three data
 * points will be believed; the same instinct, applied harder, is most of this
 * file:
 *
 *   - **Both sides need days.** Nine days with one late finish is not a
 *     comparison, it is one day and a backdrop.
 *   - **The gap has to be worth a sentence.** On a 1–5 scale, a tenth of a
 *     point is noise wearing a finding's clothes.
 *   - **A missing check-in is missing, not zero.** Days the owner did not
 *     answer are dropped from both sides. Scoring an absence is how a fortnight
 *     nobody lived becomes a trend.
 *   - **The support is part of the claim.** Every pattern carries how many days
 *     stand on each side, and the surface shows it, so a thin one reads thin.
 *
 * ## And it never says why
 *
 * Two averages differing is not a cause, and the phrasing is held to that:
 * *tends to*, *usually*, never *because*. The owner is in a far better position
 * than Cleo to know why their Tuesdays are bad — what they cannot do is notice
 * that Tuesdays are bad across eleven weeks, which is the part a machine is for.
 */

/** What the record says about one day, reduced to the few things worth joining. */
export interface DayFacts {
  /** `YYYY-MM-DD`, matching a check-in's key. */
  day: string;
  runs: number;
  failed: number;
  /** Whether anything was still running late that night. */
  lateFinish: boolean;
  todosClosed: number;
}

export interface Pattern {
  /** One sentence, hedged, in the product's voice. */
  text: string;
  /** How many days stand on each side. Shown, never hidden inside the claim. */
  support: { with: number; without: number };
  /** The difference on the 1–5 scale, rounded to a tenth. */
  gap: number;
}

/**
 * Days needed on *each* side before two groups are a comparison.
 *
 * Three is low, and it is deliberate: the alternative to a thin pattern shown
 * with its support is no pattern at all for the first two months, and a
 * workspace that says nothing for two months is one nobody comes back to. The
 * support count is what keeps this honest rather than the threshold.
 */
const MIN_EACH = 3;

/** Below this, on a five-point scale, there is nothing to tell anybody. */
const MIN_GAP = 0.5;

/** How far back to look. Longer than `reflect`'s week: a pattern needs room. */
const SPAN = 56;

type Scored = { day: string; value: number };

function mean(rows: Scored[]): number {
  return rows.reduce((sum, r) => sum + r.value, 0) / rows.length;
}

/**
 * One comparison: the days a property holds against the days it does not.
 *
 * Returns null far more often than not, which is the intended ratio.
 */
function compare(
  scored: Scored[],
  holds: (day: string) => boolean | null,
  say: (direction: 'lower' | 'higher') => string,
): Pattern | null {
  const withIt: Scored[] = [];
  const without: Scored[] = [];

  for (const row of scored) {
    // Null means the day cannot be classified — no facts for it, or the
    // question does not apply. Neither side gets it.
    const side = holds(row.day);
    if (side === null) continue;
    (side ? withIt : without).push(row);
  }

  if (withIt.length < MIN_EACH || without.length < MIN_EACH) return null;

  const gap = mean(withIt) - mean(without);
  if (Math.abs(gap) < MIN_GAP) return null;

  return {
    text: say(gap < 0 ? 'lower' : 'higher'),
    support: { with: withIt.length, without: without.length },
    gap: Math.round(Math.abs(gap) * 10) / 10,
  };
}

/** The day before `day`, as a key. */
function previous(day: string): string {
  return new Date(Date.parse(`${day}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
}

/**
 * What the last two months suggest, or nothing, which is the usual answer.
 *
 * `today` is passed rather than read so this is a pure function — the same
 * inputs give the same patterns in a test as on a Tuesday.
 */
export function patterns(entries: Checkin[], days: DayFacts[], today: string): Pattern[] {
  const end = Date.parse(`${today}T12:00:00Z`);
  const recent = entries.filter((e) => {
    const back = Math.round((end - Date.parse(`${e.day}T12:00:00Z`)) / 86_400_000);
    return back >= 0 && back <= SPAN;
  });

  const byDay = new Map(days.map((d) => [d.day, d]));

  // A missing score is dropped rather than defaulted. An absent check-in is an
  // absent check-in; treating it as a middling day invents a data point, and
  // treating it as a bad one invents a worse story.
  const energy: Scored[] = recent.filter((e) => e.energy !== null)
    .map((e) => ({ day: e.day, value: e.energy! }));
  const mood: Scored[] = recent.filter((e) => e.mood !== null)
    .map((e) => ({ day: e.day, value: e.mood! }));

  const found: (Pattern | null)[] = [
    /**
     * Energy the morning after a late finish.
     *
     * Keyed on the *previous* day deliberately: the cost of a late night is
     * paid the day after, and comparing it against the same night is the
     * version of this that finds nothing.
     */
    compare(
      energy,
      (day) => {
        const before = byDay.get(previous(day));
        return before ? before.lateFinish : null;
      },
      (dir) => `Your energy tends to be ${dir} the day after something ran late.`,
    ),

    /** Mood on the days something failed. */
    compare(
      mood,
      (day) => {
        const here = byDay.get(day);
        return here ? here.failed > 0 : null;
      },
      (dir) => `Your mood is usually ${dir} on days when something went wrong here.`,
    ),

    /** Mood on the days the owner actually finished something. */
    compare(
      mood,
      (day) => {
        const here = byDay.get(day);
        return here ? here.todosClosed > 0 : null;
      },
      (dir) => `Your mood tends to be ${dir} on days you finish something off the list.`,
    ),

    /** Energy on a busy day against a quiet one. */
    compare(
      energy,
      (day) => {
        const here = byDay.get(day);
        return here ? here.runs >= 8 : null;
      },
      (dir) => `Your energy is often ${dir} on the busier days.`,
    ),
  ];

  // Biggest gap first: if there is only room for one line, it should be the one
  // most worth reading.
  return found.filter((p): p is Pattern => p !== null).sort((a, b) => b.gap - a.gap);
}
