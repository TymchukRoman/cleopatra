import { randomUUID } from 'node:crypto';
import type { Store, TrackerRow } from '../store/store.js';
import { parseWatchSpec, DEFAULT_SPEC, WatchSteps, type WatchSpec } from './watch-spec.js';

/**
 * A stored steps column back into steps (ledger #144).
 *
 * Unreadable degrades to none, for the reason `parseWatchSpec` gives: a watch
 * that stops working because its config will not parse is a watch that goes
 * silent, and silence is indistinguishable from "nothing happened".
 */
function parseSteps(raw: string | null): { click?: string; waitMs?: number }[] {
  if (!raw) return [];
  try {
    const parsed = WatchSteps.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : [];
  } catch {
    return [];
  }
}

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
  /** Held without being deleted — drops out of `open()` and comes back (D-60). */
  paused: boolean;
  /** When it was satisfied or cancelled. Null while it is still live (D-65). */
  settledAt: Date | null;
  /**
   * How it ended: `satisfied` (the thing happened), `cancelled` (never mind),
   * or null while it is still live.
   *
   * Both stop it firing; only this tells them apart, and telling them apart is
   * the entire reason a follow-up is not a reminder.
   */
  outcome: string | null;
  /** For watches: the last observed value. */
  lastValue: string | null;
  createdAt: Date;
  firedAt: Date | null;
  /**
   * For watches: what it is actually watching.
   *
   * Defaults to a whole-page hash, which is what every tracker written before
   * this existed is — and what an unreadable spec degrades to, because a watch
   * that stops working when its config will not parse is a watch that goes
   * silent, and silence is indistinguishable from "nothing happened".
   */
  spec: WatchSpec;
  /**
   * Steps to take before this watch reads (ledger #144).
   *
   * Empty for every watch, which is the ordinary case — a page behind a cookie
   * banner or a collapsed section is the exception this exists for. Only click
   * and wait: nothing here types, because typing is how a login starts and the
   * browser is never authenticated (D-24).
   */
  steps: { click?: string; waitMs?: number }[];
  /** When it was last polled at all, successfully or not. */
  lastCheckedAt: Date | null;
  /**
   * How many polls in a row have failed.
   *
   * The number that makes a dead watch visible. A watch 404ing for three weeks
   * reads exactly like one where nothing has happened; this is the only thing
   * that tells them apart.
   */
  consecutiveFailures: number;
  lastError: string | null;
}

export interface DueItem {
  tracker: Tracker;
  reason: string;
}

const KINDS: TrackerKind[] = ['reminder', 'follow-up', 'watch'];

/** A stored row back into a tracker. An unknown kind degrades to a reminder. */
/** When a tracker finished, however it finished (D-65). */
export function endedAt(t: Tracker): Date {
  return t.settledAt ?? t.firedAt ?? t.createdAt;
}

function fromRow(r: TrackerRow): Tracker {
  return {
    id: r.id,
    kind: KINDS.includes(r.kind as TrackerKind) ? (r.kind as TrackerKind) : 'reminder',
    what: r.what,
    dueAt: r.dueAt ? new Date(r.dueAt) : null,
    satisfied: r.satisfied,
    paused: r.paused,
    outcome: r.outcome,
    settledAt: r.settledAt ? new Date(r.settledAt) : null,
    lastValue: r.lastValue,
    createdAt: new Date(r.createdAt),
    firedAt: r.firedAt ? new Date(r.firedAt) : null,
    spec: parseWatchSpec(r.spec),
    // Absent for every watch written before steps existed, which is all of
    // them — an empty list is the old behaviour rather than a break.
    steps: parseSteps(r.steps ?? null),
    lastCheckedAt: r.lastCheckedAt ? new Date(r.lastCheckedAt) : null,
    consecutiveFailures: r.consecutiveFailures,
    lastError: r.lastError,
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
      // Enumerated like every other column: this mapper is explicit, so a
      // field added to `Tracker` and not to here is silently never stored.
      paused: tracker.paused,
      outcome: tracker.outcome,
      settledAt: tracker.settledAt?.toISOString() ?? null,
      lastValue: tracker.lastValue,
      createdAt: tracker.createdAt.toISOString(),
      firedAt: tracker.firedAt?.toISOString() ?? null,
      spec: JSON.stringify(tracker.spec),
      // Stored as well as read (ledger #144). The comment above is about
      // exactly this: a field on `Tracker` that is not here is never written.
      steps: tracker.steps.length > 0 ? JSON.stringify(tracker.steps) : null,
      lastCheckedAt: tracker.lastCheckedAt?.toISOString() ?? null,
      consecutiveFailures: tracker.consecutiveFailures,
      lastError: tracker.lastError,
    });
  }

  private get(id: string): Tracker | null {
    return this.all().find((t) => t.id === id) ?? null;
  }

  add(input: {
    kind: TrackerKind; what: string; dueAt?: Date; spec?: WatchSpec;
    steps?: { click?: string; waitMs?: number }[];
  }): Tracker {
    const tracker: Tracker = {
      id: randomUUID(),
      kind: input.kind,
      what: input.what,
      dueAt: input.dueAt ?? null,
      satisfied: false,
      paused: false,
      outcome: null,
      settledAt: null,
      lastValue: null,
      createdAt: new Date(this.now()),
      firedAt: null,
      spec: input.spec ?? DEFAULT_SPEC,
      steps: input.steps ?? [],
      lastCheckedAt: null,
      consecutiveFailures: 0,
      lastError: null,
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
  /**
   * The thing happened, so the nudge is not needed (D-60).
   *
   * Recorded as `satisfied` rather than merely stopped, because that is the one
   * distinction a follow-up exists to make and the row's single × used to
   * record it whichever the owner meant.
   */
  satisfy(id: string): void {
    this.settle(id, 'satisfied');
  }

  /** The owner changed their mind. It stops firing, and says why. */
  cancel(id: string): void {
    this.settle(id, 'cancelled');
  }

  private settle(id: string, outcome: 'satisfied' | 'cancelled'): void {
    const tracker = this.get(id);
    if (!tracker) return;
    tracker.satisfied = true;
    tracker.outcome = outcome;
    /**
     * And *when* (D-65).
     *
     * D-64 recorded which way it ended and not the moment, so the Settled list
     * fell back to the creation date and showed it as when the thing finished.
     */
    tracker.settledAt = new Date(this.now());
    this.save(tracker);
  }

  /**
   * Held, not deleted (D-60).
   *
   * A watch on a site that is down for a week could only be removed, so the
   * repair was "delete it and remember to make it again" — which is how a
   * monitor stops monitoring without anyone deciding that it should.
   *
   * Refuses to un-hold something that has already finished: resuming a
   * satisfied follow-up would start nudging about a thing that happened.
   */
  /**
   * Push a reminder out to a new time (D-62).
   *
   * A due reminder could fire or be dropped, and nothing in between — so "not
   * now, tell me after lunch" meant dropping it and writing a new one, which
   * is how a reminder system stops being trusted with anything.
   *
   * Clears `firedAt`, because a snoozed reminder has *not* happened yet: the
   * heartbeat raises anything due and unfired, and leaving the stamp on would
   * make the new time a date that passes in silence.
   */
  snooze(id: string, until: Date): boolean {
    const tracker = this.get(id);
    if (!tracker || tracker.satisfied) return false;

    tracker.dueAt = until;
    tracker.firedAt = null;
    this.save(tracker);
    return true;
  }

  pause(id: string, paused: boolean): void {
    const tracker = this.get(id);
    if (!tracker) return;
    tracker.paused = paused;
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

  /**
   * Writes down what a poll saw, whatever it was.
   *
   * Separate from `observe` because the two answer different questions.
   * `observe` decides whether to tell the owner; this records that the watch is
   * alive and doing its job — including, and especially, on the polls where
   * nothing happened. Without it a healthy quiet watch and a broken one look
   * identical from outside.
   */
  recordCheck(
    id: string,
    result: { outcome: 'unchanged' | 'fired' | 'failed'; detail?: string | null; state?: string },
  ): void {
    const tracker = this.get(id);
    if (!tracker) return;

    tracker.lastCheckedAt = new Date(this.now());
    if (result.outcome === 'failed') {
      tracker.consecutiveFailures += 1;
      tracker.lastError = result.detail ?? 'the fetch failed';
    } else {
      // One good poll clears the record. A watch that recovered is healthy, and
      // carrying an old error forward would keep it flagged forever.
      tracker.consecutiveFailures = 0;
      tracker.lastError = null;
      if (result.state !== undefined) tracker.lastValue = result.state;
    }

    this.save(tracker);
    this.store.recordWatchCheck({
      trackerId: id,
      outcome: result.outcome,
      detail: result.detail ?? null,
      // Kept per check as well as on the tracker (D-80). The tracker's slot
      // answers "what is it now"; the column answers "what has it been", and
      // one of those is a price history.
      state: result.state ?? null,
    });
  }

  /**
   * Every *open* watch, with its history summarised. What the screen reads.
   *
   * `open()` rather than `all()`, and the distinction was found by pressing the
   * button: "Stop watching" marks a tracker satisfied rather than deleting it —
   * which correctly stops the sweep, since that reads `open()` too — and a
   * screen listing `all()` went on showing it. A control that appears to do
   * nothing is worse than one that is not there.
   */
  /**
   * Every watch the owner still has, **including the paused ones** (D-60).
   *
   * Deliberately not built on `open()`, which now excludes paused trackers so
   * the sweep skips them. The screen has the opposite need: a paused watch that
   * vanished from the list would be one nobody could ever resume.
   */
  watches(): (Tracker & { checks: number; fired: number; failed: number })[] {
    return this.all()
      .filter((t) => !t.firedAt && !t.satisfied)
      .filter((t) => t.kind === 'watch')
      .map((t) => ({ ...t, ...this.store.watchCheckSummary(t.id) }));
  }

  /** What the heartbeat should raise right now. */
  due(): DueItem[] {
    const at = this.now();
    const out: DueItem[] = [];

    for (const tracker of this.all()) {
      if (tracker.firedAt) continue;
      if (tracker.satisfied) continue;         // condition met — stay silent
      /**
       * Held means held, here too (D-64).
       *
       * This read `all()` and never looked at `paused`, so a paused reminder
       * went on firing from a row that had disappeared off the screen — worse
       * than either half alone. The same mistake was caught for `watches()`
       * when `paused` was added and its neighbour was not checked.
       */
      if (tracker.paused) continue;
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
    return this.all().filter((t) => !t.firedAt && !t.satisfied && !t.paused);
  }

  /**
   * Everything still live, **including what is held** (D-64).
   *
   * `open()` is "what should fire"; this is "what the owner still has". A
   * screen built on `open()` loses a paused tracker entirely — along with the
   * only control that could bring it back, which is the bug `watches()` was
   * already written around.
   */
  outstanding(): Tracker[] {
    return this.all().filter((t) => !t.firedAt && !t.satisfied);
  }

  /**
   * What was decided, newest first (D-64).
   *
   * D-60 split `satisfied` from `cancelled` because telling them apart is the
   * whole reason a follow-up is not a reminder — then stored the answer where
   * nothing could read it. Bounded: a recent record, not an archive.
   */
  settled(limit = 25): Tracker[] {
    return this.all()
      .filter((t) => t.satisfied || t.firedAt)
      /**
       * By when it *ended*, which is what the row shows (D-65).
       *
       * This sorted on `createdAt` while the payload displayed `firedAt`, so a
       * reminder made three weeks ago and fired this morning sank to the
       * bottom of a list headed "newest first" showing today's date.
       */
      .sort((a, b) => endedAt(b).getTime() - endedAt(a).getTime())
      .slice(0, limit);
  }
}
