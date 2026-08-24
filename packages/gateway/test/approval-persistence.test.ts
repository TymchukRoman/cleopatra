import { describe, it, expect } from 'vitest';
import { Store } from '../src/store/store.js';
import { ApprovalBook } from '../src/tiers/approvals.js';

/**
 * Approvals survive a restart (D-32, D-11).
 *
 * They did not. The book held them in a `Map` and nothing ever read them back,
 * so a tier-3 request raised at 22:00 was gone the moment the service bounced —
 * and D-32's own header says restarts are "a weekly event, not an edge case" on
 * this machine. The reasoning that killed the `claude` child and persisted its
 * session id applies just as hard to the record of what was being asked.
 *
 * The failure was silent in both directions: the owner never saw a decision that
 * had been raised, and the task sat in `awaiting_approval` with nothing left
 * alive that could resolve it.
 */

const options = {
  ttlWakingMs: 6 * 60 * 60 * 1000,
  quietHours: { start: '22:00', end: '08:00', timezone: 'UTC' },
};

const ask = (book: ApprovalBook, command: string) => book.request({
  taskId: 'task-1',
  claudeSessionId: 'session-1',
  tool: 'host_exec',
  payload: { command },
  rationale: 'because you asked',
});

describe('a pending approval outlives the process', () => {
  it('comes back after a restart, with everything the card needs', () => {
    const store = Store.open(':memory:');
    const before = new ApprovalBook(store, options);
    const asked = ask(before, 'npm install -g something');

    // A second book over the same database is what a restart looks like.
    const after = new ApprovalBook(store, options);
    const [restored] = after.pending();

    expect(restored?.id).toBe(asked.id);
    expect(restored?.tool).toBe('host_exec');
    // The exact payload, because the card must restate it (D-11) and a card
    // that came back without it would be a card nobody can safely answer.
    expect(restored?.payload).toEqual({ command: 'npm install -g something' });
    expect(restored?.claudeSessionId).toBe('session-1');
    expect(restored?.rationale).toBe('because you asked');
  });

  it('does not bring back one that was already decided', () => {
    const store = Store.open(':memory:');
    const before = new ApprovalBook(store, options);
    const asked = ask(before, 'rm -rf something');
    before.approve(asked.id);

    expect(new ApprovalBook(store, options).pending()).toHaveLength(0);
  });

  it('does not bring back one that expired', () => {
    const store = Store.open(':memory:');
    const before = new ApprovalBook(store, options);
    const asked = ask(before, 'git push --force');
    before.deny(asked.id, 'no');

    const after = new ApprovalBook(store, options);
    expect(after.pending()).toHaveLength(0);
    // The record is still readable — a decision is part of the audit trail even
    // when it is not part of the queue.
    expect(after.get(asked.id)?.status).toBe('denied');
  });

  it('keeps the waking clock across the restart', () => {
    /**
     * Otherwise every restart silently resets the expiry budget, and an
     * approval could be kept alive indefinitely by an unlucky update schedule —
     * or, worse, expire far later than the owner was told it would.
     */
    const store = Store.open(':memory:');
    let clock = Date.parse('2026-08-24T12:00:00Z');
    const before = new ApprovalBook(store, { ...options, now: () => clock });
    ask(before, 'npm install -g something');

    clock += 90 * 60 * 1000;
    before.tick();

    const after = new ApprovalBook(store, { ...options, now: () => clock });
    expect(after.pending()[0]?.wakingElapsedMs).toBeGreaterThanOrEqual(80 * 60 * 1000);
  });
});
