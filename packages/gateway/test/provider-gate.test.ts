import { describe, it, expect, beforeEach } from 'vitest';
import type { Logger } from 'pino';

import { Agent } from '../src/agent/agent.js';
import { QuotaGovernor } from '../src/quota/governor.js';
import { EngineRegistry } from '../src/engines/engine.js';
import { ToolRegistry } from '../src/mcp/tools.js';
import { RunGrants } from '../src/mcp/bridge.js';
import { Store } from '../src/store/store.js';
import { EventBus } from '../src/bus/bus.js';
import { SessionModel } from '../src/agent/sessions.js';
import { SkillLibrary } from '../src/quality/skills.js';
import { ApprovalBook } from '../src/tiers/approvals.js';
import { LocalModel } from '../src/engines/local.js';
import { chooseProvider, providerFor } from '../src/runner/fallback.js';

/**
 * "SETTINGS SAYS THE LOCAL MODEL IS READY. CHAT SAYS NO MODEL COULD BE REACHED."
 *
 * Reported by the owner, and both screens were telling the truth about
 * different things.
 *
 * `pickEngine` resolves which engine will answer, and it does so correctly: it
 * asks the engine registry, which is the same source Settings reports from. So
 * Settings said **local — ready** and meant it.
 *
 * Then a second, entirely separate mechanism decided whether the turn was
 * allowed to start at all. `chooseProvider` walked a fixed chain against a
 * **hard-coded literal** in which `local-model` was `configured: false`
 * forever and `claude-subscription` was `configured: true` forever. Its own
 * comment said "only the subscription is configured today" — written before the
 * local engine existed, and never revisited.
 *
 * So the moment a Claude run failed and marked the subscription down, every
 * chat was refused with `no-provider` — including the ones the local engine was
 * sitting there ready to answer. The gate was answering a question about a
 * provider list that had stopped describing the product.
 */

const silent = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} } as unknown as Logger;

let store: Store;

function build(ollamaUrl: string | null): Agent {
  return new Agent({
    store,
    bus: new EventBus(),
    grants: new RunGrants(),
    tools: new ToolRegistry(),
    governor: new QuotaGovernor(),
    sessions: new SessionModel(store, { idleExpiryMs: 60_000 }),
    skills: new SkillLibrary('/does/not/exist'),
    approvals: new ApprovalBook(store, {
      ttlWakingMs: 60_000,
      quietHours: { start: '22:00', end: '07:00', timezone: 'UTC' },
    }),
    log: silent,
    timezone: 'UTC',
    gatewayPort: () => 8787,
    mcpEntrypoint: 'noop',
    runnerSettings: 'noop',
    engines: new EngineRegistry({ ollamaUrl }),
    localModel: new LocalModel({ baseUrl: null }),
  });
}

beforeEach(() => {
  store = Store.open(':memory:');
});

describe('the provider the gate asks about is the engine that will run', () => {
  it('maps each engine to the provider that speaks for it', () => {
    expect(providerFor('local')).toBe('local-model');
    expect(providerFor('claude-subscription')).toBe('claude-subscription');
  });

  it('lets a local turn start when the local engine is ready', async () => {
    // The reported bug, at its smallest. Nothing about Claude is configured or
    // healthy; the owner has switched to local; the local engine reports ready.
    const agent = build('http://127.0.0.1:11434');
    store.setSetting('engine.mode', 'local');

    const outcome = await agent.turn({
      prompt: 'anything',
      source: 'webchat',
      sessionKey: 'k',
      jobProfile: null,
      // The runner is not reachable in a unit test, so the turn will not
      // succeed. What matters is that it is not refused *before* it starts.
      profile: 'host-work',
    } as never);

    expect(
      outcome.stoppedBy,
      'the turn was refused before it reached the engine Settings says is ready',
    ).not.toBe('no-provider');
  });

  it('still refuses when the engine that would run cannot be reached', async () => {
    // The other half. Without ollama, `pickEngine` falls back to the
    // subscription — and if that is down too there is genuinely nothing.
    const agent = build(null);
    store.setSetting('engine.mode', 'local');
    agent['markDown']('claude-subscription');

    const outcome = await agent.turn({
      prompt: 'anything',
      source: 'webchat',
      sessionKey: 'k',
      jobProfile: null,
      profile: 'host-work',
    } as never);

    expect(outcome.stoppedBy).toBe('no-provider');
  });
});

describe('the fallback chain, asked about one provider', () => {
  const ready = [
    { provider: 'claude-subscription' as const, configured: false },
    { provider: 'local-model' as const, configured: true },
  ];

  it('answers about the one it was asked about, not the head of the chain', () => {
    expect(chooseProvider(ready, Date.now(), 'local-model').provider).toBe('local-model');
  });

  it('says nothing is available when the one asked about is not', () => {
    const decision = chooseProvider(ready, Date.now(), 'claude-subscription');
    expect(decision.provider).toBeNull();
  });

  it('keeps walking the chain when no provider is named', () => {
    // The old behaviour, which is still what a caller with no engine in hand
    // wants: try Claude, then the API key, then local.
    expect(chooseProvider(ready).provider).toBe('local-model');
  });

  it('skips a provider that recently failed', () => {
    const down = [{ provider: 'local-model' as const, configured: true, unhealthyUntil: Date.now() + 60_000 }];
    expect(chooseProvider(down, Date.now(), 'local-model').provider).toBeNull();
  });
});
