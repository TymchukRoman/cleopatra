import { describe, it, expect } from 'vitest';
import { unhealthyCapabilities, healthFingerprint } from '../src/capabilities/health.js';
import type { CapabilityReport } from '@cleo/shared';

/**
 * A capability that breaks after setup (D-57).
 *
 * Jobs have `unhealthy()` and a once-per-outage notification. Watches count
 * consecutive failures and alarm on a threshold. Capabilities had neither — no
 * health tracked over time, nothing that notices a change, and `Onboarding`
 * counts `degraded` as satisfied because for *setup* it is: you did connect the
 * thing. So Docker stopping took out every watch, every fetch and all browsing,
 * and the first sign was watches failing enough to be judged broken days later.
 */

const report = (over: Partial<CapabilityReport> = {}): CapabilityReport => ({
  id: 'sandbox.docker', label: 'Sandbox', state: { status: 'ready' }, ...over,
} as CapabilityReport);

describe('which capabilities are actually broken', () => {
  it('says nothing when everything is ready', () => {
    expect(unhealthyCapabilities([report()])).toEqual([]);
  });

  it('reports one that has gone degraded, with the reason it gave', () => {
    const sick = unhealthyCapabilities([
      report({ state: { status: 'degraded', reason: 'Docker is not answering' } }),
    ]);
    expect(sick).toHaveLength(1);
    expect(sick[0]?.label).toBe('Sandbox');
    expect(sick[0]?.reason).toBe('Docker is not answering');
  });

  it('reports one that has failed outright', () => {
    const sick = unhealthyCapabilities([
      report({ state: { status: 'failed', reason: 'the key is unreadable' } }),
    ]);
    expect(sick).toHaveLength(1);
  });

  /**
   * The distinction the whole thing turns on.
   *
   * `unconfigured` is a capability nobody set up, which is a supported state on
   * a fresh install (D-36) and is the Onboarding list's business. `degraded` is
   * one that *was* working. Conflating them means a new install greets its owner
   * with eight alarms, which is how an alarm stops being read.
   */
  it('never reports something that was simply never set up', () => {
    expect(unhealthyCapabilities([
      report({ state: { status: 'unconfigured', needs: ['telegram.botToken'] } }),
    ])).toEqual([]);
  });

  it('carries a sentence even when the state gave no reason', () => {
    const sick = unhealthyCapabilities([report({ state: { status: 'degraded' } as never })]);
    expect(sick[0]?.reason).toBeTruthy();
  });
});

describe('noticing that the picture changed', () => {
  it('is stable while the same things are broken', () => {
    const caps = [
      report({ id: 'sandbox.docker', state: { status: 'degraded', reason: 'down' } }),
      report({ id: 'engine.local', state: { status: 'degraded', reason: 'gone' } }),
    ] as CapabilityReport[];

    // Order must not matter: the registry's iteration order is not a promise,
    // and a fingerprint that flipped with it would alarm on every heartbeat.
    expect(healthFingerprint(unhealthyCapabilities(caps)))
      .toBe(healthFingerprint(unhealthyCapabilities([...caps].reverse())));
  });

  it('changes when something new breaks', () => {
    const one = unhealthyCapabilities([
      report({ id: 'sandbox.docker', state: { status: 'degraded', reason: 'down' } }),
    ]);
    const two = unhealthyCapabilities([
      report({ id: 'sandbox.docker', state: { status: 'degraded', reason: 'down' } }),
      report({ id: 'engine.local', state: { status: 'degraded', reason: 'gone' } }),
    ] as CapabilityReport[]);

    expect(healthFingerprint(one)).not.toBe(healthFingerprint(two));
  });

  it('changes when the last broken thing recovers', () => {
    const broken = unhealthyCapabilities([
      report({ state: { status: 'degraded', reason: 'down' } }),
    ]);
    expect(healthFingerprint(broken)).not.toBe(healthFingerprint([]));
    expect(healthFingerprint([])).toBe('');
  });

  it('does not change when only the wording of the reason moves', () => {
    /**
     * Keyed by id, not by reason.
     *
     * `ollama is not answering on …` carries a URL and the engine reason now
     * varies with whether starting it was tried (D-51). Fingerprinting the
     * sentence would re-alarm on every heartbeat while nothing had changed.
     */
    const a = unhealthyCapabilities([report({ state: { status: 'degraded', reason: 'down at 3' } })]);
    const b = unhealthyCapabilities([report({ state: { status: 'degraded', reason: 'down at 4' } })]);
    expect(healthFingerprint(a)).toBe(healthFingerprint(b));
  });
});
