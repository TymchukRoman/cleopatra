import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';

import { confineToRoot } from '../fs/confine.js';

import type { TrackerBook, Tracker } from './followups.js';
import {
  evaluateWatch, describeWatch, appearanceVerdict, type WatchSpec,
} from './watch-spec.js';
import { folderVerdict } from './watch-folder.js';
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
  /** Endpoints the owner registered, so a watch can follow one by name (D-70). */
  endpoints?: { get: (name: string) => { url: string } | null };
  /** Where a `workspace:` watch may read, and no further (D-70). */
  workspace?: string;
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
  const target = what.trim();
  // Two more things that can be polled (D-70): an endpoint the owner
  // registered, by name; and a file in her own workspace.
  if (target.startsWith(ENDPOINT_PREFIX)) return target.length > ENDPOINT_PREFIX.length;
  if (target.startsWith(FILE_PREFIX)) return target.length > FILE_PREFIX.length;

  try {
    const url = new URL(target);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * The two non-URL things a watch may follow (D-70).
 *
 * Prefixes rather than a separate column: `what` is what the owner typed and
 * the whole tracker table is built around it, and a second field would have to
 * be threaded through every reader — which is the mistake D-64 was written
 * about. A prefix is unambiguous because neither is a valid URL scheme here.
 */
export const ENDPOINT_PREFIX = 'endpoint:';
export const FILE_PREFIX = 'workspace:';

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
   * Try a spec against a page without creating a watch (D-62).
   *
   * You could set up a phrase watch and find out fifteen minutes later that
   * the phrase was never on the page. This answers first — the same shape as
   * the digest preview: see it before you agree to it.
   *
   * Creates nothing and records nothing. The fetch goes through the sandbox
   * like every other read of the open web (D-24), and only typed fields come
   * back — `evaluateWatch` is string handling and arithmetic with no model in
   * it, which is what keeps `untrustedText` from reaching the owner.
   */
  async tryWatch(url: string, spec: WatchSpec): Promise<{
    reachable: boolean; found: boolean; says: string | null; reason?: string;
  }> {
    try {
      const page = await this.deps.web.page(url, 'watch-try');
      /**
       * Evaluated with no previous value, which is exactly the question.
       *
       * `fired` against a null previous means "this is what the page says
       * right now" — for a phrase, whether it is there at all; for a number,
       * whether one could be found. That is what the owner is asking before
       * they commit to a watch.
       */
      const verdict = evaluateWatch(spec, page.untrustedText, null, fingerprint, url);
      return {
        reachable: true,
        found: verdict.message !== null || spec.mode === 'page',
        // Built from typed fields only — never a slice of the page.
        says: verdict.message,
      };
    } catch (err) {
      return {
        reachable: false, found: false, says: null,
        reason: err instanceof Error ? err.message : String(err),
      };
    }
  }

  /**
   * Reads whatever this watch follows (D-70).
   *
   * Three sources, one shape: text out, and `evaluateWatch` — string handling
   * and arithmetic, no model — turns it into typed fields. Nothing derived from
   * any of them reaches the owner except through those fields.
   *
   * A **page** goes through the sandbox like every other read of the open web
   * (D-24). An **endpoint** is fetched by name from the host, exactly as
   * `http_request` does, redirects refused (D-49, D-69) — the owner registered
   * the address and a watch must not be a way to reach a different one. A
   * **file** is read from her own workspace and is not untrusted content in the
   * first place.
   */
  private async read(tracker: Tracker): Promise<{ untrustedText: string }> {
    const target = tracker.what.trim();

    if (target.startsWith(ENDPOINT_PREFIX)) {
      const name = target.slice(ENDPOINT_PREFIX.length);
      const endpoint = this.deps.endpoints?.get(name);
      if (!endpoint) throw new Error(`No endpoint called "${name}" is registered.`);

      const res = await fetch(endpoint.url, {
        method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(20_000),
      });
      return { untrustedText: (await res.text()).slice(0, 200_000) };
    }

    if (target.startsWith(FILE_PREFIX)) {
      const path = target.slice(FILE_PREFIX.length);
      if (!this.deps.workspace) throw new Error('No workspace is configured to watch files in.');
      // Confined, and validated rather than clamped — the same rule every other
      // workspace path in this tree follows.
      const full = confineToRoot(this.deps.workspace, path, 'the workspace');
      if (!existsSync(full)) throw new Error(`${path} is not there.`);
      return { untrustedText: readFileSync(full, 'utf8').slice(0, 200_000) };
    }

    /**
     * A search, rather than an address (D-82).
     *
     * The tracker's `what` is the query. The hits come back through the same
     * sandboxed container `web_search` uses and are flattened to one address
     * per line before they reach `evaluateWatch` — which has no I/O and never
     * learns that this one was a search rather than a page.
     *
     * **Only the addresses cross.** Titles are dropped here rather than in the
     * spec: a search result title is attacker-chosen prose in a field whose
     * whole purpose is to be read, and this watch's alert is a thing the owner
     * reads at breakfast.
     */
    if (tracker.spec.mode === 'search') {
      const found = await this.deps.web.search(target, `watch-${tracker.id}`);
      // `String.fromCharCode(10)` rather than an escape, for exactly the
      // reason `watch-spec.ts` names its own NEWLINE constant: an escaped
      // newline in this tree has been turned into a real one by a shell
      // round-trip more than once. It happened again writing this line.
      return { untrustedText: found.hits.map((hit) => hit.url).join(String.fromCharCode(10)) };
    }

    return this.deps.web.page(target, `watch-${tracker.id}`);
  }

  /**
   * One folder, listed (D-130).
   *
   * Resolved against the workspace, so a watch cannot be pointed at the rest of
   * the disk — the same containment `workspace_read` already has, and for the
   * same reason.
   */
  private async checkFolder(
    tracker: Tracker,
    spec: { mode: 'folder'; folder: string; ending?: string | undefined },
  ): Promise<void> {
    let names: string[];
    try {
      if (!this.deps.workspace) throw new Error('No workspace to watch a folder in.');
      const full = confineToRoot(this.deps.workspace, spec.folder, 'the workspace');
      names = readdirSync(full, { withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => entry.name)
        .filter((name) => !spec.ending
          || name.toLowerCase().endsWith(spec.ending.toLowerCase()));
    } catch (err) {
      // A folder that is not there is a failure like any other: reported, and
      // not silently treated as an empty folder, which would fire on every
      // file the moment it came back.
      await this.recordFailure(tracker, err);
      return;
    }

    const verdict = folderVerdict(names, tracker.lastValue);
    this.deps.trackers.recordCheck(tracker.id, {
      outcome: verdict.fired ? 'fired' : 'unchanged',
      state: verdict.state,
      // Names the owner's own filesystem produced, and a count. Safe to keep.
      detail: verdict.fired ? verdict.message : null,
    });

    if (!verdict.fired) return;
    await this.deps.notifier.notify({
      text: `👁 ${tracker.what}${String.fromCharCode(10)}${verdict.message}`,
    }, 'watch');
  }

  private async check(tracker: Tracker): Promise<void> {
    /**
     * A folder is read on the host and never fetched (D-130).
     *
     * Taken before anything else, for the same reason `appearance` is taken
     * before `evaluateWatch`: there is no page here at all, and routing it down
     * the fetch path would try to open a relative path as a URL.
     *
     * **Names and counts only.** A file dropped in by anything other than the
     * owner is untrusted, and a watch that read one would be a channel past
     * D-02 that fires on a schedule with no prompt for anybody to inspect.
     */
    if (tracker.spec.mode === 'folder') {
      await this.checkFolder(tracker, tracker.spec);
      return;
    }

    let text: string;
    try {
      const page = await this.read(tracker);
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

    /**
     * An appearance watch is decided from pixels, not text (ledger #140).
     *
     * Taken here rather than inside `evaluateWatch`, which has no browser and
     * deliberately no I/O — everything in that file is string handling, which
     * is what makes its boundary guarantees checkable.
     */
    const verdict = tracker.spec.mode === 'appearance'
      ? appearanceVerdict(
        await this.deps.web.shot(tracker.what, `watch:${tracker.id}`, tracker.steps)
          .catch(() => null),
        tracker.lastValue,
      )
      : evaluateWatch(
        tracker.spec,
        text,
        tracker.lastValue,
        fingerprint,
        // The address it came from, so `pages` can resolve a relative link.
        tracker.what,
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
