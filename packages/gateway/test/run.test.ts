import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { consumeStream, buildArgs, buildSpawnOptions, DEFAULT_CAPS } from '../src/runner/run.js';

const fixture = (n: string) => readFileSync(`tests/fixtures/stream-json/${n}.ndjson`, 'utf8');
const caps = (o: Partial<typeof DEFAULT_CAPS> = {}) => ({ ...DEFAULT_CAPS, ...o });

describe('consumeStream against real captures', () => {
  it('assembles text and session id from a simple reply', () => {
    const r = consumeStream(fixture('simple-reply'), caps());
    expect(r.text.trim().toLowerCase()).toContain('ready');
    expect(r.sessionId).toMatch(/^[0-9a-f-]{36}$/);
    expect(r.stoppedBy).toBe('end');
    expect(r.numTurns).toBe(1);
  });

  it('captures the rate-limit window the quota governor budgets against', () => {
    const r = consumeStream(fixture('simple-reply'), caps());
    expect(r.rateLimit?.rateLimitType).toBe('five_hour');
    expect(typeof r.rateLimit?.resetsAt).toBe('number');
    expect(r.rateLimit?.status).toBe('allowed');
  });

  it('records an imputed cost without gating on it', () => {
    const r = consumeStream(fixture('simple-reply'), caps());
    expect(r.costUsdEstimate).toBeGreaterThan(0);
    expect(r.totalTokens).toBeGreaterThan(0);
  });

  it('assembles a long streamed response across many deltas', () => {
    const r = consumeStream(fixture('long-stream'), caps());
    expect(r.text).toContain('40');
    expect(r.stoppedBy).toBe('end');
  });

  it('round-trips a session id through --resume', () => {
    const r = consumeStream(fixture('resume'), caps());
    expect(r.sessionId).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('trips max_turns on the real multi-turn runaway capture', () => {
    // Real, not synthetic: with tools merely *denied* rather than removed, a run
    // asked for a shell command burned 15 turns retrying. Exactly the runaway the
    // wrapper ceiling exists to stop.
    const unbounded = consumeStream(fixture('contaminated-toolset'), caps({ maxTurns: 100 }));
    expect(unbounded.numTurns).toBe(15);

    const bounded = consumeStream(fixture('contaminated-toolset'), caps({ maxTurns: 3 }));
    expect(bounded.stoppedBy).toBe('max_turns');
  });

  it('sees an empty toolset once isolation is configured', () => {
    // The counterpart to the case above: same request, but with permissions.deny
    // and --strict-mcp-config applied. One turn, no tools, no retry loop.
    const r = consumeStream(fixture('refusal-no-tools'), caps());
    expect(r.effectiveTools).toEqual([]);
    expect(r.numTurns).toBe(1);
  });

  it('trips max_tokens when the ceiling is below actual usage', () => {
    const r = consumeStream(fixture('simple-reply'), caps({ maxTokens: 1 }));
    expect(r.stoppedBy).toBe('max_tokens');
  });

  it('reports the effective toolset so it can be verified', () => {
    const r = consumeStream(fixture('simple-reply'), caps());
    expect(Array.isArray(r.effectiveTools)).toBe(true);
  });
});

describe('buildArgs', () => {
  it('never emits --bare, which would break subscription auth', () => {
    expect(buildArgs({ prompt: 'x' })).not.toContain('--bare');
  });

  it('denies every native tool and requests stream-json', () => {
    const args = buildArgs({ prompt: 'x' });
    expect(args).toContain('--disallowedTools');
    expect(args).toContain('Bash');
    expect(args).toContain('stream-json');
  });

  it('maps effort and model straight onto CLI flags', () => {
    const args = buildArgs({ prompt: 'x', model: 'claude-haiku-4-5-20251001', effort: 'low' });
    expect(args[args.indexOf('--model') + 1]).toBe('claude-haiku-4-5-20251001');
    expect(args[args.indexOf('--effort') + 1]).toBe('low');
  });

  it('passes isolation flags so host MCP servers cannot leak in', () => {
    const args = buildArgs({ prompt: 'x', settingsPath: 's.json', mcpConfigPath: 'm.json' });
    expect(args).toContain('--strict-mcp-config');
    expect(args[args.indexOf('--settings') + 1]).toBe('s.json');
    expect(args[args.indexOf('--mcp-config') + 1]).toBe('m.json');
  });
});

describe('engine environment (D-42)', () => {
  it('spawns with no ANTHROPIC_ variables when no engine env is given', () => {
    /**
     * The compatibility guarantee. Exporting ANTHROPIC_* here is the `--bare`
     * failure CLAUDE.md forbids: the CLI switches to API-key auth and the
     * owner's subscription login silently stops being used.
     */
    const options = buildSpawnOptions({ prompt: 'hi' });
    expect(options.env).toBeUndefined();
  });

  it('overlays engine environment rather than replacing it', () => {
    const options = buildSpawnOptions({
      prompt: 'hi',
      env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:20128' },
    });

    expect(options.env?.['ANTHROPIC_BASE_URL']).toBe('http://127.0.0.1:20128');
    // Inherited, not replaced. Drop PATH and the child cannot find its own binary.
    expect(options.env?.['PATH'] ?? options.env?.['Path']).toBeDefined();
  });

  it('never turns the shell on, whatever the engine asks for', () => {
    // Phase S: spawning through cmd.exe mangles quoted arguments and silently
    // corrupted a whole round of fixtures. No engine gets to reopen that.
    expect(buildSpawnOptions({ prompt: 'hi', env: { X: '1' } }).shell).toBe(false);
  });

  /**
   * No console window, ever (D-54).
   *
   * `launchDetached` starts the gateway with `detached: true`, which on Windows
   * is `DETACHED_PROCESS` — she then has no console at all. A console-less
   * parent spawning a console application with no creation flags makes Windows
   * allocate a *new console* for the child, so every chat opened a cmd window
   * on the owner's desktop and left it there for the length of the run.
   *
   * Invisible for as long as she was only ever started from a terminal, whose
   * console the child quietly inherited. Start-at-logon is what exposed it.
   *
   * Every other spawn site in this tree already sets this — `speak`,
   * `transcribe`, `doctor`, `restart`, `service`, and the CLI auth probe. This
   * was the one that did not.
   */
  it('hides the console window, so a detached gateway does not litter the desktop', () => {
    expect(buildSpawnOptions({ prompt: 'hi' }).windowsHide).toBe(true);
  });

  it('hides it whatever the engine asks for', () => {
    // The engine controls the environment, never the window. A local-engine run
    // is spawned through the same path and must not be the exception.
    expect(buildSpawnOptions({
      prompt: 'hi', env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:11434' },
    }).windowsHide).toBe(true);
  });
});
