import { describe, it, expect } from 'vitest';
import { SerialTurns, answersAtOnce } from '../src/channels/serial-turns.js';

/**
 * grammY hands updates over one at a time and waits for each handler. A turn
 * can run for minutes, so /killswitch, /stop and an Approve press sent during
 * it all waited for it to finish (gateway audit A5).
 */
describe('turns run one at a time without holding the channel', () => {
  it('enqueue returns at once, and turns run in the order they arrived', async () => {
    const turns = new SerialTurns(() => {});
    const order: string[] = [];
    let releaseFirst: () => void = () => {};
    turns.enqueue(() => new Promise<void>((r) => { order.push('first started'); releaseFirst = () => { order.push('first done'); r(); }; }));
    turns.enqueue(async () => { order.push('second'); });
    await new Promise((r) => setTimeout(r, 5));
    expect(order).toEqual(['first started']);
    releaseFirst();
    await turns.idle();
    expect(order).toEqual(['first started', 'first done', 'second']);
  });

  it('a turn that throws is reported and the next one still runs', async () => {
    const failures: unknown[] = [];
    const turns = new SerialTurns((err) => { failures.push(err); });
    let ran = false;
    turns.enqueue(async () => { throw new Error('boom'); });
    turns.enqueue(async () => { ran = true; });
    await turns.idle();
    expect(ran).toBe(true);
    expect(failures).toHaveLength(1);
  });

  it('a slash command is answered at once; anything else waits its turn', () => {
    expect(answersAtOnce('/killswitch')).toBe(true);
    expect(answersAtOnce('  /stop')).toBe(true);
    expect(answersAtOnce('what is on today')).toBe(false);
    expect(answersAtOnce('a/b testing')).toBe(false);
  });
});
