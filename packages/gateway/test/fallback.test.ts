import { describe, it, expect } from 'vitest';
import {
  chooseProvider, isProviderFailure, markUnhealthy, markHealthy,
  UNHEALTHY_FOR_MS, type ProviderState,
} from '../src/runner/fallback.js';
import type { RunResult } from '../src/runner/run.js';

const NOW = 1_787_500_000_000;
const state = (p: ProviderState['provider'], configured: boolean, unhealthy = false): ProviderState =>
  ({ provider: p, configured, ...(unhealthy ? { unhealthyUntil: NOW + 60_000 } : {}) });

describe('chooseProvider', () => {
  it('uses the subscription and says nothing when it is healthy', () => {
    const d = chooseProvider([state('claude-subscription', true)], NOW);
    expect(d.provider).toBe('claude-subscription');
    expect(d.notice).toBe('');
  });

  it('falls through when the primary is unhealthy, and SAYS SO', () => {
    // A silent downgrade reads as Cleopatra becoming unreliable for no cause.
    const d = chooseProvider([
      state('claude-subscription', true, true),
      state('local-model', true),
    ], NOW);
    expect(d.provider).toBe('local-model');
    expect(d.notice).toMatch(/local model/i);
    expect(d.notice).toMatch(/less good than usual/i);
  });

  it('skips an unconfigured provider without calling it a failure', () => {
    const d = chooseProvider([
      state('claude-subscription', false),
      state('local-model', true),
    ], NOW);
    expect(d.skipped[0]).toEqual({ provider: 'claude-subscription', why: 'not configured' });
  });

  it('records everything it skipped, for the task record', () => {
    const d = chooseProvider([
      state('claude-subscription', true, true),
      state('local-model', true),
    ], NOW);
    expect(d.provider).toBe('local-model');
    expect(d.skipped).toEqual([{ provider: 'claude-subscription', why: 'recently failed' }]);
  });

  it('queues rather than failing when nothing is reachable', () => {
    const d = chooseProvider([state('claude-subscription', true, true)], NOW);
    expect(d.provider).toBeNull();
    expect(d.notice).toMatch(/queued/i);
  });

  it('recovers once the unhealthy window passes', () => {
    const states = [state('claude-subscription', true, true), state('local-model', true)];
    expect(chooseProvider(states, NOW + 120_000).provider).toBe('claude-subscription');
  });
});

describe('isProviderFailure', () => {
  const result = (over: Partial<RunResult>): RunResult => ({
    sessionId: null, text: '', numTurns: 0,
    usage: { inputTokens: 0, outputTokens: 0, cacheCreationInputTokens: 0, cacheReadInputTokens: 0 },
    totalTokens: 0, rateLimit: null, stoppedBy: 'end', costUsdEstimate: null,
    effectiveTools: [], stderr: '', ...over,
  });

  it('treats an error as a provider failure', () => {
    expect(isProviderFailure(result({ stoppedBy: 'error' }))).toBe(true);
  });

  it('does NOT treat a rate limit as one — that is the governor’s job', () => {
    // Falling over to an API key because the subscription window rolled would
    // spend real money to work around a wait.
    expect(isProviderFailure(result({
      stoppedBy: 'error',
      rateLimit: { status: 'rejected', resetsAt: 1, rateLimitType: 'five_hour', isUsingOverage: false },
    }))).toBe(false);
  });

  it('does not treat a clean finish as a failure', () => {
    expect(isProviderFailure(result({ stoppedBy: 'end' }))).toBe(false);
  });

  it('does not treat a ceiling breach as one', () => {
    expect(isProviderFailure(result({ stoppedBy: 'max_turns' }))).toBe(false);
  });
});

describe('health marking', () => {
  it('marks unhealthy for a bounded window', () => {
    expect(markUnhealthy(state('claude-subscription', true), NOW).unhealthyUntil)
      .toBe(NOW + UNHEALTHY_FOR_MS);
  });

  it('clears on recovery', () => {
    expect(markHealthy(state('claude-subscription', true, true)).unhealthyUntil).toBeUndefined();
  });
});
