import { describe, it, expect } from 'vitest';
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

  it('forgets a finished draft after thirty minutes, and keeps twenty at most', async () => {
    let now = 0;
    const drafts = new DraftBook({ author: { draft: async () => result() }, now: () => now });
    const first = drafts.start({ prompt: 'one' });
    if (!('draft' in first)) throw new Error('busy');
    await settle();
    now += 31 * 60_000;
    drafts.start({ prompt: 'two' });
    expect(drafts.get(first.draft.id)).toBeNull();
    const ids: string[] = [];
    for (let i = 0; i < 25; i++) { await settle(); const s = drafts.start({ prompt: `p${i}` }); if ('draft' in s) ids.push(s.draft.id); }
    await settle();
    expect(drafts.get(ids[0]!)).toBeNull();
    expect(drafts.get(ids.at(-1)!)).not.toBeNull();
  });
});
