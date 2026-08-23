import { describe, it, expect, beforeEach } from 'vitest';
import { ToolRegistry, PROFILES, type ToolContext } from '../src/mcp/tools.js';
import { z } from 'zod';

let registry: ToolRegistry;
const ctx = (): ToolContext => ({ profile: 'web-research', taskId: 't1' });

beforeEach(() => {
  registry = new ToolRegistry();
  registry.define({
    name: 'fetch_page',
    description: 'Fetch a page',
    tier: 1,
    input: z.object({ url: z.string() }),
    run: async ({ url }) => ({ ok: true, url }),
  });
  registry.define({
    name: 'host_exec',
    description: 'Run a command',
    tier: 2,
    input: z.object({ command: z.string() }),
    run: async ({ command }) => ({ ran: command }),
  });
});

describe('ToolRegistry', () => {
  it('exposes only the tools a profile declares', () => {
    const names = registry.toolsFor('web-research').map((t) => t.name);
    expect(names).toContain('fetch_page');
    expect(names).not.toContain('host_exec');
  });

  it('prefixes every tool so the toolset assertion can recognise it', () => {
    expect(registry.qualifiedNames('web-research')[0]).toMatch(/^mcp__cleo__/);
  });

  it('refuses to invoke a tool the profile does not have', async () => {
    await expect(registry.invoke('host_exec', { command: 'whoami' }, ctx()))
      .rejects.toThrow(/not available/i);
  });

  it('validates input against the schema before running anything', async () => {
    await expect(registry.invoke('fetch_page', { wrong: 1 }, ctx()))
      .rejects.toThrow(/invalid/i);
  });

  it('runs a permitted tool', async () => {
    const out = await registry.invoke('fetch_page', { url: 'https://example.com' }, ctx());
    expect(out).toEqual({ ok: true, url: 'https://example.com' });
  });
});

describe('PROFILES — the invariant made into data (D-02)', () => {
  it('gives no profile both untrusted-read and host execution', () => {
    // This is THE security model. If it ever fails, the whole design is void.
    for (const [name, profile] of Object.entries(PROFILES)) {
      const both = profile.readsUntrusted && profile.hostExec;
      expect(both, `profile "${name}" has both untrusted read and host exec`).toBe(false);
    }
  });

  it('gives no credentials to any profile that reads untrusted content', () => {
    for (const [name, profile] of Object.entries(PROFILES)) {
      if (!profile.readsUntrusted) continue;
      expect(profile.credentials, `profile "${name}" reads untrusted content with credentials`)
        .toEqual([]);
    }
  });

  it('runs every untrusted-reading profile inside a container', () => {
    for (const [name, profile] of Object.entries(PROFILES)) {
      if (!profile.readsUntrusted) continue;
      expect(profile.runsIn, `profile "${name}"`).toBe('container');
    }
  });

  it('declares a tool list for every profile — default deny', () => {
    for (const profile of Object.values(PROFILES)) {
      expect(Array.isArray(profile.tools)).toBe(true);
    }
  });
});
