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

export type Provider = 'claude-subscription' | 'local-model';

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

export const CHAIN: Provider[] = ['claude-subscription', 'local-model'];

const LABEL: Record<Provider, string> = {
  'claude-subscription': 'Claude',
  'local-model': 'a local model',
};

/**
 * Which provider speaks for an engine.
 *
 * These were two vocabularies for one idea and nothing joined them, which is
 * how a chat could be refused for having no provider while Settings correctly
 * reported the engine it would have run on as ready.
 */
export function providerFor(engine: string): Provider {
  return engine === 'local' ? 'local-model' : 'claude-subscription';
}

/**
 * The provider to use, optionally for one engine in particular.
 *
 * `wanted` is the fix for the reported bug. Without it this always walked the
 * chain from the top, so the answer to "can this run start" was about Claude
 * even when the run was going to ollama — and once a Claude failure marked the
 * subscription down, every chat was refused including the local ones. Asked
 * about a specific provider it answers about that one and no other: falling
 * through to a different engine than the one already chosen would run the work
 * somewhere the owner did not ask for.
 */
export function chooseProvider(
  states: ProviderState[],
  now = Date.now(),
  wanted?: Provider,
): FallbackDecision {
  const byProvider = new Map(states.map((s) => [s.provider, s]));
  const skipped: { provider: Provider; why: string }[] = [];

  for (const provider of (wanted ? [wanted] : CHAIN)) {
    const state = byProvider.get(provider);

    if (!state?.configured) {
      skipped.push({ provider, why: 'not configured' });
      continue;
    }
    if (state.unhealthyUntil !== undefined && now < state.unhealthyUntil) {
      skipped.push({ provider, why: 'recently failed' });
      continue;
    }

    // Only a *fallback* carries the notice. A run that went where it was told
    // has not been downgraded and must not apologise for itself.
    const isPrimary = provider === CHAIN[0] || provider === wanted;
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
