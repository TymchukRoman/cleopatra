import Fastify, { type FastifyInstance } from 'fastify';
import fastifyStatic from '@fastify/static';
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import fastifyCookie from '@fastify/cookie';
import fastifyWebsocket from '@fastify/websocket';
import { WORKSPACE_DIR } from './runner/run.js';
import { ApprovalBook, DEFAULT_APPROVAL_TTL_MS } from './tiers/approvals.js';
import { RevertBook } from './tiers/revert.js';
import { renderCartouche, renderResolved, cartoucheParts } from './channels/cartouche.js';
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
import { QuotaGovernor } from './quota/governor.js';
import { ToolRegistry, ToolNotAvailable, InvalidToolInput } from './mcp/tools.js';
import { z } from 'zod';
import { hashPassword, verifyPassword, MIN_PASSWORD_LENGTH } from './http/password.js';
import { SessionStore, DEFAULT_SESSION_TTL_MS } from './http/session.js';
import { SECRET_NAMES, type SecretName } from './secrets/secret-store.js';
import { resolve, dirname } from 'node:path';
import { networkInterfaces } from 'node:os';
import { join } from 'node:path';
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
import { LinkBook } from './links/links.js';
import { ToolExecutor } from './tools-creator/execute.js';
import { GeneratedTools } from './tools-creator/registry.js';
import { ToolGenerator, GenerationFailed } from './tools-creator/generate.js';
import { registerToolCreationTools } from './tools-creator/tool-tools.js';
import { ToolSpec, validateValues, type ToolValue } from './tools-creator/spec.js';
import { RunOptionsChoice, modelChoices, effortChoices, AUTO } from './router/run-options.js';
import { normaliseTags } from './links/tags.js';
import { RepoBook, NotARepository } from './repos/repos.js';
import { registerRepoTools } from './repos/repo-tools.js';
import { Watcher, isWatchable } from './jobs/watcher.js';
import { WatchSpec, describeWatch } from './jobs/watch-spec.js';
import {
  JobBook, InvalidSchedule, TooManyJobs, describeSchedule, DELIVERIES,
} from './jobs/job-book.js';
import {
  setJobEnabled, setJobExpression, clearJobExpression, EssentialJob,
} from './jobs/job-settings.js';
import { registerAutomationTools } from './jobs/automation-tools.js';
import { ProjectBook } from './projects/projects.js';
import { registerProjectTools } from './projects/project-tools.js';
import { ActivityBook } from './activity/activity.js';
import { describeStep } from './activity/describe.js';
import { describeStop, describeReceipt, isFault } from './activity/receipt.js';
import { voiceCapability } from './channels/speak.js';
import { ChatBook } from './chat/chat.js';
import { Workflow } from './agents/workflow.js';
import { WebFetch } from './mcp/fetch-tool.js';
import { OmniRoute } from './engines/omniroute.js';
import { LocalModel } from './engines/local.js';
import { MemoryStore } from './memory/memory-store.js';
import { SessionModel } from './memory/sessions.js';
import { ProposalBook } from './memory/proposals.js';
import { SkillLibrary } from './quality/skills.js';
import { TrackerBook } from './jobs/followups.js';
import { resolveSync, type StorageSync } from './sync/storage-sync.js';
import { readPreferences, writePreferences, digestExpression } from './store/preferences.js';
import { search, searchMemory, type ResultKind } from './store/search.js';
import { listArtifacts, resolveArtifact, NotAnArtifact } from './library/library.js';
import { NAMESPACES, type NamespaceName } from './memory/memory-store.js';
import { Agent } from './agent/agent.js';
import { ApprovalFlow } from './agent/approval-flow.js';
import { Scheduler } from './agent/scheduler.js';
import { resolveBindAddresses, findTailscaleIp, type BindPlan } from './http/bind.js';
import { InstanceLock } from './http/lock.js';
import { logonState, serviceInstall, serviceUninstall } from './cli/service.js';
import { launchDetached, shutdownWithin } from './cli/restart.js';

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
import { execFileSync } from 'node:child_process';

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
 * The first http(s) URL in a piece of text, if there is one.
 *
 * Parsed rather than pattern-matched, the same rule `WebFetch` and the palette
 * both follow: `file:` and `javascript:` are not schemes anything here opens,
 * and a regex over the string misses the encodings that make that interesting.
 */
function firstUrl(text: string): string | null {
  for (const word of text.split(/\s+/)) {
    try {
      const url = new URL(word);
      if (url.protocol === 'http:' || url.protocol === 'https:') return url.toString();
    } catch { /* not this one */ }
  }
  return null;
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
  kind: z.enum(['watch', 'link', 'job', 'project', 'repo', 'tool']),
  label: z.string().min(1).max(120),
  /** A hash route. Validated as one so a pin cannot become an off-site link. */
  href: z.string().min(2).max(200).regex(/^#\//),
})).max(6);

function readPins(store: Store): z.infer<typeof Pins> {
  const raw = store.getSetting('home.pins');
  if (!raw) return [];
  try {
    const parsed = Pins.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : [];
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
  proposals: ProposalBook;
  trackers: TrackerBook;
  memory: MemoryStore;
  scheduler: Scheduler;
  skills: SkillLibrary;
  links: LinkBook;
  generatedTools: GeneratedTools;
  toolGenerator: ToolGenerator;
  repos: RepoBook;
  projects: ProjectBook;
  activities: ActivityBook;
  chats: ChatBook;
  sync: StorageSync;
  workflow: Workflow;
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
}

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
    const bus = new EventBus();
    const queue = new TaskQueue(store, bus);
    const capabilities = new CapabilityRegistry();
    const prefs = readPreferences(store);
    const timezone = prefs.timezone;

    const telegram = new TelegramAdapter(secrets);
    const discord = new DiscordAdapter(secrets);
    const sandbox = new SandboxRuntime();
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
      omnirouteUrl: secrets.get('omniroute.baseUrl'),
      omnirouteToken: secrets.get('omniroute.token'),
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
    void probeLocalEngine(engineConfig);
    const shimTimer = setInterval(() => void probeLocalEngine(engineConfig), 60_000);
    // Never the reason the process stays alive.
    shimTimer.unref();
    const omniroute = new OmniRoute({
      baseUrl: secrets.get('omniroute.baseUrl'),
      token: secrets.get('omniroute.token'),
    });
    const localModel = new LocalModel({ baseUrl: engineConfig.ollamaUrl });
    const links = new LinkBook({ store, model: localModel, web: new WebFetch(sandbox) });
    const projects = new ProjectBook(store, links);

    // Memory lives beside the database, as plaintext markdown: it is the tier that
    // goes to git in the clear, so its history has to be reviewable as diffs (D-06).
    const memory = new MemoryStore(join(options.stateDir, 'memory'));
    const skills = new SkillLibrary(join(options.stateDir, 'skills'));
    const loaded = skills.load();
    const proposals = new ProposalBook(store, memory);
    const sessions = new SessionModel(store, { idleExpiryMs: 6 * 60 * 60 * 1000 });
    const trackers = new TrackerBook(store);
    // The owner's own automations (D-49).
    const jobBook = new JobBook(store, timezone);
    const reverts = new RevertBook();

    const approvals = new ApprovalBook(store, {
      ttlWakingMs: DEFAULT_APPROVAL_TTL_MS,
      quietHours: { start: prefs.quietStart, end: prefs.quietEnd, timezone },
    });

    Gateway.registerCapabilities(capabilities, secrets, telegram, discord, store, sandbox, sync);

    // Optional engines. Cached rather than probed on read: the registry is
    // synchronous and OmniRoute takes about a minute to warm its catalog.
    capabilities.register('engine.omniroute', 'OmniRoute', () => omniroute.lastKnown());
    capabilities.register('engine.local', 'Local model', () => localModel.capability());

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
     * Her voice (roadmap 5.9, D-23). Cached like the engines: loading
     * System.Speech costs about a second and the answer does not change while
     * the process is running.
     */
    let voice: import('@cleo/shared').CapabilityState = { status: 'degraded', reason: 'checking…' };
    void voiceCapability().then((state) => { voice = state; });
    capabilities.register('voice.out', 'Her voice', () => voice);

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
      return {
        start: live.quietStart,
        end: live.quietEnd,
        timezone: live.timezone,
        enabled: store.getSetting('quiet.enabled') !== 'off',
      };
    });

    // Generated tools, re-registered from what was saved so one survives a
    // restart the way a skill does (D-43).
    const generatedTools = new GeneratedTools({
      store,
      registry: toolRegistry,
      executor: new ToolExecutor(sandbox, join(options.stateDir, 'tool-runs')),
    });
    const loadedTools = generatedTools.load();

    // Registered repositories (D-44). Repo tools go through the same tier
    // engine as host_exec — there is no separate git tool by design.
    // The project workspace, reachable by her as well as by the dashboard.
    registerProjectTools({ registry: toolRegistry, projects });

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

    const repos = new RepoBook(store);
    registerRepoTools({
      registry: toolRegistry, repos, reverts, approvals, store,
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
      memory,
      proposals,
      trackers,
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
      sessions, memory, skills, approvals, log, timezone,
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

    const scheduler = new Scheduler({
      store, approvals, approvalFlow, trackers, memory, proposals, notifier, sync, log, timezone,
      // So unattended work is visible while it happens: the brain reads the
      // running-activity count, and without a row it stayed at rest (D-49).
      activities,
      // Polls watched pages through the sandboxed fetcher (D-24, D-49).
      watcher: new Watcher({ trackers, web: new WebFetch(sandbox), notifier }),
      jobBook,
      /**
       * An owner-written automation is an ordinary background turn.
       *
       * `trusted` by construction — the prompt is the owner's own words, typed
       * into their own dashboard, which is exactly the provenance Concerns §11
       * requires before anything is allowed to pick a model tier.
       */
      runCustomJob: async ({ name, prompt }) => {
        const outcome = await agent.turn({
          prompt,
          source: 'automation',
          // A fresh session each run: a weekly job inheriting last week's
          // conversation would answer about the wrong week.
          sessionKey: `automation:${name}:${Date.now()}`,
          jobProfile: 'digest',
          taskId: randomUUID(),
          background: true,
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

    const lifecycleRef: { value: Lifecycle | null } = { value: null };

    const app = Gateway.buildApp({
      capabilities, secrets, store, plan, log, grants, tools: toolRegistry, agent,
      approvals, approvalFlow, reverts, proposals, trackers, memory, scheduler, skills, links,
      generatedTools, toolGenerator,
      repos, activities, chats, projects, sync, engines, governor, jobBook, endpointBook,
      stateDir: options.stateDir,
      workflow: new Workflow({ agent, repos, notifier, store, log }),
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
    if (!options.noSchedule) scheduler.start();

    store.appendAudit({ taskId: null, action: 'service.start', detail: { bound, port: actualPort } });
    log.info(
      { bound, port: actualPort, plan: plan.reason, skills: loaded, tools: loadedTools },
      'cleopatra listening',
    );

    const gateway = new Gateway(
      store, secrets, capabilities, bus, queue, log, app, lock, plan, bound, actualPort,
      scheduler, [telegram, discord], [shimTimer],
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
      const lines = [`${s.ready} ready · ${s.unconfigured} not set up · ${s.failed} failed`];

      if (active.length > 0) {
        lines.push('', 'Running now:');
        for (const run of active) {
          lines.push(`  • ${run.currentStep ?? 'working'} (${Math.round(run.elapsedMs / 1000)}s)`);
        }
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
    registry.register('engine.claude', 'Claude', () => {
      // Reuse an existing machine login if there is one (D-39) before asking for a
      // token — most owners already ran `claude auth login` for their own use.
      try {
        const raw = execFileSync('claude', ['auth', 'status'], {
          encoding: 'utf8', timeout: 5_000, windowsHide: true,
        });
        if (JSON.parse(raw).loggedIn === true) return { status: 'ready' };
      } catch { /* not installed, not logged in, or too slow — all the same here */ }

      if (secrets.has('claude.token')) return { status: 'ready' };
      return { status: 'unconfigured', needs: ['claude.token'], setupHref: '/connections/claude' };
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

    registry.register('ui.auth', 'Dashboard password', () =>
      secrets.has('ui.password')
        ? { status: 'ready' }
        : { status: 'unconfigured', needs: ['ui.password'], setupHref: '/setup' });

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
        return { status: 'unconfigured', needs: [], setupHref: '/connections/remote' };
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
      approvals, approvalFlow, reverts, proposals, trackers, memory, scheduler, links,
      generatedTools, toolGenerator, repos, projects, activities, chats, sync, workflow,
      skills, engines, governor, jobBook,
    } = deps;

    // Fastify's own logger is off: our redacted logger (Concerns §10) is the only
    // thing that should be writing, and per-request noise is not worth the volume.
    const app = Fastify({ logger: false });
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

    app.addHook('onRequest', async (req, reply) => {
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

    app.get('/api/capabilities', async () => ({
      capabilities: capabilities.all(),
      summary: capabilities.summary(),
    }));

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
              conversationId?: unknown; projectId?: unknown; options?: unknown;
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
              conversation = chats.open({
                surface: 'web',
                projectId: typeof frame.projectId === 'string' ? frame.projectId : null,
              });
              send('conversation', conversation);
            }

            // Written down BEFORE the run. A turn that crashes must still leave
            // the question in the transcript — otherwise the reload shows an
            // answer to nothing, or nothing at all.
            chats.record(conversation.id, { role: 'owner', text: prompt });

            const taskId = randomUUID();
            currentTask = taskId;

            const activity = activities.start({
              kind: 'chat',
              label: prompt.slice(0, 80),
              projectId: conversation.projectId,
              // So an approval raised mid-run can be shown beside its cause.
              taskId,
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

            const outcome = await agent.turn({
              prompt,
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

    app.get('/api/tasks', async (req) => {
      const q = req.query as { state?: string; limit?: string };
      const tasks = store.listTasks({
        ...(q.state ? { state: q.state as never } : {}),
        limit: Math.min(Number(q.limit ?? 100), 500),
      });
      return {
        tasks: tasks.map((t: { id: string; state: string; source: string; attempts: number; createdAt: string; updatedAt: string }) => ({
          id: t.id, state: t.state, source: t.source,
          attempts: t.attempts, createdAt: t.createdAt, updatedAt: t.updatedAt,
        })),
        active: agent.activeRuns(),
      };
    });

    app.get('/api/tasks/:id', async (req, reply) => {
      const { id } = req.params as { id: string };
      const task = store.getTask(id);
      if (!task) return reply.code(404).send({ error: 'No such task.' });
      return { task, history: store.taskHistory(id), progress: agent.progress(id) };
    });

    /** Steering, from the dashboard. Same rule as the socket: next turn, not now. */
    app.post('/api/tasks/:id/steer', async (req, reply) => {
      const { id } = req.params as { id: string };
      const body = req.body as { note?: unknown } | undefined;
      const note = typeof body?.note === 'string' ? body.note.trim() : '';
      if (!note) return reply.code(400).send({ error: 'A note cannot be empty.' });
      if (!agent.steer(id, note)) return reply.code(409).send({ error: 'That task is not running.' });
      return { ok: true, note: 'It will pick this up at the next turn.' };
    });

    app.post('/api/tasks/:id/stop', async (req, reply) => {
      const { id } = req.params as { id: string };
      if (!agent.stop(id)) return reply.code(409).send({ error: 'That task is not running.' });
      return { ok: true };
    });

    app.get('/api/audit', async (req) => {
      const q = req.query as { limit?: string };
      return { entries: store.readAudit(Math.min(Number(q.limit ?? 200), 1000)) };
    });

    app.get('/api/jobs', async () => ({
      jobs: scheduler.list(),
      paused: store.getSetting('paused') === 'true',
      trackers: trackers.open().map((t) => ({
        id: t.id, kind: t.kind, what: t.what, dueAt: t.dueAt?.toISOString() ?? null,
      })),
      // The owner's own, with the schedule in words — a cron expression you
      // cannot read is one you cannot check (D-49).
      automations: jobBook.list().map((j) => ({
        ...j, describes: describeSchedule(j.expression),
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
    app.post('/api/automations', async (req, reply) => {
      const body = req.body as {
        name?: unknown; prompt?: unknown; expression?: unknown; deliver?: unknown;
      } | undefined;
      try {
        const job = jobBook.create({
          name: String(body?.name ?? ''),
          prompt: String(body?.prompt ?? ''),
          expression: String(body?.expression ?? ''),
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

    app.patch('/api/automations/:name', async (req, reply) => {
      const { name } = req.params as { name: string };
      const body = req.body as { enabled?: unknown; deliver?: unknown } | undefined;

      if (typeof body?.enabled !== 'boolean' && typeof body?.deliver !== 'string') {
        return reply.code(400).send({ error: 'Nothing to change.' });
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

    app.get('/api/watches/:id/history', async (req, reply) => {
      const { id } = req.params as { id: string };
      if (!trackers.all().some((t) => t.id === id)) {
        return reply.code(404).send({ error: 'No such watch.' });
      }
      return { history: trackers.history(id, 100) };
    });

    app.delete('/api/trackers/:id', async (req, reply) => {
      const { id } = req.params as { id: string };
      if (!trackers.all().some((t) => t.id === id)) {
        return reply.code(404).send({ error: 'Nothing outstanding with that id.' });
      }
      trackers.satisfy(id);
      return { ok: true };
    });

    /**
     * Endpoints the owner registers (D-49).
     *
     * Written here rather than in a config file, because the whole design is
     * that the callable set is one a person chose — and a file is a thing you
     * edit once and forget you edited.
     */
    /**
     * One query across everything the owner keeps (D-49).
     *
     * There was no search anywhere: memory, links, activities, conversations,
     * tools, automations, watches and the ledger were all
     * reverse-chronological-or-nothing. A workspace whose answer to "where did I
     * put that" is "scroll" quietly stops being used for anything you might need
     * back.
     */
    app.get('/api/search', async (req) => {
      const q = req.query as { q?: string; kinds?: string; limit?: string };
      const query = (q.q ?? '').trim();
      if (query.length < 2) return { results: [], query };

      const kinds = q.kinds
        ? q.kinds.split(',').map((k) => k.trim()).filter(Boolean) as ResultKind[]
        : undefined;
      const limit = Math.min(Number(q.limit) || 40, 100);

      const results = search(store, query, { ...(kinds ? { kinds } : {}), limit });

      /**
       * Memory is merged in rather than searched inside `search`.
       *
       * It lives on the filesystem, not in the database, so keeping it out
       * leaves that function a pure fan-out over SQLite and testable without a
       * memory directory. Quarantine is excluded by `searchMemory` itself —
       * that namespace is untrusted-derived, `/api/memory` already refuses to
       * list it, and a search box that surfaced it would be a hole in exactly
       * the control the namespace is.
       */
      if (!kinds || kinds.includes('memory')) {
        const documents: {
          namespace: string; name: string; content: string; updatedAt: string;
        }[] = [];

        for (const namespace of Object.keys(NAMESPACES) as NamespaceName[]) {
          for (const name of memory.list(namespace)) {
            const read = memory.readSafe(namespace, name);
            if (!read.ok || !read.content) continue;
            documents.push({
              namespace, name, content: read.content, updatedAt: new Date().toISOString(),
            });
          }
        }
        results.push(...searchMemory(documents, query));
        results.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
      }

      return { results: results.slice(0, limit), query };
    });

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
    app.get('/api/pins', async () => ({ pins: readPins(store) }));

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
    const libraryRoots = {
      workspace: WORKSPACE_DIR,
      toolRuns: join(deps.stateDir, 'tool-runs'),
    };

    app.get('/api/library', async () => ({ artifacts: listArtifacts(libraryRoots) }));

    /**
     * Opens one in whatever the owner normally uses.
     *
     * `child_process` and nothing else (D-26) — no GUI automation, no synthesised
     * clicks. On Windows that is `cmd /c start`, whose first quoted argument is
     * the *window title*, which is why the empty string is there: without it the
     * path becomes the title and nothing opens.
     *
     * The path is resolved through `resolveArtifact`, which checks it against the
     * real filesystem. That check is the whole security boundary here: without
     * it this is an open-any-file endpoint wearing a list.
     */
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
        if (process.platform === 'win32') {
          execFileSync('cmd', ['/c', 'start', '', full], { windowsHide: true, timeout: 10_000 });
        } else if (process.platform === 'darwin') {
          execFileSync('open', [full], { timeout: 10_000 });
        } else {
          execFileSync('xdg-open', [full], { timeout: 10_000 });
        }
      } catch (err) {
        return reply.code(500).send({
          error: `I could not open that: ${err instanceof Error ? err.message : String(err)}`,
        });
      }

      store.appendAudit({ taskId: null, action: 'library.open', detail: { source, path } });
      return { opened: true };
    });

    app.get('/api/digests', async () => ({ digests: store.listDigests(30) }));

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

    app.delete('/api/endpoints/:name', async (req, reply) => {
      const { name } = req.params as { name: string };
      if (!deps.endpointBook.remove(name)) {
        return reply.code(404).send({ error: 'No endpoint by that name.' });
      }
      return { ok: true };
    });

    /**
     * Capture: one POST that files something without navigating (D-49).
     *
     * The *reach* pillar was one-directional — Telegram and Discord carried
     * notifications out, and nothing came in but chat. This is the inbound half,
     * and it is deliberately the smallest possible surface: a URL becomes a
     * link, anything else becomes a note. It is what a phone share-sheet, a
     * browser bookmarklet or a keyboard macro can reach without a client.
     *
     * It is behind the same session cookie as every other route. An unauthenticated
     * capture endpoint is an unauthenticated write to the owner's own record.
     */
    app.post('/api/capture', async (req, reply) => {
      const body = req.body as { text?: unknown } | undefined;
      const text = typeof body?.text === 'string' ? body.text.trim() : '';
      if (!text) return reply.code(400).send({ error: 'Nothing to capture.' });

      const url = firstUrl(text);
      if (url) {
        /**
         * Filed in the background, like the links route: it fetches a page in a
         * container and asks a local model about it. A share sheet that spins
         * for ten seconds is one nobody uses twice.
         */
        void links.add({ url }).catch((err: unknown) => {
          log.warn({ err }, 'capture: filing the link failed');
        });
        return { captured: 'link', url };
      }

      /**
       * A note goes to the tracker list as a reminder with no time.
       *
       * Not to memory: memory is a proposal the owner approves as a diff (D-06),
       * and a captured thought is not a claim about the owner — it is a thing to
       * come back to.
       */
      const tracker = trackers.add({ kind: 'reminder', what: text.slice(0, 400) });
      store.appendAudit({ taskId: null, action: 'capture.note', detail: { id: tracker.id } });
      return { captured: 'note', id: tracker.id };
    });

    /**
     * Memory (Blueprint §4).
     *
     * Read-only over HTTP, and quarantine is not listed at all. Rendering
     * untrusted-derived text in the owner's own dashboard is how a hostile page
     * gets a second audience, and the namespace exists precisely so that content
     * has nowhere to be displayed (Concerns §2).
     */
    app.get('/api/memory', async () => ({
      namespaces: (['profile', 'preferences', 'episodic'] as const).map((ns) => ({
        name: ns,
        documents: memory.list(ns).map((name) => {
          const read = memory.readSafe(ns, name);
          return {
            name,
            ok: read.ok,
            content: read.ok ? read.content : null,
            reason: read.ok ? null : read.reason,
          };
        }),
      })),
      quarantined: memory.list('quarantine').length,
    }));

    /**
     * Writing the standing profile (issue 5).
     *
     * The Memory page said "yours to write" and offered no way to write it. This
     * is the owner's own namespace — the one Cleopatra reads and cannot edit —
     * so `writer: 'owner'` is the whole point of the call rather than a detail:
     * the store refuses an agent write to it outright.
     *
     * `profile` only. Preferences go through the proposal flow and episodic is
     * a record of what happened; letting either be overwritten from here would
     * route around the review that makes them trustworthy.
     */
    app.put('/api/memory/profile/:name', async (req, reply) => {
      const { name } = req.params as { name: string };
      const body = req.body as { content?: unknown } | undefined;
      const content = typeof body?.content === 'string' ? body.content : '';

      if (!/^[a-z0-9-]{1,60}$/.test(name)) {
        return reply.code(400).send({ error: 'A document name is lowercase letters, digits and dashes.' });
      }
      if (content.length > 40_000) {
        return reply.code(400).send({ error: 'That is longer than a standing profile should be.' });
      }

      try {
        memory.write('profile', name, content, 'owner');
        store.appendAudit({
          taskId: null, action: 'memory.write',
          detail: { namespace: 'profile', name, bytes: content.length, by: 'owner' },
        });
        return { ok: true };
      } catch (err) {
        return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
      }
    });

    app.get('/api/proposals', async () => ({
      proposals: proposals.pending().map((p) => ({
        id: p.id, namespace: p.namespace, name: p.name, diff: p.diff, rationale: p.rationale,
      })),
    }));

    app.post('/api/proposals/:id/:decision', async (req, reply) => {
      const { id, decision } = req.params as { id: string; decision: string };
      const body = req.body as { reason?: string } | undefined;
      try {
        if (decision === 'approve') proposals.approve(id);
        else proposals.reject(id, body?.reason ?? 'Rejected from the dashboard.');
        return { ok: true };
      } catch (err) {
        return reply.code(409).send({ error: err instanceof Error ? err.message : String(err) });
      }
    });

    /** Undo (D-14). Tier-2 actions record a receipt; this spends it. */
    app.get('/api/reverts', async () => ({
      reverts: reverts.available().map((h) => ({
        id: h.id, describes: h.describes, state: h.state, createdAt: h.createdAt,
      })),
    }));

    app.post('/api/reverts/:id', async (req, reply) => {
      const { id } = req.params as { id: string };
      try {
        await reverts.revert(id);
        return { ok: true };
      } catch (err) {
        return reply.code(409).send({ error: err instanceof Error ? err.message : String(err) });
      }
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
        const activity = activities.list(200).find((a) => a.taskId === taskId);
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
    app.get('/api/links', async (req) => {
      const q = req.query as { projectId?: string };
      return { links: links.list(q.projectId ? { projectId: q.projectId } : {}) };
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
      const body = req.body as { tags?: unknown } | undefined;
      if (body?.tags === undefined) {
        return reply.code(400).send({ error: 'Nothing to change.' });
      }
      if (!links.retag(id, body.tags as string | string[])) {
        return reply.code(404).send({ error: 'No such link.' });
      }
      return { ok: true };
    });

    app.post('/api/links', async (req, reply) => {
      const body = req.body as
        { url?: unknown; label?: unknown; projectId?: unknown; tags?: unknown } | undefined;
      const url = typeof body?.url === 'string' ? body.url.trim() : '';
      const label = typeof body?.label === 'string' && body.label.trim() ? body.label.trim() : undefined;
      const projectId = typeof body?.projectId === 'string' ? body.projectId : null;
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
        { kind: 'link.add', label: `Filing ${host}`, projectId },
        async (report) => {
          const link = await links.add({
            url, ...(label ? { label } : {}), tags, projectId, onStep: report,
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
        engines: (['claude-subscription', 'omniroute', 'local'] as const).map((name) => ({
          id: name,
          label: engines.get(name).label,
          state: engines.get(name).capability().status,
          /** Whether choosing this one spends the windows below. */
          spendsQuota: name !== 'local',
        })),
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

    app.put('/api/engine', async (req, reply) => {
      const body = req.body as { mode?: unknown } | undefined;
      const mode = typeof body?.mode === 'string' ? body.mode : '';
      const allowed = ['auto', 'subscription', 'claude-subscription', 'omniroute', 'local'];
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
      if (mode === 'omniroute' && engines.get('omniroute').capability().status !== 'ready') {
        return reply.code(400).send({ error: 'OmniRoute is not reachable.' });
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
      const engineStates = (['claude-subscription', 'omniroute', 'local'] as const).map((name) => ({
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
      // to await, but it still belongs in "what happened today".
      const activity = activities.start({ kind: 'tool.run', label: `Running ${name}` });
      const result = await generatedTools.run(name, values);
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

    /**
     * Registered repositories and multi-agent runs (D-44).
     *
     * A workflow now runs as an activity rather than being awaited inside the
     * request: it is minutes of work, and holding an HTTP connection open for
     * minutes means a reload cancels it. The activity is both the progress and
     * the thing that keeps it alive (issue 8).
     */
    app.get('/api/repos', async () => ({
      repos: repos.list(),
      workflows: workflow.list(),
    }));

    app.post('/api/repos', async (req, reply) => {
      const body = req.body as { name?: unknown; root?: unknown; initialise?: unknown } | undefined;
      const root = typeof body?.root === 'string' ? body.root.trim() : '';
      if (!root) return reply.code(400).send({ error: 'A repository needs a path on this machine.' });

      try {
        return {
          repo: repos.add({
            name: String(body?.name ?? ''),
            root,
            initialise: body?.initialise === true,
          }),
        };
      } catch (err) {
        // A folder that is not yet a repository is not a dead end, it is a
        // question. Say so in a way the UI can turn into a button.
        if (err instanceof NotARepository) {
          return reply.code(400).send({ error: err.message, canInitialise: err.canInitialise });
        }
        return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
      }
    });

    app.delete('/api/repos/:id', async (req, reply) => {
      const { id } = req.params as { id: string };
      if (!repos.remove(id)) return reply.code(404).send({ error: 'No such repository.' });
      return { ok: true };
    });

    app.post('/api/repos/:id/work', async (req, reply) => {
      const { id } = req.params as { id: string };
      const body = req.body as { task?: unknown } | undefined;
      const task = typeof body?.task === 'string' ? body.task.trim() : '';
      if (!task) return reply.code(400).send({ error: 'Say what the agents should do.' });

      const repo = repos.get(id);
      if (!repo) return reply.code(404).send({ error: 'No such repository.' });

      const activity = activities.run(
        { kind: 'workflow', label: `${repo.name}: ${task.slice(0, 80)}` },
        async (report) => {
          const result = await workflow.run({ repoId: id, task, onStep: report });
          return {
            detail: result.stoppedBy
              ? `Stopped: ${result.stoppedBy.replace(/-/g, ' ')}.`
              : `Finished after ${result.handoffs} handoff${result.handoffs === 1 ? '' : 's'}.`,
            ref: result.id,
          };
        },
      );
      return { activity };
    });

    // ---- projects: the workspace ----------------------------------------------

    app.get('/api/projects', async () => ({ projects: projects.list() }));

    app.get('/api/projects/:id', async (req, reply) => {
      const { id } = req.params as { id: string };
      const page = projects.page(id);
      if (!page) return reply.code(404).send({ error: 'No such project.' });
      // The repos that could still be attached, so the page never asks twice.
      return { ...page, availableRepos: repos.list() };
    });

    app.post('/api/projects', async (req, reply) => {
      const body = req.body as { name?: unknown; summary?: unknown } | undefined;
      try {
        return {
          project: projects.create({
            name: String(body?.name ?? ''),
            summary: String(body?.summary ?? ''),
          }),
        };
      } catch (err) {
        return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
      }
    });

    app.patch('/api/projects/:id', async (req, reply) => {
      const { id } = req.params as { id: string };
      const body = req.body as { name?: unknown; summary?: unknown; state?: unknown } | undefined;
      try {
        return {
          project: projects.update(id, {
            ...(typeof body?.name === 'string' ? { name: body.name } : {}),
            ...(typeof body?.summary === 'string' ? { summary: body.summary } : {}),
            ...(typeof body?.state === 'string' ? { state: body.state } : {}),
          }),
        };
      } catch (err) {
        return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
      }
    });

    app.delete('/api/projects/:id', async (req, reply) => {
      const { id } = req.params as { id: string };
      if (!projects.remove(id)) return reply.code(404).send({ error: 'No such project.' });
      return { ok: true };
    });

    app.post('/api/projects/:id/repos', async (req, reply) => {
      const { id } = req.params as { id: string };
      const body = req.body as { repoId?: unknown } | undefined;
      try {
        projects.attachRepo(id, String(body?.repoId ?? ''));
        return { ok: true };
      } catch (err) {
        return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
      }
    });

    app.delete('/api/projects/:id/repos/:repoId', async (req, reply) => {
      const { id, repoId } = req.params as { id: string; repoId: string };
      if (!projects.detachRepo(id, repoId)) return reply.code(404).send({ error: 'Not attached.' });
      return { ok: true };
    });

    app.post('/api/projects/:id/facts', async (req, reply) => {
      const { id } = req.params as { id: string };
      const body = req.body as Record<string, unknown> | undefined;
      try {
        return {
          fact: projects.remember(id, {
            kind: String(body?.['kind'] ?? 'note'),
            title: String(body?.['title'] ?? ''),
            body: String(body?.['body'] ?? ''),
            source: 'owner',
          } as never),
        };
      } catch (err) {
        return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
      }
    });

    app.delete('/api/projects/:id/facts/:factId', async (req, reply) => {
      const { factId } = req.params as { factId: string };
      if (!projects.forget(factId)) return reply.code(404).send({ error: 'No such note.' });
      return { ok: true };
    });

    // ---- conversations ---------------------------------------------------------

    app.get('/api/conversations', async (req) => {
      const q = req.query as { projectId?: string };
      return { conversations: chats.list(q.projectId ? { projectId: q.projectId } : {}) };
    });

    app.get('/api/conversations/:id', async (req, reply) => {
      const { id } = req.params as { id: string };
      const conversation = chats.get(id);
      if (!conversation) return reply.code(404).send({ error: 'No such conversation.' });
      return { conversation, messages: chats.messages(id) };
    });

    app.post('/api/conversations', async (req, reply) => {
      const body = req.body as { projectId?: unknown } | undefined;
      try {
        return {
          conversation: chats.open({
            surface: 'web',
            projectId: typeof body?.projectId === 'string' ? body.projectId : null,
          }),
        };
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

    app.delete('/api/conversations/:id', async (req, reply) => {
      const { id } = req.params as { id: string };
      if (!chats.remove(id)) return reply.code(404).send({ error: 'No such conversation.' });
      return { ok: true };
    });

    // ---- activities: what is happening, and what happened ----------------------

    app.get('/api/activities', async () => ({
      activities: activities.list(),
      // Seven days of counts for the sparkline on Home. Real telemetry, with a
      // source the owner can click through to (D-19).
      history: store.activityCountsByDay(7),
    }));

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

    app.get('/api/activities/:id', async (req, reply) => {
      const { id } = req.params as { id: string };
      const activity = activities.get(id);
      if (!activity) return reply.code(404).send({ error: 'No such activity.' });
      return { activity };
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
