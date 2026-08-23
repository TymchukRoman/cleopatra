import { describe, it, expect, beforeEach } from 'vitest';
import { Store } from '../src/store/store.js';
import { ApprovalBook } from '../src/tiers/approvals.js';

const QUIET = { start: '22:00', end: '08:00', timezone: 'Europe/Kyiv' };
const HOUR = 60 * 60_000;

/** 10:00 Kyiv — comfortably awake. */
const MORNING = new Date('2026-08-24T10:00:00+03:00').getTime();
/** 23:00 Kyiv — inside quiet hours. */
const NIGHT = new Date('2026-08-24T23:00:00+03:00').getTime();

function bookAt(start: number): { book: ApprovalBook; advance: (ms: number) => void; store: Store } {
  let clock = start;
  const store = Store.open(':memory:');
  const book = new ApprovalBook(store, {
    ttlWakingMs: 24 * HOUR, quietHours: QUIET, now: () => clock,
  });
  return { book, store, advance: (ms) => { clock += ms; } };
}

const req = () => ({
  taskId: 't1',
  claudeSessionId: 'sess-abc',
  tool: 'send_message',
  payload: { to: '@mark', text: 'The full and exact message body.' },
  rationale: 'You asked me to follow up.',
});

describe('ApprovalBook basics', () => {
  let ctx: ReturnType<typeof bookAt>;
  beforeEach(() => { ctx = bookAt(MORNING); });

  it('starts pending and carries the exact payload, not a summary', () => {
    const a = ctx.book.request(req());
    expect(a.status).toBe('pending');
    expect((a.payload as { text: string }).text).toBe('The full and exact message body.');
  });

  it('keeps the claude session id so the run can be resumed (D-32)', () => {
    expect(ctx.book.request(req()).claudeSessionId).toBe('sess-abc');
  });

  it('approves and records the payload in the audit ledger', () => {
    const a = ctx.book.request(req());
    ctx.book.approve(a.id);
    expect(ctx.store.readAudit().some((e) => e.action === 'tier3.approved')).toBe(true);
  });

  it('denies with a reason', () => {
    const a = ctx.book.request(req());
    ctx.book.deny(a.id, 'wrong recipient');
    expect(ctx.book.get(a.id)?.denialReason).toBe('wrong recipient');
  });

  it('refuses a second decision', () => {
    const a = ctx.book.request(req());
    ctx.book.approve(a.id);
    expect(() => ctx.book.deny(a.id, 'changed my mind')).toThrow(/already/i);
  });
});

describe('expiry (D-15)', () => {
  it('expires after the waking budget is spent', () => {
    const ctx = bookAt(MORNING);
    const a = ctx.book.request(req());
    ctx.advance(25 * HOUR);
    ctx.book.tick();
    expect(ctx.book.get(a.id)?.status).toBe('expired');
  });

  it('does NOT consume the budget during quiet hours', () => {
    // The bug this forbids: an approval arriving at 23:00, silenced by design,
    // auto-denying before the owner wakes.
    const ctx = bookAt(NIGHT);
    const a = ctx.book.request(req());
    for (let i = 0; i < 8; i += 1) { ctx.advance(HOUR); ctx.book.tick(); }
    expect(ctx.book.get(a.id)?.status).toBe('pending');
    expect(ctx.book.get(a.id)?.wakingElapsedMs).toBe(0);
  });

  it('resumes consuming the budget once quiet hours end', () => {
    const ctx = bookAt(NIGHT);
    const a = ctx.book.request(req());
    ctx.advance(10 * HOUR);           // through the night into 09:00
    ctx.book.tick();
    expect(ctx.book.get(a.id)!.wakingElapsedMs).toBeGreaterThan(0);
  });

  it('always expires to denied, never to approved', () => {
    const ctx = bookAt(MORNING);
    const a = ctx.book.request(req());
    ctx.advance(25 * HOUR);
    ctx.book.tick();
    expect(ctx.book.get(a.id)?.status).not.toBe('approved');
    expect(ctx.book.resumePayload(a.id).approved).toBe(false);
  });

  it('honours a hard deadline even inside quiet hours', () => {
    const ctx = bookAt(NIGHT);
    const a = ctx.book.request({ ...req(), hardDeadline: new Date(NIGHT + HOUR) });
    ctx.advance(2 * HOUR);
    ctx.book.tick();
    expect(ctx.book.get(a.id)?.status).toBe('expired');
  });

  it('records expiry in the ledger', () => {
    const ctx = bookAt(MORNING);
    ctx.book.request(req());
    ctx.advance(25 * HOUR);
    ctx.book.tick();
    expect(ctx.store.readAudit().some((e) => e.action === 'tier3.expired')).toBe(true);
  });
});

describe('resumePayload (D-32)', () => {
  it('hands an approved run the exact payload', () => {
    const ctx = bookAt(MORNING);
    const a = ctx.book.request(req());
    ctx.book.approve(a.id);
    const r = ctx.book.resumePayload(a.id);
    expect(r.approved).toBe(true);
    expect((r.payload as { to: string }).to).toBe('@mark');
  });

  it('tells a denied run why, so it does not simply retry', () => {
    const ctx = bookAt(MORNING);
    const a = ctx.book.request(req());
    ctx.book.deny(a.id, 'wrong recipient');
    expect(ctx.book.resumePayload(a.id).reason).toContain('wrong recipient');
  });

  it('never returns a payload for an expired approval', () => {
    const ctx = bookAt(MORNING);
    const a = ctx.book.request(req());
    ctx.advance(25 * HOUR);
    ctx.book.tick();
    expect(ctx.book.resumePayload(a.id).payload).toBeUndefined();
  });

  it('refuses an unknown id rather than assuming approval', () => {
    expect(bookAt(MORNING).book.resumePayload('made-up').approved).toBe(false);
  });
});
