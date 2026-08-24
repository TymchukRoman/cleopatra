import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { assertToolsetSafe, ToolsetViolation } from '../src/runner/toolset.js';
import { buildArgs, DENIED_NATIVE_TOOLS } from '../src/runner/run.js';

const fixture = (n: string) => readFileSync(`tests/fixtures/stream-json/${n}.ndjson`, 'utf8');

describe('assertToolsetSafe', () => {
  it('accepts an empty toolset', () => {
    expect(() => assertToolsetSafe([], [])).not.toThrow();
  });

  it('accepts exactly the gateway MCP tools a profile declares', () => {
    expect(() =>
      assertToolsetSafe(['mcp__cleo__fetch_page', 'mcp__cleo__notify_owner'],
                        ['mcp__cleo__fetch_page', 'mcp__cleo__notify_owner']),
    ).not.toThrow();
  });

  it('rejects a native tool that survived the deny list', () => {
    expect(() => assertToolsetSafe(['Bash'], [])).toThrow(ToolsetViolation);
  });

  it('rejects a foreign MCP server leaking in from host config', () => {
    expect(() => assertToolsetSafe(['mcp__plugin_vercel_vercel__deploy_to_vercel'], []))
      .toThrow(/mcp__plugin_vercel/);
  });

  it('rejects a gateway tool the profile did not declare', () => {
    expect(() => assertToolsetSafe(['mcp__cleo__host_exec'], ['mcp__cleo__fetch_page']))
      .toThrow(/host_exec/);
  });

  it('rejects the real contaminated capture from before isolation was configured', () => {
    // Captured with ONLY --allowedTools ''/--disallowedTools, which govern
    // prompting rather than availability. Kept deliberately as a regression case:
    // 133 tools survived, including this host's Vercel and Jira MCP servers.
    // If a future CLI makes those flags actually remove tools, this test tells us.
    const init = fixture('contaminated-toolset')
      .split('\n')
      .map((l) => { try { return JSON.parse(l); } catch { return null; } })
      .find((o) => o?.type === 'system' && o?.subtype === 'init');
    expect(init).toBeTruthy();
    expect(init.tools.length).toBeGreaterThan(100);
    expect(() => assertToolsetSafe(init.tools, [])).toThrow(ToolsetViolation);
  });
});

describe('an engine changes who answers, never what is available (D-42)', () => {
  it('builds identical arguments whichever engine is used', () => {
    /**
     * The isolation rule for non-Claude engines. Pointing a run at another model
     * must not alter the deny list, the MCP config, or `--strict-mcp-config` —
     * otherwise "use a cheaper model" quietly becomes "use a model with more
     * tools", which is D-31 undone by a config flag.
     */
    const base = {
      prompt: 'hi',
      allowedTools: ['mcp__cleo__host_exec'],
      settingsPath: 'C:\settings.json',
      mcpConfigPath: 'C:\mcp.json',
    };

    expect(buildArgs({ ...base, env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:20128' } }))
      .toEqual(buildArgs(base));
  });

  it('still denies every native tool under another engine', () => {
    const args = buildArgs({
      prompt: 'hi',
      mcpConfigPath: 'C:\mcp.json',
      env: { ANTHROPIC_BASE_URL: 'http://x' },
    });

    for (const denied of DENIED_NATIVE_TOOLS) expect(args).toContain(denied);
    // The flag that makes D-31 airtight travels with the config, and the engine
    // has no say in either.
    expect(args).toContain('--strict-mcp-config');
  });
});
