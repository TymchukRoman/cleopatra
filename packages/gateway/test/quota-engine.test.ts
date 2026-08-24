import { describe, it, expect, beforeEach } from 'vitest';
import type { Logger } from 'pino';

import { Agent } from '../src/agent/agent.js';
import { QuotaGovernor } from '../src/quota/governor.js';
import { EngineRegistry, spendsClaudeQuota } from '../src/engines/engine.js';
import { ToolRegistry } from '../src/mcp/tools.js';
import { RunGrants } from '../src/mcp/bridge.js';
import { Store } from '../src/store/store.js';
import { EventBus } from '../src/bus/bus.js';
import { SessionModel } from '../src/memory/sessions.js';
import { MemoryStore } from '../src/memory/memory-store.js';
import { SkillLibrary } from '../src/quality/skills.js';
import { ApprovalBook } from '../src/tiers/approvals.js';
import { LocalModel } from '../src/engines/local.js';

/**
 * A local run is not charged against Claude's quota (reported).
 *
 * The governor guards Anthropic's rolling windows. The local engine is the
 * owner's own GPU and draws on none of them — but the quota check ran *before*
 * the engine was chosen, so a pressured window held back local work too.
 *
 * That made the one sensible response to a full window ("run it on qwen
 * tonight") impossible at exactly the moment someone would reach for it, which
 * is the kind of bug that only shows up when the system is already under
 * strain.
 *
 * Both entry points are covered, because there are two and they had drifted:
 * `turn` decides per run, and `admit` is what the channel pipeline calls before
 * it routes — that one had no engine in hand at all and judged every inbound
 * message against Claude's window regardless of what the owner had switched to.
 */

const silent = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} } as unknown as Logger;

let store: Store;
let governor: QuotaGovernor;
let agent: Agent;

/** A window that is genuinely spent — the only state that refuses anything now. */
function exhaust(): void {
  governor.observe({
    status: 'rejected',
    resetsAt: Date.now() / 1000 + 3600,
    rateLimitType: 'seven_day',
    isUsingOverage: false,
  });
}

beforeEach(() => {
  store = Store.open(':memory:');
  governor = new QuotaGovernor();

  agent = new Agent({
    store,
    bus: new EventBus(),
    grants: new RunGrants(),
    tools: new ToolRegistry(),
    governor,
    sessions: new SessionModel(store, { idleExpiryMs: 60_000 }),
    memory: new MemoryStore('/does/not/exist'),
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
    // ollama configured, so `local` reports ready and is actually selectable.
    engines: new EngineRegistry({
      omnirouteUrl: null, omnirouteToken: null, ollamaUrl: 'http://127.0.0.1:11434',
    }),
    localModel: new LocalModel({ baseUrl: null }),
  });
});

describe('which engines the governor speaks for', () => {
  it('knows the local one spends nothing', () => {
    expect(spendsClaudeQuota('local')).toBe(false);
    expect(spendsClaudeQuota('claude-subscription')).toBe(true);
    expect(spendsClaudeQuota('omniroute')).toBe(true);
  });
});

describe('admit(), which the channel pipeline calls before it routes', () => {
  it('refuses a subscription run once a window is exhausted', () => {
    exhaust();
    expect(agent.admit(false).admit).toBe(false);
  });

  it('admits a local run against the same exhausted window', () => {
    exhaust();
    expect(agent.admit(false, 'local').admit).toBe(true);
    expect(agent.admit(true, 'local').admit).toBe(true);
  });

  it('follows the standing setting when the caller names no engine', () => {
    /**
     * The pipeline's exact case. It admits before it routes and has no engine to
     * pass, so it was judged against Claude's window even with everything
     * switched to local — an inbound Telegram message refused for a budget the
     * run would never have touched.
     */
    exhaust();
    expect(agent.admit(false).admit).toBe(false);

    store.setSetting('engine.mode', 'local');
    expect(agent.admit(false).admit).toBe(true);
  });

  it('does not let a switch to local paper over a genuinely unusable engine', () => {
    // `pickEngine` falls back to the subscription when local is not ready, and
    // the quota answer has to follow the engine that will actually run.
    const noOllama = new Agent({
      ...(agent as unknown as { deps: ConstructorParameters<typeof Agent>[0] }).deps,
      engines: new EngineRegistry({ omnirouteUrl: null, omnirouteToken: null, ollamaUrl: null }),
    });
    exhaust();
    noOllama['deps'].store.setSetting('engine.mode', 'local');
    expect(noOllama.admit(false).admit).toBe(false);
  });
});

describe('turn(), which decides per run', () => {
  it('refuses a subscription turn with a reason naming the window', async () => {
    exhaust();
    const outcome = await agent.turn({
      prompt: 'hello', source: 'webchat', sessionKey: 'k',
      jobProfile: null, taskId: 't1',
    });

    expect(outcome.ok).toBe(false);
    expect(outcome.stoppedBy).toBe('quota');
    expect(outcome.error).toMatch(/seven_day/);
    // The refusal points at the way out rather than only at the wall.
    expect(outcome.error).toMatch(/local/i);
  });

  it('does not refuse a turn the owner pinned to local', async () => {
    /**
     * It gets past the gate; what happens next is a spawn this test has no
     * business performing. `stoppedBy` is the assertion — anything other than
     * `quota` means the governor let it through, which is the whole point.
     */
    exhaust();
    const outcome = await agent.turn({
      prompt: 'hello', source: 'webchat', sessionKey: 'k',
      jobProfile: null, taskId: 't2',
      options: { engine: 'local' },
    });

    expect(outcome.stoppedBy).not.toBe('quota');
  }, 30_000);
});

describe('pressure is said, not enforced', () => {
  it('lets background work through with a warning attached', () => {
    governor.observe({
      status: 'allowed_warning',
      resetsAt: Date.now() / 1000 + 48_000,
      rateLimitType: 'seven_day',
      isUsingOverage: false,
    });

    const decision = agent.admit(true);
    expect(decision.admit).toBe(true);
    expect(decision.warning).toMatch(/seven_day/);
  });
});
