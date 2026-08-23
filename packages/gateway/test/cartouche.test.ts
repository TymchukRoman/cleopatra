import { describe, it, expect } from 'vitest';
import { renderCartouche, renderResolved } from '../src/channels/cartouche.js';
import type { Approval } from '../src/tiers/approvals.js';

const TTL = 24 * 60 * 60_000;

const approval = (over: Partial<Approval> = {}): Approval => ({
  id: 'a1',
  taskId: 't1',
  claudeSessionId: 'sess',
  tool: 'send_message',
  payload: { to: '@mark', text: 'Hi Mark — following up on the invoice.' },
  rationale: 'You asked me to chase it Thursday.',
  status: 'pending',
  createdAt: new Date('2026-08-24T10:00:00+03:00'),
  wakingElapsedMs: 0,
  ...over,
});

describe('renderCartouche (Design §8, D-11)', () => {
  it('shows the exact payload, not a description of it', () => {
    const c = renderCartouche(approval(), TTL);
    expect(c.text).toContain('@mark');
    expect(c.text).toContain('Hi Mark — following up on the invoice.');
  });

  it('offers exactly Approve and Deny — Edit was removed (D-11)', () => {
    const actions = renderCartouche(approval(), TTL).buttons.map((b) => b.action);
    expect(actions).toEqual(['approve', 'deny']);
  });

  it('gives the two buttons equal weight — no dark patterns', () => {
    const [approve, deny] = renderCartouche(approval(), TTL).buttons;
    // Neither label shouts nor whispers: no "⚠️ Deny", no "✅ APPROVE".
    expect(approve!.label).toBe('Approve');
    expect(deny!.label).toBe('Deny');
  });

  it('states the rationale, but as context rather than as the payload', () => {
    const c = renderCartouche(approval(), TTL);
    expect(c.text).toContain('You asked me to chase it Thursday.');
    expect(c.text.indexOf('Exactly this:')).toBeLessThan(c.text.indexOf('Why:'));
  });

  it('says the expiry clock pauses overnight, so a stopped countdown is not alarming', () => {
    expect(renderCartouche(approval(), TTL).text).toMatch(/quiet hours/i);
  });

  it('shows an absolute time for a hard deadline instead of a countdown', () => {
    const c = renderCartouche(approval({ hardDeadline: new Date('2026-08-25T09:00:00+03:00') }), TTL);
    expect(c.text).toMatch(/must be decided before/i);
  });

  it('carries the approval id on both buttons', () => {
    const c = renderCartouche(approval(), TTL);
    for (const b of c.buttons) expect(b.value).toContain('a1');
  });

  it('uses no countdown-pressure language', () => {
    const text = renderCartouche(approval(), TTL).text.toLowerCase();
    for (const word of ['hurry', 'act now', 'expiring soon', 'last chance']) {
      expect(text).not.toContain(word);
    }
  });
});

describe('renderResolved (Design §9)', () => {
  it('edits to a truthful approved state', () => {
    expect(renderResolved(approval({ status: 'approved', decidedAt: new Date() }))).toMatch(/^✓ Approved/);
  });

  it('records the denial reason', () => {
    const out = renderResolved(approval({ status: 'denied', denialReason: 'wrong recipient', decidedAt: new Date() }));
    expect(out).toContain('wrong recipient');
  });

  it('says plainly that an expired approval was NOT carried out', () => {
    // Scrolling back months later, "expired" must not read as ambiguous.
    const out = renderResolved(approval({ status: 'expired' }));
    expect(out).toMatch(/not carried out/i);
  });

  it('never leaves a decided card looking pending', () => {
    for (const status of ['approved', 'denied', 'expired'] as const) {
      expect(renderResolved(approval({ status, decidedAt: new Date() })))
        .not.toMatch(/waiting for your decision/i);
    }
  });
});
