import type { RunResult } from './run.js';

/**
 * The Claude-first fallback chain (Blueprint §7).
 *
 * Claude Code on the subscription is primary. On an outage or an exhausted window,
 * fall through to a configured secondary — and **say so in the reply**.
 *
 * That last part is the whole design. A silent downgrade is worse than a failure:
 * the owner gets a visibly worse answer with no explanation, concludes Cleopatra
 * has become unreliable, and has no way to find out why. Degradation the owner can
 * see is degradation they can reason about.
 *
 * Fallbacks inherit the same tool scopes and ceilings. A secondary provider is a
 * different engine, not a different trust level.
 */

export type Provider = 'claude-subscription' | 'claude-api-key' | 'local-model';

export interface ProviderState {
  provider: Provider;
  configured: boolean;
  /** Set when the provider has recently failed; cleared on a success. */
  unhealthyUntil?: number;
}

export interface FallbackDecision {
  provider: Provider | null;
  /** Prefixed to the reply when it is not the primary. Empty when it is. */
  notice: string;
  /** Everything that was skipped, for the task record. */
  skipped: { provider: Provider; why: string }[];
}

export const CHAIN: Provider[] = ['claude-subscription', 'claude-api-key', 'local-model'];

const LABEL: Record<Provider, string> = {
  'claude-subscription': 'Claude',
  'claude-api-key': 'Claude on an API key',
  'local-model': 'a local model',
};

export function chooseProvider(states: ProviderState[], now = Date.now()): FallbackDecision {
  const byProvider = new Map(states.map((s) => [s.provider, s]));
  const skipped: { provider: Provider; why: string }[] = [];

  for (const provider of CHAIN) {
    const state = byProvider.get(provider);

    if (!state?.configured) {
      skipped.push({ provider, why: 'not configured' });
      continue;
    }
    if (state.unhealthyUntil !== undefined && now < state.unhealthyUntil) {
      skipped.push({ provider, why: 'recently failed' });
      continue;
    }

    const isPrimary = provider === CHAIN[0];
    return {
      provider,
      notice: isPrimary
        ? ''
        // Named plainly, with the reason, because a silent downgrade reads as
        // Cleopatra becoming unreliable for no stated cause.
        : `(Using ${LABEL[provider]} — ${LABEL[CHAIN[0]!]} is unavailable right now, so this may be less good than usual.)`,
      skipped,
    };
  }

  return {
    provider: null,
    notice:
      'I cannot reach any model right now. Your message is queued and I will answer when one is back.',
    skipped,
  };
}

/** Rate limits are not outages — the governor handles those, not the chain. */
export function isProviderFailure(result: RunResult): boolean {
  if (result.stoppedBy !== 'error') return false;
  if (result.rateLimit?.status === 'rejected') return false;
  return true;
}

export const UNHEALTHY_FOR_MS = 5 * 60_000;

export function markUnhealthy(state: ProviderState, now = Date.now()): ProviderState {
  return { ...state, unhealthyUntil: now + UNHEALTHY_FOR_MS };
}

export function markHealthy(state: ProviderState): ProviderState {
  const { unhealthyUntil: _drop, ...rest } = state;
  return rest;
}
