import { describe, it, expect } from 'vitest';
import pino from 'pino';
import { Store } from '../src/store/store.js';
import { ApprovalBook, DEFAULT_APPROVAL_TTL_MS } from '../src/tiers/approvals.js';
import { ApprovalFlow } from '../src/agent/approval-flow.js';

/**
 * A decision made while its card is still on the way (round 3 audit). The
 * card was recorded after the send returned, whatever had happened meanwhile:
 * the entry was never removed, and the card kept live buttons for a question
 * already answered.
 */
describe('a card that arrives after the decision', () => {
  it('is settled at once and not kept', async () => {
    const store = Store.open(':memory:');
    const approvals = new ApprovalBook(store, { ttlWakingMs: DEFAULT_APPROVAL_TTL_MS });
    let arrive: (cards: never[]) => void = () => {};
    const resolved: { cards: unknown[]; text: string }[] = [];
    const card = { channel: 'telegram', ref: 'm1' };
    const flow = new ApprovalFlow({
      approvals, store, log: pino({ level: 'silent' }), timezone: 'UTC',
      notifier: {
        notify: () => new Promise((r) => { arrive = r as never; }),
        resolve: async (cards: unknown[], text: string) => { resolved.push({ cards, text }); },
      } as never,
      agent: { turn: async () => ({ ok: true }), newTaskId: () => 'x' } as never,
      onWorkflowDecision: async () => true,
    });
    const ap = approvals.request({ taskId: 't', claudeSessionId: null, tool: 'host_exec', payload: { command: 'x' }, rationale: 'r' });

    const sending = flow.deliver(ap.id);
    const settled = approvals.approve(ap.id);
    await flow.afterWebDecision(settled);
    arrive([card] as never);
    await sending;

    expect(resolved.at(-1)?.cards).toEqual([card]);
    expect((flow as unknown as { delivered: Map<string, unknown> }).delivered.size).toBe(0);
  });
});
