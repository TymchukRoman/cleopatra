import { describe, it, expect, beforeEach, vi } from 'vitest';

import { Watcher, isWatchable } from '../src/jobs/watcher.js';
import { TrackerBook } from '../src/jobs/followups.js';
import { Store } from '../src/store/store.js';
import type { WebFetch } from '../src/mcp/fetch-tool.js';

/**
 * Watches that actually fire (D-49).
 *
 * `TrackerBook.observe()` existed, knew how to tell a change from a first
 * sighting, and **nothing ever called it**. Reminders and follow-ups fired from
 * the heartbeat; a watch sat in the list forever. The UI happily offered "Watch
 * for a change", so the product was again promising something it had no
 * mechanism to keep — the same failure as the unpersisted trackers, one layer
 * up.
 *
 * ## The page is untrusted (Concerns §2)
 *
 * A watched page is written by someone else, and this fetches it on a timer and
 * puts the result in front of the owner. So the notification says **that** it
 * changed and where — never what it now says. A summary of attacker-authored
 * text delivered to the owner is the smuggling channel the extract schema exists
 * to prevent, and "the page changed, go and look" is the whole useful signal
 * anyway.
 *
 * What is stored is a **hash**, not the page: `lastValue` is a text column, the
 * comparison only needs equality, and keeping the body would put a copy of every
 * watched page in the backup.
 */

let store: Store;
let trackers: TrackerBook;

const notes: string[] = [];
const notifier = {
  notify: async (card: { text: string }) => { notes.push(card.text); return null; },
} as unknown as Parameters<typeof makeWatcher>[0]['notifier'];

/**
 * A page server whose body can be changed between polls.
 *
 * Returns the **real** `FetchedPage` shape — `{ extract, untrustedText }`. The
 * first version of this stub invented `{ ok, title, text }`, which typechecked
 * through the `as unknown as` cast and passed happily against an interface the
 * product does not have. That is the mock-that-agrees-with-nobody failure this
 * codebase has already been bitten by twice.
 */
function fetcher(bodies: Record<string, string | Error>): WebFetch {
  return {
    page: async (url: string) => {
      const body = bodies[url];
      if (body === undefined) throw new Error(`no stub for ${url}`);
      if (body instanceof Error) throw body;
      return {
        extract: { title: 'A page', summary: [], links: [] },
        untrustedText: body,
      };
    },
  } as unknown as WebFetch;
}

function makeWatcher(deps: { web: WebFetch; notifier: { notify: (c: { text: string }) => Promise<unknown> } }) {
  return new Watcher({ trackers, web: deps.web, notifier: deps.notifier as never });
}

beforeEach(() => {
  store = Store.open(':memory:');
  trackers = new TrackerBook(store);
  notes.length = 0;
});

describe('what can be watched', () => {
  it('accepts an http and https page', () => {
    expect(isWatchable('https://example.com/pricing')).toBe(true);
    expect(isWatchable('http://example.com')).toBe(true);
  });

  it('refuses anything that is not a page to fetch', () => {
    /**
     * A watch on "the delivery" can never fire — nothing polls a sentence. The
     * form refuses it rather than storing a tracker that will sit there
     * forever looking like it is doing something.
     */
    expect(isWatchable('the boiler delivery')).toBe(false);
    expect(isWatchable('file:///etc/passwd')).toBe(false);
    expect(isWatchable('javascript:alert(1)')).toBe(false);
    expect(isWatchable('')).toBe(false);
  });
});

describe('a watch fires on change and stays silent otherwise', () => {
  it('says nothing on the first look', async () => {
    // Otherwise every new watch fires once for nothing, which is the fastest
    // way to teach someone to ignore them.
    trackers.add({ kind: 'watch', what: 'https://example.com/a' });
    const watcher = makeWatcher({ web: fetcher({ 'https://example.com/a': 'v1' }), notifier });

    await watcher.sweep();
    expect(notes).toEqual([]);
  });

  it('says nothing when the page has not moved', async () => {
    trackers.add({ kind: 'watch', what: 'https://example.com/a' });
    const watcher = makeWatcher({ web: fetcher({ 'https://example.com/a': 'v1' }), notifier });

    await watcher.sweep();
    await watcher.sweep();
    expect(notes).toEqual([]);
  });

  it('reports a change, with the address and not the contents', async () => {
    const bodies: Record<string, string> = { 'https://example.com/a': 'v1' };
    trackers.add({ kind: 'watch', what: 'https://example.com/a' });
    const watcher = makeWatcher({ web: fetcher(bodies), notifier });

    await watcher.sweep();
    bodies['https://example.com/a'] = 'PRICES WENT UP, act now';
    await watcher.sweep();

    expect(notes).toHaveLength(1);
    expect(notes[0]).toContain('https://example.com/a');
    // The page is written by someone else. Its text never reaches the owner
    // through this path (Concerns §2).
    expect(notes[0]).not.toContain('act now');
  });

  it('keeps watching after it fires', async () => {
    // A watch is standing, not one-shot: "tell me when the price changes" means
    // every time. `firedAt` would end it after one.
    const bodies: Record<string, string> = { 'https://example.com/a': 'v1' };
    trackers.add({ kind: 'watch', what: 'https://example.com/a' });
    const watcher = makeWatcher({ web: fetcher(bodies), notifier });

    await watcher.sweep();
    bodies['https://example.com/a'] = 'v2';
    await watcher.sweep();
    bodies['https://example.com/a'] = 'v3';
    await watcher.sweep();

    expect(notes).toHaveLength(2);
    expect(trackers.open().some((t) => t.kind === 'watch')).toBe(true);
  });

  it('stores a hash, never the page', async () => {
    trackers.add({ kind: 'watch', what: 'https://example.com/a' });
    const watcher = makeWatcher({
      web: fetcher({ 'https://example.com/a': 'a very long page body '.repeat(200) }),
      notifier,
    });
    await watcher.sweep();

    const stored = trackers.all()[0]!.lastValue!;

    /**
     * A hash and two counts (ledger #141).
     *
     * The stored state gained `:lines:chars` so the *next* check can say how
     * much moved — "12 lines added" rather than "something changed". Both are
     * numbers computed here, so the property this test exists for is
     * unchanged and asserted below: no page text at rest, and none available
     * to cross back to the owner (Concerns §2).
     */
    expect(stored).toMatch(/^[0-9a-f]{16,}:\d+:\d+$/);
    expect(stored).not.toContain('long page body');
    expect(stored).not.toMatch(/[a-z]{4,}/);
  });
});

describe('failures are not changes', () => {
  it('does not report a change when the fetch fails', async () => {
    /**
     * The dangerous case. A page that 500s or times out must not read as "it
     * changed" — that turns every outage into a false alarm, and a watch that
     * cries wolf is one that gets deleted.
     */
    const bodies: Record<string, string | Error> = { 'https://example.com/a': 'v1' };
    trackers.add({ kind: 'watch', what: 'https://example.com/a' });
    const watcher = makeWatcher({ web: fetcher(bodies), notifier });

    await watcher.sweep();
    bodies['https://example.com/a'] = new Error('gateway timeout');
    await watcher.sweep();

    expect(notes).toEqual([]);
  });

  it('leaves the last known value alone when a fetch fails', async () => {
    // Otherwise the next successful poll compares against nothing and reports a
    // change that never happened.
    const bodies: Record<string, string | Error> = { 'https://example.com/a': 'v1' };
    trackers.add({ kind: 'watch', what: 'https://example.com/a' });
    const watcher = makeWatcher({ web: fetcher(bodies), notifier });

    await watcher.sweep();
    const before = trackers.all()[0]!.lastValue;

    bodies['https://example.com/a'] = new Error('down');
    await watcher.sweep();
    expect(trackers.all()[0]!.lastValue).toBe(before);

    bodies['https://example.com/a'] = 'v1';
    await watcher.sweep();
    expect(notes).toEqual([]);
  });

  it('one broken watch does not stop the others', async () => {
    const bodies: Record<string, string | Error> = {
      'https://example.com/bad': new Error('down'),
      'https://example.com/good': 'v1',
    };
    trackers.add({ kind: 'watch', what: 'https://example.com/bad' });
    trackers.add({ kind: 'watch', what: 'https://example.com/good' });
    const watcher = makeWatcher({ web: fetcher(bodies), notifier });

    await watcher.sweep();
    bodies['https://example.com/good'] = 'v2';
    await watcher.sweep();

    expect(notes).toHaveLength(1);
    expect(notes[0]).toContain('good');
  });
});

describe('it only walks what it should', () => {
  it('ignores reminders and follow-ups', async () => {
    const page = vi.fn();
    trackers.add({ kind: 'reminder', what: 'https://example.com/a', dueAt: new Date() });
    trackers.add({ kind: 'follow-up', what: 'https://example.com/a', dueAt: new Date() });

    await makeWatcher({ web: { page } as unknown as WebFetch, notifier }).sweep();
    expect(page).not.toHaveBeenCalled();
  });

  it('ignores a watch that is not a fetchable page', async () => {
    // Legacy rows exist: watches could be created by the model before the form
    // refused a non-URL, so the sweep has to skip them rather than throw.
    const page = vi.fn();
    trackers.add({ kind: 'watch', what: 'the boiler delivery' });

    await makeWatcher({ web: { page } as unknown as WebFetch, notifier }).sweep();
    expect(page).not.toHaveBeenCalled();
  });
});
