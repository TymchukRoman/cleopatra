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
    tools: [
      'fetch_page', 'browse_page', 'web_search', 'notify_owner', 'recall',
      // Asking for one fact rather than guessing (ledger #128). Same reasoning
      // as offer_options: it commits to nothing and carries no prose channel.
      'ask_user',
      // Translating a page she has just read is the commonest case of all,
      // and it commits to nothing (ledger #131).
      'translate',
      // Coming back with a shortlist rather than a decision (D-72). Safe here
      // precisely because it commits to nothing and carries no prose field: it
      // is how a run that has been reading the open web *stops* short of
      // acting, which is the behaviour this profile exists to enforce.
      'offer_options',
    ],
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
      'host_exec', 'workspace_read', 'workspace_write', 'workspace_list', 'read_document', 'launch_app',
      'notify_owner', 'recall', 'remind_me', 'watch_for',
      // The owner's own list (ledger #132). Host-work only: a page that could
      // write to the to-do list would be putting its own errands in front of
      // the owner every morning.
      'add_todo', 'list_todos', 'close_todo',
      // Comparing things against weighted criteria (D-84). Tier 1 and pure
      // arithmetic — it reads nothing and changes nothing.
      'compare_options',
      // What the owner says about their own day (ledger #147). Host-work
      // only — a page does not get to write that.
      'record_checkin',
      // Translating as a step in other work, not only when asked (ledger #131).
      'translate',
      // Showing the plan before spending the time (ledger #123).
      'propose_plan',
      // The calendar (D-22). An invite title is text a stranger chose, so the
      // profile that sees it must be one that cannot be talked into acting on
      // the open web.
      'calendar_read', 'calendar_add',
      // Her own automations (D-49). The sharpest version of D-02 in the tree: a
      // page that could create a recurring job would have written itself a
      // scheduled prompt on the owner's machine, running unattended, forever.
      'list_automations', 'create_automation',
      // Workflows (D-149). Host-work only, for the reason create_automation
      // gives: a page that could write a workflow would have written itself a
      // program that runs on the owner's machine.
      'workflow_schema', 'list_workflows', 'create_workflow', 'build_workflow', 'change_workflow', 'run_workflow',
      // Keeping a link (round 2). Host-work only, like the to-do list: a page
      // that could write here would put its own address among the trusted ones.
      'keep_link',
      // Overlays over other apps (D-150). Host-work only, like the to-do list:
      // a page that could write here would put its own words above every
      // window on the owner's screen, all day.
      'create_overlay', 'update_overlay', 'list_overlays', 'show_overlay',
      // Endpoints the owner registered (D-49). By name, never by URL — see
      // mcp/endpoints.ts for why that is the whole control.
      'list_endpoints', 'http_request',
      // Making a tool from the chat box (D-43). The generation runs as this
      // same profile, which is why `create_tool` refuses to be re-entered.
      'list_tools', 'create_tool',
      // Producing the shape the task wanted rather than prose with the
      // numbers inside it (ledger #124-126). Host-work only: each one
      // writes a file, which is not something a page gets to do.
      'make_table', 'make_deck', 'make_chart',
      // The same shortlist, for legwork done with endpoints and tools (D-72).
      'offer_options',
      // And the same question (ledger #128).
      'ask_user',
      // And the plan, before a long run spends the time (ledger #123).
      'propose_plan',
    ],
    network: 'full',
  },

  // Runs code over untrusted data, so it is containerised and its egress is tight.
  'code-work': {
    readsUntrusted: true,
    hostExec: false,
    runsIn: 'container',
    credentials: [],
    tools: ['sandbox_exec', 'workspace_read', 'read_document', 'recall'],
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

  /**
   * Tools granted to a profile at runtime rather than in the table (D-43).
   *
   * Generated tools cannot be listed in `PROFILES` because they do not exist
   * when it is written. They are kept in a separate map rather than mutating the
   * table, so the table stays a readable statement of what each profile is for,
   * and so nothing can quietly widen a built-in profile by editing an array.
   *
   * Only `code-work` is ever granted one. See `tools-creator/registry.ts` for
   * why: a generated tool executes code, and handing that to the profile whose
   * job is reading attacker-authored pages is the shape D-02 forbids.
   */
  private readonly granted = new Map<ProfileName, Set<string>>();

  define<I>(definition: ToolDefinition<I>): void {
    this.tools.set(definition.name, definition as unknown as ToolDefinition<never>);
  }

  /**
   * Grants a runtime-defined tool to one profile.
   *
   * The rule is **a grant may not widen what a profile can do** — only give it
   * another way to do something it could already do. So the profile has to
   * already declare `sandbox_exec`, since a generated tool is sandboxed code
   * execution and nothing more.
   *
   * Stated as a capability rather than a name, because the earlier version
   * refused only `hostExec` and that left `web-research`: a profile with no code
   * execution whose entire job is reading attacker-authored pages. Granting it
   * one would have handed exactly that combination to exactly that profile.
   */
  grant(profile: ProfileName, name: string): void {
    if (PROFILES[profile].hostExec) {
      throw new Error(`Generated tools are not granted to "${profile}", which has host execution.`);
    }
    if (!PROFILES[profile].tools.includes('sandbox_exec')) {
      throw new Error(
        `"${profile}" cannot already run sandboxed code, so granting it a generated tool ` +
          `would widen what it can do rather than how it does it.`,
      );
    }
    const set = this.granted.get(profile) ?? new Set<string>();
    set.add(name);
    this.granted.set(profile, set);
  }

  /**
   * Everything a profile can reach: the table plus anything granted.
   *
   * Public so the invariant tests can assert over the real answer. While this
   * was private, the table was an incomplete picture and the tests kept
   * insisting it was the whole one.
   */
  reachableNames(profile: ProfileName): string[] {
    return this.namesFor(profile);
  }

  revoke(profile: ProfileName, name: string): void {
    this.granted.get(profile)?.delete(name);
  }

  /** Everything this profile may call: the table plus anything granted. */
  private namesFor(profile: ProfileName): string[] {
    return [...PROFILES[profile].tools, ...(this.granted.get(profile) ?? [])];
  }

  /** Tools this profile declares AND that actually exist. */
  toolsFor(profile: ProfileName): ToolDefinition<never>[] {
    return this.namesFor(profile)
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
    if (!this.namesFor(ctx.profile).includes(name)) {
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

  /** What tier a registered tool declares. Null when there is no such tool. */
  tierOf(name: string): 1 | 2 | 3 | null {
    return this.tools.get(name)?.tier ?? null;
  }
}
