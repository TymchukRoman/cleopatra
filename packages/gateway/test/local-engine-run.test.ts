import { describe, it, expect } from 'vitest';

import { EngineRegistry, LOCAL_MODEL_ID, LOCAL_CAPS } from '../src/engines/engine.js';
import { buildArgs, DEFAULT_CAPS } from '../src/runner/run.js';

/**
 * Driving the local model with Claude Code itself (issue 4, D-42).
 *
 * Verified live against `claude` 2.1.241 and ollama on this machine before any
 * of this was written, because the shape of the answer decided the design:
 *
 *   - ollama serves an **Anthropic-compatible** `/v1/messages`, so `claude` can
 *     be pointed straight at it. No translation layer is needed, and one would
 *     have been several hundred lines of the most fragile code in the tree.
 *   - It works **without `--bare`**, which CLAUDE.md forbids. `--strict-mcp-config
 *     --mcp-config` still takes effect, so D-31 holds and the gateway MCP server
 *     is still the only way the run gets capability.
 *   - The stream-json output is byte-identical in shape — an `assistant` turn,
 *     then a `result` carrying `num_turns` — so the accumulator, the ceilings and
 *     the toolset assertion all work unchanged.
 *
 * Two measurements drive the rest of this file. A trivial prompt cost **14,935
 * input tokens** against a **40,960** context, and `total_cost_usd` came back as
 * 0.0747 for a run that cost nothing at all.
 */

const local = { omnirouteUrl: null, omnirouteToken: null, ollamaUrl: 'http://127.0.0.1:11434' };

describe('the local engine points claude at ollama', () => {
  it('sets a base url, so the same binary answers from a different place', () => {
    const env = new EngineRegistry(local).get('local').env();
    expect(env['ANTHROPIC_BASE_URL']).toContain('127.0.0.1');
  });

  it('maps every model tier onto the one model that exists', () => {
    /**
     * The router asks for `claude-opus-5` or `claude-haiku-4-5`; ollama has
     * neither. Without the tier variables a routed run asks for a model the
     * server has never heard of, and the failure surfaces as an API error rather
     * than as "you only have one model".
     */
    const env = new EngineRegistry(local).get('local').env();
    for (const key of [
      'ANTHROPIC_MODEL',
      'ANTHROPIC_DEFAULT_OPUS_MODEL',
      'ANTHROPIC_DEFAULT_SONNET_MODEL',
      'ANTHROPIC_DEFAULT_HAIKU_MODEL',
      'ANTHROPIC_SMALL_FAST_MODEL',
    ]) {
      expect(env[key]).toBe(LOCAL_MODEL_ID);
    }
  });

  it('declares the real context window rather than letting claude assume 200k', () => {
    // qwen3:14b has 40,960. Claude Code assumes 200k and will happily build a
    // prompt four times larger than the server can accept.
    const env = new EngineRegistry(local).get('local').env();
    expect(Number(env['CLAUDE_CODE_MAX_CONTEXT_TOKENS'])).toBe(40_960);
  });

  it('keeps an offline engine offline', () => {
    const env = new EngineRegistry(local).get('local').env();
    expect(env['CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC']).toBe('1');
  });

  it('writes to its own config dir, never the subscription profile', () => {
    // The same rule OmniRoute follows. A local run must not be able to touch the
    // profile the owner's paid login lives in.
    const env = new EngineRegistry(local).get('local').env();
    expect(env['CLAUDE_CONFIG_DIR']).toMatch(/local/);
    expect(env['CLAUDE_CONFIG_DIR']).not.toMatch(/omniroute/);
  });

  it('gives the subscription engine no environment, still', () => {
    // The invariant the whole file exists under: setting ANTHROPIC_* on the
    // subscription path is the `--bare` failure, and adding a second engine that
    // sets it is exactly how that would happen by accident.
    const registry = new EngineRegistry(local);
    expect(registry.get('claude-subscription').env()).toEqual({});
  });

  it('prefers the no-think shim when one is listening', () => {
    /**
     * qwen3 is a reasoning model: unshimmed it spends ~10k characters thinking
     * before it answers. Measured on this machine at 275s against 19s through
     * the shim — the difference between usable and not.
     */
    const registry = new EngineRegistry({ ...local, localShimUrl: 'http://127.0.0.1:11435' });
    expect(registry.get('local').env()['ANTHROPIC_BASE_URL']).toBe('http://127.0.0.1:11435');
  });

  it('falls back to ollama directly when the shim is not there', () => {
    // Slow is a state; broken is not. A missing shim must not disable the engine.
    const registry = new EngineRegistry(local);
    expect(registry.get('local').env()['ANTHROPIC_BASE_URL']).toBe('http://127.0.0.1:11434');
  });
});

describe('a local run is still a locked-down run', () => {
  it('never passes --bare, whatever the engine', () => {
    /**
     * CLAUDE.md forbids it, and the reason survives the local case: `--bare`
     * also drops the MCP config, and a run with no MCP config is a run with no
     * capability at all — or worse, one that picks up the host's servers.
     *
     * Verified live: the local engine works without it.
     */
    const args = buildArgs({ prompt: 'x', mcpConfigPath: '/tmp/mcp.json' });
    expect(args).not.toContain('--bare');
  });

  it('still denies every native tool and pins the MCP config', () => {
    const args = buildArgs({ prompt: 'x', mcpConfigPath: '/tmp/mcp.json', settingsPath: '/tmp/s.json' });
    expect(args).toContain('--strict-mcp-config');
    expect(args).toContain('--disallowedTools');
    expect(args).toContain('Bash');
  });
});

describe('ceilings sized to the model that is actually running', () => {
  it('caps a local run far below the frontier default', () => {
    /**
     * Measured: a one-line prompt cost 14,935 input tokens, and the window is
     * 40,960. The frontier default of 400,000 is not a ceiling here — it is ten
     * times more than the server can hold, so it would never fire and the run
     * would fail at the API instead, which reports as an error rather than as a
     * budget.
     */
    expect(LOCAL_CAPS.maxTokens).toBeLessThan(40_960);
    expect(DEFAULT_CAPS.maxTokens).toBeGreaterThan(LOCAL_CAPS.maxTokens);
  });

  it('allows a long wall clock, because local tokens are slow and free', () => {
    // ~10 tok/s on this GPU. The thing to bound is the context, not the clock.
    expect(LOCAL_CAPS.wallClockMs).toBeGreaterThanOrEqual(DEFAULT_CAPS.wallClockMs);
  });
});
