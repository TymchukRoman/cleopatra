import { describe, it, expect, beforeEach } from 'vitest';
import { RunGrants, UnknownRunToken, buildMcpConfig, RUN_TOKEN_TTL_MS } from '../src/mcp/bridge.js';

let clock = 1_787_500_000_000;
let grants: RunGrants;
beforeEach(() => { clock = 1_787_500_000_000; grants = new RunGrants(() => clock); });

describe('RunGrants — the profile is bound, not sent (D-31)', () => {
  it('mints a token carrying the profile', () => {
    const g = grants.mint('web-research', 't1');
    expect(grants.resolve(g.token).profile).toBe('web-research');
  });

  it('gives no way to change the profile after minting', () => {
    // The whole point: if the profile travelled in the request body, a subverted
    // MCP process could simply ask for host-work.
    const g = grants.mint('web-research', 't1');
    expect(Object.keys(grants.resolve(g.token))).not.toContain('setProfile');
    expect(grants.resolve(g.token).profile).toBe('web-research');
  });

  it('refuses an unknown token', () => {
    expect(() => grants.resolve('made-up')).toThrow(UnknownRunToken);
  });

  it('refuses an empty token', () => {
    expect(() => grants.resolve('')).toThrow(UnknownRunToken);
  });

  it('says nothing about which part was wrong', () => {
    // "no such token" and "expired token" are the same message on purpose.
    const g = grants.mint('web-research', 't1');
    clock += RUN_TOKEN_TTL_MS + 1;
    const expired = (() => { try { grants.resolve(g.token); return ''; } catch (e) { return (e as Error).message; } })();
    const unknown = (() => { try { grants.resolve('nope'); return ''; } catch (e) { return (e as Error).message; } })();
    expect(expired).toBe(unknown);
  });

  it('expires a token with its run', () => {
    const g = grants.mint('web-research', 't1');
    clock += RUN_TOKEN_TTL_MS + 1;
    expect(() => grants.resolve(g.token)).toThrow(UnknownRunToken);
  });

  it('revokes when a run finishes — a token outliving its run is a standing key', () => {
    const g = grants.mint('host-work', 't1');
    grants.revoke(g.token);
    expect(() => grants.resolve(g.token)).toThrow(UnknownRunToken);
  });

  it('revokes every token for a task at once', () => {
    grants.mint('host-work', 't1');
    grants.mint('web-research', 't1');
    grants.mint('host-work', 't2');
    grants.revokeTask('t1');
    expect(grants.size()).toBe(1);
  });

  it('issues distinct tokens', () => {
    expect(grants.mint('host-work', 't1').token).not.toBe(grants.mint('host-work', 't1').token);
  });
});

describe('buildMcpConfig', () => {
  const config = () => buildMcpConfig({
    serverEntrypoint: 'C:/cleo/dist/mcp/server.js',
    gatewayUrl: 'http://127.0.0.1:8787',
    token: 'tok-123',
  });

  it('declares exactly one server', () => {
    expect(Object.keys(config().mcpServers)).toEqual(['cleo']);
  });

  it('passes the token in the environment, never in argv', () => {
    // A command line is visible to any process listing on the machine.
    const server = config().mcpServers['cleo'] as { args: string[]; env: Record<string, string> };
    expect(server.env['CLEO_RUN_TOKEN']).toBe('tok-123');
    expect(server.args.join(' ')).not.toContain('tok-123');
  });

  it('spawns with the current node binary rather than a PATH lookup', () => {
    const server = config().mcpServers['cleo'] as { command: string };
    expect(server.command).toBe(process.execPath);
  });
});
