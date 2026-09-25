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
  /**
   * The no-think shim, when one is listening (issue 4).
   *
   * qwen3 is a reasoning model. Unshimmed it emits ~10k characters of thinking
   * before answering, measured on this machine at 275s against 19s through the
   * shim — the difference between usable and not. Claude Code never sends
   * `{"thinking":{"type":"disabled"}}`, and for qwen3 "omitted" means "on", so
   * something has to inject it.
   *
   * Optional on purpose: slow is a state, broken is not. Without it the engine
   * still works, straight against ollama.
   */
  localShimUrl?: string | null;
  /**
   * Whether anything answered on `ollamaUrl` at the last probe.
   *
   * `undefined` means "not asked yet", which is not the same as "not there" —
   * treating an unprobed engine as broken would grey the switch out on every
   * boot, before the first probe has had a chance to run.
   */
  ollamaReachable?: boolean | null;
  /**
   * Has starting ollama been tried and given up on? (D-51)
   *
   * Distinguishes "not up yet, she is on it" from "not up, and she cannot fix
   * it" — two states that read identically without this and want different
   * things from the owner.
   */
  ollamaStartFailed?: boolean;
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

/** The same separation for the local engine, for the same reason. */
export function localConfigDir(): string {
  return join(homedir(), '.claude', 'profiles', 'local');
}

/** The one model ollama has here. Every tier maps onto it. */
export const LOCAL_MODEL_ID = 'qwen3:14b';

/** Its real context window, measured from `/api/tags`. */
export const LOCAL_CONTEXT_TOKENS = 40_960;

/**
 * Ceilings for a local run.
 *
 * Measured before these were chosen: a one-line prompt cost 14,935 input tokens
 * against a 40,960 window. The frontier default of 400,000 is not a ceiling here
 * — it is ten times more than the server can hold, so it would never fire and
 * the run would die at the API instead, reported as an error rather than as a
 * budget.
 *
 * The wall clock goes the other way. These are the owner's own tokens on the
 * owner's own GPU at roughly ten a second, so there is nothing to conserve but
 * patience; what needs bounding is the context, not the clock.
 */
export const LOCAL_CAPS = {
  maxTurns: 12,
  maxTokens: 36_000,
  wallClockMs: 15 * 60_000,
} as const;

/**
 * Does a run on this engine draw on Anthropic's rolling windows?
 *
 * The local engine does not — it is the owner's own GPU — so the quota governor
 * must not hold it back. Checking quota before choosing the engine made the one
 * sensible response to a pressured window ("run it locally tonight") impossible,
 * which is exactly when someone reaches for it.
 */
export function spendsClaudeQuota(engine: EngineName): boolean {
  return engine !== 'local';
}

/**
 * Where ollama listens, unless told otherwise.
 *
 * Defaulted rather than left to `ollama.baseUrl`, which nobody sets: the switch
 * offered "Local model — unconfigured" on a machine with ollama running and
 * `claude-local` already working from a terminal. A loopback port is not a
 * credential, so defaulting it costs nothing D-39 protects.
 */
export const DEFAULT_OLLAMA_URL = 'http://127.0.0.1:11434';

/** Where the owner's `claude-local` puts the no-think shim. */
export const DEFAULT_LOCAL_SHIM_URL = 'http://127.0.0.1:11435';

/**
 * Is the no-think shim listening?
 *
 * Probed rather than assumed, and the answer written back into the config the
 * registry already holds — `env()` is synchronous and called per spawn, so it
 * cannot wait on the network. Same pattern as OmniRoute's cached capability:
 * stale for a few seconds, never absent, and never a reason to fail a run.
 *
 * A shim that is not there is not an error. It costs speed, not correctness.
 */
export async function probeLocalEngine(
  config: EngineConfig,
  options: { shimUrl?: string; fetchImpl?: typeof fetch } = {},
): Promise<void> {
  if (!config.ollamaUrl) {
    config.localShimUrl = null;
    config.ollamaReachable = null;
    return;
  }

  const doFetch = options.fetchImpl ?? fetch;
  const answers = async (base: string): Promise<boolean> => {
    try {
      const res = await doFetch(`${base}/v1/models`, { signal: AbortSignal.timeout(3_000) });
      return res.ok;
    } catch {
      return false;
    }
  };

  // Both, every time: the shim and ollama are separate processes and either can
  // come and go while Cleopatra is running.
  const shimUrl = options.shimUrl ?? DEFAULT_LOCAL_SHIM_URL;
  config.ollamaReachable = await answers(config.ollamaUrl);
  config.localShimUrl = await answers(shimUrl) ? shimUrl : null;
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
      return { status: 'unconfigured', needs: ['omniroute.baseUrl'] };
    }
    // Liveness and whether any provider actually answers is `engines/omniroute.ts`'s
    // job — it needs the network, and this has to stay synchronous.
    return { status: 'ready' };
  }
}

/**
 * The local model, driven by Claude Code itself (issue 4).
 *
 * This used to return `{}` on the grounds that ollama speaks OpenAI and `claude`
 * speaks Anthropic. That was wrong, and it was checked rather than reasoned
 * about: **ollama serves an Anthropic-compatible `/v1/messages`**, so the same
 * binary can simply be pointed at it. Verified live against `claude` 2.1.241 —
 * an `assistant` turn and a `result` with `num_turns`, identical in shape to the
 * subscription path, which is what lets the accumulator, the ceilings, the
 * streaming and the toolset assertion carry over untouched.
 *
 * It also works **without `--bare`**, which CLAUDE.md forbids and which the
 * owner's own `claude-local.cmd` uses. That matters: `--bare` drops the MCP
 * config, and a run with no MCP config is a run with no capability at all —
 * D-31 says capability arrives that way or not at all. `--strict-mcp-config
 * --mcp-config` was confirmed to take effect here, so the local engine gets the
 * gateway's tools like every other run.
 *
 * So this engine is what D-42 always said an engine was: the same child process,
 * the same arguments, a different environment.
 */
class LocalEngine implements Engine {
  readonly name = 'local' as const;
  readonly label = 'Local model (qwen3:14b)';

  constructor(private readonly config: EngineConfig) {}

  env(): Record<string, string> {
    const base = this.config.localShimUrl ?? this.config.ollamaUrl;
    if (!base) return {};

    return {
      ANTHROPIC_BASE_URL: base,
      // ollama checks neither, but the client insists on holding something. A
      // placeholder keeps it happy without pretending a credential exists.
      ANTHROPIC_API_KEY: 'ollama-local',
      ANTHROPIC_AUTH_TOKEN: 'ollama-local',

      // Every tier onto the one model that exists. The router asks for
      // `claude-opus-5` or `claude-haiku-4-5` and ollama has neither; without
      // these a routed run asks for a model the server has never heard of and
      // fails as an API error rather than as "you have one model".
      ANTHROPIC_MODEL: LOCAL_MODEL_ID,
      ANTHROPIC_DEFAULT_OPUS_MODEL: LOCAL_MODEL_ID,
      ANTHROPIC_DEFAULT_SONNET_MODEL: LOCAL_MODEL_ID,
      ANTHROPIC_DEFAULT_HAIKU_MODEL: LOCAL_MODEL_ID,
      ANTHROPIC_SMALL_FAST_MODEL: LOCAL_MODEL_ID,
      CLAUDE_CODE_SUBAGENT_MODEL: LOCAL_MODEL_ID,

      // Claude Code otherwise assumes 200k and builds a prompt four times larger
      // than this server can accept.
      CLAUDE_CODE_MAX_CONTEXT_TOKENS: String(LOCAL_CONTEXT_TOKENS),

      // An offline engine stays offline. The point of running locally is that
      // nothing leaves the machine.
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',

      CLAUDE_CONFIG_DIR: localConfigDir(),
    };
  }

  capability(): CapabilityState {
    if (!this.config.ollamaUrl) {
      return { status: 'unconfigured', needs: ['ollama.baseUrl'] };
    }
    /**
     * A configured URL is not a running model.
     *
     * Reporting `ready` for a port with nothing behind it moved the failure from
     * a greyed-out menu entry to a run that dies mid-turn — much further from
     * the person who could start ollama. `undefined` is "not probed yet" and
     * stays optimistic; only a probe that came back empty says otherwise.
     */
    if (this.config.ollamaReachable === false) {
      /**
       * She tries to start it herself now (D-51), so the reason has to say
       * which of the two situations this is. "Start it yourself" was true
       * before and is now advice for a case that usually resolves without the
       * owner touching anything — and advice that is wrong four times out of
       * five is worse than none.
       */
      const reason = this.config.ollamaStartFailed
        ? `ollama is not answering on ${this.config.ollamaUrl}, and starting it did not work — `
          + 'check that it is installed and runs from a terminal'
        : `ollama is not answering on ${this.config.ollamaUrl} — starting it; this turns on by itself`;
      return { status: 'degraded', reason };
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
