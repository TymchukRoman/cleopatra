import { describe, it, expect } from 'vitest';
import { InFlight } from '../src/agent/in-flight.js';

/**
 * A job is never run twice at once (gateway audit A3). croner's `protect`
 * only works when the callback returns its promise, and the scheduler's
 * returned undefined, so a watch sweep longer than its interval overlapped
 * the next one and sent every alert twice.
 */
describe('one run per job at a time', () => {
  it('a second start while the first is running is refused, and allowed once it ends', async () => {
    const guard = new InFlight();
    let release: () => void = () => {};
    const first = guard.run('watches', () => new Promise<void>((r) => { release = r; }));
    expect(guard.busy('watches')).toBe(true);
    expect(await guard.run('watches', async () => { throw new Error('must not run'); })).toBe(false);
    release();
    expect(await first).toBe(true);
    expect(guard.busy('watches')).toBe(false);
    expect(await guard.run('watches', async () => {})).toBe(true);
  });

  it('different jobs do not block each other, and a failure still frees the name', async () => {
    const guard = new InFlight();
    await expect(guard.run('digest', async () => { throw new Error('boom'); })).rejects.toThrow('boom');
    expect(guard.busy('digest')).toBe(false);
    let ran = 0;
    await Promise.all([guard.run('a', async () => { ran += 1; }), guard.run('b', async () => { ran += 1; })]);
    expect(ran).toBe(2);
  });
});
