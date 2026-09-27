/**
 * Saying it at the right moment (D-146, ledger #309).
 *
 * Quiet hours decide *whether* to deliver (`policy.ts`) and the digest decides
 * *what*. Neither decides **when** within the day — so a thing worth knowing
 * before you leave the house and a thing worth knowing at the end of the
 * afternoon both arrive at 07:30, and the second one is gone by the time it
 * would have been useful.
 */

export type Part = 'morning' | 'afternoon' | 'evening';

/** Which part of the day it is, in the owner's own timezone. */
export function partOfDay(at: string, timeZone: string): Part {
  const hour = Number(new Date(at).toLocaleString('en-GB', {
    timeZone, hour: '2-digit', hour12: false,
  }));
  if (hour < 12) return 'morning';
  if (hour < 18) return 'afternoon';
  return 'evening';
}

const ORDER: Record<Part, number> = { morning: 0, afternoon: 1, evening: 2 };

export interface Timed {
  text: string;
  /** When it is worth hearing. Absent means whenever, which is most things. */
  when?: Part | undefined;
}

/**
 * What to say now, and what to keep for later.
 *
 * **Absent means whenever, and must mean it** — anything else would quietly
 * delay every item written before this existed.
 *
 * An item whose moment has *passed* still goes out. Dropping it would mean a
 * morning item nobody read in the morning is one nobody ever reads, and the
 * point of the feature is timing, not rationing.
 */
export function holdUntil<T extends Timed>(items: T[], now: Part): { now: T[]; later: T[] } {
  const ready: T[] = [];
  const later: T[] = [];

  for (const item of items) {
    if (!item.when || ORDER[item.when] <= ORDER[now]) ready.push(item);
    else later.push(item);
  }

  return { now: ready, later };
}
