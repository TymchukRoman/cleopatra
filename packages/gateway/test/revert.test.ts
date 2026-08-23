import { describe, it, expect, vi } from 'vitest';
import { RevertBook, registerTier2, NotReversible } from '../src/tiers/revert.js';

describe('registerTier2 — the forcing function (D-14)', () => {
  it('accepts a tool that declares its inverse', () => {
    expect(() => registerTier2('create_event', {
      describes: 'Created "Dentist" on Thursday',
      receipt: { eventId: 'e1' },
      revert: async () => {},
    })).not.toThrow();
  });

  it('refuses a tier-2 tool with no inverse', () => {
    // "Reversible" with no implemented reversal is tier 3 wearing a disguise.
    expect(() => registerTier2('send_message', {
      describes: 'Sent a message',
      receipt: {},
    })).toThrow(NotReversible);
  });

  it('refuses one with no owner-facing description', () => {
    expect(() => registerTier2('x', { receipt: {}, revert: async () => {} })).toThrow(NotReversible);
  });

  it('says in the error that it should be tier 3 instead', () => {
    expect(() => registerTier2('send_message', { describes: 'x', receipt: {} }))
      .toThrow(/tier 3/i);
  });
});

describe('RevertBook', () => {
  it('records an action as revertible and describes it in the owner’s words', () => {
    const book = new RevertBook();
    const h = book.record({
      describes: 'Created "Dentist" on Thursday at 14:00',
      receipt: { eventId: 'e1' },
      revert: async () => {},
    });
    expect(h.state).toBe('available');
    expect(h.describes).toContain('Dentist');
  });

  it('performs the reversal', async () => {
    const book = new RevertBook();
    const undo = vi.fn(async () => {});
    const h = book.record({ describes: 'x', receipt: { id: 1 }, revert: undo });
    await book.revert(h.id);
    expect(undo).toHaveBeenCalledWith({ id: 1 });
    expect(book.get(h.id)?.state).toBe('done');
  });

  it('refuses to revert twice', async () => {
    const book = new RevertBook();
    const h = book.record({ describes: 'x', receipt: {}, revert: async () => {} });
    await book.revert(h.id);
    await expect(book.revert(h.id)).rejects.toThrow(/no longer/i);
  });

  it('stays available far longer than a toast — this is not Undo', async () => {
    // The 3 a.m. case: nobody is watching a ten-second window.
    let clock = 0;
    const book = new RevertBook(() => clock);
    const h = book.record({ describes: 'x', receipt: {}, revert: async () => {} });
    clock += 6 * 60 * 60_000;
    expect(book.get(h.id)?.state).toBe('available');
  });

  it('expires only when the action itself stops being reversible', () => {
    let clock = 0;
    const book = new RevertBook(() => clock);
    const h = book.record({
      describes: 'x', receipt: {}, revert: async () => {}, reversibleForMs: 60_000,
    });
    clock += 120_000;
    expect(book.get(h.id)?.state).toBe('expired');
  });

  it('refuses to revert an expired action', async () => {
    let clock = 0;
    const book = new RevertBook(() => clock);
    const h = book.record({ describes: 'x', receipt: {}, revert: async () => {}, reversibleForMs: 1 });
    clock += 1000;
    await expect(book.revert(h.id)).rejects.toThrow(/expired/i);
  });

  it('lists what is still revertible', () => {
    const book = new RevertBook();
    book.record({ describes: 'a', receipt: {}, revert: async () => {} });
    book.record({ describes: 'b', receipt: {}, revert: async () => {} });
    expect(book.available()).toHaveLength(2);
  });
});
