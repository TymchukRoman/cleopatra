import { describe, it, expect } from 'vitest';
import { CachedProbe } from '../src/capabilities/cached-probe.js';

/**
 * `claude auth status` ran synchronously, for up to five seconds, on every
 * heartbeat and twice per capabilities request (gateway audit B4). It is asked
 * once at boot, then answered from memory and refreshed in the background.
 */
describe('a cached probe', () => {
  it('asks once, synchronously, the first time; then answers from memory', () => {
    let syncCalls = 0; let now = 0;
    const probe = new CachedProbe({ sync: () => { syncCalls += 1; return true; }, async: async () => true, ttlMs: 60_000, now: () => now });
    expect(probe.value()).toBe(true);
    expect(probe.value()).toBe(true);
    expect(syncCalls).toBe(1);
  });

  it('when stale, answers with what it knew and refreshes in the background, once', async () => {
    let now = 0; let asyncCalls = 0; let answer = true;
    const probe = new CachedProbe({ sync: () => true, async: async () => { asyncCalls += 1; return answer; }, ttlMs: 60_000, now: () => now });
    probe.value();
    now = 61_000; answer = false;
    expect(probe.value()).toBe(true);
    expect(probe.value()).toBe(true);
    await probe.settled();
    expect(asyncCalls).toBe(1);
    expect(probe.value()).toBe(false);
  });

  it('a probe that throws is an answer too, never an exception', async () => {
    const probe = new CachedProbe({ sync: () => { throw new Error('not installed'); }, async: async () => { throw new Error('x'); }, ttlMs: 1, fallback: false, now: () => 0 });
    expect(probe.value()).toBe(false);
  });
});
