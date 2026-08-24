import { createHash } from 'node:crypto';

import type { TrackerBook } from './followups.js';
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
 * the rule here is blunt: **the notification says that it changed and where, and
 * never what it now says.** No excerpt, no diff, no summary. A model summarising
 * attacker-authored text into a message the owner reads is the smuggling channel
 * the extract schema exists to close, and "the pricing page changed, go and
 * look" is the whole useful signal anyway.
 *
 * The fetch itself goes through `WebFetch`, which runs in the `cleo-fetch`
 * container — the page is never opened by this process (D-24).
 *
 * ## What is stored
 *
 * A hash, not the page. The comparison only needs equality, `lastValue` is a
 * text column, and keeping bodies would put a copy of every watched page into
 * the encrypted backup for no benefit.
 *
 * ## A failure is not a change
 *
 * The subtle one, and the reason this file has more error handling than logic. A
 * page that times out or 500s must not read as "it changed": that turns every
 * outage into a false alarm, and a watch that cries wolf is one that gets
 * deleted. So a failed fetch leaves `lastValue` untouched and says nothing —
 * which also means the next successful poll compares against the last *real*
 * value rather than against nothing.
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

export class Watcher {
  constructor(private readonly deps: WatcherDeps) {}

  /**
   * One pass over every open watch.
   *
   * Sequential rather than parallel: each fetch starts a container, and a dozen
   * watches firing at once would be a dozen containers on a machine that is also
   * the owner's desktop.
   */
  async sweep(): Promise<void> {
    const watches = this.deps.trackers
      .open()
      .filter((t) => t.kind === 'watch' && isWatchable(t.what));

    for (const tracker of watches) {
      let text: string;
      try {
        const page = await this.deps.web.page(tracker.what, `watch-${tracker.id}`);
        /**
         * `untrustedText` — the field name is the whole warning.
         *
         * It is hashed and compared and never read by a model or shown to the
         * owner. The typed `extract` beside it is the part that is safe to
         * surface, and even that is not surfaced here: what changed is not the
         * signal, that it changed is.
         */
        text = page.untrustedText;
      } catch {
        // Down, slow, or refused. All ordinary, none of them news — and
        // crucially `observe` is not called, so the last known value stands.
        continue;
      }

      const { changed } = this.deps.trackers.observe(tracker.id, fingerprint(text));
      if (!changed) continue;

      /**
       * Never marked fired.
       *
       * A watch is standing, not one-shot: "tell me when the price changes"
       * means every time it changes. `markFired` would end it after one.
       */
      await this.deps.notifier.notify({
        text: `👁 Something changed on ${tracker.what}`,
      }, 'watch');
    }
  }
}
