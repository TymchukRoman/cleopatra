import { describe, it, expect } from 'vitest';
import { Store } from '../src/store/store.js';
import { DraftBook } from '../src/workflows/drafts.js';
import { DraftStopped, NoModelReady, type DraftRequest, type DraftResult } from '../src/workflows/author.js';

/**
 * Drafts in the background (workflow author spec §6): a minute or three on
 * the local model, so the screen asks, then looks again.
 */
const result = (over: Partial<DraftResult> = {}): DraftResult => ({
  ok: true, workflow: { name: 'top-songs' }, problems: [], assumptions: ['The US chart'], endpoints: [], changes: [], rounds: 1, engine: 'local', ...over,
});

/** An author whose answer the test releases. */
function held() {
  const calls: DraftRequest[] = [];
  let finish: ((r: DraftResult) => void) | null = null;
  let fail: ((e: Error) => void) | null = null;
  return {
    calls,
    author: {
      draft: (req: DraftRequest) => {
        calls.push(req);
        req.onStep?.('Asking the local model');
        return new Promise<DraftResult>((resolve, reject) => {
          finish = resolve; fail = reject;
          req.signal.addEventListener('abort', () => reject(new DraftStopped()), { once: true });
        });
      },
    },
    finish: (r: DraftResult) => finish!(r),
    fail: (e: Error) => fail!(e),
  };
}

const settle = () => new Promise((r) => setTimeout(r, 0));

function activities() {
  const log: string[] = [];
  return {
    log,
    book: {
      start: (i: { label: string }) => { log.push(`start ${i.label}`); return { id: 'a1' } as never; },
      step: (_id: string, t: string) => { log.push(`step ${t}`); },
      finish: (_id: string, r?: { detail?: string }) => { log.push(`finish ${r?.detail ?? ''}`); },
      fail: (_id: string, d: string) => { log.push(`fail ${d}`); },
    },
  };
}

describe('a draft in the background', () => {
  it('starts working, narrates to a card, and is ready with the result', async () => {
    const a = held(); const cards = activities();
    const drafts = new DraftBook({ author: a.author, activities: cards.book });
    const started = drafts.start({ prompt: 'top 10 songs' });
    if (!('draft' in started)) throw new Error('busy');
    expect(started.draft).toMatchObject({ status: 'working', kind: 'create', steps: ['Asking the local model'] });
    a.finish(result());
    await settle();
    expect(drafts.get(started.draft.id)).toMatchObject({ status: 'ready', result: { ok: true, assumptions: ['The US chart'] } });
    expect(cards.log[0]).toBe('start Drafting a workflow from a prompt');
    expect(cards.log.at(-1)).toMatch(/^finish/);
  });

  it('a change carries the current workflow and names it on the card', async () => {
    const a = held(); const cards = activities();
    const drafts = new DraftBook({ author: a.author, activities: cards.book });
    const started = drafts.start({ prompt: 'weekly', current: { name: 'release-watch' }, name: 'release-watch' });
    expect('draft' in started && started.draft.kind).toBe('change');
    expect(a.calls[0]!.current).toEqual({ name: 'release-watch' });
    expect(cards.log[0]).toBe('start Changing release-watch from a prompt');
  });

  it('one at a time: a second while one works is refused with a sentence', () => {
    const drafts = new DraftBook({ author: held().author });
    drafts.start({ prompt: 'one' });
    expect(drafts.start({ prompt: 'two' })).toEqual({ busy: 'Cleo is already drafting one. Wait for it, or stop it.' });
  });

  it('stops when asked, and a stopped draft frees the way for the next', async () => {
    const a = held();
    const drafts = new DraftBook({ author: a.author });
    const started = drafts.start({ prompt: 'one' });
    if (!('draft' in started)) throw new Error('busy');
    expect(drafts.stop(started.draft.id)).toBe(true);
    await settle();
    expect(drafts.get(started.draft.id)).toMatchObject({ status: 'stopped' });
    expect('draft' in drafts.start({ prompt: 'two' })).toBe(true);
    expect(drafts.stop('no-such-draft')).toBe(false);
  });

  it('a failure is kept with its sentence', async () => {
    const a = held();
    const drafts = new DraftBook({ author: a.author });
    const started = drafts.start({ prompt: 'one' });
    if (!('draft' in started)) throw new Error('busy');
    a.fail(new NoModelReady());
    await settle();
    expect(drafts.get(started.draft.id)).toMatchObject({ status: 'failed', error: expect.stringContaining('No model is ready') });
  });

  it('finds the latest draft for a screen, working or ready and not yet taken (review, 2026-09-26)', async () => {
    // Leaving the Workflows screen while a draft was being made left it
    // unreachable, and every new one was refused until it ended.
    const a = held();
    const drafts = new DraftBook({ author: a.author });
    const started = drafts.start({ prompt: 'one' });
    if (!('draft' in started)) throw new Error('busy');
    expect(drafts.latest({ kind: 'create' })?.id).toBe(started.draft.id);
    expect(drafts.latest({ kind: 'change', workflow: 'release-watch' })).toBeNull();
    a.finish(result());
    await settle();
    expect(drafts.latest({ kind: 'create' })).toMatchObject({ id: started.draft.id, status: 'ready' });
    drafts.get(started.draft.id, { take: true });
    expect(drafts.latest({ kind: 'create' })).toBeNull();
  });

  it('keeps a finished draft until it is dismissed, however long it waits (owner report, round 3)', async () => {
    // A draft made while the screen was closed, or refreshed, finished and
    // was forgotten thirty minutes later: nothing ever showed it.
    let now = 0;
    const drafts = new DraftBook({ author: { draft: async () => result() }, now: () => now });
    const first = drafts.start({ prompt: 'one' });
    if (!('draft' in first)) throw new Error('busy');
    await settle();
    now += 3 * 24 * 60 * 60_000;
    drafts.start({ prompt: 'two' });
    await settle();
    expect(drafts.get(first.draft.id)).toMatchObject({ status: 'ready' });
    expect(drafts.list().map((d) => d.prompt)).toEqual(['two', 'one']);
    expect(drafts.dismiss(first.draft.id)).toBe(true);
    expect(drafts.get(first.draft.id)).toBeNull();
    expect(drafts.list().map((d) => d.prompt)).toEqual(['two']);
  });
});

describe('drafts kept in the store (owner report, round 3)', () => {
  // "I refreshed the page: the loading disappeared and the item never
  // appeared." A draft is the server's work: it is written down as it goes,
  // listed for any screen that asks, and survives a restart.
  it('lists what is being made and what is ready, from a fresh book on the same store', async () => {
    const store = Store.open(':memory:');
    const a = held();
    const drafts = new DraftBook({ author: a.author, store: store.workflows });
    const started = drafts.start({ prompt: 'top songs every morning' });
    if (!('draft' in started)) throw new Error('busy');
    expect(drafts.list()).toMatchObject([{ id: started.draft.id, status: 'working', steps: ['Asking the local model'] }]);
    a.finish(result());
    await settle();
    expect(new DraftBook({ author: a.author, store: store.workflows }).list()).toMatchObject([{ id: started.draft.id, status: 'ready', result: { ok: true } }]);
  });

  it('marks one that was being made when she stopped, rather than losing it', () => {
    const store = Store.open(':memory:');
    const drafts = new DraftBook({ author: held().author, store: store.workflows });
    const started = drafts.start({ prompt: 'x' });
    if (!('draft' in started)) throw new Error('busy');
    const after = new DraftBook({ author: held().author, store: store.workflows });
    expect(after.list()).toMatchObject([{ id: started.draft.id, status: 'stopped', error: expect.stringMatching(/restart/) }]);
    expect('draft' in after.start({ prompt: 'y' })).toBe(true);
  });

  it('a dismissed one is gone from the store too', async () => {
    const store = Store.open(':memory:');
    const drafts = new DraftBook({ author: { draft: async () => result() }, store: store.workflows });
    const started = drafts.start({ prompt: 'x' });
    if (!('draft' in started)) throw new Error('busy');
    await settle();
    drafts.dismiss(started.draft.id);
    expect(new DraftBook({ author: held().author, store: store.workflows }).list()).toEqual([]);
  });
});
