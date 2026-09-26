import { describe, it, expect } from 'vitest';
import { Store } from '../src/store/store.js';

/**
 * What the store does on a screen's every visit, timed (performance audit,
 * round 3). Home's Today panel asks for a week of day facts on every visit;
 * two locale formatters built per activity row made that 0.26 s on the
 * owner's database — the whole gateway stalled with it, chat and overlays
 * included — and growing with the thirty days of activities kept.
 */
describe('day facts', () => {
  it('reads five thousand activities in well under the time the formatters used to take', () => {
    const store = Store.open(':memory:');
    const t = Date.now();
    for (let i = 0; i < 5_000; i++) {
      const at = new Date(t - i * 60_000).toISOString();
      store.putActivity({ id: `a${i}`, kind: 'job', label: 'x', state: i % 7 === 0 ? 'failed' : 'done', detail: null, ref: null, steps: [], receipt: null, taskId: null, createdAt: at, updatedAt: at });
    }
    const started = performance.now();
    const facts = store.dayFacts(7, 'Europe/Kyiv');
    const took = performance.now() - started;
    expect(facts.reduce((n, f) => n + f.runs, 0)).toBe(5_000);
    expect(took).toBeLessThan(300);
  });

  it('still reads the day and the hour in the owner\'s time zone', () => {
    const store = Store.open(':memory:');
    // 22:30 UTC is 01:30 next day in Kyiv (UTC+3 in September): a late finish, on the next day.
    const at = '2026-09-20T22:30:00.000Z';
    store.putActivity({ id: 'late', kind: 'job', label: 'x', state: 'done', detail: null, ref: null, steps: [], receipt: null, taskId: null, createdAt: at, updatedAt: at });
    const facts = store.dayFacts(30, 'Europe/Kyiv').filter((f) => f.runs > 0);
    expect(facts).toEqual([{ day: '2026-09-21', runs: 1, failed: 0, lateFinish: true, todosClosed: 0 }]);
  });
});

describe('a long conversation (performance audit, round 3)', () => {
  // It read the first 500 messages in time order, so past 500 the chat
  // showed the oldest and never the one just written.
  it('shows the newest five hundred, oldest first, and the order holds within a millisecond', () => {
    const store = Store.open(':memory:');
    store.createConversation({ id: 'c1', title: 'long', surface: 'webchat', sessionKey: 'k' });
    for (let i = 0; i < 620; i++) store.appendMessage({ conversationId: 'c1', role: i % 2 ? 'assistant' : 'user', text: `m${i}` });
    const shown = store.listMessages('c1');
    expect(shown).toHaveLength(500);
    expect(shown[0]!.text).toBe('m120');
    expect(shown.at(-1)!.text).toBe('m619');
    expect(shown.map((m) => m.text)).toEqual(Array.from({ length: 500 }, (_, i) => `m${120 + i}`));
  });
});

describe('the work behind an approval (performance audit, round 3)', () => {
  // /api/approvals read 200 activities and searched them, per approval, on
  // every navigation; the task id has its own index. And an activity older
  // than the last 200 lost its context entirely.
  it('is found by its task id, however far back', async () => {
    const { ActivityBook } = await import('../src/activity/activity.js');
    const store = Store.open(':memory:');
    const book = new ActivityBook(store);
    const asked = book.start({ kind: 'chat', label: 'Tidy the downloads', taskId: 'task-1' });
    book.step(asked.id, 'Listing the folder');
    for (let i = 0; i < 250; i++) book.start({ kind: 'job', label: `job ${i}`, taskId: `other-${i}` });
    expect(book.forTask('task-1')).toMatchObject({ label: 'Tidy the downloads', steps: [{ text: 'Listing the folder' }] });
    expect(book.forTask('nobody')).toBeNull();
  });
});

describe('capabilities, read once (performance audit, round 3)', () => {
  it('summarises the reports it is given instead of probing everything again', async () => {
    const { CapabilityRegistry } = await import('../src/capabilities/registry.js');
    const registry = new CapabilityRegistry();
    let probes = 0;
    registry.register('engine.local', 'Local model', () => { probes += 1; return { status: 'ready' }; });
    const all = registry.all();
    expect(registry.summary(all)).toMatchObject({ ready: 1, healthy: true });
    expect(probes).toBe(1);
  });
});
