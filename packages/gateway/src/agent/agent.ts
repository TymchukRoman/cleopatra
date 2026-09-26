import { randomUUID } from 'node:crypto';
import { writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Logger } from 'pino';

import { runClaude, WORKSPACE_DIR, type RunResult } from '../runner/run.js';
import type { TranscriptEvent } from '../runner/transcript.js';
import { assertToolsetSafe, ToolsetViolation } from '../runner/toolset.js';
import { chooseProvider, providerFor, isProviderFailure, UNHEALTHY_FOR_MS, type ProviderState } from '../runner/fallback.js';
import { route } from '../router/router.js';
import { buildMcpConfig, type RunGrants } from '../mcp/bridge.js';
import type { ProfileName, ToolRegistry } from '../mcp/tools.js';
import type { QuotaGovernor } from '../quota/governor.js';
import type { Store } from '../store/store.js';
import type { EventBus } from '../bus/bus.js';
import type { SessionModel } from './sessions.js';
import type { SkillLibrary } from '../quality/skills.js';
import type { ApprovalBook } from '../tiers/approvals.js';
import { selectSubAgent } from '../quality/subagents.js';
import { SteerableRun } from '../jobs/steering.js';
import { assemblePrompt, timeLine } from './context.js';
import { classify } from '../router/classifier.js';
import type { LocalModel } from '../engines/local.js';
import { spendsClaudeQuota, type EngineRegistry, type EngineName } from '../engines/engine.js';
import { resolveRunOptions, type RunOptionsChoice } from '../router/run-options.js';
import { replyIn } from './language.js';

/**
 * One turn, one path (Blueprint §1).
 *
 * This file exists because there were two of them. The websocket chat and the
 * Telegram pipeline each had their own copy of "mint a grant, write an MCP config,
 * run claude, check the toolset" — which meant every capability added after Phase 1
 * had to be wired twice and was, predictably, wired once. Sessions, skills and
 * sub-agents all landed in neither.
 *
 * So a turn goes through here or it does not happen. The surfaces differ only in
 * where the text comes from and where it goes.
 */

export interface AgentDeps {
  store: Store;
  bus: EventBus;
  grants: RunGrants;
  tools: ToolRegistry;
  governor: QuotaGovernor;
  sessions: SessionModel;
  skills: SkillLibrary;
  approvals: ApprovalBook;
  log: Logger;
  timezone: string;
  gatewayPort: () => number;
  mcpEntrypoint: string;
  runnerSettings: string;
  engines: EngineRegistry;
  localModel: LocalModel;
  /**
   * Names of the tools the owner has made (D-43).
   *
   * A function rather than an array: tools are created while the process runs,
   * and a snapshot taken at construction would route correctly for every tool
   * except the one just made — which is the one about to be asked for.
   */
  generatedToolNames?: () => string[];
}

export interface TurnRequest {
  prompt: string;
  /** Routing source, e.g. `channel:telegram` or `webchat`. */
  source: string;
  /** Sessions are per surface: chat continues, jobs start fresh (Blueprint §4). */
  sessionKey: string;
  /**
   * Continue THIS claude session, whatever the session key says.
   *
   * The approval flow needs it. An approved run has to pick up the conversation
   * that raised the request — it is the only place the model knows what it was
   * about to do. Resuming by session key instead produced a run that had been
   * told "the owner approved your request" and had no idea what the request was:
   * it went hunting through the workspace, found nothing, and reported success
   * without doing anything (D-32).
   */
  resumeSessionId?: string | null;
  /** Drives sub-agent selection and the context budget. Null for open chat. */
  jobProfile: string | null;
  taskId: string;
  /** Overrides profile selection. Used by jobs that know what they are. */
  profile?: ProfileName;
  background?: boolean;
  onDelta?: (text: string) => void;
  /** What the run is doing, for a chat pane that would otherwise sit blank. */
  onStep?: (step: { kind: 'tool' | 'turn'; name: string }) => void;
  /**
   * Each block as it lands — text, thinking, a tool call, its result (issue 5).
   *
   * Already scrubbed by the runner. Surfaces may show it as-is.
   */
  onTranscript?: (event: TranscriptEvent) => void;
  onRouted?: (decision: {
    model: string; effort: string; reason: string; profile: ProfileName; engine: EngineName;
  }) => void;
  /**
   * What the owner picked for this turn — model, effort, engine, skills, tools
   * (issue 3).
   *
   * Narrowing only. `resolveRunOptions` is where that is enforced; nothing here
   * may reach past the profile, which is the D-02 boundary and is chosen from
   * what the message is rather than from a form.
   */
  options?: RunOptionsChoice;
}

export interface TurnOutcome {
  ok: boolean;
  text: string;
  /** Prefixed to the reply when something the owner should know happened. */
  notice: string;
  profile: ProfileName;
  turns: number;
  tokens: number;
  stoppedBy: string;
  /**
   * What of the owner's fed the answer (ledger #112).
   *
   * Empty for a resumed session, where the context block was assembled on an
   * earlier turn — which is honest: this turn read nothing new.
   */
  sources: { kind: string; ref: string }[];
  /**
   * What the CLI says the run cost, or null when that number means nothing.
   *
   * Recorded and displayed, never consulted (D-08). It is imputed even on the
   * subscription, and a local run reports one too where it is pure fiction —
   * so a local run carries null rather than a made-up number.
   */
  costUsd: number | null;
  /** Set when the turn stopped because it is waiting on the owner. */
  awaitingApproval: boolean;
  /** Everything the run did, in order, scrubbed. Empty when it never started. */
  transcript: TranscriptEvent[];
  error?: string;
}

/**
 * Chat that reaches the open web is chat that has read untrusted content.
 *
 * The profile decides what a run may do, so it has to be decided from something
 * the *owner* controls — never from the content of the thing being processed
 * (Concerns §11). A URL in the owner's own message is owner-controlled; a URL
 * inside a fetched page is not, and never reaches this function.
 */
const URL_IN_MESSAGE = /\bhttps?:\/\/\S+/i;
const ASKS_TO_LOOK = /\b(search|google|look up|look this up|find online|latest news|on the web)\b/i;

/**
 * Asking her to *set something up* rather than to go and read (D-49).
 *
 * Tested before the URL check, and the reason is a bug the owner found: "watch
 * https://example.com and tell me when it changes" contains a URL, so it routed
 * to `web-research` — the one profile with no `watch_for`, no
 * `create_automation` and no `remind_me`. She answered, accurately and
 * uselessly, that she had no way to monitor anything.
 *
 * Nearly every request of this shape carries a URL, which made the URL the
 * *worst* available signal for it.
 *
 * Safe by the same argument as the checks around it: this reads the owner's own
 * words (Concerns §11), and nothing untrusted enters `host-work` as a result —
 * `watch_for` stores a tracker, and the page is fetched later by the sandboxed
 * watcher, which is the only thing that ever opens it (D-24).
 */
/**
 * Keeping a link is setting something up, not reading it (round 2): "bookmark
 * this" with a URL in the line goes to the profile that has `keep_link`, not
 * to the one that would fetch the page.
 */
const KEEPS_A_LINK = /\b(bookmark|keep (this|that|the|these) (link|url|site|page)s?|save (this|that|the) (link|url)|add (this|that|it) to (my )?links)\b/i;

const ASKS_TO_SET_UP = new RegExp([
  // Monitoring.
  '\\b(watch|monitor|keep an eye on|notify me|alert me|let me know when)\\b',
  // Automating.
  '\\b(automate|automation|workflow|schedule|recurring|every (day|morning|week|monday|hour))\\b',
  // Remembering.
  "\\b(remind me|follow ?up|don'?t let me forget)\\b",
  // Building.
  '\\b(create|make|build)\\s+(a|an|me)\\b.{0,20}\\b(tool|script|automation|watcher|reminder)\\b',
  // Overlays (D-150): a panel over other apps is set up, not read.
  '\\boverlays?\\b',
].join('|'), 'i');

/** Regex-safe form of a tool name, which may contain hyphens. */
function escapeName(name: string): string {
  return name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Does the owner's own message name a tool they made?
 *
 * Bounded rather than `includes`, because a generated tool called `csvsplit`
 * must not capture a sentence about a `csvsplitter` library and send it into a
 * container with no host access. Hyphens are not word characters, so `\b` is
 * wrong at both ends — the boundary is "not one of the characters a tool name is
 * made of".
 */
function namesGeneratedTool(text: string, generated: readonly string[]): boolean {
  return generated.some((name) => {
    if (!name) return false;
    return new RegExp(`(^|[^a-z0-9-])${escapeName(name)}([^a-z0-9-]|$)`, 'i').test(text);
  });
}

/**
 * `generated` is the tools the owner has created (D-43).
 *
 * They are granted to `code-work` and to nothing else — `ToolRegistry.grant()`
 * refuses any profile with host execution, which is every profile ordinary
 * conversation lands on. So without this the grant was real and unreachable: the
 * owner made a tool, asked for it in the next message, and was told there was no
 * such tool.
 *
 * The profile moves to the tool rather than the tool to the profile. Reading the
 * message is safe in the way Concerns §11 requires — this is the owner's own
 * text, the same provenance the URL check above already depends on — and the
 * direction is safe regardless: `code-work` is containerised, holds no
 * credentials and cannot reach the host, so being talked into it is a demotion.
 */
export function chooseProfile(
  text: string,
  jobProfile: string | null,
  generated: readonly string[] = [],
): ProfileName {
  const agent = selectSubAgent(jobProfile);
  if (agent) return agent.profile;

  /**
   * Setting something up beats reading something, even with a URL in the line.
   *
   * "Watch this page" and "read this page" are different requests that look
   * almost identical, and only one of them is served by the profile that can
   * fetch. Getting this order wrong is what made every "monitor this" request
   * land somewhere with no way to monitor anything.
   */
  if (ASKS_TO_SET_UP.test(text) || KEEPS_A_LINK.test(text)) return 'host-work';

  // A pasted link is the stronger signal, and `code-work` cannot fetch one.
  if (URL_IN_MESSAGE.test(text) || ASKS_TO_LOOK.test(text)) return 'web-research';
  if (namesGeneratedTool(text, generated)) return 'code-work';
  return 'host-work';
}


export class Agent {
  /** Live runs, so `/status` can answer and a note can be left for one. */
  private readonly running = new Map<string, SteerableRun>();

  /** How a live run is killed. Cleared with the run in the same `finally`. */
  private readonly aborts = new Map<string, AbortController>();

  /**
   * Provider health (Blueprint §7).
   *
   * Only the subscription is configured today, so the chain has nowhere to fall
   * through to — which makes the honest outcome "I cannot reach any model right
   * now, your message is queued", not a silent retry loop. The states are held
   * rather than recomputed so a failure actually marks something down.
   */
  private readonly providers: ProviderState[] = [
    { provider: 'claude-subscription', configured: true },
    { provider: 'local-model', configured: false },
  ];

  /**
   * The provider list, brought up to date with what is actually installed.
   *
   * The literal above is the *health* record — what has failed recently and is
   * being rested — and it was also, wrongly, the record of what exists. Its own
   * comment said "only the subscription is configured today", which was true
   * when it was written and stopped being true when the local engine shipped.
   * So `local-model` was `configured: false` forever, and once a Claude failure
   * marked the subscription down every chat was refused — including the ones
   * ollama was sitting there ready to answer. That is the bug the owner
   * reported as "Settings says ready, chat says no model could be reached".
   *
   * Read from the engine registry, which is the same source Settings reports
   * from, so the two screens cannot disagree again.
   */
  private currentProviders(): ProviderState[] {
    const ready = (name: EngineName): boolean =>
      this.deps.engines.get(name).capability().status === 'ready';
    return this.providers.map((state) => ({
      ...state,
      configured: state.provider === 'local-model' ? ready('local')
        // The subscription needs no configuring — it is the CLI's own login,
        // and whether it works is what `unhealthyUntil` is for.
        : true,
    }));
  }

  constructor(private readonly deps: AgentDeps) {}

  /**
   * Whether there is quota for this work right now.
   *
   * Exposed separately because the *task state machine* cares: a deferred task
   * has to be parked from `queued`, before it routes (D-33). `turn` checks again
   * regardless — a caller that forgets must not be the thing standing between a
   * spent window and another run.
   */
  admit(
    background: boolean,
    engine?: EngineName,
  ): { admit: boolean; reason?: string | undefined; warning?: string | undefined } {
    /**
     * Which engine this would run on, if the caller did not say.
     *
     * The channel pipeline admits before it routes and has no engine in hand, so
     * it would otherwise be judged against Claude's window while the owner had
     * switched everything to local. Reading the standing setting here is the
     * same answer `turn` will reach a moment later.
     */
    const resolved = engine ?? this.pickEngine(
      this.deps.store.getSetting('engine.mode') ?? 'subscription',
    );
    if (!spendsClaudeQuota(resolved)) return { admit: true };
    return this.deps.governor.admit({ background });
  }

  progress(taskId: string): ReturnType<SteerableRun['progress']> | null {
    return this.running.get(taskId)?.progress() ?? null;
  }

  activeRuns(): { taskId: string; currentStep: string | null; elapsedMs: number }[] {
    return [...this.running.entries()].map(([taskId, run]) => ({
      taskId,
      currentStep: run.progress().currentStep,
      elapsedMs: run.progress().elapsedMs,
    }));
  }

  /** Leaves a note for the next turn boundary. Never interrupts mid-call. */
  steer(taskId: string, text: string): boolean {
    const run = this.running.get(taskId);
    if (!run) return false;
    run.steer(text);
    return true;
  }

  /**
   * Stops a running turn, for real.
   *
   * `SteerableRun.stop()` set a flag that `shouldStop()` exposed and *nothing
   * consulted* — the websocket replied `{accepted: true}` and the run went on to
   * finish. The flag is still set, because the steering tests are about it and
   * a turn boundary is the right place to notice a stop that arrives between
   * calls; what is new is that the child process is actually killed.
   */
  stop(taskId: string): boolean {
    const run = this.running.get(taskId);
    if (!run) return false;
    run.stop();
    this.aborts.get(taskId)?.abort();
    return true;
  }

  async turn(req: TurnRequest): Promise<TurnOutcome> {
    const { deps } = this;
    const profile = req.profile
      ?? chooseProfile(req.prompt, req.jobProfile, deps.generatedToolNames?.() ?? []);
    const agent = selectSubAgent(req.jobProfile);

    /**
     * Which engine answers — decided BEFORE the quota check, on purpose.
     *
     * The governor guards Anthropic's rolling windows, and a local run draws on
     * none of them: it is the owner's own GPU. Checking quota first meant a
     * window under pressure held back local work too, which made the one
     * sensible response to a pressured window — "run it on qwen tonight" —
     * impossible. The check now applies to the engine that actually spends.
     */
    const mode = deps.store.getSetting('engine.mode') ?? 'subscription';
    const requested = (req.options?.engine ?? mode) as string;
    const engineName: EngineName = this.pickEngine(requested);
    // Owner chat and background work alike run while any headroom is left; only
    // an exhausted window refuses, and it says so (D-09 as amended). One path
    // for both callers, so the queue and the runner cannot disagree.
    const admission = this.admit(req.background ?? false, engineName);

    if (!admission.admit) {
      return {
        ok: false, text: '', notice: '', profile, turns: 0, tokens: 0,
        stoppedBy: 'quota', costUsd: null, sources: [], awaitingApproval: false, transcript: [],
        error: admission.reason ?? 'Out of quota for now.',
      };
    }

    /**
     * Asked about the engine that was just chosen, not about the head of a
     * fixed chain.
     *
     * These were two mechanisms that never spoke: `pickEngine` above decides
     * what will answer, and this decides whether anything may start. Asking the
     * second one a question about Claude when the first had chosen ollama is
     * what refused local chats on a machine with no Claude at all.
     */
    const fallback = chooseProvider(this.currentProviders(), Date.now(), providerFor(engineName));
    if (!fallback.provider) {
      return {
        ok: false, text: '', notice: '', profile, turns: 0, tokens: 0,
        stoppedBy: 'no-provider', costUsd: null, sources: [], awaitingApproval: false, transcript: [],
        error: fallback.notice,
      };
    }

    /**
     * Automatic model choice, when it is switched on (D-42, Concerns §11).
     *
     * Only for owner-authored surfaces. A resumed approval or a scheduled job
     * already knows what it is, and classifying a tool result would be handing
     * routing to whatever that tool read.
     */
    const ownerAuthored = req.source === 'webchat' || req.source.startsWith('channel:');
    const verdict = mode === 'auto' && ownerAuthored && req.jobProfile === null
      ? await classify(deps.localModel, { text: req.prompt, trusted: true })
      : null;

    const decision = route({
      source: req.source,
      jobProfile: req.jobProfile,
      trusted: true,           // the sender passed the allowlist
      textLength: req.prompt.length,
      hasTools: deps.tools.qualifiedNames(profile).length > 0,
      // Null means the classifier had no opinion, so routing falls back to the
      // heuristic it used before auto mode existed.
      ...(verdict ? { complexity: verdict.complexity } : {}),
    });
    const declaredForProfile = deps.tools.qualifiedNames(profile);

    // Chosen above, before the quota check. `auto` still means Claude — the
    // classifier picks a model *tier*, not a provider.
    const engineEnv = deps.engines.get(engineName).env();

    /**
     * The routed decision, then the sub-agent's, then the owner's.
     *
     * A sub-agent's model and effort are properties of its role and outrank the
     * router; the owner outranks both, because they are looking at the question
     * and the router is looking at its length.
     */
    const resolved = resolveRunOptions({
      decision: {
        ...decision,
        ...(agent?.model ? { model: agent.model } : {}),
        ...(agent?.effort ? { effort: agent.effort } : {}),
      },
      available: declaredForProfile,
      engine: engineName,
      choice: req.options ?? {},
    });
    const { model, effort } = resolved;
    req.onRouted?.({ model, effort, reason: decision.reason, profile, engine: engineName });

    // A live session means claude already holds the context block; a fresh one
    // means it has to be built. Re-sending it every turn would spend the budget
    // on something the model can already see.
    const session = deps.sessions.open(req.sessionKey);
    const resumeId = req.resumeSessionId ?? session.claudeSessionId;
    const resuming = resumeId !== null;

    let prompt: string;
    /**
     * What the context block drew on (ledger #112).
     *
     * Empty when resuming: the block was assembled on an earlier turn, and
     * claiming this turn read those documents would be exactly the confident
     * fiction a provenance list exists to prevent.
     */
    let assembledSources: { kind: string; ref: string }[] = [];

    if (resuming) {
      prompt = `${timeLine(new Date(), deps.timezone)}\n${req.prompt}`;
    } else {
      const assembled = assemblePrompt({
        skills: deps.skills,
        ...(resolved.skills ? { chosenSkills: resolved.skills } : {}),
        timezone: deps.timezone,
        runProfile: profile,
        jobProfile: req.jobProfile,
        taskType: req.jobProfile ?? 'chat',
        now: new Date(),
        ...(agent?.brief ? { brief: agent.brief } : {}),
      });
      if (assembled.dropped.length > 0) {
        deps.log.info(
          { dropped: assembled.dropped, budget: assembled.tokensBudget },
          'context budget compacted',
        );
      }
      prompt = assembled.text ? `${assembled.text}\n\n---\n\n${req.prompt}` : req.prompt;
      assembledSources = assembled.sources;
    }

    /**
     * Answer in the language it was asked in (D-145).
     *
     * Nothing ever noticed that a message arrived in Ukrainian, so the answer
     * came back in English — which for anybody who does not think in English is
     * the difference between an assistant and a form.
     *
     * Null for English and for anything it cannot tell, so the overwhelming
     * majority of runs carry exactly the prompt they carried before. A wrong
     * guess would have her answer a Ukrainian speaker in Polish, which is worse
     * than the English she was answering in already.
     */
    const language = replyIn(req.prompt);
    if (language) prompt = `${prompt}${String.fromCharCode(10, 10)}${language}`;

    const grant = deps.grants.mint(profile, req.taskId);
    // What the run may call. Already intersected with the profile, so a chosen
    // list can only ever be a subset of what D-02 already allowed.
    const declared = resolved.tools;

    // The finally that revokes the token is further down; a temp folder that
    // refuses the config must not leave it valid, since nothing else would
    // ever revoke it (round 3 audit).
    let runDir: string;
    let mcpConfigPath: string;
    try {
      runDir = mkdtempSync(join(tmpdir(), 'cleo-turn-'));
      mcpConfigPath = join(runDir, 'mcp.json');
      writeFileSync(mcpConfigPath, JSON.stringify(buildMcpConfig({
        serverEntrypoint: deps.mcpEntrypoint,
        gatewayUrl: `http://127.0.0.1:${deps.gatewayPort()}`,
        token: grant.token,
      })), 'utf8');
    } catch (err) {
      deps.grants.revoke(grant.token);
      throw err;
    }

    const steerable = new SteerableRun(req.taskId);
    // Held beside the run so `stop()` can reach it; both are cleared together.
    const abort = new AbortController();
    this.aborts.set(req.taskId, abort);
    steerable.recordStep(`Thinking (${model}, ${effort})`);
    this.running.set(req.taskId, steerable);

    try {
      const result: RunResult = await runClaude({
        prompt,
        caps: resolved.caps,
        model,
        effort,
        allowedTools: declared,
        // The assertion, moved to the front of the run: an unexpected tool at
        // `system/init` kills the child before it produces a token, rather than
        // after the owner has watched a complete answer arrive (D-31).
        declaredTools: declared,
        signal: abort.signal,
        settingsPath: deps.runnerSettings,
        mcpConfigPath,
        cwd: WORKSPACE_DIR,
        ...(Object.keys(engineEnv).length > 0 ? { env: engineEnv } : {}),
        ...(resumeId ? { resumeSessionId: resumeId } : {}),
        onDelta: (text) => {
          steerable.recordPartial(steerable.partialOutput() + text);
          req.onDelta?.(text);
        },
        onStep: (step) => {
          // Recorded on the steerable run as well, so `/status` and the heartbeat
          // report the same thing the chat pane is showing.
          steerable.recordStep(step.kind === 'tool' ? `Using ${step.name}` : 'Thinking');
          req.onStep?.(step);
        },
        onTranscript: (event) => req.onTranscript?.(event),
      });

      /**
       * Verify the lock engaged before trusting a single byte of the output.
       *
       * Still here, and still throwing, even though the accumulator now kills
       * the run at `system/init`. That check is an optimisation for the owner's
       * experience; this one is the security control, and a control that only
       * runs when another piece of code remembered to call it is not one.
       */
      assertToolsetSafe(result.effectiveTools, declared);
      deps.governor.observe(result.rateLimit ?? {
        status: 'allowed', resetsAt: null, rateLimitType: 'unknown', isUsingOverage: false,
      });
      /**
       * What it spent, so the forecast has something real to work from (D-49).
       *
       * Only for engines that draw on a Claude window — a local run costs none
       * of it, and counting it would make the forecast pessimistic about a
       * window it never touched.
       */
      if (spendsClaudeQuota(engineName)) deps.governor.observeSpend(result.totalTokens);

      // Where a resumed run will pick up after an approval decision (D-32).
      deps.sessions.recordRun(req.sessionKey, result.sessionId, result.totalTokens);
      deps.approvals.attachSession(req.taskId, result.sessionId);

      const awaitingApproval = deps.approvals
        .pending()
        .some((a) => a.taskId === req.taskId);

      /**
       * `runClaude` RESOLVES on a failed run — it rejects only when the binary
       * cannot be spawned at all — so provider health is decided from the result,
       * not from an exception. Checking this in a catch block, which is the
       * obvious place to put it, would mean it never ran.
       */
      if (isProviderFailure(result)) this.markDown(fallback.provider);
      else this.markHealthy(fallback.provider);

      const text = result.text.trim();
      this.remember(req, text, result);

      return {
        ok: true,
        text: text || (awaitingApproval ? '' : '(no answer)'),
        notice: this.compose(fallback.notice, awaitingApproval, result, admission.warning),
        profile,
        turns: result.numTurns,
        tokens: result.totalTokens,
        stoppedBy: result.stoppedBy,
        // What went into the context on this turn (ledger #112). Empty on a
        // resumed session, which is the honest answer rather than a repeat of
        // what an earlier turn read.
        sources: assembledSources,
        // Null on the local engine: `total_cost_usd` is reported there and is
        // fiction, and a number for something that cost nothing is worse than
        // no number at all.
        costUsd: spendsClaudeQuota(engineName) ? result.costUsdEstimate : null,
        awaitingApproval,
        transcript: result.transcript,
      };
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      deps.log.error({ taskId: req.taskId, error: reason }, 'turn failed');

      // Reaching here means the process could not be spawned or the toolset
      // check refused the run. The first is squarely a provider problem; the
      // second is ours, and marking a provider down for it would be wrong.
      if (!(err instanceof ToolsetViolation)) this.markDown(fallback.provider);

      return {
        ok: false,
        // A stopped run still has whatever it produced. Throwing that away is a
        // second failure on top of the first (jobs/steering.ts).
        text: steerable.partialOutput().trim(),
        notice: '',
        profile,
        turns: 0,
        tokens: 0,
        stoppedBy: 'error',
        sources: [],
        costUsd: null,
        awaitingApproval: false,
        transcript: [],
        error: err instanceof ToolsetViolation
          ? `Aborted — that run had ${err.unexpected.length} tool(s) available it should not: ` +
            `${err.unexpected.slice(0, 5).join(', ')}. Output discarded.`
          : reason,
      };
    } finally {
      // A token that outlives its run is a standing key (bridge.ts).
      deps.grants.revoke(grant.token);
      this.running.delete(req.taskId);
      this.aborts.delete(req.taskId);
      rmSync(runDir, { recursive: true, force: true });
    }
  }

  /**
   * Files the turn in the episodic archive.
   *
   * Machine-managed and searchable by the `recall` tool: this is what
   * happened, never a conclusion about the owner — a page she read on Tuesday
   * must not become a standing belief.
   */
  private remember(req: TurnRequest, text: string, result: RunResult): void {
    if (!text) return;
    this.deps.store.addEpisode({
      title: req.prompt.slice(0, 120),
      body: text.slice(0, 4000),
      kind: req.jobProfile ?? 'chat',
      taskId: req.taskId,
    });
    this.deps.bus.emit('task.finished', { taskId: req.taskId });
    void result;
  }

  private compose(
    fallbackNotice: string, awaitingApproval: boolean, result: RunResult,
    quotaWarning?: string | undefined,
  ): string {
    const parts: string[] = [];
    if (fallbackNotice) parts.push(fallbackNotice);
    // Said on the reply it applies to, rather than only on a banner somewhere
    // else. Pressure that is never mentioned is pressure nobody acts on.
    if (quotaWarning) parts.push(quotaWarning);
    if (awaitingApproval) parts.push('I need your approval before I can finish this — the card is above.');
    // A ceiling is not a failure, but silence about one reads as a bad answer.
    if (result.stoppedBy === 'max_turns') parts.push('(I hit my turn ceiling for this task and stopped there.)');
    if (result.stoppedBy === 'max_tokens') parts.push('(I hit my token ceiling for this task and stopped there.)');
    if (result.stoppedBy === 'timeout') parts.push('(That took too long, so I stopped it.)');
    return parts.join('\n');
  }

  private markDown(provider: ProviderState['provider'] | null): void {
    const state = this.providers.find((p) => p.provider === provider);
    if (state) state.unhealthyUntil = Date.now() + UNHEALTHY_FOR_MS;
  }

  private markHealthy(provider: ProviderState['provider'] | null): void {
    const state = this.providers.find((p) => p.provider === provider);
    if (state) delete state.unhealthyUntil;
  }

  /**
   * The engine that will actually answer.
   *
   * An engine that is not ready is never chosen. Honouring a preference for a
   * provider that cannot answer turns a setting into a failed run, and the
   * failure arrives as an API error rather than as "ollama is not running".
   */
  private pickEngine(requested: string): EngineName {
    const wanted: EngineName | null =
      requested === 'local' ? 'local'
        : requested === 'claude-subscription' ? 'claude-subscription'
          : null;

    if (wanted && wanted !== 'claude-subscription') {
      return this.deps.engines.get(wanted).capability().status === 'ready'
        ? wanted
        : 'claude-subscription';
    }
    // `auto`, `subscription`, and anything unrecognised.
    return 'claude-subscription';
  }

  /** Used by the approval flow to resume a run the owner has decided on (D-32). */
  newTaskId(): string {
    return randomUUID();
  }
}
