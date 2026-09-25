import { createHash } from 'node:crypto';

import type { TrackerBook, Tracker } from './followups.js';
import { evaluateWatch, describeWatch } from './watch-spec.js';
import type { WebFetch } from '../mcp/fetch-tool.js';
import type { OwnerNotifier } from '../channels/notifier.js';

/**
 * Watches that actually fire (D-49, Blueprint §3).
 *
 * `TrackerBook.observe()` existed, knew how to tell a change from a first
 * sighting, and **nothing ever called it**. Reminders and follow-ups fired from
 * the heartbeat; a watch sat in the list forever doing nothing, while the UI
 * offered "Watch for a change" — a promise with no mechanism behind it.
 *
 * ## The page is untrusted, and this is the riskiest shape there is
 *
 * A watched page is written by somebody else, fetched on a timer, and its result
 * put in front of the owner. That is the exact pipeline Concerns §2 is about, so
 * everything the owner reads is assembled from typed fields and their own words.
 * `watch-spec.ts` holds that reasoning in full and is where the guarantee lives;
 * this file's job is to fetch, ask it, and deliver. **No model runs here.** A
 * model summarising attacker-authored text into a message the owner trusts is
 * the smuggling channel the extract schema exists to close, and no amount of
 * prompt wording makes it safe.
 *
 * The fetch itself goes through `WebFetch`, which runs in the `cleo-fetch`
 * container — the page is never opened by this process (D-24).
 *
 * ## A failure is not a change
 *
 * The subtle one, and the reason this file has more error handling than logic. A
 * page that times out or 500s must not read as "it changed": that turns every
 * outage into a false alarm, and a watch that cries wolf is one that gets
 * deleted. So a failed fetch leaves the last known value untouched — which also
 * means the next successful poll compares against the last *real* value rather
 * than against nothing.
 *
 * What is new is that a failure is no longer *silent*. It is counted, and the
 * count is what makes a dead watch visible: a watch that has been 404ing for
 * three weeks otherwise reads exactly like one where nothing has happened.
 */

export interface WatcherDeps {
  trackers: TrackerBook;
  web: WebFetch;
  notifier: OwnerNotifier;
}

/**
 * Can this be watched at all?
 *
 * A watch on "the boiler delivery" can never fire — nothing polls a sentence.
 * The form refuses one rather than storing a tracker that sits in the list
 * looking like it is doing something, and the sweep skips any that predate that
 * rule.
 */
export function isWatchable(what: string): boolean {
  try {
    const url = new URL(what.trim());
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

/** What a page looked like, in 32 characters. */
function fingerprint(text: string): string {
  return createHash('sha256').update(text).digest('hex').slice(0, 32);
}

/**
 * How many failures in a row before the owner is told the watch is broken.
 *
 * Three, at a fifteen-minute cadence, is about forty-five minutes — long enough
 * that an ordinary blip stays quiet, short enough that a site which has moved
 * does not go unnoticed for a week.
 */
export const FAILURES_BEFORE_ALARM = 3;

export class Watcher {
  constructor(private readonly deps: WatcherDeps) {}

  /**
   * One pass over every open watch.
   *
   * Sequential rather than parallel: each fetch starts a container, and a dozen
   * watches firing at once would be a dozen containers on a machine that is also
   * the owner's desktop.
   */
  async sweep(report: (text: string) => void = () => {}): Promise<void> {
    const watches = this.deps.trackers
      .open()
      .filter((t) => t.kind === 'watch' && isWatchable(t.what));

    if (watches.length === 0) {
      report('Nothing to check');
      return;
    }

    let n = 0;
    for (const tracker of watches) {
      n += 1;
      /**
       * Said out loud as it goes.
       *
       * A sweep opens a container per page and can take a minute; a card
       * reading "running" for that long with no detail is indistinguishable
       * from one that is stuck.
       */
      report(`Checking ${n} of ${watches.length}: ${tracker.what}`);
      await this.check(tracker);
    }
  }

  /**
   * One watch, checked now, on the owner's say-so (D-55).
   *
   * A broken watch could only be deleted from the dashboard, which is the wrong
   * repair for the commonest cause — a site that was down for an hour. The
   * sweep would have got to it within fifteen minutes anyway; what this buys is
   * knowing *whether it is fixed* without waiting to find out.
   *
   * Returns false when there is nothing checkable under that id, so the route
   * can answer 404 rather than reporting success for a watch that is not there.
   */
  async checkNow(id: string): Promise<boolean> {
    const tracker = this.deps.trackers
      .open()
      .find((t) => t.id === id && t.kind === 'watch' && isWatchable(t.what));
    if (!tracker) return false;

    await this.check(tracker);
    return true;
  }

  private async check(tracker: Tracker): Promise<void> {
    let text: string;
    try {
      const page = await this.deps.web.page(tracker.what, `watch-${tracker.id}`);
      /**
       * `untrustedText` — the field name is the whole warning.
       *
       * It reaches `evaluateWatch`, which is string handling and arithmetic and
       * has no model in it. Nothing derived from this string reaches the owner
       * except through the typed fields that function builds.
       */
      text = page.untrustedText;
    } catch (err) {
      await this.recordFailure(tracker, err);
      return;
    }

    const verdict = evaluateWatch(
      tracker.spec,
      text,
      tracker.lastValue,
      fingerprint,
    );

    this.deps.trackers.recordCheck(tracker.id, {
      outcome: verdict.fired ? 'fired' : 'unchanged',
      state: verdict.state,
      // The message is built from typed fields, so it is safe to keep.
      detail: verdict.fired ? verdict.message : null,
    });

    if (!verdict.fired) return;

    /**
     * Never marked fired.
     *
     * A watch is standing, not one-shot: "tell me when the price changes" means
     * every time it changes. `markFired` would end it after one.
     */
    await this.deps.notifier.notify({
      text: verdict.message
        ? `👁 ${tracker.what}\n${verdict.message}`
        : `👁 Something changed on ${tracker.what}`,
    }, 'watch');
  }

  /**
   * A failed poll, counted rather than swallowed.
   *
   * The owner is told once, on the threshold, and not again while it stays
   * broken — a watch that reports its own outage every fifteen minutes is worse
   * than one that says nothing, because it trains the owner to mute the channel
   * that also carries the real alerts.
   */
  private async recordFailure(tracker: Tracker, err: unknown): Promise<void> {
    const reason = err instanceof Error ? err.message : String(err);
    this.deps.trackers.recordCheck(tracker.id, { outcome: 'failed', detail: reason });

    const failures = tracker.consecutiveFailures + 1;
    if (failures !== FAILURES_BEFORE_ALARM) return;

    await this.deps.notifier.notify({
      text:
        `⚠ A watch has stopped working.\n${tracker.what}\n` +
        `Watching for: ${describeWatch(tracker.spec)}\n` +
        `${failures} checks in a row have failed. It will keep trying.`,
    }, 'watch');
  }
}
