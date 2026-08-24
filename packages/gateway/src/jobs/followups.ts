import { randomUUID } from 'node:crypto';
import type { Store } from '../store/store.js';

/**
 * Follow-ups, reminders and the watch-list (Blueprint §3, D-47, D-49).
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
 *
 * ## Every one of these is a row
 *
 * They were a `Map`. Nothing read them back, so every reminder the owner set was
 * gone the moment the service bounced — and the dashboard went on listing them
 * under "Waiting on" until it did, which is worse than not having the feature:
 * the product was making a promise it had no mechanism to keep.
 *
 * That is precisely the bug D-47 was written about for approvals, never applied
 * here. It matters more here than there. Monitoring is the primary surface under
 * D-49, this machine restarts weekly by its own reckoning, and "tell me when
 * this changes" is the single thing a personal workspace most has to be trusted
 * with. A tracker that cannot cross a restart only works when nothing happens.
 *
 * Written through on every mutation rather than flushed periodically: the whole
 * failure mode is an unexpected exit, and a flush interval is a window in which
 * the old bug still exists.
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

const KINDS: TrackerKind[] = ['reminder', 'follow-up', 'watch'];

/** A stored row back into a tracker. An unknown kind degrades to a reminder. */
function fromRow(r: {
  id: string; kind: string; what: string; dueAt: string | null;
  satisfied: boolean; lastValue: string | null; createdAt: string; firedAt: string | null;
}): Tracker {
  return {
    id: r.id,
    kind: KINDS.includes(r.kind as TrackerKind) ? (r.kind as TrackerKind) : 'reminder',
    what: r.what,
    dueAt: r.dueAt ? new Date(r.dueAt) : null,
    satisfied: r.satisfied,
    lastValue: r.lastValue,
    createdAt: new Date(r.createdAt),
    firedAt: r.firedAt ? new Date(r.firedAt) : null,
  };
}

export class TrackerBook {
  constructor(
    private readonly store: Store,
    private readonly now: () => number = Date.now,
  ) {}

  private save(tracker: Tracker): void {
    this.store.putTracker({
      id: tracker.id,
      kind: tracker.kind,
      what: tracker.what,
      dueAt: tracker.dueAt?.toISOString() ?? null,
      satisfied: tracker.satisfied,
      lastValue: tracker.lastValue,
      createdAt: tracker.createdAt.toISOString(),
      firedAt: tracker.firedAt?.toISOString() ?? null,
    });
  }

  private get(id: string): Tracker | null {
    return this.all().find((t) => t.id === id) ?? null;
  }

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
    this.save(tracker);
    return tracker;
  }

  /**
   * Marks a follow-up's condition as met.
   *
   * The nudge is cancelled silently — no "good news, you don't need reminding".
   * That message is itself the noise the follow-up existed to avoid.
   */
  satisfy(id: string): void {
    const tracker = this.get(id);
    if (!tracker) return;
    tracker.satisfied = true;
    this.save(tracker);
  }

  /** Records a watch observation and reports whether it changed. */
  observe(id: string, value: string): { changed: boolean } {
    const tracker = this.get(id);
    if (!tracker) return { changed: false };

    // A first observation is not a change (see jobs/digest.ts — same rule, same
    // reason: otherwise every new watch fires once for nothing). Persisting
    // `lastValue` is what makes that true across a restart as well: a watch that
    // forgets what it saw comes back, sees the page "for the first time", and
    // stays silent about a change that has already happened.
    const changed = tracker.lastValue !== null && tracker.lastValue !== value;
    tracker.lastValue = value;
    this.save(tracker);
    return { changed };
  }

  /** What the heartbeat should raise right now. */
  due(): DueItem[] {
    const at = this.now();
    const out: DueItem[] = [];

    for (const tracker of this.all()) {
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
    const tracker = this.get(id);
    if (!tracker) return;
    // Written down, or a machine that restarts weekly re-raises everything
    // overdue on every boot — a pile of duplicate nudges, which is the fastest
    // way to teach someone to ignore them.
    tracker.firedAt = new Date(this.now());
    this.save(tracker);
  }

  /** Forgets one for good. */
  remove(id: string): boolean {
    return this.store.deleteTracker(id);
  }

  all(): Tracker[] {
    return this.store.listTrackers().map(fromRow);
  }

  open(): Tracker[] {
    return this.all().filter((t) => !t.firedAt && !t.satisfied);
  }
}
