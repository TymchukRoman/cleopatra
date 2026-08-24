import { join } from 'node:path';
import { homedir } from 'node:os';
import type { CapabilityState } from '@cleo/shared';

/**
 * Engine profiles (D-42).
 *
 * A run that should use a model other than Claude is **the same `claude` child
 * process with different environment**, not a second runtime.
 *
 * This is possible because OmniRoute serves an Anthropic-compatible endpoint —
 * its own `launch` and `setup-claude` commands exist to point Claude Code at it.
 * Taking that route keeps the agent loop, the MCP transport, streaming, the
 * turn/token/wall-clock ceilings and the fail-closed toolset assertion working
 * unchanged. The alternative was writing our own tool-calling loop, which buys
 * nothing except a second thing to keep correct.
 *
 * The rule that makes it safe: **the subscription engine sets no environment at
 * all.** Exporting `ANTHROPIC_*` on that path is precisely the `--bare` failure
 * CLAUDE.md forbids — it switches the CLI to API-key auth and the owner's
 * subscription login silently stops being used. So the variables are set per
 * spawn, for the runs that asked for them, and never process-wide.
 */

export type EngineName = 'claude-subscription' | 'omniroute' | 'local';

export interface Engine {
  readonly name: EngineName;
  readonly label: string;
  /** Environment overlaid on the child process. Empty means "leave it alone". */
  env(): Record<string, string>;
  capability(): CapabilityState;
}

export interface EngineConfig {
  omnirouteUrl: string | null;
  omnirouteToken: string | null;
  ollamaUrl: string | null;
}

export class UnknownEngine extends Error {
  constructor(name: string) {
    super(`Unknown engine "${name}".`);
    this.name = 'UnknownEngine';
  }
}

/**
 * Where Claude Code keeps the profile for a non-subscription engine.
 *
 * Separate from `~/.claude` on purpose. `setup-claude` writes profiles under
 * `~/.claude/profiles/<name>`, and pointing a run at one means the subscription
 * profile is never opened, let alone written to.
 */
export function omnirouteConfigDir(): string {
  return join(homedir(), '.claude', 'profiles', 'omniroute');
}

class SubscriptionEngine implements Engine {
  readonly name = 'claude-subscription' as const;
  readonly label = 'Claude (subscription)';

  env(): Record<string, string> {
    return {};
  }

  capability(): CapabilityState {
    // The machine's own claude login. There is nothing to configure here, and
    // reporting otherwise would put a permanent red mark on a working install —
    // `engine.claude` already reports the login itself.
    return { status: 'ready' };
  }
}

class OmniRouteEngine implements Engine {
  readonly name = 'omniroute' as const;
  readonly label = 'OmniRoute';

  constructor(private readonly config: EngineConfig) {}

  env(): Record<string, string> {
    if (!this.config.omnirouteUrl) return {};
    return {
      ANTHROPIC_BASE_URL: this.config.omnirouteUrl,
      // Claude Code expects a token even when the router does not check one; the
      // default OmniRoute context has no auth at all. A placeholder keeps the
      // client happy without pretending a credential exists.
      ANTHROPIC_AUTH_TOKEN: this.config.omnirouteToken ?? 'omniroute-local',
      CLAUDE_CONFIG_DIR: omnirouteConfigDir(),
    };
  }

  capability(): CapabilityState {
    if (!this.config.omnirouteUrl) {
      return { status: 'unconfigured', needs: ['omniroute.baseUrl'], setupHref: '/connections/engines' };
    }
    // Liveness and whether any provider actually answers is `engines/omniroute.ts`'s
    // job — it needs the network, and this has to stay synchronous.
    return { status: 'ready' };
  }
}

class LocalEngine implements Engine {
  readonly name = 'local' as const;
  readonly label = 'Local model';

  constructor(private readonly config: EngineConfig) {}

  /**
   * Empty, deliberately.
   *
   * ollama speaks OpenAI, not Anthropic, so `claude` cannot be pointed at it the
   * way it can at OmniRoute. The local engine is reached through
   * `engines/local.ts` — a single request, no tools — which is all the routing
   * classifier and link classification need. Reaching ollama *with* tools is a
   * matter of registering it as an OmniRoute provider node.
   */
  env(): Record<string, string> {
    return {};
  }

  capability(): CapabilityState {
    if (!this.config.ollamaUrl) {
      return { status: 'unconfigured', needs: ['ollama.baseUrl'], setupHref: '/connections/engines' };
    }
    return { status: 'ready' };
  }
}

export class EngineRegistry {
  private readonly engines: Record<EngineName, Engine>;

  constructor(config: EngineConfig) {
    this.engines = {
      'claude-subscription': new SubscriptionEngine(),
      omniroute: new OmniRouteEngine(config),
      local: new LocalEngine(config),
    };
  }

  get(name: EngineName): Engine {
    const engine = this.engines[name];
    if (!engine) throw new UnknownEngine(name);
    return engine;
  }

  /** Only what could actually run something right now. */
  available(): EngineName[] {
    return (Object.keys(this.engines) as EngineName[])
      .filter((name) => this.engines[name].capability().status === 'ready');
  }
}
