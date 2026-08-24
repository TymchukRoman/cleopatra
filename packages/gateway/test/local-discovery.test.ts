import { describe, it, expect } from 'vitest';

import {
  EngineRegistry, probeLocalEngine, DEFAULT_OLLAMA_URL, DEFAULT_LOCAL_SHIM_URL,
  type EngineConfig,
} from '../src/engines/engine.js';

/**
 * Finding ollama without being told where it is.
 *
 * The local engine read its base URL from the `ollama.baseUrl` secret, which
 * nobody sets — so the switch offered "Local model — unconfigured" on a machine
 * with ollama running and `claude-local` already working from a terminal. The
 * one control the owner wanted was disabled for a setting they had no reason to
 * know existed.
 *
 * A loopback port is not a credential, so defaulting it costs nothing D-39 was
 * protecting. What it must not do is *claim* the model is there: the engine is
 * `ready` only once something has actually answered on it, which is what the
 * probe is for. Reporting a model that is not running would move the failure
 * from a greyed-out menu entry to a run that dies mid-turn.
 */

const config = (over: Partial<EngineConfig> = {}): EngineConfig => ({
  omnirouteUrl: null, omnirouteToken: null, ollamaUrl: DEFAULT_OLLAMA_URL, ...over,
});

/** Answers for the URLs given, refuses everything else. */
function fakeFetch(live: string[]): typeof fetch {
  return (async (input: string | URL) => {
    const url = String(input);
    if (live.some((base) => url.startsWith(base))) return { ok: true } as Response;
    throw new Error('ECONNREFUSED');
  }) as unknown as typeof fetch;
}

describe('where the local model is looked for', () => {
  it('has a default that matches where ollama actually listens', () => {
    expect(DEFAULT_OLLAMA_URL).toBe('http://127.0.0.1:11434');
    expect(DEFAULT_LOCAL_SHIM_URL).toBe('http://127.0.0.1:11435');
  });

  it('is unconfigured only when there is no url at all', () => {
    const registry = new EngineRegistry(config({ ollamaUrl: null }));
    expect(registry.get('local').capability().status).toBe('unconfigured');
  });
});

describe('what the probe decides', () => {
  it('reports ready once ollama answers', async () => {
    const cfg = config();
    await probeLocalEngine(cfg, { fetchImpl: fakeFetch([DEFAULT_OLLAMA_URL]) });

    expect(cfg.ollamaReachable).toBe(true);
    expect(new EngineRegistry(cfg).get('local').capability().status).toBe('ready');
  });

  it('reports degraded — not ready — when nothing answers', async () => {
    /**
     * The important half. A URL that is merely *configured* used to count as
     * ready, so the switch would happily send a run at a port with nothing
     * behind it and the failure arrived mid-turn as an API error.
     */
    const cfg = config();
    await probeLocalEngine(cfg, { fetchImpl: fakeFetch([]) });

    expect(cfg.ollamaReachable).toBe(false);
    const state = new EngineRegistry(cfg).get('local').capability();
    expect(state.status).toBe('degraded');
    if (state.status === 'degraded') expect(state.reason).toMatch(/ollama|not answering/i);
  });

  it('prefers the no-think shim when it is up, and ollama when it is not', async () => {
    const withShim = config();
    await probeLocalEngine(withShim, {
      fetchImpl: fakeFetch([DEFAULT_OLLAMA_URL, DEFAULT_LOCAL_SHIM_URL]),
    });
    expect(new EngineRegistry(withShim).get('local').env()['ANTHROPIC_BASE_URL'])
      .toBe(DEFAULT_LOCAL_SHIM_URL);

    const noShim = config();
    await probeLocalEngine(noShim, { fetchImpl: fakeFetch([DEFAULT_OLLAMA_URL]) });
    expect(new EngineRegistry(noShim).get('local').env()['ANTHROPIC_BASE_URL'])
      .toBe(DEFAULT_OLLAMA_URL);
  });

  it('does not go looking when no url is configured', async () => {
    const cfg = config({ ollamaUrl: null });
    await probeLocalEngine(cfg, { fetchImpl: fakeFetch([DEFAULT_OLLAMA_URL]) });
    expect(cfg.localShimUrl).toBeNull();
  });

  it('says nothing either way before it has probed', () => {
    // `null` is "not asked yet", which is not the same as "not there". Treating
    // an unprobed engine as broken would grey the switch out on every boot.
    const cfg = config();
    expect(cfg.ollamaReachable).toBeUndefined();
    expect(new EngineRegistry(cfg).get('local').capability().status).toBe('ready');
  });
});
