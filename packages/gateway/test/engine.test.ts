import { describe, it, expect } from 'vitest';
import { EngineRegistry } from '../src/engines/engine.js';

/**
 * Engine profiles (D-42).
 *
 * A run that should use a model other than Claude is the same `claude` child
 * process with different environment. The test that matters most is the one
 * asserting the subscription path gets NO environment: setting ANTHROPIC_* there
 * is exactly the `--bare` failure the project forbids, because it switches the
 * CLI to API-key auth and the owner's subscription login stops being used.
 */

const bare = { omnirouteUrl: null, omnirouteToken: null, ollamaUrl: null };

describe('engine profiles', () => {
  it('gives the subscription engine no environment at all', () => {
    expect(new EngineRegistry(bare).get('claude-subscription').env()).toEqual({});
  });

  it('points claude at OmniRoute for that engine only', () => {
    const registry = new EngineRegistry({
      omnirouteUrl: 'http://127.0.0.1:20128', omnirouteToken: 'tok', ollamaUrl: null,
    });
    const env = registry.get('omniroute').env();

    expect(env['ANTHROPIC_BASE_URL']).toBe('http://127.0.0.1:20128');
    expect(env['ANTHROPIC_AUTH_TOKEN']).toBe('tok');
    // A separate config dir, so the subscription profile is never written to.
    expect(env['CLAUDE_CONFIG_DIR']).toMatch(/omniroute/);
  });

  it('still sets a base url when OmniRoute needs no token', () => {
    // The default context on this machine has Auth: ✗. A missing token must not
    // silently disable the whole engine.
    const registry = new EngineRegistry({
      omnirouteUrl: 'http://127.0.0.1:20128', omnirouteToken: null, ollamaUrl: null,
    });
    const env = registry.get('omniroute').env();
    expect(env['ANTHROPIC_BASE_URL']).toBe('http://127.0.0.1:20128');
    expect(env['ANTHROPIC_AUTH_TOKEN']).toBeDefined();
  });

  it('reports an unconfigured engine as a state, never an error', () => {
    const registry = new EngineRegistry(bare);
    expect(registry.get('omniroute').capability().status).toBe('unconfigured');
    expect(registry.get('local').capability().status).toBe('unconfigured');
  });

  it('lists only what is actually usable', () => {
    expect(new EngineRegistry(bare).available()).toEqual(['claude-subscription']);
    expect(new EngineRegistry({ ...bare, ollamaUrl: 'http://127.0.0.1:11434' }).available())
      .toEqual(['claude-subscription', 'local']);
  });

  it('never reports the subscription engine as unconfigured', () => {
    // It is the machine's own claude login. There is nothing to configure, and
    // reporting otherwise would put a permanent red mark on a working install.
    expect(new EngineRegistry(bare).get('claude-subscription').capability().status).toBe('ready');
  });

  it('refuses an unknown engine by name', () => {
    expect(() => new EngineRegistry(bare).get('gpt' as never)).toThrow(/unknown engine/i);
  });
});
