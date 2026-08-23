import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { ProfileName } from './tools.js';

/**
 * Run tokens — the link between a spawned `claude` process and its profile (D-31).
 *
 * The MCP server that `claude` spawns is a *separate process*. It has to prove two
 * things when it calls back: that it belongs to a run this gateway started, and
 * which profile that run is executing under.
 *
 * A token carries both, and the profile is bound to the token at mint time rather
 * than sent with the call. That is the whole point: if the profile travelled in
 * the request body, a compromised MCP process could simply ask for `host-work`.
 * Here it cannot — the gateway looks the profile up, and the subprocess has no say.
 *
 * Tokens are single-run and expire with the run. A leaked token is worth nothing
 * once its run has finished.
 */

export interface RunGrant {
  token: string;
  profile: ProfileName;
  taskId: string;
  expiresAt: number;
}

export class UnknownRunToken extends Error {
  constructor() {
    // Deliberately says nothing about which part was wrong.
    super('Unrecognised run token.');
    this.name = 'UnknownRunToken';
  }
}

export const RUN_TOKEN_TTL_MS = 30 * 60_000;

export class RunGrants {
  private readonly grants = new Map<string, RunGrant>();

  constructor(private readonly now: () => number = Date.now) {}

  /** Mints a token for one run, bound to one profile. */
  mint(profile: ProfileName, taskId: string): RunGrant {
    const grant: RunGrant = {
      token: randomBytes(32).toString('base64url'),
      profile,
      taskId,
      expiresAt: this.now() + RUN_TOKEN_TTL_MS,
    };
    this.grants.set(grant.token, grant);
    return grant;
  }

  /** Constant-time lookup; expired grants are removed rather than reported. */
  resolve(token: string): RunGrant {
    const candidate = Buffer.from(token);
    let found: RunGrant | null = null;

    for (const [known, grant] of this.grants) {
      const knownBuf = Buffer.from(known);
      if (knownBuf.length === candidate.length && timingSafeEqual(knownBuf, candidate)) {
        found = grant;
      }
    }

    if (!found) throw new UnknownRunToken();
    if (this.now() > found.expiresAt) {
      this.grants.delete(found.token);
      throw new UnknownRunToken();
    }
    return found;
  }

  /** Called when a run finishes. A token outliving its run is a standing key. */
  revoke(token: string): void {
    this.grants.delete(token);
  }

  revokeTask(taskId: string): void {
    for (const [token, grant] of this.grants) {
      if (grant.taskId === taskId) this.grants.delete(token);
    }
  }

  size(): number {
    return this.grants.size;
  }
}

/**
 * The `--mcp-config` document handed to a run.
 *
 * `--strict-mcp-config` is what makes this exhaustive rather than additive: with
 * it, this is the complete set of MCP servers the subprocess can see, and the
 * host machine's own configuration is ignored entirely (Phase S §1).
 */
export function buildMcpConfig(options: {
  serverEntrypoint: string;
  gatewayUrl: string;
  token: string;
}): { mcpServers: Record<string, unknown> } {
  return {
    mcpServers: {
      cleo: {
        command: process.execPath,
        args: [options.serverEntrypoint],
        env: {
          // The token travels in the environment rather than argv: a command line
          // is visible to any process listing on the machine.
          CLEO_RUN_TOKEN: options.token,
          CLEO_GATEWAY_URL: options.gatewayUrl,
        },
      },
    },
  };
}
