import Fastify, { type FastifyInstance } from 'fastify';
import fastifyStatic from '@fastify/static';
import { existsSync, readFileSync, writeFileSync, mkdirSync, statSync, rmSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import fastifyCookie from '@fastify/cookie';
import fastifyWebsocket from '@fastify/websocket';
import { WORKSPACE_DIR } from './runner/run.js';
import { ApprovalBook, DEFAULT_APPROVAL_TTL_MS } from './tiers/approvals.js';
import { RevertBook } from './tiers/revert.js';
import { renderResolved, cartoucheParts } from './channels/cartouche.js';
import { randomUUID } from 'node:crypto';
import { RunGrants, UnknownRunToken } from './mcp/bridge.js';
import { registerTools } from './mcp/register.js';
import { registerCalendarTools } from './mcp/calendar-tools.js';
import { EndpointBook, InvalidEndpoint, registerEndpointTools } from './mcp/endpoints.js';
import { Calendar } from './mcp/calendar.js';
import { GoogleCalendar } from './mcp/google-calendar.js';
import { makeMessageHandler, startAdapters } from './channels/pipeline.js';
import { ChannelGate } from './channels/gate.js';
import { CommandRouter } from './channels/commands.js';
import { OwnerNotifier } from './channels/notifier.js';
import { DesktopSink, SlackSink } from './channels/sinks.js';
import { QuotaGovernor } from './quota/governor.js';
import { ToolRegistry, ToolNotAvailable, InvalidToolInput } from './mcp/tools.js';
import { z } from 'zod';
import { hashPassword, verifyPassword, MIN_PASSWORD_LENGTH } from './http/password.js';
import { SessionStore, DEFAULT_SESSION_TTL_MS } from './http/session.js';
import { SECRET_NAMES, type SecretName } from './secrets/secret-store.js';
import { resolve, dirname } from 'node:path';
import { networkInterfaces } from 'node:os';
import { join, relative } from 'node:path';
import type { Logger } from 'pino';

import { Store } from './store/store.js';
import { SecretStore } from './secrets/secret-store.js';
import { defaultProtector } from './secrets/protector.js';
import { CapabilityRegistry } from './capabilities/registry.js';
import { EventBus } from './bus/bus.js';
import { TaskQueue } from './queue/queue.js';
import { TelegramAdapter } from './channels/telegram.js';
import { DiscordAdapter } from './channels/discord.js';
import { SandboxRuntime } from './sandbox/runtime.js';
import {
  EngineRegistry, probeLocalEngine, DEFAULT_OLLAMA_URL, type EngineConfig,
} from './engines/engine.js';
import { OllamaStarter } from './engines/ollama-start.js';
import { LinkBook } from './links/links.js';
import { ToolExecutor } from './tools-creator/execute.js';
import { GeneratedTools } from './tools-creator/registry.js';
import { ToolGenerator } from './tools-creator/generate.js';
import { registerToolCreationTools } from './tools-creator/tool-tools.js';
import { ToolSpec, validateValues, type ToolValue } from './tools-creator/spec.js';
import { RunOptionsChoice, modelChoices, effortChoices, AUTO } from './router/run-options.js';
import { normaliseTags } from './links/tags.js';
import { Watcher, isWatchable } from './jobs/watcher.js';
import { cronFromWords } from './jobs/schedule-words.js';
import { WatchSpec, describeWatch } from './jobs/watch-spec.js';
import { endedAt } from './jobs/followups.js';
import {
  JobBook, InvalidSchedule, TooManyJobs, describeSchedule, DELIVERIES,
} from './jobs/job-book.js';
import {
  setJobEnabled, setJobExpression, clearJobExpression, EssentialJob,
} from './jobs/job-settings.js';
import { registerAutomationTools } from './jobs/automation-tools.js';
import { ActivityBook } from './activity/activity.js';
import { describeStep } from './activity/describe.js';
import { describeStop, describeReceipt } from './activity/receipt.js';
import { render, voiceCapability } from './channels/speak.js';
import { script } from './channels/briefing.js';
import { sayReach } from './channels/reach.js';
import { ChatBook } from './chat/chat.js';
import { WebFetch } from './mcp/fetch-tool.js';
import { LocalModel } from './engines/local.js';
import { SessionModel } from './agent/sessions.js';
import { SkillLibrary, BadSkillName } from './quality/skills.js';
import { TrackerBook } from './jobs/followups.js';
import { resolveSync, type StorageSync } from './sync/storage-sync.js';
import { awayBrief, gatherAway } from './jobs/away.js';
import { OptionBook } from './tiers/options.js';
import { TodoBook, EmptyTodo, PRIORITIES, type Priority } from './jobs/todo.js';
import { planDay, replan, sayReplan } from './jobs/planner.js';
import { parseImport } from './jobs/import-todos.js';
import { HighlightBook, EmptyHighlight } from './library/highlights.js';
import { QuestionBook } from './tiers/questions.js';
import { CheckinBook, BadCheckin, streakOf, reflect } from './jobs/checkin.js';
import { patterns } from './jobs/patterns.js';
import { AUTOMATION_TEMPLATES, automationTemplate } from '@cleo/shared';
import { parseLedger, categorise, changes, sayChanges } from './library/ledger.js';
import { Persona, readPersona, sayPersona } from './agent/personas.js';
import { Guardrails, asRunOptions, sayGuardrails } from './jobs/guardrails.js';
import { sayBranch } from './jobs/branches.js';
import { BriefingBook, BadBriefing, SOURCES } from './jobs/briefings.js';
import { PlanBook } from './tiers/plans.js';
import {
  sayAir, sayDaylight, Weather, worthSaying,
  describeForecast as describeWeather,
} from './capabilities/weather.js';
import { appendToDaily, dailyPath, readDaily, recentDays } from './library/daily.js';
import { broken, buildGraph, hubs, orphans } from './library/notelinks.js';
import { indexPage } from './library/export.js';
import { afterRecall, cloze } from './library/cloze.js';
import { duplicates } from './library/duplicates.js';
import { budget, readMoney, readReceipt } from './library/money.js';
import { dueVsDo, estimateHabit, shutdown, weekAhead } from './jobs/evening.js';
import { readingMinutes } from './library/reading-time.js';
import { ignored, retrospective } from './jobs/attention.js';
import { WatchSteps } from './jobs/watch-spec.js';
import { OllamaVision } from './engines/vision.js';
import { Seeing } from './capabilities/seeing.js';
import { minutesInZone } from './sched/schedule.js';
import { readPreferences, writePreferences, digestExpression } from './store/preferences.js';
import { removeArtifact, resolveArtifact, NotAnArtifact } from './library/library.js';
import { LibraryListing } from './library/listing.js';
import { Agent } from './agent/agent.js';
import { ApprovalFlow } from './agent/approval-flow.js';
import { Scheduler } from './agent/scheduler.js';
import { resolveBindAddresses, findTailscaleIp, type BindPlan } from './http/bind.js';
import { InstanceLock } from './http/lock.js';
import { logonState, serviceInstall, serviceUninstall } from './cli/service.js';
import { launchDetached, shutdownWithin } from './cli/restart.js';
import { WorkflowEngine } from './workflows/engine.js';
import { runScheduledWorkflow } from './workflows/scheduled.js';
import { errorReply } from './http/error-reply.js';
import { registerLinkHubRoutes } from './links/hub-routes.js';
import { registerLinkTools } from './links/link-tools.js';
import { openPath } from './util/open.js';
import { CachedProbe } from './capabilities/cached-probe.js';
import { WorkflowBook, describeTrigger } from './workflows/book.js';
import { GrantBook } from './workflows/grants.js';
import { buildRunners } from './workflows/runners.js';
import { registerWorkflowRoutes } from './workflows/routes.js';
import { workflowDecisionHandler } from './workflows/decisions.js';
import { registerWorkflowTools } from './workflows/workflow-tools.js';
import { registerRunCommand, runningWorkflowLines } from './workflows/run-command.js';
import { WorkflowAuthor, type AuthorModel } from './workflows/author.js';
import { chooseAuthorEngine, localAuthorModel, claudeAuthorModel } from './workflows/author-models.js';
import { cannedAuthorModel } from './workflows/author-canned.js';
import { DraftBook, registerDraftRoutes } from './workflows/drafts.js';
import { OperatorToken } from './http/operator-token.js';
import { OverlayHost, headlessSpawn, type SpawnHost } from './overlays/host.js';
import { registerOverlayRoutes } from './overlays/routes.js';
import { registerOverlayTools } from './overlays/tools.js';
import { HostExec } from './tiers/host-exec.js';

/**
 * The pause between answering a stop or restart and actually going down.
 *
 * Long enough for the response to have left the socket and the browser to have
 * started polling; short enough that nobody wonders whether the button worked.
 */
const HANDOVER_MS = 300;

/**
 * Ends the process, on a deadline.
 *
 * The deadline is the whole point — see `shutdownWithin`. Without it the
 * dashboard's own event stream keeps `app.close()` pending forever, and the
 * button that asked for the restart is what prevents it.
 */
async function goDown(lifecycle: Lifecycle, log: Logger): Promise<void> {
  const how = await shutdownWithin(() => lifecycle.stop());
  log.info({ how }, 'going down');
  process.exit(0);
}
import { createLogger } from './logging/logger.js';
import { execFile, execFileSync } from 'node:child_process';

/**
 * The gateway (Blueprint §1).
 *
 * The constraint that shapes this file is D-36: it must come all the way up with no
 * credentials configured at all. Nothing here may throw because a secret is missing.
 * Every subsystem registers a capability instead, and the UI renders what it finds.
 *
 * The second constraint is newer and was learned the hard way: **a subsystem that
 * nothing here constructs does not exist.** An audit of the running app found half
 * the codebase unreachable — fully built, fully tested, never called. Tests answer
 * "does this module behave"; only this file answers "does anything call it". So the
 * wiring is deliberately explicit and in one place, where a missing join is visible.
 */

/**
 * Isolation config, resolved against THIS MODULE rather than process.cwd().
 *
 * Phase S hit this once already in the CLI: a relative path silently resolves to
 * nothing when the process starts from a different directory, the --settings and
 * --strict-mcp-config flags never take effect, and the run comes up with every
 * native tool and every host MCP server available.
 *
 * It is worth being precise about why this was caught rather than shipped: the
 * fail-closed toolset assertion (runner/toolset.ts) refused the run and discarded
 * its output. The deny list was silently absent; the check that the lock engaged
 * is what noticed.
 */
const CONFIG_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const RUNNER_SETTINGS = resolve(CONFIG_DIR, 'runner-settings.json');
/** The stdio MCP server `claude` spawns. Lives beside the compiled gateway. */
const MCP_SERVER_ENTRYPOINT = resolve(CONFIG_DIR, 'dist', 'mcp', 'server.js');

/**
 * Quiet hours and job times are local to the owner, not to UTC (D-19).
 *
 * The values themselves now live in `store/preferences.ts` and are settable —
 * they were hardcoded here and in the scheduler, which is what
 * `cleopatra-decisions.md` had recorded as open since the roadmap.
 */

/**
 * A thing to do, as the wire carries it (ledger #132).
 *
 * Dates as ISO strings, and `status` kept explicit rather than implied by the
 * list it arrived in — a client that only ever sees "open" cannot render an
 * undo.
 */
function todoPayload(t: import('./jobs/todo.js').Todo): {
  id: string; title: string; notes: string; priority: string;
  dueAt: string | null; doOn: string | null;
  estimateMinutes: number | null; status: string;
  createdAt: string; completedAt: string | null;
} {
  return {
    id: t.id, title: t.title, notes: t.notes, priority: t.priority,
    dueAt: t.dueAt?.toISOString() ?? null,
    // When the owner meant to do it, which is not when it is due (D-124).
    doOn: t.doOn,
    estimateMinutes: t.estimateMinutes, status: t.status,
    createdAt: t.createdAt.toISOString(),
    completedAt: t.completedAt?.toISOString() ?? null,
  };
}

/** A plan, as the wire carries it (ledger #123). */
function planPayload(p: import('./tiers/plans.js').Plan): {
  id: string; goal: string; steps: string[]; status: string; createdAt: string;
} {
  return {
    id: p.id, goal: p.goal, steps: p.steps, status: p.status,
    createdAt: p.createdAt.toISOString(),
  };
}

/** A question a run asked, as the wire carries it (ledger #128). */
function questionPayload(q: import('./tiers/questions.js').Question): {
  id: string; question: string; suggestions: string[]; answer: string | null;
  declined: boolean; createdAt: string; answeredAt: string | null;
} {
  return {
    id: q.id, question: q.question, suggestions: q.suggestions,
    answer: q.answer, declined: q.declined,
    createdAt: q.createdAt.toISOString(),
    answeredAt: q.answeredAt?.toISOString() ?? null,
  };
}

/** A kept passage, as the wire carries it (ledger #116). */
function highlightPayload(h: import('./library/highlights.js').Highlight): {
  id: string; sourceKind: string; sourceRef: string; text: string; note: string;
  box: number; retired: boolean; createdAt: string;
  asked: { shown: string; hidden: string } | null;
} {
  return {
    id: h.id, sourceKind: h.sourceKind, sourceRef: h.sourceRef,
    text: h.text, note: h.note, box: h.box, retired: h.retired,
    createdAt: h.createdAt.toISOString(),
    /**
     * The passage as a question, when there is a fair one to ask (D-112).
     *
     * Null for anything too short or too ordinary to blank usefully, and the
     * screen then shows the passage exactly as it did before. A question with
     * no fair answer is one the owner stops attempting, which costs the review
     * queue itself rather than only this feature.
     */
    asked: cloze(h.text),
  };
}

/**
 * The window the owner will have work placed in (ledger #133).
 *
 * Nine to half five until they say otherwise, and stored as two settings
 * rather than guessed from past behaviour — a planner that infers your working
 * day from a busy week will defend the wrong hours.
 */
function planHours(store: Store): { start: number; end: number } {
  const read = (key: string, fallback: number): number => {
    const raw = store.getSetting(key);
    const n = raw === null ? NaN : Number(raw);
    return Number.isFinite(n) && n >= 0 && n <= 24 * 60 ? n : fallback;
  };
  const start = read('plan.dayStart', 9 * 60);
  const end = read('plan.dayEnd', 17 * 60 + 30);
  // An end before the start is a setting typed wrong, and the honest answer is
  // the default rather than a day with negative length.
  return end > start ? { start, end } : { start: 9 * 60, end: 17 * 60 + 30 };
}

/**
 * Files a note on the page for today (D-72, amended by #115).
 *
 * The Library is the surface whose whole job is holding something the owner
 * wants to find again, and it is silent — which is the entire difference
 * between keeping a thought and being reminded of one. Written the same way a
 * kept conversation is: into the workspace, so from that moment it is an
 * artifact like any other — openable and removable (D-58).
 *
 * D-72 gave each thought its own slug-named file. That accumulated into
 * nothing: forty notes was forty files and none of them was "what I was
 * thinking about on Tuesday". They now land on `daily/YYYY-MM-DD.md` under a
 * time heading, which is the capture-first shape and reads back as a diary.
 * Appended, never rewritten — the file is a document the owner may have open.
 *
 * Returns the workspace-relative path.
 */
function keepNote(text: string): string {
  const now = new Date();
  const day = now.toISOString().slice(0, 10);
  // Local wall-clock, because the heading is read by a person reconstructing
  // their own day, not by anything that needs it comparable across zones.
  const at = now.toTimeString().slice(0, 5);

  appendToDaily(WORKSPACE_DIR, day, text, at);
  return relative(WORKSPACE_DIR, dailyPath(WORKSPACE_DIR, day));
}

/**
 * What the owner pinned to Home.
 *
 * Capped at six. Home is one composition that fits the window with no scroll;
 * an uncapped list would be the one thing on that screen able to push the brain
 * out of it.
 */
const Pins = z.array(z.object({
  /** Where it came from, for the icon and for grouping. */
  kind: z.enum(['watch', 'link', 'job', 'tool', 'artifact', 'chat']),
  label: z.string().min(1).max(120),
  /** A hash route. Validated as one so a pin cannot become an off-site link. */
  href: z.string().min(2).max(200).regex(/^#\//),
})).max(6);

/**
 * Destinations the owner has taken off the rail.
 *
 * Ids only, bounded and shaped — the gateway does not and should not know what
 * screens the dashboard has, so this validates that the value is a short list
 * of short slugs rather than that each one names something real. A stale id
 * hides nothing, which is the correct failure.
 */
const HiddenNav = z.array(z.string().regex(/^[a-z][a-z0-9-]{0,31}$/)).max(64);

/**
 * Which panels Home shows, and in what order (D-91, ledger #248).
 *
 * The rail became the owner's in D-76 and Home did not — which is the wrong way
 * round, because Home is the screen they look at every day and the rail is the
 * one they use to leave it. Same shape as the nav preference for the same
 * reasons: a list of ids, validated on read, and a bad row means the default
 * rather than a blank screen.
 */
const HomeLayout = z.object({
  hidden: z.array(z.string().regex(/^[a-z][a-z0-9-]{0,31}$/)).max(32).default([]),
  order: z.array(z.string().regex(/^[a-z][a-z0-9-]{0,31}$/)).max(32).default([]),
});

function readHomeLayout(store: Store): { hidden: string[]; order: string[] } {
  const raw = store.getSetting('home.layout');
  if (!raw) return { hidden: [], order: [] };
  try {
    const parsed = HomeLayout.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : { hidden: [], order: [] };
  } catch {
    // A settings row edited by hand must not take Home down with it.
    return { hidden: [], order: [] };
  }
}

function readHiddenNav(store: Store): string[] {
  const raw = store.getSetting('nav.hidden');
  if (!raw) return [];
  try {
    const parsed = HiddenNav.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : [];
  } catch {
    // A settings row edited by hand must not take the navigation down with it.
    return [];
  }
}

function readPins(store: Store): z.infer<typeof Pins> {
  const raw = store.getSetting('home.pins');
  if (!raw) return [];
  try {
    const rows: unknown = JSON.parse(raw);
    if (!Array.isArray(rows)) return [];
    /**
     * Pin by pin, not the list as a whole.
     *
     * A pin to a screen that no longer exists — a project, a memory document —
     * must not take every other pin down with it. The stale one is dropped and
     * the rest are kept, which is what the owner would do by hand.
     */
    return rows
      .map((row) => Pins.element.safeParse(row))
      .flatMap((parsed) => (parsed.success ? [parsed.data] : []))
      .slice(0, 6);
  } catch {
    // A settings row edited by hand must not take Home down with it.
    return [];
  }
}

export interface GatewayOptions {
  stateDir: string;
  port?: number;
  /** Suppress log output. Tests only. */
  silent?: boolean;
  /** Skip cron construction. Tests only — a test suite does not want a clock. */
  noSchedule?: boolean;
  /**
   * Tolerate a predecessor still on its way out, for this long.
   *
   * Set by a restart, which spawns the successor *before* the current process
   * exits so a failed spawn still has something alive to report it. Absent, the
   * lock is taken or refused immediately, which is right for every other start.
   */
  waitForLockMs?: number;
  /** Replaces the overlay host's spawn (D-150). Tests only: no window opens. */
  overlaySpawn?: SpawnHost;
  /** Replaces the model the workflow author drafts with (D-151). Tests only. */
  authorModel?: () => AuthorModel | null;
}

/**
 * Stopping and restarting from the UI.
 *
 * Filled in after the Gateway exists, because the routes are registered before
 * it does — the same shape as `actualPortRef`. Nothing else can be handed to
 * `buildApp`: the thing these close over is the instance being constructed.
 */
export interface Lifecycle {
  startedAt: string;
  stop: () => Promise<void>;
  restart: () => { ok: true; pid: number } | { ok: false; reason: string };
}

/** Everything the HTTP surface needs. Assembled in start(), read-only here. */
interface AppDeps {
  /**
   * Tells the owner when a long run has landed and the tab is gone (D-60).
   *
   * The websocket answers whoever is still listening; this is for whoever is
   * not.
   */
  notifier: import('./channels/notifier.js').OwnerNotifier;
  /**
   * Polls watched pages. Held here so one watch can be re-checked on demand
   * from the dashboard, not only swept on the clock (D-55).
   */
  watcher: import('./jobs/watcher.js').Watcher;
  capabilities: CapabilityRegistry;
  secrets: SecretStore;
  store: Store;
  plan: BindPlan;
  log: Logger;
  grants: RunGrants;
  tools: ToolRegistry;
  agent: Agent;
  approvals: ApprovalBook;
  approvalFlow: ApprovalFlow;
  reverts: RevertBook;
  trackers: TrackerBook;
  /** Shortlists a run came back with instead of a decision (D-72). */
  shortlists: OptionBook;
  /** The owner's own list of open work (ledger #132). */
  todos: TodoBook;
  /** Read to find the gaps in a day; written only when the owner applies a plan. */
  calendar: Calendar;
  /** Kept passages and their review queue (ledger #116, #117). */
  highlights: HighlightBook;
  /** Questions a run stopped to ask (ledger #128). */
  questions: QuestionBook;
  /** How the owner is doing, day by day (ledger #147-150). */
  checkins: CheckinBook;
  /** Reading a picture, so the Library can read one again (D-115). */
  seeing: Seeing;
  /** The owner's own briefings, beside the morning (ledger #146). */
  briefings: BriefingBook;
  /** Plans shown before a long run spends the time (ledger #123). */
  plans: PlanBook;
  scheduler: Scheduler;
  skills: SkillLibrary;
  links: LinkBook;
  generatedTools: GeneratedTools;
  toolGenerator: ToolGenerator;
  activities: ActivityBook;
  chats: ChatBook;
  sync: StorageSync;
  /** So the run-options picker offers only engines that could answer (issue 3). */
  engines: EngineRegistry;
  /** So the switcher can show how much window is left before it is spent. */
  governor: QuotaGovernor;
  /** The owner's own automations (D-49). */
  jobBook: JobBook;
  /** HTTP endpoints the owner registered, callable by name (D-49). */
  endpointBook: EndpointBook;
  /** Where tool runs write their output — one of the Library's two roots. */
  stateDir: string;
  /** Workflows (D-149): the book, the engine, and the CLI's way in. */
  workflowBook: WorkflowBook;
  workflowEngine: WorkflowEngine;
  operatorToken: OperatorToken;
  /** Overlays (D-150): the host process, and its token's check. */
  overlayHost: OverlayHost;
  /** Workflows drafted from a prompt (D-151), in the background. */
  workflowDrafts: DraftBook;
  /**
   * ollama, as something the owner can act on rather than only observe.
   *
   * Passed in rather than reconstructed: the starter holds the attempt budget
   * and the last outcome, and a second instance would report a fresh, wrong
   * story about how the first one is getting on.
   */
  ollamaStarter: OllamaStarter;
  /** Live engine configuration — `ollamaReachable` is written by the probe loop. */
  engineConfig: EngineConfig;
}

/**
 * How long a run must take before its ending is worth a notification (D-60).
 *
 * Long enough that the owner has plausibly walked away, short enough to catch
 * the tool-using turns that are the reason they did. A message for every quick
 * answer is one that gets muted, and it would take the useful ones with it.
 */
const LONG_RUN_MS = 90_000;

export class Gateway {
  private constructor(
    readonly store: Store,
    readonly secrets: SecretStore,
    readonly capabilities: CapabilityRegistry,
    readonly bus: EventBus,
    readonly queue: TaskQueue,
    readonly log: Logger,
    private readonly app: FastifyInstance,
    private readonly lock: InstanceLock,
    private readonly plan: BindPlan,
    private readonly addresses: string[],
    private readonly port: number,
    private readonly scheduler: Scheduler,
    private readonly adapters: { stop: () => Promise<void> }[],
    /** Timers owned by this instance, cleared on stop so tests do not hang. */
    private readonly timers: NodeJS.Timeout[] = [],
  ) {}

  static async start(options: GatewayOptions): Promise<Gateway> {
    const lock = new InstanceLock(join(options.stateDir, 'cleopatra.lock'));
    if (options.waitForLockMs) await lock.acquireWithin(options.waitForLockMs);
    else lock.acquire();

    const log = createLogger(options.silent ? { level: 'silent' } : {});
    const store = Store.open(join(options.stateDir, 'cleopatra.sqlite'));
    const secrets = new SecretStore(store, defaultProtector());
    /*
     * The folder every host step runs in (round 3). Only setup made it: without
     * it every shell step failed with "exited with code 1" and nothing said why.
     * A folder that cannot be made is a warning, not a stop (D-36).
     */
    try { mkdirSync(WORKSPACE_DIR, { recursive: true }); } catch (err) { log.warn({ err }, 'the workspace could not be made'); }
    // One PowerShell call for every secret, not one each as they are read (ledger 355).
    secrets.warm();
    const bus = new EventBus();
    const queue = new TaskQueue(store, bus);
    const capabilities = new CapabilityRegistry();
    const prefs = readPreferences(store);
    const timezone = prefs.timezone;

    const telegram = new TelegramAdapter(secrets);
    const discord = new DiscordAdapter(secrets);
    const sandbox = new SandboxRuntime();
    // Whatever a gateway that died mid-run left in Docker (audit B9). In the
    // background: Docker Desktop is often not up yet at logon, and a boot must
    // not wait on it (D-36).
    void sandbox.sweepLeftovers().then((swept) => {
      if (swept.containers + swept.volumes > 0) log.info(swept, 'removed sandbox leftovers from an earlier run');
    }).catch(() => { /* never a reason to stop starting */ });
    const sync = resolveSync(secrets, options.stateDir, store);

    /**
     * The activity ledger, and the two books that hang off it.
     *
     * Created early because almost everything after this point wants to narrate
     * itself into it. The sweep is the first thing it does: a row still saying
     * `running` after a restart is describing a process that no longer exists,
     * and a spinner that never resolves is a worse lie than "this died".
     */
    const activities = new ActivityBook(store);
    const swept = store.failStaleActivities('The gateway restarted before this finished.');
    if (swept > 0) log.info({ swept }, 'cleared activities left running by a restart');

    const chats = new ChatBook(store);
    chats.pruneEmpty();

    // Engines (D-42). Every one of these is optional and reports a state rather
    // than throwing, so a fresh clone with no ollama and no router still starts.
    /**
     * Held by reference so the shim probe can update it.
     *
     * `env()` runs per spawn and is synchronous, so it cannot go and ask whether
     * the no-think shim came up. The probe writes the answer here instead.
     */
    const engineConfig: EngineConfig = {
      // Defaulted to where ollama listens. Nobody sets this secret, and the
      // engine switch offering "unconfigured" on a machine already running
      // `claude-local` is the wrong answer to a question nobody asked.
      ollamaUrl: secrets.get('ollama.baseUrl') ?? DEFAULT_OLLAMA_URL,
      localShimUrl: null,
    };
    const engines = new EngineRegistry(engineConfig);
    // Once now, and again on a timer: ollama and the shim are separate processes
    // the owner starts from a terminal, which can happen long after Cleopatra
    // booted — and stop again just as easily.
    /**
     * ollama, started if nothing answers (D-51).
     *
     * The probe already asks every sixty seconds whether the local engine is
     * there. Doing something about "no" is the whole feature — the answer was
     * previously "tell the owner to go and start it", which is a chore the
     * machine can do itself. It is never stopped: see `ollama-start.ts`.
     */
    const ollamaStarter = new OllamaStarter({ url: engineConfig.ollamaUrl, log });
    const probeAndStart = async (): Promise<void> => {
      await probeLocalEngine(engineConfig);
      const outcome = await ollamaStarter.ensure(engineConfig.ollamaReachable === true);
      // So the capability can tell "she is starting it" from "she tried and
      // could not", which want different things from the owner.
      engineConfig.ollamaStartFailed = outcome === 'given-up' || outcome === 'not-installed';
    };
    void probeAndStart();
    const shimTimer = setInterval(() => void probeAndStart(), 60_000);
    // Never the reason the process stays alive.
    shimTimer.unref();
    const localModel = new LocalModel({ baseUrl: engineConfig.ollamaUrl });
    const links = new LinkBook({ store, model: localModel, web: new WebFetch(sandbox) });

    // Skills live beside the database, as plaintext markdown: they are the tier
    // that goes to git in the clear, so their history is reviewable as diffs (D-06).
    const skills = new SkillLibrary(join(options.stateDir, 'skills'));
    const loaded = skills.load();
    const sessions = new SessionModel(store, { idleExpiryMs: 6 * 60 * 60 * 1000 });
    const trackers = new TrackerBook(store);
    /**
     * Shortlists a run can come back with instead of a decision (D-72).
     *
     * Named `shortlists` because `options` is already the gateway's own start
     * options in this scope, and two things called `options` in one function is
     * how the wrong one gets passed.
     */
    const shortlists = new OptionBook(store);
    /** Passages kept out of things, and the queue that brings them back. */
    const highlights = new HighlightBook(store);
    /** One fact a run needs before it can carry on (ledger #128). */
    const questions = new QuestionBook(store);
    /** How the owner is doing, day by day (ledger #147-150). */
    const checkins = new CheckinBook(store);
    /** The owner's own briefings, beside the morning (ledger #146). */
    const briefings = new BriefingBook(store);
    /** Plans shown before a long run spends the time (ledger #123). */
    const plans = new PlanBook(store);
    /**
     * Where the owner is, for the forecast (ledger #151).
     *
     * Two settings and no key. Absent until they say, and then the morning
     * simply does not mention weather (D-36).
     */
    const readWhere = (): { latitude: number; longitude: number } | null => {
      const lat = Number(store.getSetting('weather.latitude'));
      const lon = Number(store.getSetting('weather.longitude'));
      return Number.isFinite(lat) && Number.isFinite(lon) ? { latitude: lat, longitude: lon } : null;
    };

    /**
     * Today's forecast, refreshed at most hourly.
     *
     * Cached because the digest, a briefing and a condition may all ask within
     * the same minute, and a forecast that changes between them would be three
     * different answers to one question.
     */
    let forecastAt = 0;
    let forecastLine: string | null = null;
    const refreshWeather = async (): Promise<void> => {
      if (Date.now() - forecastAt < 60 * 60_000) return;
      forecastAt = Date.now();

      const weather = new Weather(readWhere());
      /**
       * Three questions of the same free service, together (D-134, D-135).
       *
       * Air, pollen and UV matter more than the temperature to anybody with hay
       * fever, and sunrise/sunset comes back in a request that was already
       * being made. Each part is silent unless there is something to say —
       * a line every day is one nobody reads by March, and then the day it
       * matters is the day it is skipped.
       */
      const [today, air, light] = await Promise.all([
        weather.today(), weather.air(), weather.light(),
      ]);

      const parts = [
        today && worthSaying(today) ? describeWeather(today) : null,
        air ? sayAir(air) : null,
        light ? sayDaylight(light.sunrise, light.sunset, new Date().toISOString()) : null,
      ].filter(Boolean);

      forecastLine = parts.length > 0 ? parts.join(' ') : null;
    };
    /**
     * Reading a picture, when there is a model for it (ledger #119, #122).
     *
     * The same ollama, so the image never leaves the machine — which matters
     * more here than anywhere else, because a photograph is the most personal
     * thing the owner is likely to hand over. Absent, an image stays listed and
     * openable and simply is not read (D-36).
     */
    const visionBase = process.env['CLEO_OLLAMA_URL'] ?? 'http://127.0.0.1:11434';
    const seeing = new Seeing(
      visionBase ? new OllamaVision(visionBase, process.env['CLEO_VISION_MODEL']) : null,
    );
    /** The owner's own list of open work (ledger #132). */
    const todos = new TodoBook(store);
    // The owner's own automations (D-49).
    const jobBook = new JobBook(store, timezone);
    const reverts = new RevertBook();

    const approvals = new ApprovalBook(store, {
      ttlWakingMs: DEFAULT_APPROVAL_TTL_MS,
      quietHours: { start: prefs.quietStart, end: prefs.quietEnd, timezone },
    });

    Gateway.registerCapabilities(capabilities, secrets, telegram, discord, store, sandbox, sync);

    // The optional local engine (D-42).
    capabilities.register('engine.local', 'Local model', () => localModel.capability());
    /**
     * The optional vision model, as a capability row (D-56).
     *
     * It degrades to nothing rather than failing, and it is invisible without
     * a row — "why can she not read my screenshot" has no answer anywhere else.
     */
    capabilities.register('vision', 'Reading pictures', () => seeing.capability());
    /**
     * The two one-way places (ledger #156, #159).
     *
     * Both off until configured, and both visible on Settings — a channel that
     * exists and is not listed is one nobody discovers.
     */
    capabilities.register('sink.desktop', 'Desktop notifications',
      () => new DesktopSink(() => store.getSetting('desktop.enabled') === 'true').capability());
    capabilities.register('sink.slack', 'Slack',
      () => new SlackSink(() => store.getSetting('slack.webhook') || null).capability());

    /**
     * The calendar (D-22), which until now was built and unreachable.
     *
     * The backend is constructed unconditionally and asks the secret store for
     * a credential only when a call is actually made — so this line cannot
     * throw on a fresh clone (D-36), and connecting the calendar later needs no
     * restart. `Calendar.capability()` is what decides whether the tools do
     * anything, and it re-reads the secret on every probe.
     */
    const calendar = new Calendar(secrets, new GoogleCalendar(secrets));
    capabilities.register('calendar', 'Calendar', () => calendar.capability());

    /**
     * Cleo's voice (roadmap 5.9, D-23). Cached like the engines: loading
     * System.Speech costs about a second and the answer does not change while
     * the process is running.
     *
     * **Probed on first read, not at boot.** It is the only capability that
     * answers by starting a process — PowerShell, for `System.Speech` — and
     * doing that during startup put a console process on the owner's machine at
     * the exact moment they were watching Cleo come up. Nothing needs the answer
     * until either the Settings screen asks or somebody presses read-aloud, and
     * both of those are already asynchronous.
     */
    let voice: import('@cleo/shared').CapabilityState | null = null;
    let voiceAsked = false;
    capabilities.register('voice.out', 'Voice', () => {
      if (!voiceAsked) {
        voiceAsked = true;
        void voiceCapability().then((state) => { voice = state; });
      }
      /**
       * Not `degraded` while the answer is still coming.
       *
       * `degraded` means "configured, and running in a reduced mode", which
       * Home reads as a problem — so the first read of a lazily-probed
       * capability put “Voice has stopped working” on the dashboard for the
       * second before the probe answered. `unconfigured` is the honest one of
       * the four available: nothing is wrong, this is simply not established
       * yet, and it is explicitly never an error.
       */
      return voice ?? { status: 'unconfigured', needs: ['windows.speech'] };
    });

    // A hard kill leaves tasks stranded mid-run. Clear them before accepting more.
    const orphans = queue.recoverOrphans();
    if (orphans > 0) log.warn({ orphans }, 'recovered orphaned tasks from a previous run');

    const grants = new RunGrants();
    const toolRegistry = new ToolRegistry();
    const actualPortRef = { value: options.port ?? 8787 };

    /**
     * Quiet hours, read live rather than captured (D-19).
     *
     * The owner changes them in Settings while the process runs, and this
     * machine restarts weekly — a window snapshotted here would be up to a week
     * out of date. `quiet.enabled` defaults to on, because a workspace that
     * buzzes at 3 a.m. is one whose channel gets muted, and muting the channel
     * costs the owner the approval cards too.
     */
    const notifier = new OwnerNotifier([telegram, discord], store, () => {
      const live = readPreferences(store);
      /**
       * Quiet until a moment, over the top of the daily window (D-72).
       *
       * "Not today" and "until Friday" were unaskable: the window is a shape of
       * the day, so going quiet for an afternoon meant moving it and
       * remembering to move it back. An expired instant simply stops applying —
       * nothing has to clear it, which is what keeps a forgotten one harmless.
       */
      const until = live.quietUntil ? Date.parse(live.quietUntil) : NaN;
      if (!Number.isNaN(until) && Date.now() < until) {
        return {
          // A window that covers the whole day, for as long as it lasts.
          start: '00:00', end: '23:59', timezone: live.timezone, enabled: true,
        };
      }

      return {
        start: live.quietStart,
        end: live.quietEnd,
        timezone: live.timezone,
        enabled: store.getSetting('quiet.enabled') !== 'off',
      };
    }, [
      /**
       * Places a message can go that are not conversations (ledger #156, #159).
       *
       * A desktop toast needs no account at all — she is already a service on
       * this machine — and a Slack webhook is a URL the owner pastes. Both are
       * output only and say so; neither is on until it is configured (D-36).
       */
      new DesktopSink(() => store.getSetting('desktop.enabled') === 'true'),
      new SlackSink(() => store.getSetting('slack.webhook') || null),
    ]);

    // Generated tools, re-registered from what was saved so one survives a
    // restart the way a skill does (D-43).
    const generatedTools = new GeneratedTools({
      store,
      registry: toolRegistry,
      executor: new ToolExecutor(sandbox, join(options.stateDir, 'tool-runs')),
    });
    const loadedTools = generatedTools.load();

    // The calendar, as tools rather than as a class nothing calls (D-22).
    registerCalendarTools({ registry: toolRegistry, calendar, reverts });

    // Endpoints the owner registered (D-49). By name, never by URL.
    const endpointBook = new EndpointBook(store);
    registerEndpointTools({
      registry: toolRegistry,
      endpoints: endpointBook,
      approvals,
      store,
      onApprovalRaised: (id) => { void approvalFlow?.deliver(id); },
    });

    /**
     * Forward reference, deliberately.
     *
     * The tools need to raise approvals, the approval flow needs the agent, and
     * the agent needs the tools. Something has to be late-bound; a box assigned
     * once during this function is the smallest version of that, and it fails
     * loudly rather than silently if the order is ever broken.
     */
    let approvalFlow: ApprovalFlow | null = null;

    registerTools(toolRegistry, {
      store,
      workspace: WORKSPACE_DIR,
      approvals,
      reverts,
      trackers,
      todos,
      questions,
      checkins,
      plans,
      /**
       * Turning text into another language (ledger #131).
       *
       * The local model, because a translation is exactly the kind of small,
       * bounded job it is good at and the subscription's quota is not for —
       * and because it keeps the owner's text on the machine. Returns null
       * when ollama is not there, and the tool says so plainly (D-36).
       */
      translateText: async ({ text, to, from }) => {
        if (localModel.capability().status !== 'ready') return null;
        try {
          const said = await localModel.complete({
            system: 'You are a translator. Reply with the translation and nothing else — '
              + 'no preamble, no explanation, no quotation marks around it. Preserve the '
              + "original's line breaks, lists and formatting exactly.",
            user: from
              ? `Translate this from ${from} into ${to}:

${text}`
              : `Translate this into ${to}:

${text}`,
            maxTokens: 4000,
          });
          return said.trim() || null;
        } catch {
          // A translation failing is not a reason for the calling run to die.
          return null;
        }
      },
      options: shortlists,
      sandbox,
      // The one external channel a run may use. Messaging anyone else is tier 3.
      notifyOwner: async (text) => {
        await notifier.notify({ text }, 'notify.owner');
      },
      onApprovalRaised: (id) => {
        // Not awaited: the tool call returns immediately so the run can exit and
        // release its child process (D-32). Delivery follows.
        void approvalFlow?.deliver(id);
      },
    });

    /**
     * Held rather than inlined: the engine switch reads window state from the
     * same governor the runner feeds, so the number on screen is the number the
     * decision was made with.
     */
    const governor = new QuotaGovernor();

    const agent = new Agent({
      store, bus, grants, tools: toolRegistry, governor,
      sessions, skills, approvals, log, timezone,
      gatewayPort: () => actualPortRef.value,
      mcpEntrypoint: MCP_SERVER_ENTRYPOINT,
      runnerSettings: RUNNER_SETTINGS,
      engines,
      localModel,
      // Read live: a tool made a moment ago is the one about to be asked for.
      generatedToolNames: () => generatedTools.list().map((t) => t.name),
    });

    approvalFlow = new ApprovalFlow({ approvals, notifier, agent, store, log, timezone });

    // Buttons are registered before start(), so no press can arrive unhandled.
    for (const adapter of [telegram, discord]) {
      adapter.onDecision((value) => approvalFlow.decide(value));
    }

    /**
     * Polls watched pages through the sandboxed fetcher (D-24, D-49).
     *
     * Held by name rather than built inline, because the create form tries a
     * watch against its page before committing to it (D-62).
     */
    const watcher = new Watcher({
      trackers, web: new WebFetch(sandbox), notifier,
      // Two more things a watch can follow (D-70): an endpoint by name, and a
      // file in her own workspace.
      endpoints: { get: (name) => endpointBook.get(name) ?? null },
      workspace: WORKSPACE_DIR,
    });

    // Assigned once the runners exist (they need the agent, which the scheduler
    // is built before); read at call time by the closures below (D-149).
    let workflowEngine: WorkflowEngine | null = null;
    let workflowBook: WorkflowBook | null = null;

    const scheduler = new Scheduler({
      store, approvals, approvalFlow, trackers, notifier, sync, log, timezone,
      /**
       * Workflow runs age out on the same clock as activities (D-149), and
       * their directories go with their rows.
       */
      pruneWorkflowRuns: (cutoff) => {
        const ids = store.workflows.pruneRuns(cutoff, 20);
        for (const id of ids) rmSync(join(options.stateDir, 'workflow-runs', id), { recursive: true, force: true });
        return ids.length;
      },
      // So the morning can say what the owner said they would do and has not
      // (ledger #132).
      todos,
      // So the morning can invite a look at what was kept (ledger #117).
      highlights,
      // So the evening asks, and Sunday looks back (ledger #147, #149).
      checkins,
      // So a brief can arrive before the thing it is about (D-85).
      calendar,
      // So a scan dropped in the inbox is read, dated and filed (D-86).
      seeing,
      workspace: WORKSPACE_DIR,
      // So more than one briefing can exist (ledger #146).
      briefings,
      // Absent on an ordinary day, and whenever nobody has said where they
      // are (ledger #151).
      weatherLine: () => { void refreshWeather(); return forecastLine; },
      // So a capability that breaks after setup is reported by something (D-57).
      capabilities,
      // So kept addresses are checked rather than assumed (D-60, D-62).
      links,
      endpointHealth: endpointBook,
      // So unattended work is visible while it happens: the brain reads the
      // running-activity count, and without a row it stayed at rest (D-49).
      activities,
      watcher,
      jobBook,
      /**
       * An owner-written automation is an ordinary background turn.
       *
       * `trusted` by construction — the prompt is the owner's own words, typed
       * into their own dashboard, which is exactly the provenance Concerns §11
       * requires before anything is allowed to pick a model tier.
       */
      runCustomJob: async ({ name, prompt }) => {
        /**
         * A schedule that runs a workflow instead of a prompt (D-149, §8).
         *
         * The result text is what the automation delivers; a run that fails
         * throws, which is what the failure policy expects; a run that parks
         * for an approval is a sentence, not a failure (workflows/scheduled.ts).
         */
        const job = jobBook.get(name);
        if (job?.workflow) {
          if (!workflowBook || !workflowEngine) throw new Error('Workflows are not ready yet.');
          return runScheduledWorkflow({ book: workflowBook, engine: workflowEngine }, { workflow: job.workflow, workflowArgs: job.workflowArgs });
        }
        /**
         * What this particular job is allowed (D-81).
         *
         * Narrowing only — `resolveRunOptions` intersects it with the profile,
         * which is where D-02 is enforced. A guardrail naming a tool the
         * profile does not have gets nothing; it cannot widen a run, which is
         * the entire reason it is safe to keep in a column and edit in a form.
         */
        const rails = asRunOptions(jobBook.get(name)?.guardrails ?? null);
        const outcome = await agent.turn({
          prompt,
          source: 'automation',
          // A fresh session each run: a weekly job inheriting last week's
          // conversation would answer about the wrong week.
          sessionKey: `automation:${name}:${Date.now()}`,
          jobProfile: 'digest',
          taskId: randomUUID(),
          background: true,
          ...(Object.keys(rails).length > 0 ? { options: rails } : {}),
        });
        return outcome.ok ? outcome.text : `It did not run: ${outcome.error ?? 'unknown'}`;
      },
      digestExpression: digestExpression(prefs),
      /**
       * An automation's answer, written into the Library (D-49).
       *
       * Under `automations/` in her workspace, dated, so a weekly job builds a
       * readable series rather than overwriting one file. Markdown because that
       * is what the answers already are.
       */
      writeArtifact: (jobName, text) => {
        try {
          const day = new Date().toISOString().slice(0, 10);
          const dir = join(WORKSPACE_DIR, 'automations');
          mkdirSync(dir, { recursive: true });

          const file = join(dir, `${jobName}-${day}.md`);
          writeFileSync(
            file,
            `# ${jobName}

_${new Date().toLocaleString('en-GB')}_

${text}
`,
            'utf8',
          );
          return `automations/${jobName}-${day}.md`;
        } catch (err) {
          // A full disk must not take the notification down with it.
          log.warn({ err, job: jobName }, 'could not write the automation artifact');
          return null;
        }
      },
    });

    /**
     * Automations she can write herself (D-49).
     *
     * Registered after the scheduler, because creating a job has to reach a live
     * scheduler — a job written into the table and not synced runs at the next
     * restart, if anyone remembers there was one.
     */
    /**
     * Making a tool from the chat box (D-43, D-49).
     *
     * Registered after the agent exists, because generating a tool *is* a turn —
     * the generator drives the same agent everything else does.
     */
    const toolGenerator = new ToolGenerator(agent);
    registerToolCreationTools({
      registry: toolRegistry,
      generator: toolGenerator,
      tools: generatedTools,
      reverts,
      notifyOwner: async (text) => { await notifier.notify({ text }, 'tool.created'); },
    });

    registerAutomationTools({
      registry: toolRegistry,
      jobBook,
      reverts,
      onChanged: () => scheduler.syncCustomJobs(),
      notifyOwner: async (text) => { await notifier.notify({ text }, 'automation.created'); },
    });

    /**
     * Workflows (D-149). Constructed here, routed in `workflows/routes.ts`.
     *
     * The approval flow was constructed before this, so the decision handler
     * is attached afterwards rather than passed in — it needs the engine, and
     * the engine needs the runners, and the runners need the agent.
     */
    const flow = approvalFlow;
    const workflowGrants = new GrantBook({
      store: store.workflows, approvals, endpoints: endpointBook, workspace: WORKSPACE_DIR,
      onApprovalRaised: (id) => { void flow.deliver(id); },
      onWithdrawn: (approval) => { void flow.afterWebDecision(approval); },
    });
    // Overlays (D-150): the process that draws them, started when one is open.
    const overlayHost = new OverlayHost({
      baseUrl: () => (actualPortRef.value > 0 ? `http://127.0.0.1:${actualPortRef.value}` : null),
      openCount: () => store.overlays.openOnes().length,
      spawn: options.overlaySpawn ?? (process.env['CLEOPATRA_OVERLAYS_HEADLESS'] === '1' ? headlessSpawn : undefined),
      log,
    });
    workflowBook = new WorkflowBook({
      store: store.workflows, grants: workflowGrants, jobBook, endpoints: endpointBook,
      tools: generatedTools, onScheduleChanged: () => scheduler.syncCustomJobs(),
      paused: () => store.getSetting('paused') === 'true',
      nextRun: (job) => scheduler.nextRunOf(job),
    });
    const workflowRunsDir = join(options.stateDir, 'workflow-runs');
    const book = workflowBook;
    workflowEngine = new WorkflowEngine({
      store: store.workflows, runsDir: workflowRunsDir, activities, log,
      // A `workflow` node runs another workflow as it is saved now (round 2).
      calls: {
        load: (name) => { const s = book.get(name); return s ? { workflow: s.workflow, version: s.version } : null; },
        taintContext: (untrustedInputs) => book.taintContext(untrustedInputs),
      },
      runners: buildRunners({
        hostExec: new HostExec(store), workspace: WORKSPACE_DIR, grants: workflowGrants, approvals, store,
        onApprovalRaised: (id) => { void flow.deliver(id); },
        executor: (resultsDir) => new ToolExecutor(sandbox, resultsDir),
        tools: generatedTools, agent, endpoints: endpointBook, notifier, overlayHost,
      }),
    });
    const interrupted = workflowEngine.failInterrupted();
    if (interrupted > 0) log.info({ interrupted }, 'workflow runs interrupted by the last stop');
    flow.onWorkflowDecision = workflowDecisionHandler({
      grants: workflowGrants, engine: workflowEngine, book: workflowBook, store: store.workflows,
      notify: async (text) => { await notifier.notify({ text }, 'workflow'); },
    });
    const operatorToken = OperatorToken.create(options.stateDir);
    // The workflow author (D-151): a prompt in, a checked draft out, nothing
    // saved and nothing run. Its model has no tools on either engine.
    const workflowAuthor = new WorkflowAuthor({
      model: options.authorModel ?? (() => {
        if (process.env['CLEOPATRA_AUTHOR_CANNED'] === '1') return cannedAuthorModel();
        const engine = chooseAuthorEngine({
          mode: store.getSetting('engine.mode') ?? 'subscription',
          claudeReady: capabilities.get('engine.claude').state.status === 'ready',
          localReady: engines.get('local').capability().status === 'ready',
        });
        if (engine === 'claude') return claudeAuthorModel(agent, () => `workflow-draft:${randomUUID()}`);
        return engine === 'local' ? localAuthorModel(localModel) : null;
      }),
      book: workflowBook, endpoints: endpointBook,
      tools: () => generatedTools.list().map((t) => ({ name: t.name, inputs: t.inputs.map((i) => i.name) })),
      triggerText: describeTrigger,
    });
    const workflowDrafts = new DraftBook({ author: workflowAuthor, activities, store: store.workflows });
    registerWorkflowTools({
      registry: toolRegistry, book: workflowBook, engine: workflowEngine, reverts,
      notifyOwner: async (text) => { await notifier.notify({ text }, 'workflow.created'); },
      author: workflowAuthor,
      // A run the owner asked for from chat: an answer they are waiting for.
      notifyResult: async (text) => { await notifier.notify({ text }, 'reply'); },
    });
    // "Bookmark this" from chat (round 2); host-work only, typed answer only.
    registerLinkTools({ registry: toolRegistry, links });
    // Overlays from chat (D-150); host-work only, typed answers only.
    registerOverlayTools({
      registry: toolRegistry, overlays: store.overlays, host: overlayHost,
      audit: (action, detail) => store.appendAudit({ taskId: null, action, detail }),
    });

    const plan = resolveBindAddresses({
      hasPassword: secrets.has('ui.password'),
      tailscaleEnabled: store.getSetting('remote.tailscale') === 'on',
      tailscaleIp: findTailscaleIp(networkInterfaces() as never),
    });

    const gate = new ChannelGate(store, {
      ownerId: secrets.get('channel.ownerId'),
      perSenderPerMinute: 20,
      globalPerMinute: 60,
    });
    const commands = Gateway.buildCommands({
      store, capabilities, agent, scheduler, approvals, reverts, trackers, log,
    });
    // /run from Telegram or Discord: a workflow with no model in the way (round 3).
    if (workflowBook && workflowEngine) registerRunCommand(commands, { book: workflowBook, engine: workflowEngine });
    telegram.useCommandMenu(() => commands.list());

    const lifecycleRef: { value: Lifecycle | null } = { value: null };

    const app = Gateway.buildApp({
      watcher,
      notifier,
      ollamaStarter, engineConfig,
      capabilities, secrets, store, plan, log, grants, tools: toolRegistry, agent,
      approvals, approvalFlow, reverts, trackers, shortlists, todos, calendar,
      highlights, questions, checkins, briefings, plans,
      seeing,
      scheduler,
      skills, links,
      generatedTools,
      toolGenerator,
      activities, chats, sync, engines, governor, jobBook, endpointBook,
      stateDir: options.stateDir,
      workflowBook, workflowEngine, operatorToken, overlayHost, workflowDrafts,
    }, actualPortRef, lifecycleRef);

    const port = options.port ?? 8787;
    const bound: string[] = [];
    let actualPort = port;
    for (const address of plan.addresses) {
      const listening = await app.listen({ host: address, port: actualPort });
      bound.push(address);
      // port 0 means "pick one"; reuse it for the second interface.
      if (actualPort === 0) actualPort = Number(new URL(listening).port);
    }
    actualPortRef.value = actualPort;
    // Now that the port is known, record it: `cleo stop` uses it to confirm the
    // process is Cleopatra before signalling it.
    lock.annotate({ port: actualPort });

    /**
     * Start listening on the channels that are configured.
     *
     * This is the join that makes Cleopatra answer at all: until it existed the
     * adapters were registered as capabilities and never started, so a valid bot
     * token produced a bot that sat silent.
     */
    const handler = makeMessageHandler({ store, bus, gate, commands, agent, log });
    const listening = await startAdapters([telegram, discord], handler, log);
    if (listening.length > 0) log.info({ channels: listening }, 'channels listening');

    // The clock. Without this the jobs modules are a library nobody calls.
    if (!options.noSchedule) {
      scheduler.start();
      /**
       * Anything missed while she was off (D-52).
       *
       * Detached rather than awaited: a catch-up can mean a watch sweep and a
       * backup, and holding the boot open for them would delay the UI answering
       * for minutes on the one morning the owner is most likely to open it —
       * the morning after a restart.
       */
      void scheduler.catchUp().catch((err: unknown) => {
        log.error({ error: String(err) }, 'catch-up sweep failed');
      });
    }

    store.appendAudit({ taskId: null, action: 'service.start', detail: { bound, port: actualPort } });
    // What was open before a restart or a logon is open again (D-150).
    overlayHost.sync();
    log.info(
      { bound, port: actualPort, plan: plan.reason, skills: loaded, tools: loadedTools },
      'cleopatra listening',
    );

    // Live workflow runs first, so a shell node's child is signalled rather than
    // left running after her, and each run says why it ended (audit A8).
    const workflowRuns = { stop: async (): Promise<void> => { workflowEngine?.stopAll('The gateway was shut down while this ran.'); } };
    const gateway = new Gateway(
      store, secrets, capabilities, bus, queue, log, app, lock, plan, bound, actualPort,
      scheduler, [workflowRuns, { stop: () => overlayHost.stop() }, telegram, discord], [shimTimer],
    );

    /**
     * What the Service block in Settings drives.
     *
     * `restart` spawns the successor and reports whether that worked *before*
     * anything is torn down, so a failed spawn is answered rather than
     * discovered by an owner staring at a dead tab. The exit that follows is the
     * caller's to schedule, once the response is on the wire.
     */
    lifecycleRef.value = {
      startedAt: new Date().toISOString(),
      stop: () => gateway.stop(),
      restart: () => {
        const pid = launchDetached({ stateDir: options.stateDir, port: actualPort });
        return pid === null
          ? { ok: false, reason: 'A replacement process could not be started.' }
          : { ok: true, pid };
      },
    };

    return gateway;
  }

  /**
   * Slash commands (Concerns §16).
   *
   * Dispatched before the model is ever consulted, so they work precisely when
   * things are broken. That is the whole reason `/killswitch` is a command rather
   * than a request.
   */
  private static buildCommands(deps: {
    store: Store;
    capabilities: CapabilityRegistry;
    agent: Agent;
    scheduler: Scheduler;
    approvals: ApprovalBook;
    reverts: RevertBook;
    trackers: TrackerBook;
    log: Logger;
  }): CommandRouter {
    const commands = new CommandRouter();

    commands.register('status', 'What is running', async () => {
      const s = deps.capabilities.summary();
      const active = deps.agent.activeRuns();
      const workflows = runningWorkflowLines(deps.store.workflows.runningRuns(), Date.now());
      const lines = [`${s.ready} ready · ${s.unconfigured} not set up · ${s.failed} failed`];

      if (active.length > 0 || workflows.length > 0) {
        lines.push('', 'Running now:');
        for (const run of active) {
          lines.push(`  • ${run.currentStep ?? 'working'} (${Math.round(run.elapsedMs / 1000)}s)`);
        }
        lines.push(...workflows);
      }
      const pending = deps.approvals.pending().length;
      if (pending > 0) lines.push('', `${pending} approval${pending === 1 ? '' : 's'} waiting on you.`);
      return lines.join('\n');
    });

    commands.register('jobs', 'Scheduled jobs', async () => {
      const jobs = deps.scheduler.list();
      if (jobs.length === 0) return 'Nothing is scheduled.';
      return jobs
        .map((j) => `• ${j.name} — ${j.description}\n  next ${j.nextRun ?? 'never'}`)
        .join('\n');
    });

    commands.register('open', 'Reminders and watches you have set', async () => {
      const open = deps.trackers.open();
      if (open.length === 0) return 'Nothing outstanding.';
      return open
        .map((t) => `• [${t.kind}] ${t.what}${t.dueAt ? ` — due ${t.dueAt.toLocaleString('en-GB')}` : ''}`)
        .join('\n');
    });

    commands.register('undo', 'Undo the last reversible action', async () => {
      const available = deps.reverts.available();
      const last = available.at(-1);
      if (!last) return 'Nothing to undo — I have not done anything reversible recently.';
      try {
        await deps.reverts.revert(last.id);
        return `Undone: ${last.describes}`;
      } catch (err) {
        return `I could not undo that: ${err instanceof Error ? err.message : String(err)}`;
      }
    });

    commands.register('pause', 'Pause background work', async () => {
      deps.store.setSetting('paused', 'true');
      return 'Paused. Nothing scheduled will run until you say resume.';
    });

    commands.register('resume', 'Resume background work', async () => {
      deps.store.setSetting('paused', 'false');
      deps.store.setSetting('digest.paused', 'false');
      deps.store.setSetting('digest.unopened', '0');
      return 'Resumed.';
    });

    commands.register('killswitch', 'Stop everything now', async () => {
      deps.store.appendAudit({ taskId: null, action: 'killswitch', detail: { via: 'chat' } });
      setTimeout(() => process.exit(0), 500);
      return 'Stopping now.';
    });

    return commands;
  }

  private static registerCapabilities(
    registry: CapabilityRegistry,
    secrets: SecretStore,
    telegram: TelegramAdapter,
    discord: DiscordAdapter,
    store: Store,
    sandbox: SandboxRuntime,
    sync: { capability: () => import('@cleo/shared').CapabilityState },
  ): void {
    // Reuse an existing machine login if there is one (D-39) before asking for a
    // token — most owners already ran `claude auth login` for their own use.
    // Asked once at boot, then from memory with a background refresh every five
    // minutes: synchronously it held the gateway on every heartbeat (audit B4).
    const loggedIn = (raw: string): boolean => JSON.parse(raw).loggedIn === true;
    const claudeLogin = new CachedProbe<boolean>({
      sync: () => loggedIn(execFileSync('claude', ['auth', 'status'], { encoding: 'utf8', timeout: 5_000, windowsHide: true })),
      async: () => new Promise((resolve) => {
        execFile('claude', ['auth', 'status'], { encoding: 'utf8', timeout: 5_000, windowsHide: true }, (err, stdout) => {
          try { resolve(!err && loggedIn(stdout)); } catch { resolve(false); }
        });
      }),
      ttlMs: 5 * 60_000,
      // Not installed, not logged in, or too slow: all the same here.
      fallback: false,
    });
    registry.register('engine.claude', 'Claude', () => {
      if (claudeLogin.value()) return { status: 'ready' };

      if (secrets.has('claude.token')) return { status: 'ready' };
      return { status: 'unconfigured', needs: ['claude.token'] };
    });

    registry.register('channel.telegram', telegram.label, () => {
      const state = telegram.capability();
      // A token with no owner id is a bot anyone can talk to. Degraded, not ready.
      if (state.status !== 'unconfigured' && !secrets.has('channel.ownerId')) {
        return { status: 'degraded', reason: 'no owner id set — run `cleo connect telegram`' };
      }
      return state;
    });
    registry.register('channel.discord', discord.label, () => discord.capability());

    /**
     * Hearing a voice note (D-35).
     *
     * The transcriber was implemented, tested and registered nowhere, so a
     * capability that CLAUDE.md promised would "report unconfigured and degrade
     * cleanly" reported nothing at all — there was no row for it on any screen,
     * and no way to find out that it wanted a model on disk.
     */
    registry.register('voice.in', 'Hearing voice notes', () => telegram.transcriptionCapability());

    registry.register('ui.auth', 'Dashboard password', () =>
      secrets.has('ui.password')
        ? { status: 'ready' }
        : { status: 'unconfigured', needs: ['ui.password'] });

    // Local-only is a supported mode, never a broken one (D-40).
    registry.register('storage.sync', 'Backups', () => sync.capability());

    /**
     * The sandbox tier, which is what makes reading the web possible at all.
     *
     * Reported as a capability rather than probed at boot: Docker Desktop is
     * frequently not running when Windows starts, and a gateway that refused to
     * come up for that would violate D-36 over something that fixes itself when
     * the owner opens Docker.
     */
    registry.register('sandbox.docker', 'Sandbox', () => sandbox.lastKnown());

    registry.register('remote.tailscale', 'Remote access', () => {
      if (store.getSetting('remote.tailscale') !== 'on') {
        return { status: 'unconfigured', needs: [] };
      }
      if (!secrets.has('ui.password')) {
        return { status: 'degraded', reason: 'refused until a dashboard password is set' };
      }
      return findTailscaleIp(networkInterfaces() as never)
        ? { status: 'ready' }
        : { status: 'degraded', reason: 'no Tailscale interface found' };
    });
  }

  private static buildApp(
    deps: AppDeps,
    /** Filled in after listen(); the MCP config needs the real port. */
    actualPortRef: { value: number },
    /** Filled in once the instance exists; see `Lifecycle`. */
    lifecycleRef: { value: Lifecycle | null } = { value: null },
  ): FastifyInstance {
    const {
      capabilities, secrets, store, plan, log, grants, tools: toolRegistry, agent,
      approvals, approvalFlow, reverts, trackers, shortlists, todos, calendar,
      highlights, questions, checkins, briefings, plans,
      seeing,
      scheduler,
      links,
      generatedTools,
      toolGenerator,
      activities, chats, sync,
      skills, engines, governor, jobBook, watcher, notifier,
      ollamaStarter, engineConfig,
      workflowBook, workflowEngine, operatorToken, overlayHost, workflowDrafts,
    } = deps;

    // Fastify's own logger is off: our redacted logger (Concerns §10) is the only
    // thing that should be writing, and per-request noise is not worth the volume.
    // forceCloseConnections: closing drops the connections still open, which
    // is the dashboard's live stream; it never ends on its own, and closing used
    // to wait for it until the restart's five-second forced path (audit A8).
    const app = Fastify({ logger: false, forceCloseConnections: true });
    // A route that throws: the owner gets a sentence, the log gets the detail,
    // and SQLite text or a file path never reaches the browser (http/error-reply.ts).
    app.setErrorHandler((err, req, reply) => {
      const out = errorReply(err);
      if (out.log) log.error({ err, method: req.method, url: req.url.split('?')[0] }, 'route failed');
      return reply.code(out.status).send(out.body);
    });
    // Durable, so a service restart does not sign the owner out (D-01, D-34).
    const sessions = new SessionStore({ ttlMs: DEFAULT_SESSION_TTL_MS }, store);

    void app.register(fastifyCookie);
    void app.register(fastifyWebsocket);

    const SESSION_COOKIE = 'cleo_session';
    /** Reachable before login: health, the one-time setup, and the login itself. */
    const OPEN_ROUTES = new Set(['/api/health', '/api/setup/password', '/api/session']);
    /**
     * Routes that authenticate themselves with a run token instead of a cookie.
     *
     * They are exempt from the session hook, NOT from authentication: the caller is
     * a spawned MCP subprocess presenting a Bearer run token, and it must not be
     * able to pick up an ambient browser session. Each one resolves the token and
     * refuses an unknown one with 401.
     */
    const RUN_TOKEN_ROUTES = new Set(['/api/mcp/tools', '/api/mcp/invoke']);

    // "It's local, so it's safe" is exactly the assumption that produced one-click
    // RCE in the popular tools (Concerns §6). A browser tab can reach loopback.
    //
    // The subtle part is the ABSENT header. An earlier version returned early when
    // Origin was missing, which meant anything that simply omitted it skipped the
    // check — so for state-changing methods the header is now REQUIRED, not merely
    // validated when present. Browsers always send it on those; something that
    // does not is not a browser and does not get a free pass.
    const STATE_CHANGING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

    /**
     * The operator token (D-149, spec §6): the CLI's way in, on the workflow
     * routes only, from loopback only. Checked before the origin hook because
     * a terminal sends no Origin, and before the cookie hook because it has no
     * cookie. Never joins RUN_TOKEN_ROUTES — those are a spawned run's, and a
     * run must not be able to write a workflow that runs on the host.
     */
    const operatorRequest = (req: { url: string; headers: Record<string, unknown>; socket: { remoteAddress?: string | undefined } }): boolean =>
      operatorToken.allows(req);

    app.addHook('onRequest', async (req, reply) => {
      // The overlay host sends no Origin either; its routes check its token (D-150).
      if (operatorRequest(req as never) || overlayHost.allows(req as never)) return;
      const host = req.headers.host ?? '';
      const origin = req.headers.origin;
      const mutating = STATE_CHANGING.has(req.method);

      if (!origin) {
        if (!mutating) return;
        // Sec-Fetch-Site: same-origin is an equally good same-site proof, and some
        // same-origin fetches legitimately omit Origin.
        if (req.headers['sec-fetch-site'] === 'same-origin') return;
        return reply.code(403).send({ error: 'origin header required for this request' });
      }

      let originHost: string;
      try { originHost = new URL(origin).host; } catch { return reply.code(403).send({ error: 'bad origin' }); }
      if (originHost !== host) return reply.code(403).send({ error: 'cross-origin request refused' });
    });

    // Auth runs after the origin check, and only once a password exists — before
    // that there is nothing to authenticate against, and the bind is loopback-only
    // anyway (D-41), so the unauthenticated window is reachable only from this
    // machine.
    app.addHook('onRequest', async (req, reply) => {
      if (!req.url.startsWith('/api/')) return;
      const path = req.url.split('?')[0] ?? '';
      if (OPEN_ROUTES.has(path)) return;
      if (RUN_TOKEN_ROUTES.has(path)) return;   // authenticated by run token instead
      if (operatorRequest(req as never)) return; // authenticated by the operator token (D-149)
      if (overlayHost.allows(req as never)) return; // authenticated by the overlay host's token (D-150)

      // The pre-password bypass applies to READS only. It exists so the first-run
      // UI can render what is not configured yet; it must never have let an
      // unauthenticated caller WRITE a credential, which is what an earlier
      // version allowed. Setup and sign-in are the only mutating routes reachable
      // before a password exists, and both are in OPEN_ROUTES above.
      if (!secrets.has('ui.password') && !STATE_CHANGING.has(req.method)) return;

      const token = req.cookies[SESSION_COOKIE];
      if (!token || !sessions.verify(token)) {
        return reply.code(401).send({ error: 'sign in required' });
      }
    });

    /**
     * When the owner was last actually here (D-72).
     *
     * The brief on coming back needs a moment to measure from, and the obvious
     * candidate — the last request — is not evidence that anyone was here. A
     * tab left open all night holds an `EventSource` on `/api/activities/stream`
     * and reconnects on its own; navigating between views refetches; a remount
     * refetches again. All of those are reads that happen with nobody in the
     * chair.
     *
     * A *mutating* request is the signal that means a person did something:
     * sending a message, making a watch, approving a payload. Reads can be the
     * machine; writes are the owner.
     *
     * Written at most once a minute. This runs on every write, and the value is
     * only ever read at minute-or-worse resolution.
     */
    let seenWrittenAt = 0;
    app.addHook('onRequest', async (req) => {
      if (!req.url.startsWith('/api/')) return;
      if (!STATE_CHANGING.has(req.method)) return;

      const at = Date.now();
      if (at - seenWrittenAt < 60_000) return;
      seenWrittenAt = at;
      store.setSetting('seen.at', new Date(at).toISOString());
    });

    app.post('/api/session', async (req, reply) => {
      const stored = secrets.get('ui.password');
      if (!stored) return reply.code(409).send({ error: 'No password is set yet.' });

      const body = req.body as { password?: unknown } | undefined;
      const password = typeof body?.password === 'string' ? body.password : '';

      if (!verifyPassword(password, stored)) {
        // One message for both wrong-password and no-such-account cases.
        return reply.code(401).send({ error: 'Incorrect password.' });
      }

      return reply
        .setCookie(SESSION_COOKIE, sessions.create(), {
          httpOnly: true, sameSite: 'strict', path: '/', secure: false,
        })
        .send({ ok: true });
    });

    app.delete('/api/session', async (req, reply) => {
      const token = req.cookies[SESSION_COOKIE];
      if (token) sessions.revoke(token);
      return reply.clearCookie(SESSION_COOKIE, { path: '/' }).send({ ok: true });
    });

    app.get('/api/health', async () => {
      // The bind set is fixed at listen time, but the *password* can change while
      // running — so reporting the startup reason verbatim goes stale the moment
      // someone completes setup, and tells them something that is no longer true.
      const hasPassword = secrets.has('ui.password');
      const boundWithoutPassword = plan.health === 'amber';
      const restartPending = hasPassword && boundWithoutPassword;

      return {
        ok: true,
        setupRequired: !hasPassword,
        /**
         * So `cleo stop` can prove the process holding the lock is the one
         * serving Cleopatra, rather than a stranger who inherited a reused pid.
         * Not sensitive: a pid is already visible to anyone with a process list,
         * and this route is loopback-only until a password exists (D-41).
         */
        pid: process.pid,
        bind: {
          health: plan.health,
          reason: restartPending
            ? 'Password set. Restart Cleopatra to allow remote access over Tailscale.'
            : plan.reason,
          tailscaleRefused: plan.tailscaleRefused,
          restartPending,
          /**
           * Where she is actually listening (D-57).
           *
           * Computed by `decideBind` since D-27 and never sent, so the one
           * thing the owner needs in order to *use* remote access — the tailnet
           * address to type into a phone — was known to the process and to
           * nobody else. Loopback is always in the list; the second entry is
           * the interesting one.
           */
          addresses: plan.addresses,
        },
      };
    });

    /**
     * The service itself — what is running, and the two buttons that change it.
     *
     * **These are session routes and must stay that way.** They are deliberately
     * absent from `OPEN_ROUTES` and, far more importantly, from
     * `RUN_TOKEN_ROUTES`: a run token belongs to a spawned MCP subprocess, and a
     * sandboxed run that can restart the host process is a sandbox with a hole
     * in it. Stopping Cleopatra is the owner's to do, never the model's — there
     * is no tool for it and no path to one (D-31).
     *
     * Nothing from the request reaches a command line either. `restart` takes no
     * parameters at all; `logon` takes one boolean (D-26).
     */
    app.get('/api/service', async () => ({
      pid: process.pid,
      port: actualPortRef.value,
      startedAt: lifecycleRef.value?.startedAt ?? null,
      uptimeMs: Math.round(process.uptime() * 1000),
      node: process.version,
      logon: logonState(),
    }));

    app.post('/api/service/restart', async (_req, reply) => {
      const lifecycle = lifecycleRef.value;
      if (!lifecycle) return reply.code(503).send({ error: 'Still starting up.' });

      /**
       * Spawn first, answer second, exit third.
       *
       * The order is the whole design. A restart that tore down before checking
       * would leave a failed spawn with nothing alive to report it — the owner
       * would be looking at a dead tab with no idea whether she was coming back.
       */
      const launched = lifecycle.restart();
      if (!launched.ok) return reply.code(500).send({ error: launched.reason });

      store.appendAudit({
        taskId: null, action: 'service.restart', detail: { successor: launched.pid },
      });
      log.info({ successor: launched.pid }, 'restarting at the owner’s request');

      reply.raw.on('finish', () => setTimeout(() => void goDown(lifecycle, log), HANDOVER_MS));
      return reply.send({ ok: true, pid: process.pid, successor: launched.pid });
    });

    app.post('/api/service/stop', async (_req, reply) => {
      const lifecycle = lifecycleRef.value;
      if (!lifecycle) return reply.code(503).send({ error: 'Still starting up.' });

      store.appendAudit({ taskId: null, action: 'service.stop', detail: { from: 'ui' } });
      log.info('stopping at the owner’s request');

      // Answered before it happens, because the tab that asked is served by the
      // process about to exit. A stop with no confirmation looks like a crash.
      reply.raw.on('finish', () => setTimeout(() => void goDown(lifecycle, log), HANDOVER_MS));
      return reply.send({ ok: true, pid: process.pid });
    });

    app.post('/api/service/logon', async (req, reply) => {
      const body = req.body as { enabled?: unknown } | undefined;
      const enabled = body?.enabled === true;
      try {
        const message = enabled ? serviceInstall(deps.stateDir) : serviceUninstall();
        return { ok: true, message, logon: logonState() };
      } catch (err) {
        // Task Scheduler refusing is a thing that happens on locked-down
        // machines, and it is not a reason to hand back a stack trace.
        return reply.code(500).send({
          error: err instanceof Error ? err.message : String(err),
        });
      }
    });

    app.get('/api/capabilities', async () => {
      // Every probe once: the summary counts the same reports (round 3).
      const all = capabilities.all();
      return {
      capabilities: all,
      summary: capabilities.summary(all),
      /**
       * And where anything urgent would actually land (D-102).
       *
       * Beside the capability rows because it is the same question asked of the
       * whole set: every monitoring feature in this product is worth exactly
       * what this line is worth, and until now it was nowhere on any screen.
       */
      reach: {
        ...notifier.where(),
        said: sayReach(notifier.where()),
        // How often something was sent and arrived nowhere. A count, from the
        // ledger, so it survives a restart.
        missed: store.countAuditEnding('.nowhere', 30),
      },
      };
    });

    // The one mandatory setup step (D-41). Only settable while unset — changing it
    // later is an authenticated operation, not an open endpoint.
    app.post('/api/setup/password', async (req, reply) => {
      if (secrets.has('ui.password')) {
        return reply.code(409).send({ error: 'A password is already set.' });
      }
      const body = req.body as { password?: unknown } | undefined;
      const password = typeof body?.password === 'string' ? body.password : '';
      if (password.length < MIN_PASSWORD_LENGTH) {
        return reply.code(400).send({ error: `Password must be at least ${MIN_PASSWORD_LENGTH} characters.` });
      }
      secrets.set('ui.password', hashPassword(password));
      // Log the owner straight in — bouncing them to a sign-in form immediately
      // after choosing a password is friction with no security value.
      return reply
        .setCookie(SESSION_COOKIE, sessions.create(), {
          httpOnly: true, sameSite: 'strict', path: '/', secure: false,
        })
        .send({ ok: true });
    });

    app.post('/api/secrets', async (req, reply) => {
      const body = req.body as { name?: unknown; value?: unknown } | undefined;
      const name = String(body?.name ?? '');
      const value = typeof body?.value === 'string' ? body.value : '';

      if (!(SECRET_NAMES as readonly string[]).includes(name)) {
        return reply.code(400).send({ error: `Unknown credential: ${name}` });
      }
      // Setting the dashboard password goes through the setup route, which hashes.
      if (name === 'ui.password') {
        return reply.code(400).send({ error: 'Use the password form.' });
      }
      if (!value) return reply.code(400).send({ error: 'Value cannot be empty.' });

      secrets.set(name as SecretName, value);
      return { ok: true };
    });

    /**
     * Removing a stored credential (D-55).
     *
     * A credential could be written from the dashboard and removed only by
     * `cleo secret rm` from a terminal, which is the wrong asymmetry: the
     * moment you most want a token gone is the moment you have decided it
     * leaked, and that is not a moment to go looking for a shell.
     *
     * `ui.password` is refused here for the same reason it is refused above —
     * deleting it would silently drop the dashboard back to no-password, which
     * D-41 makes a bind-scope change rather than a preference.
     */
    app.delete('/api/secrets/:name', async (req, reply) => {
      const { name } = req.params as { name: string };
      if (!(SECRET_NAMES as readonly string[]).includes(name)) {
        return reply.code(400).send({ error: `Unknown credential: ${name}` });
      }
      if (name === 'ui.password') {
        return reply.code(400).send({ error: 'The dashboard password cannot be removed here.' });
      }
      secrets.delete(name as SecretName);
      store.appendAudit({ taskId: null, action: 'secret.removed', detail: { name } });
      return { ok: true };
    });

    /**
     * Sign-ins, seen and revoked (D-55).
     *
     * `listSessionTokens` existed and was called by one test. A dashboard that
     * can be signed into from a phone over Tailscale and offers no way to sign
     * that phone out again is missing the half of the feature you need when the
     * phone is the problem.
     *
     * A count, never the tokens. A token in a response body is a token in a log,
     * a screenshot, and a browser history.
     */
    app.get('/api/sessions', async () => ({ active: store.listSessionTokens().length }));

    app.delete('/api/sessions', async () => {
      const active = store.listSessionTokens().length;
      sessions.revokeAll();
      store.appendAudit({ taskId: null, action: 'sessions.revoked', detail: { active } });
      // Including the caller's own. "Everywhere" that spares the browser you are
      // holding cannot help when the browser you are worried about is elsewhere.
      return { ok: true, revoked: active };
    });

    /**
     * What quiet hours are holding (D-55).
     *
     * Notifications are held in a table and released on the next heartbeat past
     * the window. Nothing showed the owner what was waiting, so a long quiet
     * window and a broken channel looked identical from the dashboard — both
     * silent.
     */
    app.get('/api/notifications/held', async () => ({
      held: store.listHeldNotifications().map((h) => ({
        id: h.id, kind: h.kind, text: h.text, reason: h.reason, heldAt: h.heldAt,
      })),
    }));

    /**
     * Chat, streamed (Design §8).
     *
     * A websocket rather than SSE because steering — sending a note into a
     * running task — needs the same connection going the other way, and two
     * transports for one conversation is a synchronisation bug waiting to happen.
     */
    app.register(async (scope) => {
      scope.get('/api/chat', { websocket: true }, (socket, req) => {
        // The pre-password bypass elsewhere is for READS. Chat is not a read: it
        // runs the model and spends quota, so it requires a password to exist AND
        // a session to hold. You may look around before setup; you may not spend.
        if (!secrets.has('ui.password')) {
          socket.close(1008, 'finish setup first');
          return;
        }
        if (!sessions.verify(req.cookies[SESSION_COOKIE] ?? '')) {
          socket.close(1008, 'sign in required');
          return;
        }

        /** The task this socket is currently running, so a note can reach it. */
        let currentTask: string | null = null;

        socket.on('message', (raw: Buffer) => {
          void (async () => {
            const send = (type: string, data: unknown): void => {
              if (socket.readyState === 1) socket.send(JSON.stringify({ type, data }));
            };

            let frame: {
              prompt?: unknown; steer?: unknown; stop?: unknown;
              conversationId?: unknown; options?: unknown;
            } = {};
            try {
              frame = JSON.parse(raw.toString());
            } catch { return; /* malformed frame — ignore rather than crash the socket */ }

            // Steering is a note for the next turn boundary, never an interrupt
            // (jobs/steering.ts). Delivered mid-call it would be ignored anyway.
            if (typeof frame.steer === 'string' && currentTask) {
              send('steered', { accepted: agent.steer(currentTask, frame.steer) });
              return;
            }
            if (frame.stop === true && currentTask) {
              send('stopping', { accepted: agent.stop(currentTask) });
              return;
            }

            const prompt = String(frame.prompt ?? '');
            if (!prompt.trim()) return;

            /**
             * Which conversation this belongs to.
             *
             * The client names one; if it does not, or names one that has been
             * deleted, a new one is opened rather than the message being dropped.
             * Losing what someone just typed is the least forgivable bug a chat
             * can have.
             */
            let conversation = typeof frame.conversationId === 'string'
              ? chats.get(frame.conversationId)
              : null;
            if (!conversation) {
              conversation = chats.open({ surface: 'web' });
              send('conversation', conversation);
            }

            /**
             * A fork's first turn carries what came before (D-72).
             *
             * Read *before* the new message is recorded, or the seed would
             * include the very question it is meant to be context for.
             *
             * Empty for every conversation that is not a fork awaiting its
             * first turn, which is nearly all of them.
             */
            const seed = chats.seedFor(conversation);

            // Written down BEFORE the run. A turn that crashes must still leave
            // the question in the transcript — otherwise the reload shows an
            // answer to nothing, or nothing at all.
            chats.record(conversation.id, { role: 'owner', text: prompt });

            const taskId = randomUUID();
            currentTask = taskId;

            const activity = activities.start({
              kind: 'chat',
              label: prompt.slice(0, 80),
              // So an approval raised mid-run can be shown beside its cause.
              taskId,
              // So a page reloaded mid-turn knows this turn is its own (round 3).
              ref: conversation.id,
            });

            /**
             * What the owner picked for this turn (issue 3).
             *
             * Parsed, never trusted. A malformed choice falls back to auto
             * rather than refusing the message — losing what someone just typed
             * over a bad dropdown value is the least forgivable bug a chat can
             * have. Narrowing is enforced downstream in `resolveRunOptions`.
             */
            const choice = RunOptionsChoice.safeParse(frame.options ?? {});

            // Cleared before the run, not after: a run that dies halfway must
            // not leave the fork ready to replay its whole transcript again on
            // the next message.
            if (seed) chats.seeded(conversation.id);

            const outcome = await agent.turn({
              prompt: seed ? `${seed}${prompt}` : prompt,
              source: 'webchat',
              ...(choice.success ? { options: choice.data } : {}),
              // One session per conversation. The old code used a single global
              // key, so a second conversation silently resumed the first.
              sessionKey: conversation.sessionKey,
              jobProfile: null,
              taskId,
              onDelta: (text) => send('delta', text),
              onRouted: (d) => {
                send('routed', d);
                /**
                 * Written down, not only narrated (D-49).
                 *
                 * The router picks a model and an engine on rules nobody can
                 * see. Its own sentence — "judged complex", "short message",
                 * "untrusted source" — is the entire explanation and was
                 * discarded a millisecond after it was produced.
                 */
                activities.routed(activity.id, {
                  engine: d.engine, model: d.model, effort: d.effort, why: d.reason,
                  // The D-02 boundary, recorded so a run that could not do the
                  // thing can say which profile it was given (D-60).
                  profile: d.profile,
                });
                // Which engine as well as which model: "Thinking with qwen3:14b"
                // and "Thinking with claude-opus-5" are different enough facts
                // that conflating them hides the one the owner just chose.
                const where = d.engine === 'claude-subscription' ? '' : ` (${d.engine})`;
                activities.step(activity.id, `Thinking with ${d.model}${where}`);
                send('step', { text: `Thinking with ${d.model}${where}` });
              },
              onStep: (step) => {
                // "Reading a page" beats a blank pane for forty seconds, which
                // is what a tool-using turn looked like before (issue 7).
                const text = describeStep(step);
                activities.step(activity.id, text);
                send('step', { text });
              },
              // The work itself, block by block, as Claude Code would show it:
              // thinking, the tool call with its arguments, what came back
              // (issue 5). Already scrubbed by the runner.
              onTranscript: (event) => send('transcript', event),
            });
            currentTask = null;

            /**

             * Say so when a long one lands and nobody is watching (D-60).

             *

             * The websocket carries the answer to a tab that may have been closed

             * ten minutes ago. A tool-using turn can run for minutes, and the owner

             * who walked away had no way to learn it had finished — blueprint §10

             * names push-on-completion as the lesson from agent mode.

             *

             * Only when it actually took a while: a notification for every four

             * second answer is one the owner mutes, taking the useful ones with it.

             * Never awaited — a channel that is down must not fail the run.

             */

            const ranFor = Date.now() - Date.parse(activity.createdAt);

            if (ranFor >= LONG_RUN_MS) {

              void notifier.notify({

                text: outcome.ok

                  ? `Finished: ${prompt.slice(0, 80)}`

                  : `Stopped: ${prompt.slice(0, 80)}`,

              }, 'run.finished').catch(() => { /* the run still happened */ });

            }


            if (!outcome.ok) {
              /**
               * Which kind of failure, not merely that there was one (D-49).
               *
               * "Failed" conflated being denied, running out of turns, and not
               * reaching a provider at all — three things wanting three
               * different responses from whoever is reading.
               */
              const error = describeStop(outcome.stoppedBy, outcome.error);
              const previous = activities.get(activity.id)?.receipt;
              activities.fail(activity.id, error, {
                engine: previous?.engine ?? 'unknown',
                model: previous?.model ?? 'unknown',
                effort: previous?.effort ?? 'unknown',
                why: previous?.why ?? '',
                turns: outcome.turns,
                tokens: outcome.tokens,
                costUsd: outcome.costUsd,
                stoppedBy: outcome.stoppedBy,
              });
              chats.record(conversation.id, {
                role: 'cleopatra', text: error, meta: { error: true },
              });
              send('error', error);
              return;
            }

            const meta = {
              turns: outcome.turns,
              tokens: outcome.tokens,
              stoppedBy: outcome.stoppedBy,
              profile: outcome.profile,
              notice: outcome.notice,
              awaitingApproval: outcome.awaitingApproval,
              // Kept with the message, so a reload shows the work and not only
              // the answer. The live stream above and this are the same events.
              transcript: outcome.transcript,
            };
            chats.record(conversation.id, { role: 'cleopatra', text: outcome.text, meta });
            /**
             * The receipt, kept with the card (D-08, D-49).
             *
             * `total_cost_usd` was recorded by the runner and shown to nobody,
             * which serves no one: D-08 forbids gating on it, not displaying it.
             * The routing half was written at `onRouted`; this completes it.
             */
            const routed = activities.get(activity.id)?.receipt;
            const receipt = {
              engine: routed?.engine ?? 'unknown',
              model: routed?.model ?? 'unknown',
              effort: routed?.effort ?? 'unknown',
              why: routed?.why ?? '',
              turns: outcome.turns,
              tokens: outcome.tokens,
              costUsd: outcome.costUsd,
              stoppedBy: outcome.stoppedBy,
              // What of the owner's fed this answer (ledger #112). Empty is a
              // real answer: the model used nothing of theirs.
              sources: outcome.sources,
            };
            activities.finish(activity.id, {
              detail: describeReceipt(receipt),
              ref: conversation.id,
              receipt,
            });

            send('done', {
              // The assembled text as well as the deltas. A run that used tools
              // can finish without emitting a text delta for its last turn, and
              // a UI built only on deltas then shows an empty answer — which
              // looks like a failure and is not one.
              text: outcome.text,
              conversationId: conversation.id,
              ...meta,
            });
          })();
        });
      });
    });

    // ---- read surfaces for the Control UI --------------------------------

    app.post('/api/tasks/:id/stop', async (req, reply) => {
      const { id } = req.params as { id: string };
      // A card's Stop carries the task id of what it narrates; a draft and a
      // workflow run are stopped by their own books (review, 2026-09-26).
      if (id.startsWith('workflow-draft:')) {
        if (!workflowDrafts.stop(id.slice('workflow-draft:'.length))) return reply.code(409).send({ error: 'That draft is not being made.' });
        return { ok: true };
      }
      if (id.startsWith('workflow-run:') && workflowEngine.stop(id.slice('workflow-run:'.length))) return { ok: true };
      if (!agent.stop(id)) return reply.code(409).send({ error: 'That task is not running.' });
      return { ok: true };
    });

    app.get('/api/audit', async (req) => {
      const q = req.query as { limit?: string };
      return { entries: store.readAudit(Math.min(Number(q.limit ?? 200), 1000)) };
    });

    // Workflows (D-149): the first routes to live outside this file.
    registerWorkflowRoutes(app, {
      book: workflowBook, engine: workflowEngine, store: store.workflows, approvalFlow,
      runsDir: join(deps.stateDir, 'workflow-runs'), workspace: WORKSPACE_DIR,
    });
    // Drafts from a prompt (D-151): session routes only, and they save nothing.
    registerDraftRoutes(app, { drafts: workflowDrafts, book: workflowBook });
    // The navigation hub: open all, count opens, correct a category, import (round 2).
    registerLinkHubRoutes(app, { store });
    // Overlays (D-150): the owner's routes, and the host process's own.
    registerOverlayRoutes(app, { store, host: overlayHost });

    app.get('/api/jobs', async () => ({
      jobs: scheduler.list(),
      paused: store.getSetting('paused') === 'true',
      /**
       * The digest can stop itself, and nothing said so (D-55).
       *
       * After five unopened mornings `shouldAutoPause` sets `digest.paused` and
       * the job returns early forever after. `enabled` is a different setting,
       * so the Jobs screen went on showing the digest as scheduled with a next
       * run while it had quietly given up — the owner was told once, by a
       * notification, and never again.
       */
      digestPaused: store.getSetting('digest.paused') === 'true',
      digestUnopened: Number(store.getSetting('digest.unopened') ?? '0'),
      /**
       * Everything still live, held ones included (D-64).
       *
       * This sent `open()`, which excludes a paused tracker — so pausing one
       * removed it from the screen along with the only control that could
       * bring it back.
       */
      trackers: trackers.outstanding().map((t) => ({
        id: t.id, kind: t.kind, what: t.what, dueAt: t.dueAt?.toISOString() ?? null,
        paused: t.paused,
      })),
      /**
       * What was decided, and which way (D-64).
       *
       * `satisfied` and `cancelled` were split in D-60 because telling them
       * apart is the point of a follow-up — and then stored where nothing
       * could read them.
       */
      settledTrackers: trackers.settled().map((t) => ({
        id: t.id, kind: t.kind, what: t.what,
        outcome: t.outcome ?? (t.firedAt ? 'fired' : null),
        // The same reader the sort uses, so the order and the date agree (D-65).
        at: endedAt(t).toISOString(),
      })),
      // The owner's own, with the schedule in words — a cron expression you
      // cannot read is one you cannot check (D-49).
      automations: jobBook.list().map((j) => ({
        ...j,
        /**
         * A one-off is described as one (D-62).
         *
         * `expression` holds a placeholder for these — the column is NOT NULL
         * and the scheduler consults `runAt` — so running it through
         * `describeSchedule` produced a confident, specific, wrong sentence:
         * "Next at 00:00 on Wednesday" for a job that runs once at the time
         * the owner actually chose.
         */
        describes: j.runAt
          ? `once, at ${new Date(j.runAt).toLocaleString('en-GB', {
            weekday: 'short', day: 'numeric', month: 'short',
            hour: '2-digit', minute: '2-digit',
          })}`
          : describeSchedule(j.expression),
        /**
         * Whether a one-off has already happened (D-62).
         *
         * A finished one-off was disabled, so the row offered **Resume** — and
         * resuming it did nothing at all, because `oneOffState` returns
         * `finished` and the scheduler skips it. A control that is present and
         * silently does nothing is the bug this row is meant to prevent.
         */
        ranAlready: Boolean(j.runAt && j.lastRunAt),
      })),
    }));

    /**
     * Writing an automation (D-49).
     *
     * The five that shipped were hardcoded, so the automate pillar was a page
     * you read rather than a thing you use. Every refusal below is about the one
     * property that makes a recurring job different from everything else here:
     * it spends quota while nobody is watching.
     */
    /**
     * The templates, and installing one (D-80).
     *
     * A template lands as an ordinary automation — same table, same editor,
     * same delete button. Nothing is hidden behind it, which is the point: a
     * one-click agent whose contents you cannot read is the shape of thing this
     * product's approval model exists to refuse.
     */
    app.get('/api/automations/templates', async () => ({
      templates: AUTOMATION_TEMPLATES,
      // Which are already installed, so the list can say so rather than
      // letting the owner create a second copy and wonder why it ran twice.
      installed: jobBook.list().map((j) => j.name),
    }));

    /**
     * Setting what a job may do (D-81).
     *
     * Validated here, not only on read. A bad value stored is a job that looks
     * normal until somebody checks, and the point of a ceiling is that it is
     * actually in force.
     */
    app.put('/api/automations/:name/guardrails', async (req, reply) => {
      const { name } = req.params as { name: string };
      const body = req.body as unknown;

      // An explicit null clears it. `{}` would too, via writeGuardrails.
      if (body === null) {
        if (!jobBook.setGuardrails(name, null)) {
          return reply.code(404).send({ error: 'No such automation.' });
        }
        return { guardrails: null };
      }

      const parsed = Guardrails.safeParse(body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({ error: 'That is not a limit I can apply.' });
      }
      if (!jobBook.setGuardrails(name, parsed.data)) {
        return reply.code(404).send({ error: 'No such automation.' });
      }
      return { guardrails: parsed.data, says: sayGuardrails(parsed.data) };
    });

    /**
     * Run it now, without letting it do anything (D-81, ledger #226).
     *
     * The alternative to this has been "schedule it and find out", on a thing
     * that spends quota unattended and may message somebody. A dry run answers
     * the question that actually matters before then — *does the prompt make
     * sense, and does it find what it needs?*
     *
     * ## How the side effects are stopped
     *
     * By narrowing the toolset to tier 1, which is the tier definition: tier 1
     * is what runs automatically because it changes nothing outside. Tiers 2
     * and 3 are the ones with a Revert and a cartouche behind them, and both
     * are simply absent from the run. That is a stronger guarantee than a flag
     * threaded through every tool would be, because it is enforced at the same
     * intersection D-02 is.
     *
     * Delivery is skipped for the same reason: the answer comes back on this
     * response and goes nowhere else.
     */
    /**
     * What a job used to say, and putting it back (D-82).
     *
     * `automation_runs` keeps what a job *produced*; this keeps what it *was*.
     * An automation edited three weeks ago and behaving oddly now had no
     * history to consult anywhere in the product.
     */
    app.get('/api/automations/:name/versions', async (req, reply) => {
      const { name } = req.params as { name: string };
      if (!jobBook.get(name)) return reply.code(404).send({ error: 'No such automation.' });
      return { versions: jobBook.versions(name) };
    });

    app.post('/api/automations/:name/restore/:versionId', async (req, reply) => {
      const { name, versionId } = req.params as { name: string; versionId: string };
      if (!jobBook.get(name)) return reply.code(404).send({ error: 'No such automation.' });
      if (!jobBook.restore(name, versionId)) {
        return reply.code(404).send({ error: 'No such version.' });
      }
      return { restored: true, job: jobBook.get(name) };
    });

    /**
     * Editing the schedule or the prompt (D-82).
     *
     * The one path that was missing: both could only be changed by deleting
     * the automation and writing it again, which threw away its run history
     * with it.
     */
    /**
     * What runs next, and on what condition (D-92).
     *
     * A cycle is refused here rather than at run time: a loop discovered at 4am
     * has already cost something.
     */
    app.put('/api/automations/:name/branches', async (req, reply) => {
      const { name } = req.params as { name: string };
      const body = (req.body ?? {}) as Record<string, unknown>;
      try {
        if (!jobBook.setBranches(name, body['branches'])) {
          return reply.code(404).send({ error: 'No such automation.' });
        }
        const job = jobBook.get(name)!;
        return { branches: job.branches, says: job.branches.map(sayBranch) };
      } catch (err) {
        return reply.code(400).send({
          error: err instanceof Error ? err.message : String(err),
        });
      }
    });

    app.patch('/api/automations/:name/text', async (req, reply) => {
      const { name } = req.params as { name: string };
      const body = (req.body ?? {}) as Record<string, unknown>;
      try {
        if (!jobBook.revise(name, {
          ...(typeof body['expression'] === 'string' ? { expression: body['expression'] } : {}),
          ...(typeof body['prompt'] === 'string' ? { prompt: body['prompt'] } : {}),
          ...(typeof body['note'] === 'string' ? { note: body['note'] } : {}),
        })) {
          return reply.code(404).send({ error: 'No such automation.' });
        }
        return { job: jobBook.get(name) };
      } catch (err) {
        return reply.code(400).send({
          error: err instanceof Error ? err.message : String(err),
        });
      }
    });

    app.post('/api/automations/:name/dry-run', async (req, reply) => {
      const { name } = req.params as { name: string };
      const job = jobBook.get(name);
      if (!job) return reply.code(404).send({ error: 'No such automation.' });

      const readOnly = toolRegistry.reachableNames('host-work')
        .filter((tool) => toolRegistry.tierOf(tool) === 1);

      const outcome = await agent.turn({
        prompt: job.prompt,
        source: 'automation:dry-run',
        sessionKey: `dry-run:${name}:${Date.now()}`,
        jobProfile: 'digest',
        taskId: randomUUID(),
        background: true,
        options: {
          tools: readOnly,
          // The job's own ceiling still applies: a dry run that thinks harder
          // than the real one would be testing a different job.
          ...asRunOptions(job.guardrails),
        },
      });

      return {
        ok: outcome.ok,
        text: outcome.ok ? outcome.text : (outcome.error ?? 'It did not run.'),
        turns: outcome.turns,
        tokens: outcome.tokens,
        costUsd: outcome.costUsd,
        // Said plainly, because the whole point is that this run was not the
        // real one and the difference has to be legible.
        note: 'A dry run: read-only tools, and nothing was delivered anywhere.',
      };
    });

    app.post('/api/automations/templates/:id', async (req, reply) => {
      const { id } = req.params as { id: string };
      const template = automationTemplate(id);
      if (!template) return reply.code(404).send({ error: 'No such template.' });

      const body = (req.body ?? {}) as Record<string, unknown>;
      /**
       * The job's name is the template's id, not its label.
       *
       * `JobBook.create` requires lowercase letters, digits and hyphens,
       * because the name appears in the schedule and in the ledger — so
       * "The week ahead" is a display string and `week-ahead` is the row. The
       * template carries both rather than making the form derive one from the
       * other, which is where a slugifier and a validator start disagreeing.
       */
      const name = String(body['name'] ?? template.id).trim().toLowerCase() || template.id;
      const expression = String(body['expression'] ?? template.expression).trim()
        || template.expression;

      if (jobBook.list().some((j) => j.name === name)) {
        return reply.code(409).send({ error: `An automation called "${name}" already exists.` });
      }

      try {
        const job = jobBook.create({ name, expression, prompt: template.prompt });
        return { job, from: template.id };
      } catch (err) {
        return reply.code(400).send({
          error: err instanceof Error ? err.message : String(err),
        });
      }
    });

    app.post('/api/automations', async (req, reply) => {
      const body = req.body as {
        name?: unknown; prompt?: unknown; expression?: unknown; deliver?: unknown;
        runAt?: unknown; channel?: unknown;
      } | undefined;
      try {
        const job = jobBook.create({
          name: String(body?.name ?? ''),
          prompt: String(body?.prompt ?? ''),
          /**
           * A one-off still carries an expression (D-60).
           *
           * The column is NOT NULL and the scheduler consults `runAt` instead,
           * so this is a placeholder rather than a schedule anyone runs. Daily
           * at midnight is the least surprising thing for it to read as if a
           * future reader ever sees the row.
           */
          /**
           * Plain words, or cron, or neither (D-60).
           *
           * `cronFromWords` passes an expression straight through and refuses
           * what it does not recognise, so an unreadable phrase reaches
           * `validate` and is rejected there with the message it already has —
           * rather than being guessed at into a job that runs at the wrong
           * time and is found out weeks later.
           */
          expression: cronFromWords(String(body?.expression ?? ''))
            ?? (String(body?.expression ?? '') || '0 0 * * *'),
          ...(typeof body?.runAt === 'string' && body.runAt ? { runAt: body.runAt } : {}),
          // One channel, or absent for all of them (D-62).
          ...(body?.channel === 'telegram' || body?.channel === 'discord'
            ? { channel: body.channel } : {}),
          // Where the answer goes: a chat message, a file in the Library, or
          // both (D-49). Anything unrecognised falls back to the old behaviour.
          ...(typeof body?.deliver === 'string'
            ? { deliver: body.deliver as import('./jobs/job-book.js').Delivery }
            : {}),
        });
        // Live immediately: a scheduler you have to restart to add to is a
        // config file with extra steps.
        scheduler.syncCustomJobs();
        store.appendAudit({ taskId: null, action: 'automation.add', detail: { name: job.name } });
        return { job: { ...job, describes: describeSchedule(job.expression) } };
      } catch (err) {
        const known = err instanceof InvalidSchedule || err instanceof TooManyJobs;
        return reply.code(400).send({
          error: known || err instanceof Error ? (err as Error).message : String(err),
        });
      }
    });

    /**
     * What an automation has said, run by run (D-64).
     *
     * `lastResult` is one slot overwritten every time, so a weekly summary
     * could be compared with nothing at all.
     */
    app.get('/api/automations/:name/runs', async (req, reply) => {
      const { name } = req.params as { name: string };
      if (!jobBook.get(name)) return reply.code(404).send({ error: 'No such automation.' });
      return { runs: store.listAutomationRuns(name) };
    });

    app.patch('/api/automations/:name', async (req, reply) => {
      const { name } = req.params as { name: string };
      const body = req.body as {
        enabled?: unknown; deliver?: unknown; runAt?: unknown;
        /** What to do when it fails, and what to run after it (#152, #153). */
        onFailure?: unknown; thenRun?: unknown;
      } | undefined;

      if (typeof body?.enabled !== 'boolean' && typeof body?.deliver !== 'string'
        && typeof body?.runAt !== 'string' && typeof body?.onFailure !== 'string'
        && body?.thenRun === undefined) {
        return reply.code(400).send({ error: 'Nothing to change.' });
      }

      /**
       * What happens around a run (ledger #152, #153).
       *
       * Validated by the book, which refuses a fallback naming an automation
       * that does not exist — discovering that at three in the morning, inside
       * a job that was already failing, is the worst possible moment.
       */
      if (typeof body?.onFailure === 'string' || body?.thenRun !== undefined) {
        try {
          const changed = jobBook.update(name, {
            ...(typeof body.onFailure === 'string' ? { onFailure: body.onFailure } : {}),
            ...(body.thenRun !== undefined
              ? { thenRun: typeof body.thenRun === 'string' && body.thenRun ? body.thenRun : null }
              : {}),
          });
          if (!changed) return reply.code(404).send({ error: 'No such automation.' });
        } catch (err) {
          return reply.code(400).send({
            error: err instanceof Error ? err.message : 'That is not something I can do.',
          });
        }
      }

      /**
       * Move a one-off, rather than delete and rewrite it (D-64).
       *
       * Changing a clock should not cost the name and the prompt.
       */
      if (typeof body?.runAt === 'string') {
        try {
          if (!jobBook.reschedule(name, body.runAt)) {
            return reply.code(409).send({
              error: 'That is not a one-off that is still waiting.',
            });
          }
          scheduler.syncCustomJobs();
        } catch (err) {
          return reply.code(400).send({
            error: err instanceof Error ? err.message : 'That is not a time I can read.',
          });
        }
      }

      if (typeof body?.enabled === 'boolean') {
        if (!jobBook.setEnabled(name, body.enabled)) {
          return reply.code(404).send({ error: 'No such automation.' });
        }
      }

      // Where the answer goes (D-49): a chat message, a file, or both.
      if (typeof body?.deliver === 'string') {
        const deliver = body.deliver as import('./jobs/job-book.js').Delivery;
        if (!DELIVERIES.includes(deliver)) {
          return reply.code(400).send({ error: `"${body.deliver}" is not somewhere I can deliver.` });
        }
        if (!jobBook.setDelivery(name, deliver)) {
          return reply.code(404).send({ error: 'No such automation.' });
        }
      }

      scheduler.syncCustomJobs();
      return { ok: true };
    });

    app.delete('/api/automations/:name', async (req, reply) => {
      const { name } = req.params as { name: string };
      if (!jobBook.remove(name)) return reply.code(404).send({ error: 'No such automation.' });
      scheduler.syncCustomJobs();
      store.appendAudit({ taskId: null, action: 'automation.remove', detail: { name } });
      return { ok: true };
    });

    /**
     * The actions the Jobs page had none of (issue 5).
     *
     * Pausing background work existed as a chat command and nowhere else, which
     * meant the one screen listing what runs unattended offered no way to stop
     * it. A page that only reports is a page people stop opening.
     */
    /**
     * Start the mornings again after she stopped them (D-55).
     *
     * Clearing `digest.paused` was previously a side effect of resuming *all*
     * background work, so the only way to get the digest back was to toggle the
     * global pause — which does a great deal more than asked, and which nothing
     * told the owner to do.
     */
    /**
     * What the morning would say, without saying it (D-60).
     *
     * Run now on the digest delivers to the owner's channels, so checking a
     * change meant messaging yourself. This composes and returns; it stores
     * nothing and sends nothing.
     */
    app.get('/api/jobs/digest/preview', async () => scheduler.previewDigest());

    /**
     * What belongs in the morning (D-60).
     *
     * The digest was all-or-nothing: an owner who wanted the follow-ups and
     * never read the activity counts could only stop the whole thing. On
     * unless explicitly turned off, so nothing moves for anyone who has not
     * asked.
     */
    app.patch('/api/jobs/digest/sources', async (req, reply) => {
      const body = req.body as Record<string, unknown> | undefined;
      const known = ['followUps', 'activity'];
      const changed: string[] = [];

      for (const name of known) {
        const value = body?.[name];
        if (typeof value !== 'boolean') continue;
        store.setSetting(`digest.source.${name}`, value ? 'on' : 'off');
        changed.push(name);
      }
      if (changed.length === 0) return reply.code(400).send({ error: 'Nothing to change.' });
      return { ok: true, changed };
    });

    app.get('/api/jobs/digest/sources', async () => ({
      sources: {
        followUps: store.getSetting('digest.source.followUps') !== 'off',
        activity: store.getSetting('digest.source.activity') !== 'off',
      },
    }));

    app.post('/api/jobs/digest/resume', async () => {
      store.setSetting('digest.paused', 'false');
      store.setSetting('digest.unopened', '0');
      store.appendAudit({ taskId: null, action: 'digest.resumed', detail: { by: 'owner' } });
      return { ok: true };
    });

    app.post('/api/jobs/pause', async (req) => {
      const body = req.body as { paused?: unknown } | undefined;
      const paused = body?.paused !== false;
      store.setSetting('paused', paused ? 'true' : 'false');
      // Resuming clears the digest's own auto-pause too, matching `/resume`:
      // two different pauses that need two different gestures to lift is a trap.
      if (!paused) store.setSetting('digest.paused', 'false');
      store.appendAudit({ taskId: null, action: 'jobs.pause', detail: { paused, by: 'owner' } });
      return { paused };
    });

    /**
     * Pausing and rescheduling a built-in (D-49).
     *
     * Pausing used to be all-or-nothing — one setting that stopped everything —
     * so an owner who wanted the nightly backup to stop nagging about a remote
     * they had not set up had to silence reminders and watches too.
     *
     * Two jobs refuse: `approval-expiry` and `heartbeat`. Both would fail
     * *quietly*, which is why they are refused rather than merely discouraged —
     * the owner would not find out until they needed the thing that had stopped.
     */
    app.patch('/api/jobs/:name', async (req, reply) => {
      const { name } = req.params as { name: string };
      const body = req.body as { enabled?: unknown; expression?: unknown } | undefined;

      if (!scheduler.list().some((j) => j.name === name)) {
        return reply.code(404).send({ error: 'No job by that name.' });
      }

      try {
        if (typeof body?.enabled === 'boolean') {
          setJobEnabled(store, name, body.enabled);
          store.appendAudit({
            taskId: null, action: 'job.enabled', detail: { job: name, enabled: body.enabled },
          });
        }
        if (typeof body?.expression === 'string') {
          const expression = body.expression.trim();
          if (expression) setJobExpression(store, name, expression, readPreferences(store).timezone);
          else clearJobExpression(store, name);
          // A schedule is read when the job is registered, so the table has to
          // be rebuilt for a new one to take effect at all.
          scheduler.restart();
        }
      } catch (err) {
        if (err instanceof EssentialJob || err instanceof InvalidSchedule) {
          return reply.code(400).send({ error: err.message });
        }
        throw err;
      }

      return { job: scheduler.list().find((j) => j.name === name) };
    });

    app.post('/api/jobs/:name/run', async (req, reply) => {
      const { name } = req.params as { name: string };
      const activity = activities.run({ kind: 'job', label: `Running ${name}` }, async (report) => {
        // The job's own progress lines land on this card rather than on a
        // second one — `runNow` narrates through the reporter it is given.
        const ran = await scheduler.runNow(name, report);
        if (!ran) throw new Error(`No job called ${name}.`);
        return { detail: `${name} finished.`, ref: name };
      });
      return reply.send({ activity });
    });

    /**
     * Setting a reminder, follow-up or watch by hand (D-49).
     *
     * These could only be created by the model, through the `remind_me` tool —
     * so the one thing a workspace most needs to be trusted with was reachable
     * only by asking for it in prose and hoping it parsed. Monitoring is the
     * primary surface; it gets a form.
     *
     * The time is parsed here rather than by a model: "next Thursday" is a
     * question with a wrong answer, and a reminder set for the wrong Thursday is
     * indistinguishable from one that failed.
     */
    app.post('/api/trackers', async (req, reply) => {
      const body = req.body as {
        kind?: unknown; what?: unknown; dueAt?: unknown; watchFor?: unknown;
        /** Steps before it reads: click and wait only (ledger #144). */
        steps?: unknown;
      } | undefined;
      const kind = String(body?.kind ?? '');
      const what = typeof body?.what === 'string' ? body.what.trim() : '';

      if (!['reminder', 'follow-up', 'watch'].includes(kind)) {
        return reply.code(400).send({ error: `"${kind}" is not a kind of tracker.` });
      }
      if (!what) return reply.code(400).send({ error: 'Say what to keep an eye on.' });

      let dueAt: Date | undefined;
      if (typeof body?.dueAt === 'string' && body.dueAt) {
        const parsed = new Date(body.dueAt);
        if (Number.isNaN(parsed.getTime())) {
          return reply.code(400).send({ error: 'That is not a time I can read.' });
        }
        dueAt = parsed;
      }

      // A reminder with no time never fires, which is a silent no-op wearing the
      // appearance of a promise. A watch with no time is correct — it fires on
      // change, never on a schedule.
      if (kind !== 'watch' && !dueAt) {
        return reply.code(400).send({ error: 'A reminder needs a time, or it will never fire.' });
      }

      // The same rule for the other kind of unkeepable promise: nothing polls a
      // sentence, so a watch on one would sit in the list forever looking busy.
      if (kind === 'watch' && !isWatchable(what)) {
        return reply.code(400).send({
          error: 'A watch needs a web address — that is what gets checked. '
            + 'For anything else, set a reminder or a follow-up.',
        });
      }

      /**
       * What the watch is watching (D-49).
       *
       * Optional, and an unreadable one is refused rather than quietly demoted
       * to a whole-page hash. The owner asked to be told when a price drops; a
       * watch that silently became "tell me when anything changes" would fire
       * constantly and look like it was working.
       */
      let spec: WatchSpec | undefined;

      /**
       * Steps before the watch reads (ledger #144).
       *
       * Validated by the schema, which allows click and wait and nothing else
       * — there is deliberately no verb that types, because that is how a
       * login starts (D-24).
       */
      let steps: { click?: string; waitMs?: number }[] = [];
      if (kind === 'watch' && body?.steps !== undefined) {
        const parsedSteps = WatchSteps.safeParse(body.steps);
        if (!parsedSteps.success) {
          return reply.code(400).send({
            error: 'Steps are up to five of {"click": "<selector>"} or {"waitMs": <number>}. '
              + 'There is no step that types — she never logs in.',
          });
        }
        steps = parsedSteps.data;
      }

      if (kind === 'watch' && body?.watchFor !== undefined) {
        const parsed = WatchSpec.safeParse(body.watchFor);
        if (!parsed.success) {
          return reply.code(400).send({ error: 'I could not read what you want watched for.' });
        }
        spec = parsed.data;
      }

      const tracker = trackers.add({
        kind: kind as 'reminder' | 'follow-up' | 'watch',
        what,
        ...(dueAt ? { dueAt } : {}),
        ...(spec ? { spec } : {}),
        // Empty for every ordinary watch (ledger #144).
        ...(steps.length > 0 ? { steps } : {}),
      });
      store.appendAudit({ taskId: null, action: 'tracker.add', detail: { kind, what } });
      return { tracker };
    });

    /**
     * The watches, with their history (D-49).
     *
     * Watches lived inside the trackers list with no view of their own, so there
     * was no way to see what was being watched, when each last looked, or what
     * it had found. A monitor nobody can inspect is a monitor nobody trusts.
     */
    app.get('/api/watches', async () => ({
      watches: trackers.watches().map((w) => ({
        id: w.id,
        url: w.what,
        watchingFor: describeWatch(w.spec),
        mode: w.spec.mode,
        lastCheckedAt: w.lastCheckedAt?.toISOString() ?? null,
        // So the screen can say held rather than showing a Resume button that
        // has nothing to reason about (D-60).
        paused: w.paused,
        /**
         * What it last saw (D-64).
         *
         * Stored on every observation and never sent, so "is this watching the
         * right thing" had no answer short of waiting for it to fire. Built by
         * `evaluateWatch` from typed fields — never a slice of the page.
         */
        lastValue: w.lastValue,
        consecutiveFailures: w.consecutiveFailures,
        lastError: w.lastError,
        createdAt: w.createdAt.toISOString(),
        checks: w.checks,
        fired: w.fired,
        failed: w.failed,
        /**
         * Stale, broken or fine — computed here so every surface agrees.
         *
         * "Broken" is the one that matters: a watch that has been failing for
         * hours is silent in exactly the way a healthy watch is, and that is the
         * worst failure a monitor can have.
         */
        health: w.consecutiveFailures >= 3 ? 'broken'
          : w.lastCheckedAt === null ? 'new'
          : 'ok',
      })),
    }));

    /**
     * Ending a tracker, and saying which way (D-60).
     *
     * This called `satisfy()` unconditionally, so the row's single × recorded
     * "the thing happened" whether the owner meant that or "never mind" — the
     * one distinction a follow-up exists to make. `?as=cancelled` is the other
     * intention; `satisfied` stays the default so nothing that already calls
     * this changes meaning.
     */
    /**
     * Check one link now (D-60).
     *
     * The weekly sweep gets to it eventually; this is for the moment you are
     * looking at a row and wondering whether it still works.
     */
    app.post('/api/links/:id/check', async (req, reply) => {
      const { id } = req.params as { id: string };
      const reachable = await links.check(id);
      if (reachable === null) return reply.code(404).send({ error: 'No such link.' });
      return { reachable };
    });

    app.delete('/api/trackers/:id', async (req, reply) => {
      const { id } = req.params as { id: string };
      const q = req.query as { as?: string };
      if (!trackers.all().some((t) => t.id === id)) {
        return reply.code(404).send({ error: 'Nothing outstanding with that id.' });
      }
      if (q.as === 'cancelled') trackers.cancel(id);
      else trackers.satisfy(id);
      return { ok: true };
    });

    /**
     * Holding a tracker without destroying it (D-60).
     *
     * A watch on a site down for maintenance could only be deleted, so the
     * repair was "remove it and remember to make it again" — which is how a
     * monitor stops monitoring with nobody deciding that it should.
     */
    app.patch('/api/trackers/:id', async (req, reply) => {
      const { id } = req.params as { id: string };
      const body = req.body as { paused?: unknown; snoozeMinutes?: unknown } | undefined;

      if (!trackers.all().some((t) => t.id === id)) {
        return reply.code(404).send({ error: 'Nothing with that id.' });
      }

      let touched = false;
      if (typeof body?.paused === 'boolean') {
        trackers.pause(id, body.paused);
        touched = true;
      }
      /**
       * Not now — tell me later (D-62).
       *
       * A due reminder could fire or be dropped and nothing between, so
       * "after lunch" meant dropping it and writing a new one.
       */
      const snoozeMinutes = body?.snoozeMinutes;
      if (typeof snoozeMinutes === 'number') {
        if (snoozeMinutes <= 0) return reply.code(400).send({ error: 'Snooze for how long?' });
        if (!trackers.snooze(id, new Date(Date.now() + snoozeMinutes * 60_000))) {
          return reply.code(409).send({ error: 'That one is already settled.' });
        }
        touched = true;
      }

      if (!touched) return reply.code(400).send({ error: 'Nothing to change.' });
      return { ok: true };
    });

    /**
     * Try a watch before committing to it (D-62).
     *
     * You could create a phrase watch and find out in fifteen minutes whether
     * the phrase was even on the page. This fetches once, evaluates the spec,
     * and answers — the same shape as the digest preview: see it before you
     * agree to it.
     *
     * Creates nothing. The fetch goes through the sandbox like every other
     * read of the open web (D-24), and only the verdict comes back.
     */
    app.post('/api/watches/try', async (req, reply) => {
      const body = req.body as { url?: unknown; spec?: unknown } | undefined;
      const url = typeof body?.url === 'string' ? body.url : '';
      if (!isWatchable(url)) {
        return reply.code(400).send({ error: 'A watch needs an http or https address.' });
      }

      const parsed = WatchSpec.safeParse(body?.spec ?? { mode: 'page' });
      if (!parsed.success) return reply.code(400).send({ error: 'That is not a watch I can run.' });

      const result = await watcher.tryWatch(url, parsed.data);
      return { ...result, describes: describeWatch(parsed.data) };
    });

    /**
     * Endpoints the owner registers (D-49).
     *
     * Written here rather than in a config file, because the whole design is
     * that the callable set is one a person chose — and a file is a thing you
     * edit once and forget you edited.
     */
    /** Where the Library looks, defined before anything that reads it. */
    const libraryRoots = {
      workspace: WORKSPACE_DIR,
      toolRuns: join(deps.stateDir, 'tool-runs'),
      /**
       * A notes folder the owner already keeps (ledger #157).
       *
       * Read on every request rather than captured at boot, so pointing her at
       * a vault takes effect without a restart. Absent for everyone who has
       * not set one. (It was a plain property, read once at boot, until round
       * 2: a vault chosen in Settings listed nothing until a restart.)
       */
      get vault(): string | undefined {
        return store.getSetting('library.vault') || undefined;
      },
    };
    /** Lists without holding the event loop, and remembers what it read (round 2). */
    const libraryListing = new LibraryListing();

    /**
     * The digest archive (D-49).
     *
     * It was composed daily and thrown at a chat channel, which is not a record:
     * "what did she tell me on Tuesday" had no answer. The quiet mornings are
     * included and marked as such — they are most of them, and they are the
     * evidence the monitoring is working.
     */
    /**
     * What the owner wants on Home (D-49).
     *
     * A setting rather than a table: it is one short list belonging to one
     * person, it has no relations, and a table for it would be a migration and a
     * set of endpoints bought against a schema that is `{label, href}`.
     *
     * Stored server-side rather than in `localStorage` so it survives a
     * different browser — the dashboard is reachable over Tailscale, and pins
     * that only existed on the desktop would be missing from the phone, which is
     * the device Home matters most on.
     */
    /**
     * Skills, writable (D-72).
     *
     * `SkillLibrary` had `load`, `for`, `assemble` and `all` — read, read,
     * read, read. Teaching her anything meant finding the state directory,
     * writing a `.md` file with the right frontmatter and restarting, while
     * `skills.ts` called them "the highest-leverage customisation surface there
     * is". The highest-leverage surface had no surface.
     *
     * **These are session routes and must never join `RUN_TOKEN_ROUTES`.** A
     * skill is instructions; a run that could write one could rewrite the
     * instructions of every run after it, which is how one poisoned page
     * becomes permanent (D-01, D-02). Concerns §8 forbids skills arriving from
     * *elsewhere* — a registry, an install command — and this is the owner
     * writing their own, in their own dashboard, where they read every word.
     */
    app.get('/api/skills', async () => ({
      skills: skills.all().map((s) => ({
        name: s.name,
        appliesTo: s.appliesTo,
        profile: s.profile,
        // The raw file, so the editor shows the frontmatter the owner wrote
        // rather than the parser's idea of it.
        raw: skills.raw(s.name) ?? s.body,
      })),
    }));

    app.put('/api/skills/:name', async (req, reply) => {
      const { name } = req.params as { name: string };
      const body = req.body as { raw?: unknown } | undefined;
      const raw = typeof body?.raw === 'string' ? body.raw : '';
      if (!raw.trim()) return reply.code(400).send({ error: 'A skill needs something in it.' });
      if (raw.length > 40_000) {
        // The assembler budgets at 8000 characters per prompt, so anything past
        // this is silently truncated at use — better to say so than to store it.
        return reply.code(400).send({ error: 'That is longer than a skill can usefully be.' });
      }

      try {
        const skill = skills.write(name, raw);
        store.appendAudit({ taskId: null, action: 'skill.written', detail: { name: skill.name } });
        return { skill: { name: skill.name, appliesTo: skill.appliesTo, profile: skill.profile } };
      } catch (err) {
        if (err instanceof BadSkillName) return reply.code(400).send({ error: err.message });
        throw err;
      }
    });

    app.delete('/api/skills/:name', async (req, reply) => {
      const { name } = req.params as { name: string };
      try {
        if (!skills.remove(name)) return reply.code(404).send({ error: 'No skill by that name.' });
      } catch (err) {
        if (err instanceof BadSkillName) return reply.code(400).send({ error: err.message });
        throw err;
      }
      store.appendAudit({ taskId: null, action: 'skill.removed', detail: { name } });
      return { ok: true };
    });

    /**
     * Shortlists waiting on a choice (D-72, Blueprint §10).
     *
     * Separate from approvals on purpose. D-11 is about permission — this exact
     * payload, yes or no — and this is about preference: several things are all
     * allowed and only the owner knows which. Putting a shortlist through the
     * cartouche would make "pick the second one" into three approvals, two of
     * which have to be denied.
     */
    app.get('/api/options', async () => ({ sets: shortlists.recent() }));

    /**
     * Taking one, or none of them.
     *
     * `choice` null is "none of these", which is an answer rather than a
     * cancellation: the legwork happened, and saying it missed is what stops
     * the same shortlist arriving again tomorrow.
     *
     * The run that did the legwork is then told, by claude session id — the
     * same mechanism D-32 uses to resume an approval, and for the same reason:
     * the session key is bookkeeping, and this is what `--resume` needs.
     */
    app.post('/api/options/:id/choose', async (req, reply) => {
      const { id } = req.params as { id: string };
      const body = req.body as { choice?: unknown } | undefined;
      const choice = typeof body?.choice === 'number' ? body.choice : null;

      const decided = shortlists.decide(id, choice);
      if (!decided) {
        return reply.code(404).send({
          error: 'No shortlist by that id, it has been answered already, or that is '
            + 'not one of the options.',
        });
      }

      store.appendAudit({
        taskId: decided.taskId, action: 'options.chosen',
        detail: { id, choice, declined: decided.declined },
      });

      /**
       * Carried on in the background, not awaited.
       *
       * The owner pressed a button; the answer to that press is "recorded",
       * which is already true. Holding the request open while a model works
       * would make choosing an option feel like running one.
       */
      if (decided.claudeSessionId) {
        const taken = choice === null ? null : decided.options[choice];
        void agent.turn({
          prompt: taken
            ? `The owner picked: ${taken.label}. Carry on with that one.`
            : 'The owner picked none of the options you found. Do not offer the same '
              + 'ones again — say what else you could try, or ask what was wrong with them.',
          source: 'options-resume',
          sessionKey: `task:${decided.taskId ?? decided.id}`,
          resumeSessionId: decided.claudeSessionId,
          jobProfile: null,
          taskId: randomUUID(),
          background: true,
        }).catch((err: unknown) => log.warn({ err }, 'options: carrying on failed'));
      }

      return { set: decided };
    });

    /**
     * The owner's own list of open work (ledger #132).
     *
     * Distinct from the activity record, which is her runs. Reminders fire
     * once and vanish; this is what is still outstanding, ordered by priority
     * and then by date, and it survives being missed.
     */
    const asPriority = (v: unknown): Priority | undefined =>
      typeof v === 'string' && (PRIORITIES as readonly string[]).includes(v)
        ? v as Priority : undefined;

    /** ISO or null. An unreadable date is refused rather than silently dropped. */
    function readDue(v: unknown): Date | null | undefined {
      if (v === null) return null;
      if (typeof v !== 'string' || !v.trim()) return undefined;
      const at = new Date(v);
      return Number.isNaN(at.getTime()) ? undefined : at;
    }

    app.get('/api/todos', async () => ({
      open: todos.open().map(todoPayload),
      done: todos.done(25).map(todoPayload),
      overdue: todos.overdue().length,
    }));

    app.post('/api/todos', async (req, reply) => {
      const b = req.body as Record<string, unknown> | undefined;
      try {
        const due = readDue(b?.['dueAt']);
        const todo = todos.add({
          title: typeof b?.['title'] === 'string' ? b['title'] : '',
          ...(typeof b?.['notes'] === 'string' ? { notes: b['notes'] } : {}),
          ...(asPriority(b?.['priority']) ? { priority: asPriority(b?.['priority'])! } : {}),
          ...(due ? { dueAt: due } : {}),
          ...(typeof b?.['estimateMinutes'] === 'number'
            ? { estimateMinutes: b['estimateMinutes'] } : {}),
        });
        store.appendAudit({ taskId: null, action: 'todo.added', detail: { id: todo.id } });
        return { todo: todoPayload(todo) };
      } catch (err) {
        if (err instanceof EmptyTodo) return reply.code(400).send({ error: err.message });
        throw err;
      }
    });

    app.patch('/api/todos/:id', async (req, reply) => {
      const { id } = req.params as { id: string };
      const b = req.body as Record<string, unknown> | undefined;

      /**
       * One route for editing and for closing.
       *
       * `status` is what a checkbox sends, and routing it through the book's
       * own `complete`/`drop`/`reopen` keeps the "done is not dropped"
       * distinction rather than letting a PATCH write the column directly.
       */
      if (typeof b?.['status'] === 'string') {
        const moved = b['status'] === 'done' ? todos.complete(id)
          : b['status'] === 'dropped' ? todos.drop(id)
            : b['status'] === 'open' ? todos.reopen(id) : null;
        if (!moved) {
          return reply.code(409).send({
            error: 'That is not a change this one can make — it may already be closed.',
          });
        }
        store.appendAudit({
          taskId: null, action: 'todo.' + moved.status, detail: { id },
        });
        return { todo: todoPayload(moved) };
      }

      try {
        const due = readDue(b?.['dueAt']);
        const changed = todos.update(id, {
          ...(typeof b?.['title'] === 'string' ? { title: b['title'] } : {}),
          ...(typeof b?.['notes'] === 'string' ? { notes: b['notes'] } : {}),
          ...(asPriority(b?.['priority']) ? { priority: asPriority(b?.['priority'])! } : {}),
          ...(due !== undefined ? { dueAt: due } : {}),
          /**
           * The day it is meant to be done, kept apart from when it is due
           * (D-124). An empty string clears it, which is what a date input
           * sends when the owner empties the box.
           */
          ...(typeof b?.['doOn'] === 'string' || b?.['doOn'] === null
            ? { doOn: b['doOn'] ? String(b['doOn']).slice(0, 10) : null } : {}),
          ...(typeof b?.['estimateMinutes'] === 'number' || b?.['estimateMinutes'] === null
            ? { estimateMinutes: b['estimateMinutes'] as number | null } : {}),
        });
        if (!changed) return reply.code(404).send({ error: 'No such thing on the list.' });
        return { todo: todoPayload(changed) };
      } catch (err) {
        if (err instanceof EmptyTodo) return reply.code(400).send({ error: err.message });
        throw err;
      }
    });

    app.delete('/api/todos/:id', async (req, reply) => {
      const { id } = req.params as { id: string };
      if (!todos.remove(id)) return reply.code(404).send({ error: 'No such thing on the list.' });
      return { ok: true };
    });

    /**
     * A plan for the day (ledger #133, #134, #135).
     *
     * Composed, never written. This route proposes; `POST /api/plan/apply`
     * writes the blocks as calendar events, and the two are separate because a
     * planner that silently books your day is one you turn off after the first
     * surprise.
     *
     * Degrades honestly (D-36): with no calendar configured the day reads as
     * empty rather than failing, which is the correct answer — nothing is
     * booked, so everything is free.
     */
    app.get('/api/plan', async (req) => {
      const q = req.query as { day?: string; focus?: string } | undefined;
      const prefs = readPreferences(store);
      const day = typeof q?.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(q.day)
        ? q.day : new Date().toISOString().slice(0, 10);

      const events = await calendar
        .list(new Date(`${day}T00:00:00`), new Date(`${day}T23:59:59`))
        .catch(() => []);
      const busy = events.map((ev: {
        startsAt: string; endsAt: string; title: string; location?: string;
      }) => ({
        from: minutesInZone(new Date(ev.startsAt), prefs.timezone),
        to: minutesInZone(new Date(ev.endsAt), prefs.timezone),
        what: ev.title,
        // Somewhere to be, rather than something to attend (D-83). The planner
        // only asks whether this is set; the address itself is shown back to
        // the owner and read by nothing.
        ...(ev.location ? { where: ev.location } : {}),
      }));

      /** Which habits belong to this weekday. */
      const weekday = new Date(`${day}T12:00:00Z`).getUTCDay();
      const habitWants = store.listHabits()
        .filter((h) => h.active && (h.days[weekday] ?? '1') === '1')
        .map((h) => ({
          id: h.id, title: h.title, minutes: h.minutes, kind: 'habit' as const,
          ...(h.preferredAt !== null ? { preferredAt: h.preferredAt } : {}),
        }));

      /**
       * Only work with an estimate can be placed.
       *
       * Guessing a duration would fill the day with fiction. An item with no
       * estimate stays on the list and is reported as unplannable rather than
       * given an invented hour.
       */
      const open = todos.open();
      const todoWants = open
        .filter((t) => t.estimateMinutes && t.estimateMinutes > 0)
        .map((t) => ({
          id: t.id, title: t.title, minutes: t.estimateMinutes!, kind: 'todo' as const,
        }));

      const focusMinutes = Number(q?.focus ?? store.getSetting('plan.focusMinutes') ?? '0');

      const plan = planDay({
        day,
        hours: planHours(store),
        busy,
        wants: [...habitWants, ...todoWants],
        ...(focusMinutes > 0 ? { focus: { minutes: focusMinutes, title: 'Focus' } } : {}),
        /**
         * How long to keep clear either side of anything with a location
         * (D-83). Zero — the default — is exactly the old behaviour.
         */
        travelMinutes: Number(store.getSetting('plan.travelMinutes') ?? '0'),
        /**
         * A delay somebody reported (D-136), and only for the day it was
         * reported on.
         *
         * A delay left standing is a planner permanently twenty minutes
         * pessimistic, and nobody would ever connect that to a line they typed
         * in three weeks ago.
         */
        ...(((): { delay?: { minutes: number; note: string } } => {
          try {
            const raw = store.getSetting('planner.delay');
            if (!raw) return {};
            const held = JSON.parse(raw) as { minutes: number; note: string; day: string };
            return held.day === day ? { delay: { minutes: held.minutes, note: held.note } } : {};
          } catch {
            return {};
          }
        })()),
      });

      /**
       * And the same plan, from where the day actually is (D-91).
       *
       * Only for today: a plan for Thursday has no "now" in it. Nobody's day
       * survives contact with itself, and from the first overrun the morning
       * plan describes a morning that did not happen — so the screen showing it
       * needs the version that starts from the current hour.
       */
      const todayHere = new Date().toLocaleDateString('en-CA', { timeZone: prefs.timezone });
      const nowMinutes = minutesInZone(new Date(), prefs.timezone);
      const slipped = day === todayHere
        ? replan({
          plan, now: nowMinutes, hours: planHours(store), busy,
          done: open.filter((t) => t.status !== 'open').map((t) => t.id),
          travelMinutes: Number(store.getSetting('plan.travelMinutes') ?? '0'),
        })
        : null;

      return {
        ...plan,
        calendar: calendar.capability().status,
        noEstimate: open.filter((t) => !t.estimateMinutes).length,
        replan: slipped,
        replanSays: slipped ? sayReplan(slipped) : null,
      };
    });

    /**
     * Passages kept out of things, and the queue that brings them back
     * (ledger #116, #117).
     *
     * `GET` with no query is the review queue — what is waiting today. With a
     * source it is everything kept out of that one thing, which is what the
     * Library row expands to.
     */
    app.get('/api/highlights', async (req) => {
      const q = req.query as { kind?: string; ref?: string } | undefined;
      if (typeof q?.kind === 'string' && typeof q?.ref === 'string') {
        return { highlights: highlights.forSource(q.kind, q.ref).map(highlightPayload) };
      }
      return {
        due: highlights.due(5).map(highlightPayload),
        waiting: highlights.dueCount(),
        total: highlights.all().length,
      };
    });

    app.post('/api/highlights', async (req, reply) => {
      const b = req.body as Record<string, unknown> | undefined;
      try {
        const h = highlights.add({
          sourceKind: typeof b?.['sourceKind'] === 'string' ? b['sourceKind'] : 'artifact',
          sourceRef: typeof b?.['sourceRef'] === 'string' ? b['sourceRef'] : '',
          text: typeof b?.['text'] === 'string' ? b['text'] : '',
          ...(typeof b?.['note'] === 'string' ? { note: b['note'] } : {}),
        });
        store.appendAudit({ taskId: null, action: 'highlight.kept', detail: { id: h.id } });
        return { highlight: highlightPayload(h) };
      } catch (err) {
        if (err instanceof EmptyHighlight) return reply.code(400).send({ error: err.message });
        throw err;
      }
    });

    /**
     * The answer to a resurfaced passage: still wanted, or done with.
     *
     * Two verbs, because they mean different things to the schedule. `keep`
     * moves it up a box and waits longer next time; `retire` stops the queue
     * without deleting what the owner wrote.
     */
    app.post('/api/highlights/:id/:verb', async (req, reply) => {
      const { id, verb } = req.params as { id: string; verb: string };

      /**
       * Having actually tried to remember it (D-112).
       *
       * `keep` and `retire` are untouched — an owner who wants a review still
       * has one. `knew` and `forgot` are the graded pair, and they exist
       * because the box otherwise advances on having been *looked at*: a
       * passage forgotten completely climbs to the sixty-day interval by being
       * scrolled past six times.
       */
      if (verb === 'knew' || verb === 'forgot') {
        const before = highlights.get(id);
        if (!before) return reply.code(404).send({ error: 'No such highlight.' });
        const moved = highlights.setBox(id, afterRecall(before.box, verb === 'knew'));
        if (!moved) return reply.code(404).send({ error: 'No such highlight.' });
        return { highlight: highlightPayload(moved) };
      }

      const moved = verb === 'keep' ? highlights.keep(id)
        : verb === 'retire' ? highlights.retire(id) : null;
      if (!moved) return reply.code(404).send({ error: 'No such highlight, or no such answer.' });
      return { highlight: highlightPayload(moved) };
    });

    app.delete('/api/highlights/:id', async (req, reply) => {
      const { id } = req.params as { id: string };
      if (!highlights.remove(id)) return reply.code(404).send({ error: 'No such highlight.' });
      return { ok: true };
    });

    /**
     * The diary notes land on (ledger #115).
     *
     * A day is appended to, never edited through a textarea, and each page is
     * an ordinary artifact the owner can open in whatever they already use.
     */
    app.get('/api/daily', async (req) => {
      const q = req.query as { day?: string } | undefined;
      if (typeof q?.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(q.day)) {
        return { day: q.day, text: readDaily(WORKSPACE_DIR, q.day) };
      }
      return { days: recentDays(WORKSPACE_DIR) };
    });

    /** A thought, onto today's page (D-72). The creation manager's Note form. */
    app.post('/api/daily', async (req, reply) => {
      const b = req.body as { text?: unknown } | undefined;
      const text = typeof b?.text === 'string' ? b.text.trim() : '';
      if (!text) return reply.code(400).send({ error: 'Nothing to keep.' });
      if (text.length > 20_000) return reply.code(400).send({ error: 'That is too long for a note.' });

      const path = keepNote(text);
      store.appendAudit({ taskId: null, action: 'note.kept', detail: { path } });
      return { kept: true, path };
    });

    /**
     * How the notes refer to each other (ledger #113).
     *
     * Derived on read rather than stored: the files are the truth, and a
     * hand-edited note must not leave a stale edge behind. Only the markdown
     * in the Library — a spreadsheet has no prose to link out of.
     */
    app.get('/api/notes/graph', async (req) => {
      const q = req.query as { note?: string } | undefined;

      const notes = (await libraryListing.list(libraryRoots))
        .filter((a) => /\.(md|markdown|txt)$/i.test(a.name))
        .slice(0, 500);
      // Read without blocking, a few at a time (round 2): five hundred
      // synchronous reads held every chat stream while the graph was drawn.
      const files: { path: string; text: string }[] = [];
      for (let i = 0; i < notes.length; i += 16) {
        files.push(...await Promise.all(notes.slice(i, i + 16).map(async (a) => {
          try {
            return { path: a.path, text: await readFile(resolveArtifact(libraryRoots, a.source, a.path), 'utf8') };
          } catch {
            // A file that vanished between listing and reading is not an error
            // worth failing the whole graph for.
            return { path: a.path, text: '' };
          }
        })));
      }

      const graph = buildGraph(files);

      if (typeof q?.note === 'string') {
        const found = graph.get(q.note.trim().toLowerCase());
        return {
          note: found ?? { name: q.note, exists: false, outgoing: [], incoming: [] },
        };
      }

      const linked = [...graph.values()]
        .filter((n) => n.outgoing.length > 0 || n.incoming.length > 0);

      return {
        notes: linked.map((n) => ({
          name: n.name, exists: n.exists,
          outgoing: n.outgoing, incoming: n.incoming,
        })),
        orphans: orphans(graph),
        /**
         * The shape, derived (D-97).
         *
         * The client had the edges and no way to make sense of them, so the
         * graph was computed on every request and rendered nowhere. `hubs` is
         * what the collection is about; `broken` is the only actionable list
         * here — a link written before its note, never got back to.
         */
        hubs: hubs(graph).slice(0, 12),
        broken: broken(graph).slice(0, 50),
        /** Every note with a real file, so "3 of 40 are connected" is sayable. */
        files: [...graph.values()].filter((n) => n.exists).length,
      };
    });

    /**
     * Questions a run stopped to ask (ledger #128).
     *
     * Answering resumes the run that asked, by claude session id — the same
     * mechanism D-32 uses for an approval and D-72 for a shortlist, and for
     * the same reason: the session key is bookkeeping and this is what
     * `--resume` needs.
     */
    app.get('/api/questions', async () => ({ questions: questions.open().map(questionPayload) }));

    app.post('/api/questions/:id/answer', async (req, reply) => {
      const { id } = req.params as { id: string };
      const b = req.body as { answer?: unknown; declined?: unknown } | undefined;

      const settled = b?.declined === true
        ? questions.decline(id)
        : questions.answer(id, typeof b?.answer === 'string' ? b.answer : '');

      if (!settled) {
        return reply.code(400).send({
          error: 'No such open question, or the answer was empty.',
        });
      }

      store.appendAudit({
        taskId: settled.taskId, action: 'question.answered',
        detail: { id, declined: settled.declined },
      });

      /**
       * Carried on in the background, like a chosen shortlist.
       *
       * The owner pressed a button; the honest answer to that press is
       * "recorded", and holding the request open while a model works would
       * make answering a question feel like running one.
       */
      if (settled.claudeSessionId) {
        void agent.turn({
          prompt: settled.declined
            ? 'The owner would rather not answer that. Make the most reasonable assumption, '
              + 'say clearly which one you made, and carry on.'
            : `The owner answered: ${settled.answer}. Carry on with that.`,
          source: 'question-resume',
          sessionKey: `task:${settled.taskId ?? settled.id}`,
          resumeSessionId: settled.claudeSessionId,
          jobProfile: null,
          taskId: randomUUID(),
          background: true,
        }).catch((err: unknown) => log.warn({ err }, 'question: carrying on failed'));
      }

      return { question: questionPayload(settled) };
    });

    /**
     * How the owner is doing (ledger #147-150).
     *
     * The evening job asks in a channel; this is the same answer given from the
     * dashboard, plus the streak and the week read back.
     */
    app.get('/api/checkins', async () => {
      const zone = readPreferences(store).timezone;
      const today = new Date().toLocaleDateString('en-CA', { timeZone: zone });
      const recent = checkins.recent(60);
      return {
        today: checkins.forDay(today),
        answeredToday: checkins.answeredOn(today),
        streak: streakOf(recent.map((e) => e.day), today),
        recent: recent.slice(0, 30),
        week: reflect(recent, today),
        /**
         * What the record suggests, or nothing, which is the usual answer
         * (D-78).
         *
         * `reflect` reads the check-ins against themselves. This reads them
         * against what actually happened — the one question a record of your
         * own days is for, and the one both halves were already sitting here
         * to answer.
         */
        patterns: patterns(recent, store.dayFacts(56, zone), today),
      };
    });

    /**
     * One trip, with everything known about it (D-88).
     *
     * A trip is the most scattered thing a person owns — the flight in one
     * place, the hotel in another, the passport in a drawer, the forecast on a
     * website. The pieces have existed since D-78 and nothing joined them.
     */
    /**
     * Everything that mentions one person, in order (D-89).
     *
     * The record holds their standing details and the fact graph holds what is
     * known about them; neither holds the history — and "when did we last
     * actually talk about this" is the first question anybody has before
     * picking up the phone.
     */
    /**
     * Named ways of working (D-90).
     *
     * There is deliberately no *tool* that creates one. A run that could write
     * its own standing instructions could write itself a new personality and
     * keep it, which is a different product from this one.
     */
    app.get('/api/personas', async () => ({
      personas: store.listPersonas().map((row) => {
        const narrowing = readPersona(JSON.stringify({
          id: row.id, label: row.label, instructions: row.instructions,
          ...(row.narrowing ? JSON.parse(row.narrowing) as object : {}),
        }));
        return narrowing
          ? { ...narrowing, says: sayPersona(narrowing) }
          : { id: row.id, label: row.label, instructions: row.instructions, says: 'unreadable' };
      }),
    }));

    app.put('/api/personas/:id', async (req, reply) => {
      const { id } = req.params as { id: string };
      const body = (req.body ?? {}) as Record<string, unknown>;
      const parsed = Persona.safeParse({ ...body, id });
      if (!parsed.success) {
        return reply.code(400).send({
          error: 'A persona needs a slug id, a label, and at most an effort ceiling '
            + 'and a tool narrowing.',
        });
      }
      const { instructions, label, ...narrowing } = parsed.data;
      store.putPersona({
        id,
        label,
        instructions,
        narrowing: JSON.stringify({
          ...(narrowing.tools ? { tools: narrowing.tools } : {}),
          ...(narrowing.effort ? { effort: narrowing.effort } : {}),
        }),
      });
      return { persona: parsed.data, says: sayPersona(parsed.data) };
    });

    app.delete('/api/personas/:id', async (req, reply) => {
      const { id } = req.params as { id: string };
      if (!store.deletePersona(id)) return reply.code(404).send({ error: 'No such persona.' });
      return { removed: true };
    });

    /**
     * A delay somebody told her about (D-136).
     *
     * Cleo cannot know that a line is down — there is no transit API without an
     * account, and D-24 forbids logging into one. What she can do is hold what
     * she is told and apply it to when to set off, which is the half of the
     * problem that was missing: "leave at 08:20" is confidently wrong on
     * exactly the days it matters.
     *
     * Set by the owner, or by an automation whose last step reads a status
     * page. **It expires at the end of the day** — a delay left standing is a
     * planner permanently twenty minutes pessimistic, and nobody would ever
     * connect that to a line they typed in three weeks ago.
     */
    app.put('/api/planner/delay', async (req, reply) => {
      const b = req.body as { minutes?: unknown; note?: unknown } | undefined;
      const minutes = Number(b?.['minutes']);
      if (!Number.isFinite(minutes) || minutes < 0 || minutes > 240) {
        return reply.code(400).send({ error: 'How many minutes? Up to four hours.' });
      }

      const zone = readPreferences(store).timezone;
      const today = new Date().toLocaleDateString('en-CA', { timeZone: zone });

      if (minutes === 0) {
        store.setSetting('planner.delay', '');
        return { delay: null };
      }

      const delay = {
        minutes: Math.round(minutes),
        note: String(b?.['note'] ?? '').trim().slice(0, 120) || 'a delay you told me about',
        day: today,
      };
      store.setSetting('planner.delay', JSON.stringify(delay));
      store.appendAudit({ taskId: null, action: 'planner.delayed', detail: { minutes: delay.minutes } });
      return { delay };
    });

    /**
     * Not now (D-126).
     *
     * Watches snooze and reminders snooze; nothing the digest raised could. "Your
     * passport expires in 60 days" arrived every morning for sixty mornings,
     * which is how a person learns to skim the one message that mattered.
     *
     * Distinct from "less of this" (D-72), which is a permanent judgement about
     * a subject. This is a date, and it passes.
     */
    app.post('/api/digest/snooze', async (req, reply) => {
      const b = req.body as { topic?: unknown; days?: unknown } | undefined;
      const topic = String(b?.['topic'] ?? '').trim();
      if (!topic) return reply.code(400).send({ error: 'Snooze what?' });

      const days = Math.min(365, Math.max(1, Number(b?.['days']) || 7));
      const until = new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

      store.snoozeTopic(topic, until);
      store.appendAudit({ taskId: null, action: 'digest.snoozed', detail: { topic, until } });
      return { topic, until };
    });

    app.delete('/api/digest/snooze/:topic', async (req, reply) => {
      const { topic } = req.params as { topic: string };
      if (!store.wakeTopic(topic)) return reply.code(404).send({ error: 'That is not snoozed.' });
      return { ok: true };
    });

    /**
     * What she raised and you never acted on (D-127), and a longer look back
     * (D-129).
     *
     * `digest_feedback` records "less of this" only when the button is pressed.
     * The item silently never acted on is the commoner signal and the more
     * informative one — a line repeated five mornings and ignored is telling you
     * either that it does not matter, or that it is badly worded, or that it
     * cannot be acted on from where it is read. All three are worth seeing.
     */
    app.get('/api/attention', async (req) => {
      const q = req.query as { from?: string; to?: string };
      const zone = readPreferences(store).timezone;
      const today = new Date().toLocaleDateString('en-CA', { timeZone: zone });

      const mornings = store.listDigests(180).map((d) => ({
        at: d.at,
        topics: d.items.map((i) => i.topic ?? '').filter(Boolean),
        quiet: d.quiet,
      }));

      const answered = store.listDigestFeedback(500)
        .map((f) => ({ topic: f.topic, at: f.at }));

      return {
        snoozed: store.snoozedTopics(today),
        ignored: ignored(mornings, answered),
        looked: retrospective({
          todosDone: store.listTodos(2000)
            .filter((t) => t.completedAt !== null)
            .map((t) => ({ completedAt: t.completedAt! })),
          kept: store.listHighlights(2000).map((h) => ({ createdAt: h.createdAt })),
          mornings: mornings.map((m) => ({ at: m.at, quiet: m.quiet })),
        }, q.from ?? `${today.slice(0, 4)}-01-01`, q.to ?? today),
      };
    });

    /**
     * The end of the day (D-121, D-122, D-123, D-124).
     *
     * Everything proactive in Cleo is one day wide and points forwards. There
     * was no evening — no moment where a plan gets corrected — and `checkins`
     * records how the day *felt*, never what became of it.
     *
     * **It reports; it does not grade.** A review that tells somebody they
     * managed two of nine is one they stop opening, and the correcting moment
     * goes with it.
     */
    app.get('/api/evening', async (req) => {
      const q = req.query as { day?: string };
      const zone = readPreferences(store).timezone;
      const today = q.day ?? new Date().toLocaleDateString('en-CA', { timeZone: zone });

      const all = store.listTodos(1000).map((t) => ({
        id: t.id, title: t.title, status: t.status,
        dueAt: t.dueAt, doOn: t.doOn, estimateMinutes: t.estimateMinutes,
        createdAt: t.createdAt, completedAt: t.completedAt,
      }));

      return {
        day: today,
        ...shutdown(all, today),
        // Two columns that have existed since the start and were never
        // compared (D-122). Null until there is enough to be true.
        estimates: estimateHabit(all),
        week: weekAhead(all, today),
        dates: dueVsDo(all, today),
      };
    });

    app.put('/api/money/allowances', async (req) => {
      const b = req.body as Record<string, unknown> | undefined;
      const clean: Record<string, number> = {};
      for (const [category, value] of Object.entries(b ?? {})) {
        const amount = Number(value);
        // A zero allowance is "spend nothing here", which is a real intention.
        if (category.trim() && Number.isFinite(amount) && amount >= 0) {
          clean[category.trim().toLowerCase()] = amount;
        }
      }
      store.setSetting('money.allowances', JSON.stringify(clean));
      return { allowances: clean };
    });

    /**
     * A photographed receipt, as lines (D-119).
     *
     * Capture reads a photograph and the ledger reads a CSV; nothing joined
     * them, so the receipt in somebody's hand was typed in or lost — and the
     * itemised detail, the one thing a bank export never has, was lost either
     * way.
     *
     * Nothing is written. The items come back for the owner to look at, because
     * OCR of a crumpled till receipt is wrong often enough that writing
     * straight to a ledger would poison it quietly.
     */
    app.post('/api/receipt', async (req, reply) => {
      const b = req.body as { image?: unknown; text?: unknown } | undefined;

      if (typeof b?.['text'] === 'string' && b['text'].trim()) {
        return { receipt: readReceipt(b['text']) };
      }

      if (typeof b?.['image'] !== 'string' || !b['image']) {
        return reply.code(400).send({ error: 'Send a photograph or the text off one.' });
      }
      if (seeing.capability().status !== 'ready') {
        return reply.code(409).send({
          error: 'There is no vision model loaded, so a photograph cannot be read.'
            + ' Paste the text off the receipt instead.',
        });
      }

      let bytes: Buffer;
      try {
        bytes = Buffer.from(b['image'].replace(/^data:[^,]*,/, ''), 'base64');
      } catch {
        return reply.code(400).send({ error: 'That image did not decode.' });
      }

      const seen = await seeing.look(bytes).catch(() => null);
      if (!seen?.text.trim()) {
        return reply.code(502).send({ error: 'Nothing readable came off that photograph.' });
      }
      return { receipt: readReceipt(seen.text) };
    });

    /**
     * Reading a picture again (D-112b, D-115).
     *
     * Capture reads an image through the vision model at the moment it arrives.
     * If no model was loaded that day the picture is kept and never read; if a
     * better model arrives next year, nothing goes back over what is already
     * there. A photograph is the most expensive thing in the Library to
     * reproduce and the only one that was read exactly once.
     */
    app.post('/api/library/reread', async (req, reply) => {
      const b = req.body as { path?: unknown; source?: unknown } | undefined;
      const path = String(b?.['path'] ?? '');
      const source = String(b?.['source'] ?? 'workspace');
      if (!path) return reply.code(400).send({ error: 'Which picture?' });

      if (seeing.capability().status !== 'ready') {
        // A state, not a failure (D-36): there is simply no model to read with.
        return reply.code(409).send({
          error: 'There is no vision model loaded, so there is nothing to read it with.',
        });
      }

      let bytes: Buffer;
      try {
        bytes = readFileSync(resolveArtifact(libraryRoots, source, path));
      } catch {
        return reply.code(404).send({ error: 'That file is not there any more.' });
      }

      const seen = await seeing.look(bytes).catch(() => null);
      if (!seen) return reply.code(502).send({ error: 'It could not be read.' });

      store.appendAudit({ taskId: null, action: 'library.reread', detail: { path } });
      /**
       * Returned rather than written over the old description.
       *
       * The first reading may be the better one — a different model is not a
       * better model — so the owner sees both and keeps what they want.
       */
      return { caption: seen.caption, text: seen.text };
    });

    /**
     * The same document, kept twice (D-114).
     *
     * Candidates only. A file wrongly called a duplicate and deleted is
     * unrecoverable, and the whole argument for the Library is that it is where
     * things are safe — so removal stays the armed button it already is (D-58).
     */
    app.get('/api/library/duplicates', async () => {
      const artifacts = await libraryListing.list(libraryRoots);
      const withText = await libraryListing.withText(libraryRoots, artifacts);
      const byPath = new Map(withText.map((a) => [a.path, a.text ?? '']));

      return {
        duplicates: duplicates(artifacts.map((a) => ({
          path: a.path,
          name: a.name,
          bytes: a.bytes,
          text: byPath.get(a.path) ?? '',
          modifiedAt: a.modifiedAt,
        }))),
      };
    });

    /**
     * Everything, in a folder anybody can read (D-110).
     *
     * The state repo (D-40) backs up a SQLite file. That is a restore path, not
     * an exit — the answer to "what if I stop using this" was "learn the
     * schema", and a personal workspace whose data cannot be read without
     * itself has quietly become a hostage.
     *
     * Markdown and CSV, written into the Library where every other artifact
     * lands. No archive format and no viewer: the folder opens in a file
     * manager, the files open in a spreadsheet or a text editor, and none of it
     * needs Cleopatra.
     */
    app.post('/api/export', async () => {
      const zone = readPreferences(store).timezone;
      const today = new Date().toLocaleDateString('en-CA', { timeZone: zone });
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');

      const root = join('exports', stamp);
      const wrote: { path: string; what: string }[] = [];

      const put = (rel: string, body: string, what: string): void => {
        const full = join(WORKSPACE_DIR, root, rel);
        mkdirSync(dirname(full), { recursive: true });
        writeFileSync(full, body, 'utf8');
        wrote.push({ path: rel, what });
      };

      const todos = store.listTodos(2000);
      if (todos.length > 0) {
        put(
          'todos.csv',
          ['Title,Status,Due,Estimate,Notes', ...todos.map((t) => [
            t.title, t.status, t.dueAt ?? '', String(t.estimateMinutes ?? ''), t.notes,
          ].map((v) => (/[",]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)).join(','))]
            .join(String.fromCharCode(10)),
          `${todos.length} to-dos`,
        );
      }

      const links = store.listLinks();
      if (links.length > 0) {
        put(
          'links.csv',
          ['Title,URL,Category,Tags', ...links.map((l) => [
            l.title, l.url, l.category, l.tags.join(' '),
          ].map((v) => (/[",]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)).join(','))]
            .join(String.fromCharCode(10)),
          `${links.length} links`,
        );
      }

      const kept = store.listHighlights(5000);
      if (kept.length > 0) {
        put(
          'kept.md',
          ['# Passages kept', '', ...kept.flatMap((h) => [
            `> ${h.text}`, ...(h.note ? ['', h.note] : []), '', `— ${h.sourceRef}`, '',
          ]), ''].join(String.fromCharCode(10)),
          `${kept.length} passages`,
        );
      }

      put('README.md', indexPage(wrote, today), 'what is in this folder');

      store.appendAudit({ taskId: null, action: 'export.written', detail: { files: wrote.length } });
      return { path: root, files: wrote.length };
    });

    app.post('/api/checkins', async (req, reply) => {
      const b = req.body as Record<string, unknown> | undefined;
      const today = new Date().toLocaleDateString('en-CA', {
        timeZone: readPreferences(store).timezone,
      });
      const day = typeof b?.['day'] === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(b['day'])
        ? b['day'] : today;

      try {
        const entry = checkins.record({
          day,
          ...(typeof b?.['mood'] === 'number' ? { mood: b['mood'] } : {}),
          ...(typeof b?.['energy'] === 'number' ? { energy: b['energy'] } : {}),
          ...(typeof b?.['note'] === 'string' ? { note: b['note'] } : {}),
        });
        return { checkin: entry };
      } catch (err) {
        if (err instanceof BadCheckin) return reply.code(400).send({ error: err.message });
        throw err;
      }
    });

    /**
     * Briefings beside the morning (ledger #146).
     *
     * The morning digest is deliberately not one of these: it is the briefing
     * everybody has, and moving it into a table nobody has filled in would
     * mean a fresh clone gets no morning at all.
     */
    app.get('/api/briefings', async () => ({
      briefings: briefings.list(),
      sources: SOURCES,
    }));

    app.post('/api/briefings', async (req, reply) => {
      const b = req.body as Record<string, unknown> | undefined;
      const words = typeof b?.['when'] === 'string' ? b['when'] : '';
      const expression = typeof b?.['expression'] === 'string' && b['expression'].trim()
        ? b['expression'].trim()
        // Words or cron, refusing what it cannot read — the same courtesy the
        // automation form got in D-60.
        : cronFromWords(words);

      if (!expression) {
        return reply.code(400).send({
          error: 'I could not tell when to send it. Try "every weekday at 6pm" or a cron expression.',
        });
      }

      try {
        const made = briefings.create({
          name: typeof b?.['name'] === 'string' ? b['name'] : '',
          expression,
          sources: Array.isArray(b?.['sources'])
            ? (b['sources'] as unknown[]).filter((s): s is string => typeof s === 'string')
            : [],
          ...(typeof b?.['channel'] === 'string' ? { channel: b['channel'] } : {}),
        });
        scheduler.syncCustomJobs();
        return { briefing: made };
      } catch (err) {
        if (err instanceof BadBriefing) return reply.code(400).send({ error: err.message });
        throw err;
      }
    });

    app.patch('/api/briefings/:id', async (req, reply) => {
      const { id } = req.params as { id: string };
      const b = req.body as { enabled?: unknown } | undefined;
      if (typeof b?.enabled !== 'boolean') {
        return reply.code(400).send({ error: 'Nothing to change.' });
      }
      if (!briefings.setEnabled(id, b.enabled)) {
        return reply.code(404).send({ error: 'No such briefing.' });
      }
      scheduler.syncCustomJobs();
      return { ok: true };
    });

    app.delete('/api/briefings/:id', async (req, reply) => {
      const { id } = req.params as { id: string };
      if (!briefings.remove(id)) return reply.code(404).send({ error: 'No such briefing.' });
      scheduler.syncCustomJobs();
      return { ok: true };
    });

    /**
     * A notes folder she should also read (ledger #157).
     *
     * Notes taken elsewhere and notes she holds were two piles, and the tool
     * that solves it properly — a plugin inside the editor — is a second
     * product. Pointing her at the vault merges them: an Obsidian or Logseq
     * folder is markdown on disk, which is what the Library already is.
     *
     * Read-only. Nothing writes there, and `removeArtifact` refuses the vault
     * outright: reading someone's notes is a convenience, deleting out of them
     * is a tool that eats your work.
     */
    app.get('/api/library/vault', async () => {
      const path = store.getSetting('library.vault');
      return {
        path,
        readable: path ? existsSync(path) : null,
      };
    });

    app.put('/api/library/vault', async (req, reply) => {
      const b = req.body as { path?: unknown } | undefined;
      const path = typeof b?.path === 'string' ? b.path.trim() : '';

      if (!path) {
        store.setSetting('library.vault', '');
        return { path: '', readable: null };
      }

      // Checked now rather than discovered by an empty Library later.
      if (!existsSync(path)) {
        return reply.code(400).send({ error: `There is nothing at ${path}.` });
      }
      if (!statSync(path).isDirectory()) {
        return reply.code(400).send({ error: 'That is a file. Point me at the folder.' });
      }

      store.setSetting('library.vault', path);
      store.appendAudit({ taskId: null, action: 'library.vault', detail: { path } });
      return { path, readable: true };
    });

    /**
     * Bringing in work tracked elsewhere (ledger #138).
     *
     * A paste rather than an integration: every task manager exports a
     * markdown checklist or a CSV, and reading those needs no account, no key
     * and no third party in the path.
     *
     * Previews by default. Importing forty items sight-unseen, with whatever
     * the parser made of their dates, is how a good list becomes a bad one in
     * a single click.
     */
    app.post('/api/todos/import', async (req, reply) => {
      const b = req.body as { source?: unknown; confirm?: unknown } | undefined;
      const source = typeof b?.source === 'string' ? b.source : '';
      if (!source.trim()) return reply.code(400).send({ error: 'Nothing to import.' });

      const found = parseImport(source);
      if (found.length === 0) {
        return reply.code(400).send({
          error: 'I could not find any tasks in that. A markdown checklist '
            + '("- [ ] something") or a CSV with a task column both work.',
        });
      }

      if (b?.confirm !== true) return { preview: found.slice(0, 100), count: found.length };

      let added = 0;
      for (const item of found.slice(0, 200)) {
        try {
          const due = item.dueAt ? new Date(item.dueAt) : undefined;
          todos.add({
            title: item.title,
            ...(item.priority ? { priority: item.priority } : {}),
            ...(due && !Number.isNaN(due.getTime()) ? { dueAt: due } : {}),
            ...(item.notes ? { notes: item.notes } : {}),
          });
          added += 1;
        } catch {
          // One unusable row must not lose the other thirty-nine.
        }
      }

      store.appendAudit({ taskId: null, action: 'todos.imported', detail: { added } });
      return { added, skipped: found.length - added };
    });

    /**
     * The morning, as something to listen to on a walk (D-101, ledger #260).
     *
     * Cleo has had a voice since D-23 and it reads a *note* — capped at 1,200
     * characters, which is what makes it a note. What she could not do is turn a
     * body of material into ten minutes worth listening to, which is the only
     * form in which any of this reaches somebody who is walking.
     *
     * The assembly is in `briefing.ts` and is the whole feature: addresses named
     * rather than spelled, parts announced so it can be followed without a
     * screen, and a budget that drops whole parts and **says which** rather than
     * stopping mid-sentence.
     *
     * The file lands in the Library like anything else she produces. No player,
     * no streaming: it is a WAV on disk that opens in whatever the owner already
     * uses, which is the same bargain the rest of the Library makes.
     */
    app.post('/api/briefing', async (req, reply) => {
      const b = req.body as { minutes?: unknown } | undefined;
      const budget = Number(b?.minutes);
      const minutes = Number.isFinite(budget) && budget > 0 ? Math.min(30, budget) : 10;

      const voice = await voiceCapability();
      if (voice.status !== 'ready') {
        /**
         * Absence is a state, not a failure (D-36).
         *
         * The script is still returned and still worth having — it is a readable
         * briefing whether or not this machine can speak it — so the answer says
         * what is missing rather than refusing the request.
         */
        return reply.code(409).send({
          error: 'reason' in voice && voice.reason
            ? voice.reason
            : 'This machine has no speech voice installed, so there is nothing to render with.',
        });
      }

      const parts: { title: string; text: string }[] = [];

      const digest = scheduler.previewDigest();
      if (!digest.quiet && digest.items.length > 0) {
        parts.push({
          title: 'Today',
          text: digest.items.map((i) => i.text).join('. '),
        });
      }

      const made = script(parts, minutes);
      const spoken = await render(made.said);
      if (!spoken) {
        return reply.code(502).send({ error: 'The voice produced nothing.' });
      }

      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const rel = join('briefings', `${stamp}.wav`);
      const full = join(WORKSPACE_DIR, rel);
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, spoken.wav);

      store.appendAudit({
        taskId: null,
        action: 'briefing.made',
        detail: { path: rel, minutes: made.minutes, leftOut: made.leftOut.length },
      });

      return {
        path: rel,
        minutes: Math.round(made.minutes * 10) / 10,
        // Returned as well as spoken: the same briefing is worth having as text
        // when there is a screen, and it is the only way to check what was said.
        said: made.said,
        leftOut: made.leftOut,
      };
    });

    /**
     * A draft you keep working on (D-99, ledger #258).
     *
     * Every long piece Cleo has written until now came back whole, once, in a
     * chat bubble. Revising meant asking again, getting the whole thing again,
     * and reading two versions against each other to find the three sentences
     * that moved — more work than making the edit by hand, which is why nobody
     * did it and why anything long got written somewhere else.
     *
     * The document persists and **the change is the output**. Every revision
     * keeps the text it replaced, so what comes back is a diff.
     */
    const draftShape = (
      d: {
        id: string; title: string; text: string; updatedAt: string;
        sources: { url: string; title: string }[] | null;
      },
    ): {
      id: string; title: string; updatedAt: string; words: number; sources: number;
    } => ({
      id: d.id,
      title: d.title,
      updatedAt: d.updatedAt,
      // A word count is the one number anybody wants about a draft, and it is
      // free. Characters are not a unit anybody writes in.
      words: d.text.split(/\s+/).filter(Boolean).length,
      // Marked in the list, not only when opened: which drafts came out of a
      // research run is the first thing you want to know about a list of them.
      sources: d.sources?.length ?? 0,
    });

    /**
     * Where else a message can go (ledger #156, #159).
     *
     * Both are output only, and the payload says so — a half-channel that
     * looked like a conversation would be worse than an honest one-way sink.
     */
    app.get('/api/sinks', async () => ({
      desktop: {
        enabled: store.getSetting('desktop.enabled') === 'true',
        available: process.platform === 'win32',
      },
      slack: { webhook: store.getSetting('slack.webhook') ? 'set' : '' },
    }));

    app.put('/api/sinks', async (req, reply) => {
      const b = req.body as { desktop?: unknown; slackWebhook?: unknown } | undefined;

      if (typeof b?.desktop === 'boolean') {
        store.setSetting('desktop.enabled', b.desktop ? 'true' : 'false');
      }

      if (typeof b?.slackWebhook === 'string') {
        const url = b.slackWebhook.trim();
        // Checked now rather than discovered when a notification goes missing
        // — or worse, goes somewhere else.
        if (url && !/^https:\/\/hooks\.slack\.com\//.test(url)) {
          return reply.code(400).send({
            error: 'That is not a Slack incoming-webhook address. It begins '
              + 'https://hooks.slack.com/.',
          });
        }
        store.setSetting('slack.webhook', url);
        store.appendAudit({
          taskId: null, action: 'sink.slack',
          // Whether one is set, never the URL: it is a credential.
          detail: { set: Boolean(url) },
        });
      }

      return { ok: true };
    });

    /** Sends one, so "is this working" is answered before it matters. */
    app.post('/api/sinks/:id/test', async (req, reply) => {
      const { id } = req.params as { id: string };
      const sink = id === 'desktop'
        ? new DesktopSink(() => store.getSetting('desktop.enabled') === 'true')
        : id === 'slack'
          ? new SlackSink(() => store.getSetting('slack.webhook') || null)
          : null;

      if (!sink) return reply.code(404).send({ error: 'No such place.' });

      const state = sink.capability();
      if (state.status !== 'ready') {
        return reply.code(409).send({ error: `${sink.label} is not set up yet.` });
      }

      const sent = await sink.send('A test from Cleopatra. If you can read this, it works.');
      return { sent };
    });

    /**
     * Plans waiting on the owner (ledger #123).
     *
     * Approving carries on the run that proposed it, by claude session id —
     * the same mechanism D-32 uses for an approval and D-72 for a shortlist.
     * The edited steps go with it, because editing is the entire point: a plan
     * you can only accept or reject is a confirmation dialog.
     */
    app.get('/api/plans', async () => ({ plans: plans.open().map(planPayload) }));

    app.post('/api/plans/:id/:verb', async (req, reply) => {
      const { id, verb } = req.params as { id: string; verb: string };
      const b = req.body as { steps?: unknown } | undefined;

      if (verb === 'abandon') {
        const dropped = plans.abandon(id);
        if (!dropped) return reply.code(404).send({ error: 'No such plan waiting.' });
        store.appendAudit({ taskId: dropped.taskId, action: 'plan.abandoned', detail: { id } });
        return { plan: planPayload(dropped) };
      }

      if (verb !== 'approve') return reply.code(404).send({ error: 'No such answer.' });

      const edited = Array.isArray(b?.steps)
        ? (b.steps as unknown[]).filter((s): s is string => typeof s === 'string')
        : undefined;

      const approved = plans.approve(id, edited);
      if (!approved) {
        return reply.code(400).send({
          error: 'No such plan waiting, or the edited steps are not a plan — '
            + 'between two and eight short lines.',
        });
      }

      store.appendAudit({
        taskId: approved.taskId, action: 'plan.approved',
        detail: { id, steps: approved.steps.length, edited: Boolean(edited) },
      });

      /**
       * Carried on in the background, like a chosen shortlist.
       *
       * The steps are sent back as the owner left them — including the ones
       * they changed, which is the whole reason this exists.
       */
      if (approved.claudeSessionId) {
        void agent.turn({
          prompt: 'The owner approved this plan. Follow it exactly as written here, '
            + 'including any changes they made:' + String.fromCharCode(10)
            + approved.steps.map((step: string, n: number) => `${n + 1}. ${step}`)
            .join(String.fromCharCode(10)),
          source: 'plan-resume',
          sessionKey: `task:${approved.taskId ?? approved.id}`,
          resumeSessionId: approved.claudeSessionId,
          jobProfile: null,
          taskId: randomUUID(),
          background: true,
        }).catch((err: unknown) => log.warn({ err }, 'plan: carrying on failed'));
      }

      return { plan: planPayload(approved) };
    });

    app.get('/api/pins', async () => ({ pins: readPins(store) }));

    /**
     * The brief you get on coming back (D-72).
     *
     * D-52 taught her to catch up on work missed over a restart and every run
     * leaves a record, so by then she did things unattended and kept a record
     * of them — and the owner arriving after a day was shown the same Home as
     * someone who had never left. The record existed; the arrival did not.
     *
     * The composition rules live in `jobs/away.ts` and are the digest's: five
     * lines, decisions first, and nothing at all when nothing happened.
     */
    app.get('/api/away', async () => {
      const seenAt = store.getSetting('seen.at');

      /**
       * Reads nothing when there is nothing to measure from.
       *
       * A fresh install is not an absence. The limits below are only so a long
       * absence does not read a whole table — everything is bounded again by
       * `since` inside `awayBrief`.
       */
      return {
        brief: awayBrief(gatherAway({
          seenAt,
          activities: seenAt ? store.listActivities(60) : [],
          watchChanges: seenAt ? store.watchChangesSince(seenAt) : [],
          trackers: seenAt ? trackers.settled(20) : [],
          approvalsPending: approvals.pending().length,
        }, new Date())),
      };
    });

    /**
     * Read it, and stop being told (D-72).
     *
     * Without this the brief stands until the owner happens to make some other
     * write, so someone who comes back and only *reads* keeps a five-hour-old
     * banner at the top of Home for the rest of the session. Mutating, so it
     * moves `seen.at` through the same hook everything else does.
     */
    app.post('/api/away/seen', async () => {
      store.setSetting('seen.at', new Date().toISOString());
      return { ok: true };
    });

    /**
     * What the rail shows (owner-reported).
     *
     * Twenty destinations is more than most people use, and the rail is full at
     * that number (D-20, amended twice). Rather than argue about which ones
     * everybody needs, the owner decides.
     *
     * **Hidden means off the rail, not gone.** ⌘K still finds them, `g x` still
     * goes there, and a link into one still works. A setting that made part of
     * the product unreachable would be a setting people are afraid to use — and
     * the two that would strand you, Home and Settings, cannot be hidden at
     * all: that rule lives in the dashboard, which is the only place that knows
     * what they are.
     */
    app.get('/api/nav', async () => ({ hidden: readHiddenNav(store) }));

    app.put('/api/nav', async (req, reply) => {
      const body = req.body as { hidden?: unknown } | undefined;
      const parsed = HiddenNav.safeParse(body?.hidden);
      if (!parsed.success) return reply.code(400).send({ error: 'That is not a list of screens.' });

      store.setSetting('nav.hidden', JSON.stringify(parsed.data));
      return { hidden: parsed.data };
    });

    /**
     * A bank export, read (D-93).
     *
     * Nothing is stored: the CSV is parsed, categorised against the owner's own
     * rules, compared with the months before it, and the answer comes back on
     * this response. Keeping a copy of somebody's transaction history would be
     * a much larger promise than "tell me what changed" needs, and the file is
     * already on their disk.
     */
    app.post('/api/ledger/read', { bodyLimit: 8 * 1024 * 1024 }, async (req, reply) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const csv = typeof body['csv'] === 'string' ? body['csv'] : '';
      if (!csv.trim()) return reply.code(400).send({ error: 'No export to read.' });

      const rulesRaw = Array.isArray(body['rules']) ? body['rules'] : [];
      const rules = rulesRaw
        .filter((r): r is { contains: string; category: string } =>
          typeof r === 'object' && r !== null
          && typeof (r as Record<string, unknown>)['contains'] === 'string'
          && typeof (r as Record<string, unknown>)['category'] === 'string')
        .slice(0, 100);

      const { entries, skipped } = parseLedger(csv);
      const sorted = categorise(entries, rules);
      const month = typeof body['month'] === 'string' && /^\d{4}-\d{2}$/.test(body['month'])
        ? body['month']
        : new Date().toLocaleDateString('en-CA', {
          timeZone: readPreferences(store).timezone,
        }).slice(0, 7);

      const moved = changes(sorted, month);
      return {
        month,
        read: sorted.length,
        // Named, never hidden: a row silently dropped is a total that quietly
        // stops being a total.
        skipped,
        uncategorised: sorted.filter((e) => !e.category).length,
        changes: moved,
        says: sayChanges(moved),
        /**
         * And what is left of each allowance (D-118).
         *
         * Computed here rather than on `/api/money` because the ledger is
         * stateless by design (D-93) — the CSV is read and reported, never
         * stored. So the only moment the spending exists is this request, and a
         * budget that lived anywhere else would be a budget with no spending in
         * it.
         */
        budget: budget(
          sorted.map((e) => ({
            date: e.date,
            category: e.category ?? 'uncategorised',
            money: readMoney(String(e.amount)) ?? { amount: e.amount, currency: null },
          })),
          JSON.parse(store.getSetting('money.allowances') ?? '{}') as Record<string, number>,
          month,
        ),
      };
    });

    app.get('/api/home/layout', async () => readHomeLayout(store));

    app.put('/api/home/layout', async (req, reply) => {
      const parsed = HomeLayout.safeParse(req.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({ error: 'That is not a Home layout.' });
      }
      store.setSetting('home.layout', JSON.stringify(parsed.data));
      return parsed.data;
    });

    app.put('/api/pins', async (req, reply) => {
      const body = req.body as { pins?: unknown } | undefined;
      const parsed = Pins.safeParse(body?.pins);
      if (!parsed.success) return reply.code(400).send({ error: 'That is not a list of pins.' });

      store.setSetting('home.pins', JSON.stringify(parsed.data));
      return { pins: parsed.data };
    });

    /**
     * The Library — everything she has made or kept that you can open (D-49).
     *
     * Files lived in two places and were listed in neither: `workspace_write`
     * put documents in the workspace, generated tools wrote into `tool-runs/`,
     * and finding any of it meant knowing the path. A workspace whose output you
     * cannot find produces write-only work.
     */
    app.get('/api/library', async () => ({ artifacts: await libraryListing.list(libraryRoots) }));

    /**
     * Opens one in whatever the owner normally uses.
     *
     * `child_process` and nothing else (D-26) — no GUI automation, no synthesised
     * clicks. Not `cmd /c start` any more: cmd read `&` in a file name as "and
     * then run" (round 2); the path now travels in the environment to
     * Invoke-Item -LiteralPath (util/open.ts).
     *
     * The path is resolved through `resolveArtifact`, which checks it against the
     * real filesystem. That check is the whole security boundary here: without
     * it this is an open-any-file endpoint wearing a list.
     */
    /**
     * Remove one artifact (D-58).
     *
     * The owner's own tidy-up. Not a tool: a run that can delete the owner's
     * files is a power with no compensating benefit, and D-03 would make every
     * deletion an approval cartouche, which is absurd for housekeeping.
     */
    app.delete('/api/library', async (req, reply) => {
      const q = req.query as { source?: string; path?: string };
      if (!q.source || !q.path) return reply.code(400).send({ error: 'Which artifact?' });
      try {
        removeArtifact(libraryRoots, q.source, q.path);
      } catch (err) {
        return reply.code(400).send({
          error: err instanceof Error ? err.message : 'That is not an artifact.',
        });
      }
      store.appendAudit({
        taskId: null, action: 'library.removed',
        detail: { source: q.source, path: q.path, by: 'owner' },
      });
      return { ok: true };
    });

    app.post('/api/library/open', async (req, reply) => {
      const body = req.body as { path?: unknown; source?: unknown } | undefined;
      const path = typeof body?.path === 'string' ? body.path : '';
      const source = body?.source === 'tool-runs' ? 'tool-runs' : 'workspace';

      let full: string;
      try {
        full = resolveArtifact(libraryRoots, source, path);
      } catch (err) {
        if (err instanceof NotAnArtifact) return reply.code(404).send({ error: err.message });
        throw err;
      }

      try {
        // Never `cmd /c start`: a file named `a&calc` ran calc (util/open.ts).
        await openPath(full);
      } catch (err) {
        return reply.code(500).send({
          error: `I could not open that: ${err instanceof Error ? err.message : String(err)}`,
        });
      }

      store.appendAudit({ taskId: null, action: 'library.open', detail: { source, path } });
      return { opened: true };
    });

    app.get('/api/digests', async () => ({ digests: store.listDigests(30) }));

    /**
     * Less of this, or more (D-72).
     *
     * `weighTopics` has been in the tree since the digest was written, tested
     * and imported by nothing: the arithmetic for a curate-for-tomorrow loop
     * with no way to give it a signal. D-70 gave per-source switches; this is
     * the finer grain §10 actually named.
     */
    app.post('/api/digests/feedback', async (req, reply) => {
      const body = req.body as { topic?: unknown; signal?: unknown } | undefined;
      const topic = typeof body?.topic === 'string' ? body.topic.trim() : '';
      const signal = body?.signal === 1 || body?.signal === -1 ? body.signal : null;

      if (!topic || signal === null) {
        return reply.code(400).send({ error: 'Say which topic, and more or less of it.' });
      }
      store.addDigestFeedback(topic, signal);
      return { ok: true };
    });

    app.get('/api/endpoints', async () => ({ endpoints: deps.endpointBook.list() }));

    app.post('/api/endpoints', async (req, reply) => {
      const body = req.body as {
        name?: unknown; url?: unknown; method?: unknown; description?: unknown;
      } | undefined;

      try {
        const endpoint = deps.endpointBook.add({
          name: String(body?.name ?? ''),
          url: String(body?.url ?? ''),
          method: String(body?.method ?? 'GET'),
          description: String(body?.description ?? ''),
        });
        store.appendAudit({
          taskId: null, action: 'endpoint.registered',
          detail: { name: endpoint.name, method: endpoint.method },
        });
        return { endpoint };
      } catch (err) {
        if (err instanceof InvalidEndpoint) return reply.code(400).send({ error: err.message });
        throw err;
      }
    });

    /**
     * Try an address before registering it (D-68).
     *
     * Watches got this in D-62 — see it before you agree to it — and endpoints
     * did not, so a typo in a URL was discovered by a run failing halfway
     * through doing something.
     *
     * A `HEAD`, and the status only. A response body is untrusted content
     * whoever serves it (D-49), and this is a check rather than a call: the
     * narrowest answer that settles the question.
     *
     * Some servers never answer a HEAD — the Apple chart feed the workflow
     * author proposed (D-151) hangs on one and answers a GET at once — so a
     * HEAD with no answer, or one refused as a method, is asked again as a
     * GET whose body is cancelled unread. Still the status only.
     */
    app.post('/api/endpoints/try', async (req, reply) => {
      const body = req.body as { url?: unknown } | undefined;
      const url = typeof body?.url === 'string' ? body.url.trim() : '';

      let parsed: URL;
      try {
        parsed = new URL(url);
      } catch {
        return reply.code(400).send({ error: 'That is not an address.' });
      }
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return reply.code(400).send({ error: 'An endpoint is http or https.' });
      }

      const probe = async (method: 'HEAD' | 'GET', ms: number): Promise<Response> => {
        const answer = await fetch(parsed.toString(), {
          method,
          // Not followed (D-69): the owner is checking *this* address, and a
          // silent hop would report on a different one.
          redirect: 'manual',
          signal: AbortSignal.timeout(ms),
        });
        await answer.body?.cancel().catch(() => {});
        return answer;
      };
      try {
        let res: Response;
        try {
          res = await probe('HEAD', 5_000);
          if (res.status === 405 || res.status === 501) res = await probe('GET', 8_000);
        } catch {
          res = await probe('GET', 8_000);
        }
        return {
          answered: true, status: res.status, ok: res.ok,
          ...(res.status >= 300 && res.status < 400
            ? { moved: res.headers.get('location') ?? true } : {}),
        };
      } catch (err) {
        return {
          answered: false,
          reason: err instanceof Error ? err.message : 'It did not answer.',
        };
      }
    });

    app.delete('/api/endpoints/:name', async (req, reply) => {
      const { name } = req.params as { name: string };
      if (!deps.endpointBook.remove(name)) {
        return reply.code(404).send({ error: 'No endpoint by that name.' });
      }
      return { ok: true };
    });

    /**
     * The MCP bridge (D-31).
     *
     * These two routes are the *only* way a spawned run reaches a capability, and
     * they sit outside the cookie-auth hook deliberately: the caller is a machine
     * presenting a run token, not a browser presenting a session. The token is
     * bound to a profile at mint time, so a subprocess cannot ask for a different
     * one — it does not get a say in what it is allowed to do.
     */
    const runGrant = (req: { headers: Record<string, unknown> }): ReturnType<RunGrants['resolve']> => {
      const header = String(req.headers['authorization'] ?? '');
      const token = header.startsWith('Bearer ') ? header.slice(7) : '';
      return grants.resolve(token);
    };

    app.post('/api/mcp/tools', async (req, reply) => {
      try {
        const grant = runGrant(req as never);
        return {
          tools: toolRegistry.toolsFor(grant.profile).map((t) => ({
            name: t.name,
            description: t.description,
            // Zod 4 generates this itself — no extra dependency, and no risk of a
            // converter drifting from the schema actually used for validation.
            inputSchema: z.toJSONSchema(t.input as never) as Record<string, unknown>,
          })),
        };
      } catch (err) {
        if (err instanceof UnknownRunToken) return reply.code(401).send({ error: err.message });
        throw err;
      }
    });

    app.post('/api/mcp/invoke', async (req, reply) => {
      let grant;
      try {
        grant = runGrant(req as never);
      } catch (err) {
        if (err instanceof UnknownRunToken) return reply.code(401).send({ error: err.message });
        throw err;
      }

      const body = req.body as { tool?: unknown; input?: unknown } | undefined;
      const tool = String(body?.tool ?? '');

      // Logged before invocation, so a call that takes something down still leaves
      // a record that it was attempted (Concerns §13).
      store.appendAudit({
        taskId: grant.taskId,
        action: 'mcp.invoke',
        detail: { tool, profile: grant.profile },
      });

      try {
        const result = await toolRegistry.invoke(tool, body?.input ?? {}, {
          profile: grant.profile,
          taskId: grant.taskId,
        });
        return { result };
      } catch (err) {
        if (err instanceof ToolNotAvailable || err instanceof InvalidToolInput) {
          // A refusal is a 200 with a reason: the model should read it and adapt,
          // not treat it as a transport fault and retry blindly.
          return { result: { refused: true, reason: err.message } };
        }
        return reply.code(500).send({ error: err instanceof Error ? err.message : String(err) });
      }
    });

    /**
     * Approvals (D-11, D-15).
     *
     * The list is rendered through the SAME renderer the chat channels use, so a
     * rule cannot be honoured in one surface and quietly dropped in another — the
     * exact-payload guarantee is the point of the whole tier, and it would be
     * worth nothing if the web view summarised instead.
     */
    app.get('/api/approvals', async () => {
      /**
       * The work that asked, alongside the request (D-49).
       *
       * The cartouche carries the exact payload (D-11) and nothing about where
       * it came from — so the owner sees a command and has to remember which of
       * the day's conversations wanted it. The last few steps before the request
       * are the missing half: they say what was being attempted, which is what
       * the decision actually turns on.
       */
      const context = (taskId: string | null) => {
        if (!taskId) return null;
        // By the task's own index, not a search of the last 200 per approval
        // on every navigation (performance audit, round 3).
        const activity = activities.forTask(taskId);
        if (!activity) return null;
        return {
          label: activity.label,
          kind: activity.kind,
          // The tail, not the head: the steps just before the request are the
          // ones that explain it.
          leadingTo: activity.steps.slice(-4).map((step) => step.text),
        };
      };

      return {
        // The dashboard gets the parts, not the chat channels' flat markdown —
        // it was rendering Telegram's backticks as literal characters and a
        // second copy of its own title. Same exact payload either way (D-11).
        approvals: approvals.pending().map((a) => ({
          id: a.id,
          ...cartoucheParts(a, DEFAULT_APPROVAL_TTL_MS),
          createdAt: a.createdAt,
          context: context(a.taskId),
        })),
        /**
         * What was already decided (D-62).
         *
         * The record existed — `decidedAt`, and the reason for a denial — and
         * no screen showed it. This is the tier-3 audit trail, wanted most
         * after something has gone wrong.
         *
         * The exact payload is deliberately **not** repeated here: D-11 makes
         * it the thing you approve, and a settled decision needs to be
         * recognisable, not re-approvable.
         */
        decided: approvals.decided().map((a) => ({
          id: a.id,
          // The tool it wanted, not the payload it was given. D-11 makes the
          // exact payload the thing you approve; a settled row needs to be
          // recognisable, not re-approvable.
          tool: a.tool,
          status: a.status,
          decidedAt: a.decidedAt?.toISOString() ?? null,
          reason: a.denialReason ?? null,
        })),
      };
    });

    app.post('/api/approvals/:id/:decision', async (req, reply) => {
      const { id, decision } = req.params as { id: string; decision: string };
      const body = req.body as { reason?: string } | undefined;

      try {
        const settled = decision === 'approve'
          ? approvals.approve(id)
          : approvals.deny(id, body?.reason ?? 'Denied from the dashboard.');
        // Rewrites the cartouche on every channel it was delivered to, then
        // resumes the run. Deciding in one surface has to settle it everywhere.
        void approvalFlow.afterWebDecision(settled);
        return { ok: true, resolved: renderResolved(settled) };
      } catch (err) {
        return reply.code(409).send({ error: err instanceof Error ? err.message : String(err) });
      }
    });

    /**
     * Quick links.
     *
     * Adding one fetches and classifies it, which can take a few seconds and can
     * fail in half a dozen ordinary ways. It never fails the request: an
     * unclassifiable link is still filed, under `unsorted`.
     */
    app.get('/api/links', async () => {
      /**
       * And which of them she has a copy of (D-109).
       *
       * Ages only, never the text: this is a list, and the payoff line is "the
       * page is gone, and there is a copy from March" rather than the copy.
       */
      const copies = store.snapshotAges();
      return {
        links: links.list().map((link) => {
          const copy = copies.get(link.id);
          return {
            ...link,
            ...(copy ? { copy } : {}),
            /**
             * How long it takes to read, where the length is actually known
             * (D-143).
             *
             * Only from a kept copy — the words were counted when the page was
             * fetched. Absent otherwise, because a made-up "5 min read" is the
             * kind of small confident lie that makes everything beside it less
             * believable.
             */
            ...(copy ? { minutes: readingMinutes(copy.words) } : {}),
          };
        }),
      };
    });

    /**
     * The copy itself (D-109).
     *
     * **Untrusted page text**, on its own endpoint so that is impossible to
     * forget. It is display-only: no MCP tool reads this table, it is absent
     * from search, and nothing composes it into a prompt — which is how §2's
     * rule is kept while the text still exists on the host.
     */
    app.get('/api/links/:id/copy', async (req, reply) => {
      const { id } = req.params as { id: string };
      const copy = store.snapshot(id);
      if (!copy) {
        return reply.code(404).send({ error: 'No copy of that one was ever kept.' });
      }
      return { copy };
    });

    /**
     * Filing a link is a background activity (issues 7 and 8).
     *
     * It fetches a page in a container and asks a local model about it, which is
     * seconds on a good day and a stalled tab on a bad one. The URL is validated
     * synchronously — a typo deserves an immediate refusal, not a card that
     * fails ten seconds later — and everything slow happens after the reply.
     */
    /**
     * Retagging, without re-filing (issue 4).
     *
     * A manual tag is something you think of later, and re-filing to store one
     * would re-fetch the page and re-run the classifier to save a word the owner
     * had already typed.
     */
    app.patch('/api/links/:id', async (req, reply) => {
      const { id } = req.params as { id: string };
      const body = req.body as { tags?: unknown; url?: unknown } | undefined;
      if (body?.tags === undefined && typeof body?.url !== 'string') {
        return reply.code(400).send({ error: 'Nothing to change.' });
      }

      /**
       * Correct the address (D-65).
       *
       * D-60 made a dead link visible and left it uncorrectable — the repair
       * for "it moved" was delete and re-add, losing the tags, the label and
       * the date. Seeing a problem you cannot fix is worse than not seeing it.
       */
      if (typeof body?.url === 'string') {
        try {
          if (!links.retarget(id, body.url)) {
            return reply.code(404).send({ error: 'No such link.' });
          }
        } catch (err) {
          return reply.code(400).send({
            error: err instanceof Error ? err.message : 'That is not an address I can keep.',
          });
        }
      }

      if (body?.tags !== undefined && !links.retag(id, body.tags as string | string[])) {
        return reply.code(404).send({ error: 'No such link.' });
      }
      return { ok: true };
    });

    app.post('/api/links', async (req, reply) => {
      const body = req.body as { url?: unknown; label?: unknown; tags?: unknown } | undefined;
      const url = typeof body?.url === 'string' ? body.url.trim() : '';
      const label = typeof body?.label === 'string' && body.label.trim() ? body.label.trim() : undefined;
      // Owner-authored, so it is taken as typed and only normalised (issue 4).
      const tags = normaliseTags(
        Array.isArray(body?.tags) || typeof body?.tags === 'string'
          ? body.tags as string | string[]
          : undefined,
      );
      if (!url) return reply.code(400).send({ error: 'A link needs a URL.' });

      let host: string;
      try {
        const parsed = new URL(url);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
          return reply.code(400).send({ error: `${parsed.protocol} is not a scheme Cleopatra will open.` });
        }
        host = parsed.host;
      } catch {
        return reply.code(400).send({ error: `"${url}" is not a URL I can open.` });
      }

      const activity = activities.run(
        { kind: 'link.add', label: `Filing ${host}` },
        async (report) => {
          const link = await links.add({
            url, ...(label ? { label } : {}), tags, onStep: report,
          });
          return {
            detail: link.classified
              ? `Filed under ${link.category} as ${link.service}.`
              : 'Could not read the page — filed under unsorted.',
            ref: link.id,
          };
        },
      );
      return { activity };
    });

    app.delete('/api/links/:id', async (req, reply) => {
      const { id } = req.params as { id: string };
      if (!links.remove(id)) return reply.code(404).send({ error: 'No such link.' });
      return { ok: true };
    });

    /**
     * Tools the owner had generated (D-43).
     *
     * The spec is returned, never rendered as markup — Cleopatra draws the form
     * from `inputs` with her own components. `code` is included because the owner
     * is entitled to read what they are about to run.
     */
    /**
     * The engine switch, and how much window is left (D-09 as amended).
     *
     * One endpoint for both because they are one decision: the reason to switch
     * to the local model is that the Claude window is nearly spent, and a
     * switcher that cannot show you that is a setting rather than a control.
     */
    app.get('/api/engine', async () => {
      const windows = governor.windows();
      const decision = agent.admit(false);

      return {
        mode: store.getSetting('engine.mode') ?? 'subscription',
        engines: (['claude-subscription', 'local'] as const).map((name) => ({
          id: name,
          label: engines.get(name).label,
          state: engines.get(name).capability().status,
          /** Whether choosing this one spends the windows below. */
          spendsQuota: name !== 'local',
        })),
        /**
         * ollama, as a service the owner can act on.
         *
         * The Settings screen reported the local engine as `ready` or not and
         * stopped there, which left the one useful state — **installed on this
         * machine, and not running** — indistinguishable from "you do not have
         * ollama". Those want completely different things from the reader, and
         * only one of them is a button.
         */
        ollama: {
          /** Where it is expected to be answering. */
          url: engineConfig.ollamaUrl,
          reachable: engineConfig.ollamaReachable === true,
          /** Seen on this machine, so there is something to start. */
          installed: ollamaStarter.installed(),
          /** Installed, local, and not up: the button's condition. */
          canStart: ollamaStarter.canStart() && engineConfig.ollamaReachable !== true,
          /** The background loop has run out of attempts and stopped trying. */
          gaveUp: engineConfig.ollamaStartFailed === true,
        },
        quota: {
          windows: windows.map((w) => ({
            type: w.rateLimitType,
            status: w.status,
            resetsAt: w.resetsAt,
            isUsingOverage: w.isUsingOverage,
          })),
          /**
           * How it is going, in the terms actually available (D-49).
           *
           * Not a percentage: the rate-limit event carries no remaining-quota
           * number, and inventing a denominator is the mistake this file's
           * history is a record of. Burn rate against the reset clock answers
           * the question the owner asks without pretending to know the limit.
           */
          forecast: governor.forecast(),
          // Present while there is pressure and headroom; nothing is held back.
          warning: decision.warning ?? null,
          // True only when a window is genuinely spent.
          blocked: !decision.admit,
          reason: decision.reason ?? null,
        },
      };
    });

    /**
     * Start ollama, because the owner asked (D-51).
     *
     * The background loop already does this on its own schedule and gives up
     * after five attempts. This is the same act with the back-off ignored: a
     * person pressing a button has just done something about whatever was
     * wrong, and making them wait out a counter nobody can see reads as being
     * ignored.
     *
     * A session route, never a run token. A sandboxed run that can start
     * daemons on the host is not sandboxed (D-01, D-02).
     */
    app.post('/api/engine/ollama/start', async (_req, reply) => {
      if (!ollamaStarter.installed()) {
        return reply.code(400).send({
          error: 'I cannot find ollama on this machine. Install it and it will be picked up.',
        });
      }
      if (!ollamaStarter.canStart()) {
        return reply.code(400).send({
          error: 'The local engine points at another machine, so there is nothing here to start.',
        });
      }

      const outcome = await ollamaStarter.startNow();
      // Give it a moment to bind before answering, so the screen's next read is
      // the truth rather than the state it was in when the button was pressed.
      await new Promise((r) => setTimeout(r, 1_500));
      await probeLocalEngine(engineConfig);

      store.appendAudit({
        taskId: null, action: 'engine.ollama.start', detail: { outcome, by: 'owner' },
      });
      return { outcome, reachable: engineConfig.ollamaReachable === true };
    });

    app.put('/api/engine', async (req, reply) => {
      const body = req.body as { mode?: unknown } | undefined;
      const mode = typeof body?.mode === 'string' ? body.mode : '';
      const allowed = ['auto', 'subscription', 'claude-subscription', 'local'];
      if (!allowed.includes(mode)) {
        return reply.code(400).send({ error: `"${mode}" is not an engine I have.` });
      }

      // Refused rather than accepted-and-ignored: silently falling back to the
      // subscription would leave the switch reading "Local" while every run went
      // to Claude, which is the opposite of what someone flips it for.
      if (mode === 'local' && engines.get('local').capability().status !== 'ready') {
        return reply.code(400).send({
          error: 'The local model is not reachable — start ollama, then switch.',
        });
      }

      store.setSetting('engine.mode', mode);
      store.appendAudit({ taskId: null, action: 'engine.mode', detail: { mode } });
      return { mode };
    });

    app.get('/api/tools', async () => ({ tools: generatedTools.list() }));

    /**
     * What a chat may be told to use (issue 3).
     *
     * Built from what exists rather than hardcoded in the UI: an engine that is
     * not ready, or a skill nobody has written, must not be offered. A picker
     * listing choices that fail is worse than one with fewer entries.
     */
    app.get('/api/run-options', async () => {
      const engineStates = (['claude-subscription', 'local'] as const).map((name) => ({
        id: name,
        label: engines.get(name).label,
        state: engines.get(name).capability().status,
      }));

      return {
        // "Auto" first, and the standing setting alongside, so the picker can
        // show what it would do if left alone.
        mode: store.getSetting('engine.mode') ?? 'subscription',
        engines: [{ id: AUTO, label: 'Auto — whatever is set', state: 'ready' }, ...engineStates],
        models: modelChoices('claude-subscription'),
        localModels: modelChoices('local'),
        efforts: effortChoices(),
        // Only the ones this machine actually has on disk.
        skills: skills.all().map((skill) => ({
          name: skill.name, appliesTo: skill.appliesTo, profile: skill.profile,
        })),
        // Named by profile, because which tools exist depends on which profile
        // the message lands in — and that is not known until it is sent.
        tools: (['host-work', 'web-research', 'code-work'] as const).map((profile) => ({
          profile,
          names: toolRegistry.qualifiedNames(profile),
        })),
      };
    });

    /**
     * Writing a tool takes minutes, so it cannot live inside the request.
     *
     * This was the exact complaint: hit "Add tool", reload before it finished,
     * and the work died with the socket. It now runs as an activity — the reply
     * is the record, the generation continues, and the page picks it back up
     * from the feed (issue 8).
     */
    app.post('/api/tools', async (req, reply) => {
      const body = req.body as { request?: unknown } | undefined;
      const request = typeof body?.request === 'string' ? body.request.trim() : '';
      if (!request) return reply.code(400).send({ error: 'Describe what the tool should do.' });

      const activity = activities.run(
        { kind: 'tool.generate', label: request.slice(0, 80) },
        async (report) => {
          report('Working out what it needs');
          const spec = await toolGenerator.generate({
            request,
            taskId: randomUUID(),
            existing: generatedTools.list().map((t) => t.name),
            onStep: report,
          });

          report(`Checking ${spec.name} over`);
          // Saved only after it parses. A tool with a plausible name and a broken
          // program is worse than none: it looks finished until it is needed.
          const saved = generatedTools.save(spec);
          return { detail: `${saved.name} is ready.`, ref: saved.name };
        },
      );
      return { activity };
    });

    /**
     * Editing what a tool asks for, without rewriting it (issue 1).
     *
     * The generator decides which fields are required, and it over-declares —
     * it cannot know that the owner never has a value for "delimiter". Before
     * this, the only way to loosen a field was to describe the whole tool again
     * and hope for a different answer.
     *
     * Only `inputs` and `description` move. `code`, `name` and `language` are
     * the tool; changing those here would be editing a program through a form.
     */
    /**
     * Write it again, under the same name (D-68).
     *
     * `PATCH` could already revise a tool's inputs and description — what it
     * *says* it does — and never its code. So the fix for a near-miss was a
     * second tool with a second name, and the first one stayed on the list
     * being not quite right forever.
     *
     * The old spec's name is held, so the thing the owner has already used in
     * conversation keeps working. `existing` excludes it for the same reason:
     * the generator must be free to reuse the name it is replacing.
     */
    app.post('/api/tools/:name/regenerate', async (req, reply) => {
      const { name } = req.params as { name: string };
      const previous = generatedTools.get(name);
      if (!previous) return reply.code(404).send({ error: 'No such tool.' });

      const body = req.body as { request?: unknown } | undefined;
      const request = typeof body?.request === 'string' ? body.request.trim() : '';
      if (!request) return reply.code(400).send({ error: 'Say what it should do differently.' });

      const activity = activities.run(
        { kind: 'tool.generate', label: `Rewriting ${name}` },
        async (report) => {
          report('Working out what it needs');
          const spec = await toolGenerator.generate({
            request,
            taskId: randomUUID(),
            existing: generatedTools.list().map((t) => t.name).filter((n) => n !== name),
            onStep: report,
          });

          report(`Checking ${name} over`);
          // Under the old name, so anything that already refers to it keeps
          // working. Saved only after it parses, like a first generation.
          const saved = generatedTools.save({ ...spec, name });
          return { detail: `${saved.name} is rewritten.`, ref: saved.name };
        },
      );
      return { activity };
    });

    app.patch('/api/tools/:name', async (req, reply) => {
      const { name } = req.params as { name: string };
      const spec = generatedTools.get(name);
      if (!spec) return reply.code(404).send({ error: 'No such tool.' });

      const body = req.body as { inputs?: unknown; description?: unknown } | undefined;
      const candidate = {
        ...spec,
        ...(body?.inputs !== undefined ? { inputs: body.inputs } : {}),
        ...(typeof body?.description === 'string' ? { description: body.description } : {}),
      };

      const parsed = ToolSpec.safeParse(candidate);
      if (!parsed.success) {
        return reply.code(400).send({
          error: parsed.error.issues
            .map((i) => `${i.path.join('.') || '(root)'} — ${i.message}`).join('; '),
        });
      }

      // An edited input list must still describe what the program reads. Renaming
      // a field would leave the code opening a file that is never written.
      const before = spec.inputs.map((i) => i.name).sort().join(',');
      const after = parsed.data.inputs.map((i) => i.name).sort().join(',');
      if (before !== after) {
        return reply.code(400).send({
          error: 'The program reads these inputs by name, so the names cannot change here. '
            + 'Labels and whether a field is optional can.',
        });
      }

      return { tool: generatedTools.save(parsed.data) };
    });

    app.post('/api/tools/:name/run', async (req, reply) => {
      const { name } = req.params as { name: string };
      const spec = generatedTools.get(name);
      if (!spec) return reply.code(404).send({ error: 'No such tool.' });

      const body = req.body as { values?: Record<string, unknown> } | undefined;
      const values: Record<string, ToolValue> = {};
      for (const input of spec.inputs) {
        const raw = body?.values?.[input.name];
        if (raw === undefined || raw === null || raw === '') continue;
        // A file arrives base64-encoded in JSON: no multipart parser, and the
        // same encoding the sandbox already speaks.
        values[input.name] = input.kind === 'file'
          ? Buffer.from(String(raw), 'base64')
          : (raw as string | number);
      }

      /**
       * Refused before anything is started, with the fields named.
       *
       * A 400 carrying `fields` is what lets the form put each message beside
       * the input it belongs to. The old behaviour — one unnamed "Missing input"
       * after the run had already been recorded as an activity — left the owner
       * guessing which of four boxes was wrong, and left a failed activity
       * behind for a mistake nothing had acted on yet.
       */
      const problems = validateValues(spec, values);
      if (!problems.ok) {
        return reply.code(400).send({
          error: Object.values(problems.fields).join(' '),
          fields: problems.fields,
        });
      }

      // Recorded as an activity as well as returned. A tool run is short enough
      // to await, but it still belongs in "what happened today". Named from
      // the start, so a page reloaded mid-run sees it is going (round 3).
      const activity = activities.start({ kind: 'tool.run', label: `Running ${name}`, ref: name });
      const result = await generatedTools.run(name, values);
      /*
       * Kept, not only returned (owner report, round 3): the answer went back
       * to the request that asked and nowhere else, so a page refreshed or
       * closed during the run lost it though the run went on. The text is
       * capped; a file result stays in tool-runs and is downloaded by run id.
       */
      store.setSetting(`tool.lastRun.${name}`, JSON.stringify({
        ...result, ...(result.text !== undefined ? { text: result.text.slice(0, 64_000) } : {}), at: new Date().toISOString(),
      }));
      store.appendAudit({
        taskId: null, action: 'tool.run',
        detail: { tool: name, ok: result.ok, durationMs: result.durationMs },
      });

      if (result.ok) {
        activities.finish(activity.id, {
          detail: `Done in ${(result.durationMs / 1000).toFixed(1)}s.`, ref: name,
        });
      } else {
        activities.fail(activity.id, result.error ?? 'It did not run.');
      }
      return { result, activityId: activity.id };
    });

    /** The last run of a tool, for a page that did not start it (round 3). */
    app.get('/api/tools/:name/last', async (req, reply) => {
      const { name } = req.params as { name: string };
      if (!generatedTools.get(name)) return reply.code(404).send({ error: 'No such tool.' });
      const kept = store.getSetting(`tool.lastRun.${name}`);
      if (!kept) return { result: null };
      try { return { result: JSON.parse(kept) as unknown }; } catch { return { result: null }; }
    });

    /** The result of a run, handed back as a download. */
    app.get('/api/tools/:name/result/:runId', async (req, reply) => {
      const { name, runId } = req.params as { name: string; runId: string };
      const file = generatedTools.resultPath(name, runId);
      if (!file) return reply.code(404).send({ error: 'No such result.' });

      return reply
        .header('content-type', 'application/octet-stream')
        .header('content-disposition', `attachment; filename="${name}-result"`)
        .send(readFileSync(file));
    });

    app.delete('/api/tools/:name', async (req, reply) => {
      const { name } = req.params as { name: string };
      if (!generatedTools.remove(name)) return reply.code(404).send({ error: 'No such tool.' });
      return { ok: true };
    });

    // ---- conversations ---------------------------------------------------------

    app.get('/api/conversations', async () => ({ conversations: chats.list() }));

    app.get('/api/conversations/:id', async (req, reply) => {
      const { id } = req.params as { id: string };
      const conversation = chats.get(id);
      if (!conversation) return reply.code(404).send({ error: 'No such conversation.' });
      return { conversation, messages: chats.messages(id) };
    });

    app.post('/api/conversations', async (_req, reply) => {
      try {
        return { conversation: chats.open({ surface: 'web' }) };
      } catch (err) {
        return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
      }
    });

    app.patch('/api/conversations/:id', async (req, reply) => {
      const { id } = req.params as { id: string };
      const body = req.body as { title?: unknown } | undefined;
      if (!chats.rename(id, String(body?.title ?? ''))) {
        return reply.code(400).send({ error: 'A conversation needs a title.' });
      }
      return { ok: true };
    });

    /**
     * Keep a conversation as a document (D-62).
     *
     * A chat that turned into something worth having existed only as a chat —
     * the Library held artifacts a *tool* or an automation wrote, and nothing
     * the two of you worked out together. "Reach" is one of the three nouns
     * and this was the gap in it: you could find the conversation again, and
     * not take it anywhere.
     *
     * Written into the workspace, so it is an ordinary artifact from that
     * moment on: searchable, removable, and openable in whatever the owner
     * already uses (D-58, and the reason there is no viewer).
     */
    /**
     * Try a different direction from here (D-72).
     *
     * Chat was one line with no branches. A conversation that had gone
     * somewhere useful and then somewhere wrong could be continued or deleted,
     * and going back to the good part meant retyping it.
     *
     * `through` is the message to split at, inclusive. Without it the whole
     * conversation is carried, which is the "carry on from here, differently"
     * case and the one the button on the list does.
     */
    app.post('/api/conversations/:id/fork', async (req, reply) => {
      const { id } = req.params as { id: string };
      const body = req.body as { through?: unknown } | undefined;
      const through = typeof body?.through === 'string' ? body.through : null;

      const forked = chats.fork(id, through);
      if (!forked) {
        return reply.code(404).send({
          error: through
            ? 'No such conversation, or no such message in it.'
            : 'No such conversation.',
        });
      }

      store.appendAudit({
        taskId: null, action: 'conversation.forked',
        detail: { from: id, to: forked.id, through },
      });
      return { conversation: forked };
    });

    app.post('/api/conversations/:id/keep', async (req, reply) => {
      const { id } = req.params as { id: string };
      const conversation = chats.get(id);
      if (!conversation) return reply.code(404).send({ error: 'No such conversation.' });

      const messages = chats.messages(id);
      if (messages.length === 0) {
        return reply.code(400).send({ error: 'That conversation is empty.' });
      }

      const day = new Date().toISOString().slice(0, 10);
      const slug = conversation.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 60)
        || 'conversation';
      const dir = join(WORKSPACE_DIR, 'conversations');
      mkdirSync(dir, { recursive: true });

      /**
       * A second keep does not overwrite the first (D-64).
       *
       * The path was `slug-YYYY-MM-DD.md` and nothing checked it. Keeping a
       * conversation, talking further, and keeping it again silently replaced
       * the earlier copy — which is the one thing a Library must never do to
       * something the owner asked it to hold.
       */
      let path = join(dir, `${slug}-${day}.md`);
      for (let n = 2; existsSync(path) && n < 100; n += 1) {
        path = join(dir, `${slug}-${day}-${n}.md`);
      }

      const body = [
        `# ${conversation.title}`,
        '',
        ...messages.map((m) => `**${m.role === 'user' ? 'You' : 'Cleopatra'}**\n\n${m.text}\n`),
      ].join('\n');
      writeFileSync(path, body, 'utf8');

      store.appendAudit({
        taskId: null, action: 'conversation.kept',
        detail: { id, path: relative(WORKSPACE_DIR, path) },
      });
      return { kept: true, path: relative(WORKSPACE_DIR, path) };
    });

    app.delete('/api/conversations/:id', async (req, reply) => {
      const { id } = req.params as { id: string };
      if (!chats.remove(id)) return reply.code(404).send({ error: 'No such conversation.' });
      return { ok: true };
    });

    // ---- activities: what is happening, and what happened ----------------------

    app.get('/api/activities', async () => ({ activities: activities.list() }));

    /**
     * The live feed.
     *
     * Server-sent events rather than a websocket: this is strictly one-way, and
     * SSE reconnects by itself, which is exactly what a dashboard left open on a
     * second monitor overnight needs.
     *
     * Registered before `/api/activities/:id` on purpose. Fastify's router would
     * otherwise be free to read "stream" as an id.
     */
    app.get('/api/activities/stream', async (req, reply) => {
      reply.raw.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
        // A proxy that buffers turns a live feed into a batch delivered at the end.
        'X-Accel-Buffering': 'no',
      });

      const write = (activity: unknown): void => {
        reply.raw.write(`data: ${JSON.stringify(activity)}\n\n`);
      };
      // Replay what is already going, so a page opened mid-flight is not blank.
      for (const activity of activities.list(20).reverse()) write(activity);

      const unsubscribe = activities.subscribe(write);
      // A comment frame stops an intermediary closing an idle connection.
      const heartbeat = setInterval(() => reply.raw.write(': keepalive\n\n'), 25_000);

      req.raw.on('close', () => {
        clearInterval(heartbeat);
        unsubscribe();
      });
      // Never resolves: the reply IS the stream, and returning would end it.
      await new Promise(() => {});
    });

    /**
     * Back up now (issue 1).
     *
     * Backups were nightly-only, so configuring one produced no visible effect
     * until 3 a.m. — indistinguishable from it not working at all. This is the
     * button that proves it, and it reports the real reason when it fails.
     */
    app.post('/api/backup', async () => {
      const activity = activities.run({ kind: 'backup', label: 'Backing up' }, async (report) => {
        report(sync.kind === 'git' ? 'Staging documents' : 'Checking what is configured');
        const result = await sync.push('Backup, on request');
        store.setSetting('backup.last', JSON.stringify({
          at: new Date().toISOString(), pushed: result.pushed, reason: result.reason,
        }));
        // A push that changed nothing is a success with nothing to say rather
        // than a failure — but it still has to say which of the two it was.
        return { detail: result.reason };
      });
      return { activity };
    });

    /**
     * Preferences (the last of `cleopatra-decisions.md`'s open config items).
     *
     * A restart is required for the schedule to move, and the reply says so
     * rather than letting the owner discover it by the digest arriving at the
     * old time. Croner holds the expression from construction; rebuilding the
     * scheduler live to save a restart would be a lot of moving parts for a
     * setting changed roughly once.
     */
    app.get('/api/preferences', async () => ({ preferences: readPreferences(store) }));

    app.put('/api/preferences', async (req, reply) => {
      try {
        const preferences = writePreferences(store, req.body);
        store.appendAudit({ taskId: null, action: 'preferences.set', detail: preferences });
        return {
          preferences,
          restartRequired: true,
          note: 'Saved. Quiet hours apply now; the digest moves after a restart.',
        };
      } catch (err) {
        return reply.code(400).send({
          error: err instanceof Error
            ? 'That is not a time or a timezone I can use.'
            : String(err),
        });
      }
    });

    app.get('/api/secrets', async () => ({
      // Names and timestamps only. Values are write-only in the UI, never
      // displayed back — not even masked with a reveal (Design §8).
      secrets: secrets.list(),
    }));

    void log;

    // Built UI, when it exists. Absent in development, where Vite serves it.
    const publicDir = fileURLToPath(new URL('./public', import.meta.url));
    if (existsSync(publicDir)) {
      void app.register(fastifyStatic, { root: publicDir });
      app.setNotFoundHandler((req, reply) => {
        if (req.url.startsWith('/api/')) return reply.code(404).send({ error: 'not found' });
        return reply.sendFile('index.html');
      });
    }

    void actualPortRef;
    return app;
  }

  baseUrl(): string {
    return `http://127.0.0.1:${this.port}`;
  }

  boundAddresses(): string[] {
    return [...this.addresses];
  }

  bindPlan(): BindPlan {
    return this.plan;
  }

  async stop(): Promise<void> {
    // Order matters: stop making new work before tearing down what serves it.
    for (const timer of this.timers) clearInterval(timer);
    this.scheduler.stop();
    for (const adapter of this.adapters) await adapter.stop().catch(() => { /* already down */ });
    await this.app.close();
    this.store.close();
    this.lock.release();
  }
}
