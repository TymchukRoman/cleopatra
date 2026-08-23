import { randomUUID } from 'node:crypto';

/**
 * Follow-ups, reminders and the watch-list (Blueprint §3).
 *
 * Three shapes of the same idea — something to check later — kept as one type
 * because the heartbeat has to walk all of them together, and three parallel
 * mechanisms would drift.
 *
 *   reminder   fires at a time. "Remind me Thursday 09:00."
 *   follow-up  fires at a time UNLESS a condition was met. "Nudge me if Mark
 *              hasn't replied by Friday." The condition is what makes it a
 *              follow-up rather than a reminder, and satisfying it must cancel
 *              the nudge silently — a follow-up that fires anyway is worse than
 *              no follow-up, because it teaches you to ignore them.
 *   watch      fires on change, never on schedule. Silence is the normal case.
 */

export type TrackerKind = 'reminder' | 'follow-up' | 'watch';

export interface Tracker {
  id: string;
  kind: TrackerKind;
  /** Owner-facing, in their words. */
  what: string;
  dueAt: Date | null;
  /** For follow-ups: satisfied means it never fires. */
  satisfied: boolean;
  /** For watches: the last observed value. */
  lastValue: string | null;
  createdAt: Date;
  firedAt: Date | null;
}

export interface DueItem {
  tracker: Tracker;
  reason: string;
}

export class TrackerBook {
  private readonly trackers = new Map<string, Tracker>();

  constructor(private readonly now: () => number = Date.now) {}

  add(input: { kind: TrackerKind; what: string; dueAt?: Date }): Tracker {
    const tracker: Tracker = {
      id: randomUUID(),
      kind: input.kind,
      what: input.what,
      dueAt: input.dueAt ?? null,
      satisfied: false,
      lastValue: null,
      createdAt: new Date(this.now()),
      firedAt: null,
    };
    this.trackers.set(tracker.id, tracker);
    return tracker;
  }

  /**
   * Marks a follow-up's condition as met.
   *
   * The nudge is cancelled silently — no "good news, you don't need reminding".
   * That message is itself the noise the follow-up existed to avoid.
   */
  satisfy(id: string): void {
    const tracker = this.trackers.get(id);
    if (tracker) tracker.satisfied = true;
  }

  /** Records a watch observation and reports whether it changed. */
  observe(id: string, value: string): { changed: boolean } {
    const tracker = this.trackers.get(id);
    if (!tracker) return { changed: false };

    // A first observation is not a change (see jobs/digest.ts — same rule, same
    // reason: otherwise every new watch fires once for nothing).
    const changed = tracker.lastValue !== null && tracker.lastValue !== value;
    tracker.lastValue = value;
    return { changed };
  }

  /** What the heartbeat should raise right now. */
  due(): DueItem[] {
    const at = this.now();
    const out: DueItem[] = [];

    for (const tracker of this.trackers.values()) {
      if (tracker.firedAt) continue;
      if (tracker.satisfied) continue;         // condition met — stay silent
      if (tracker.kind === 'watch') continue;  // watches fire from observe(), not time
      if (!tracker.dueAt) continue;
      if (at < tracker.dueAt.getTime()) continue;

      out.push({
        tracker,
        reason: tracker.kind === 'follow-up'
          ? `No sign of this yet: ${tracker.what}`
          : tracker.what,
      });
    }
    return out;
  }

  markFired(id: string): void {
    const tracker = this.trackers.get(id);
    if (tracker) tracker.firedAt = new Date(this.now());
  }

  all(): Tracker[] {
    return [...this.trackers.values()];
  }

  open(): Tracker[] {
    return this.all().filter((t) => !t.firedAt && !t.satisfied);
  }
}
