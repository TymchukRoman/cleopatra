import type { z } from 'zod';

/**
 * Cleopatra's capabilities, as MCP tools served by the gateway (D-31).
 *
 * Nothing Cleopatra can do is a native Claude Code tool. Every capability is
 * defined here, exposed over MCP, and therefore travels back through the gateway
 * process before it executes — which is what puts the tier engine *in the call
 * path* rather than adjacent to it.
 *
 * The profile table below is the security model expressed as data rather than as
 * prose in a document. Its invariant — no profile has both `readsUntrusted` and
 * `hostExec` — is asserted by a test, so violating it fails the build instead of
 * failing quietly at 3 a.m. (D-02, Concerns §5).
 */

export const GATEWAY_TOOL_PREFIX = 'mcp__cleo__';

export type ProfileName = 'web-research' | 'host-work' | 'code-work' | 'router';

export interface Profile {
  /** May this profile see attacker-authored content? */
  readsUntrusted: boolean;
  /** May it run commands on the owner's machine? */
  hostExec: boolean;
  runsIn: 'host' | 'container';
  /** Credential names available. Empty for anything reading untrusted content. */
  credentials: string[];
  /** Unqualified tool names. Default deny — absent means unavailable. */
  tools: string[];
  network: 'full' | 'broad' | 'allowlist' | 'anthropic-only';
}

export const PROFILES: Record<ProfileName, Profile> = {
  // Reads the open web. Gets no credentials, so a hostile page that fully owns the
  // container comes away with a throwaway profile and a scratch volume.
  'web-research': {
    readsUntrusted: true,
    hostExec: false,
    runsIn: 'container',
    credentials: [],
    tools: ['fetch_page', 'web_search', 'notify_owner', 'recall'],
    network: 'broad',
  },

  // Acts on the owner's machine, on the owner's explicit instruction. Never sees
  // raw fetched text — only schema-validated extracts (Concerns §2).
  'host-work': {
    readsUntrusted: false,
    hostExec: true,
    runsIn: 'host',
    credentials: ['calendar.oauth'],
    tools: [
      'host_exec', 'workspace_read', 'workspace_write', 'workspace_list', 'launch_app',
      'notify_owner', 'remember', 'recall', 'remind_me',
    ],
    network: 'full',
  },

  // Runs code over untrusted data, so it is containerised and its egress is tight.
  'code-work': {
    readsUntrusted: true,
    hostExec: false,
    runsIn: 'container',
    credentials: [],
    tools: ['sandbox_exec', 'workspace_read', 'recall'],
    network: 'allowlist',
  },

  // Classifies a task. Sees task metadata the owner controls, never the content
  // being processed — otherwise a hostile page routes itself onto the frontier
  // model and burns the week's quota (Concerns §11).
  router: {
    readsUntrusted: false,
    hostExec: false,
    runsIn: 'host',
    credentials: [],
    tools: [],
    network: 'anthropic-only',
  },
};

export interface ToolContext {
  profile: ProfileName;
  taskId: string;
}

export interface ToolDefinition<I = unknown> {
  name: string;
  description: string;
  /** 1 auto · 2 runs-then-reports with Revert · 3 blocked pending approval (D-03). */
  tier: 1 | 2 | 3;
  input: z.ZodType<I>;
  run: (input: I, ctx: ToolContext) => Promise<unknown>;
}

export class ToolNotAvailable extends Error {
  constructor(tool: string, profile: string) {
    super(`Tool "${tool}" is not available to profile "${profile}".`);
    this.name = 'ToolNotAvailable';
  }
}

export class InvalidToolInput extends Error {
  constructor(tool: string, detail: string) {
    super(`Invalid input for "${tool}": ${detail}`);
    this.name = 'InvalidToolInput';
  }
}

export class ToolRegistry {
  private readonly tools = new Map<string, ToolDefinition<never>>();

  define<I>(definition: ToolDefinition<I>): void {
    this.tools.set(definition.name, definition as unknown as ToolDefinition<never>);
  }

  /** Tools this profile declares AND that actually exist. */
  toolsFor(profile: ProfileName): ToolDefinition<never>[] {
    return PROFILES[profile].tools
      .map((name) => this.tools.get(name))
      .filter((t): t is ToolDefinition<never> => t !== undefined);
  }

  /** The names as the CLI reports them, for the fail-closed toolset assertion. */
  qualifiedNames(profile: ProfileName): string[] {
    return this.toolsFor(profile).map((t) => `${GATEWAY_TOOL_PREFIX}${t.name}`);
  }

  async invoke(name: string, rawInput: unknown, ctx: ToolContext): Promise<unknown> {
    // Availability is checked against the PROFILE, not against what the model
    // asked for. A model requesting a tool it does not have is not an error
    // condition to negotiate — it is simply refused.
    if (!PROFILES[ctx.profile].tools.includes(name)) {
      throw new ToolNotAvailable(name, ctx.profile);
    }

    const tool = this.tools.get(name);
    if (!tool) throw new ToolNotAvailable(name, ctx.profile);

    const parsed = tool.input.safeParse(rawInput);
    if (!parsed.success) {
      throw new InvalidToolInput(name, parsed.error.issues.map((i) => i.message).join('; '));
    }

    return tool.run(parsed.data as never, ctx);
  }

  has(name: string): boolean {
    return this.tools.has(name);
  }
}
