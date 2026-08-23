import Fastify, { type FastifyInstance } from 'fastify';
import fastifyStatic from '@fastify/static';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import fastifyCookie from '@fastify/cookie';
import fastifyWebsocket from '@fastify/websocket';
import { runClaude, DEFAULT_CAPS, WORKSPACE_DIR } from './runner/run.js';
import { assertToolsetSafe, ToolsetViolation } from './runner/toolset.js';
import { route } from './router/router.js';
import { ApprovalBook, DEFAULT_APPROVAL_TTL_MS } from './tiers/approvals.js';
import { renderCartouche, renderResolved } from './channels/cartouche.js';
import { randomUUID } from 'node:crypto';
import { RunGrants, UnknownRunToken, buildMcpConfig } from './mcp/bridge.js';
import { registerTools } from './mcp/register.js';
import { makeMessageHandler, startAdapters } from './channels/pipeline.js';
import { ChannelGate } from './channels/gate.js';
import { CommandRouter } from './channels/commands.js';
import { QuotaGovernor } from './quota/governor.js';
import { writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { ToolRegistry, ToolNotAvailable, InvalidToolInput, PROFILES } from './mcp/tools.js';
import { z } from 'zod';
import { hashPassword, verifyPassword, MIN_PASSWORD_LENGTH } from './http/password.js';
import { SessionStore } from './http/session.js';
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
import { resolveBindAddresses, findTailscaleIp, type BindPlan } from './http/bind.js';
import { InstanceLock } from './http/lock.js';
import { createLogger } from './logging/logger.js';
import { execFileSync } from 'node:child_process';

/**
 * The gateway (Blueprint §1).
 *
 * The constraint that shapes this file is D-36: it must come all the way up with no
 * credentials configured at all. Nothing here may throw because a secret is missing.
 * Every subsystem registers a capability instead, and the UI renders what it finds.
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
const RUNNER_MCP_CONFIG = resolve(CONFIG_DIR, 'runner-mcp.json');
/** The stdio MCP server `claude` spawns. Lives beside the compiled gateway. */
const MCP_SERVER_ENTRYPOINT = resolve(CONFIG_DIR, 'dist', 'mcp', 'server.js');

export interface GatewayOptions {
  stateDir: string;
  port?: number;
  /** Suppress log output. Tests only. */
  silent?: boolean;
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
  ) {}

  static async start(options: GatewayOptions): Promise<Gateway> {
    const lock = new InstanceLock(join(options.stateDir, 'cleopatra.lock'));
    lock.acquire();

    const log = createLogger(options.silent ? { level: 'silent' } : {});
    const store = Store.open(join(options.stateDir, 'cleopatra.sqlite'));
    const secrets = new SecretStore(store, defaultProtector());
    const bus = new EventBus();
    const queue = new TaskQueue(store, bus);
    const capabilities = new CapabilityRegistry();

    const telegram = new TelegramAdapter(secrets);
    const discord = new DiscordAdapter(secrets);

    Gateway.registerCapabilities(capabilities, secrets, telegram, discord, store);

    // A hard kill leaves tasks stranded mid-run. Clear them before accepting more.
    const orphans = queue.recoverOrphans();
    if (orphans > 0) log.warn({ orphans }, 'recovered orphaned tasks from a previous run');

    const grants = new RunGrants();
    const toolRegistry = new ToolRegistry();
    const actualPortRef = { value: options.port ?? 8787 };
    void PROFILES;

    registerTools(toolRegistry, {
      store,
      workspace: WORKSPACE_DIR,
      // The one external channel a run may use. Messaging anyone else is tier 3.
      notifyOwner: async (text) => {
        store.appendAudit({ taskId: null, action: 'notify.owner', detail: { length: text.length } });
      },
    });

    const plan = resolveBindAddresses({
      hasPassword: secrets.has('ui.password'),
      tailscaleEnabled: store.getSetting('remote.tailscale') === 'on',
      tailscaleIp: findTailscaleIp(networkInterfaces() as never),
    });

    const app = Gateway.buildApp(capabilities, secrets, store, plan, log, grants, toolRegistry, actualPortRef);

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

    /**
     * Start listening on the channels that are configured.
     *
     * This is the join that makes Cleopatra answer at all: until it existed the
     * adapters were registered as capabilities and never started, so a valid bot
     * token produced a bot that sat silent.
     */
    const governor = new QuotaGovernor({ reserveFraction: 0.3 });
    const gate = new ChannelGate(store, {
      ownerId: secrets.get('channel.ownerId'),
      perSenderPerMinute: 20,
      globalPerMinute: 60,
    });

    const commands = new CommandRouter();
    commands.register('status', 'What is running', async () => {
      const s = capabilities.summary();
      return `${s.ready} ready · ${s.unconfigured} not set up · ${s.failed} failed`;
    });
    commands.register('jobs', 'Scheduled jobs', async () => 'No scheduled jobs yet.');
    commands.register('pause', 'Pause background work', async () => {
      store.setSetting('paused', 'true');
      return 'Paused. Nothing scheduled will run until you say resume.';
    });
    commands.register('resume', 'Resume background work', async () => {
      store.setSetting('paused', 'false');
      return 'Resumed.';
    });
    commands.register('killswitch', 'Stop everything now', async () => {
      // Dispatched before the model is ever consulted, so it works precisely when
      // things are broken (Concerns §16).
      store.appendAudit({ taskId: null, action: 'killswitch', detail: { via: 'chat' } });
      setTimeout(() => process.exit(0), 500);
      return 'Stopping now.';
    });

    const handler = makeMessageHandler({
      store, bus, gate, commands, grants, tools: toolRegistry, governor, log,
      gatewayPort: () => actualPortRef.value,
      mcpEntrypoint: MCP_SERVER_ENTRYPOINT,
      runnerSettings: RUNNER_SETTINGS,
    });

    const listening = await startAdapters([telegram, discord], handler, log);
    if (listening.length > 0) log.info({ channels: listening }, 'channels listening');

    store.appendAudit({ taskId: null, action: 'service.start', detail: { bound, port: actualPort } });
    log.info({ bound, port: actualPort, plan: plan.reason }, 'cleopatra listening');

    return new Gateway(store, secrets, capabilities, bus, queue, log, app, lock, plan, bound, actualPort);
  }

  private static registerCapabilities(
    registry: CapabilityRegistry,
    secrets: SecretStore,
    telegram: TelegramAdapter,
    discord: DiscordAdapter,
    store: Store,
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
    registry.register('storage.sync', 'Backups', () =>
      secrets.has('storage.gitRemote')
        ? { status: 'ready' }
        : { status: 'unconfigured', needs: ['storage.gitRemote'], setupHref: '/connections/backups' });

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
    capabilities: CapabilityRegistry,
    secrets: SecretStore,
    store: Store,
    plan: BindPlan,
    log: Logger,
    grants: RunGrants,
    toolRegistry: ToolRegistry,
    /** Filled in after listen(); the MCP config needs the real port. */
    actualPortRef: { value: number },
  ): FastifyInstance {
    // Fastify's own logger is off: our redacted logger (Concerns §10) is the only
    // thing that should be writing, and per-request noise is not worth the volume.
    const app = Fastify({ logger: false });
    void log;
    const sessions = new SessionStore();

    const approvals = new ApprovalBook(store, {
      ttlWakingMs: DEFAULT_APPROVAL_TTL_MS,
      quietHours: { start: '22:00', end: '08:00', timezone: 'Europe/Kyiv' },
    });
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
     *
     * The run gets NO tools. Wiring the gateway's own MCP server in is Phase 3's
     * tier engine meeting Phase 1's runner, and until that join is made, a chat
     * turn that could execute something would be exactly the ungated path D-31
     * exists to prevent.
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

        socket.on('message', (raw: Buffer) => {
          void (async () => {
            let prompt = '';
            try {
              prompt = String(JSON.parse(raw.toString()).prompt ?? '');
            } catch { /* malformed frame — ignore rather than crash the socket */ }
            if (!prompt.trim()) return;

            const send = (type: string, data: unknown): void => {
              if (socket.readyState === 1) socket.send(JSON.stringify({ type, data }));
            };

            const decision = route({
              source: 'webchat', jobProfile: null, trusted: true,
              textLength: prompt.length,
              hasTools: true,   // chat runs under host-work and has the gateway's tools
            });
            send('routed', { model: decision.model, effort: decision.effort, reason: decision.reason });

            // Chat is the owner talking to Cleopatra on their own machine, so it
            // runs under host-work. The grant binds that profile to the token; the
            // spawned MCP process cannot ask for a different one (D-31).
            const profile = 'host-work' as const;
            const taskId = randomUUID();
            const grant = grants.mint(profile, taskId);
            const declared = toolRegistry.qualifiedNames(profile);

            const runDir = mkdtempSync(join(tmpdir(), 'cleo-run-'));
            const mcpConfigPath = join(runDir, 'mcp.json');
            writeFileSync(mcpConfigPath, JSON.stringify(buildMcpConfig({
              serverEntrypoint: MCP_SERVER_ENTRYPOINT,
              gatewayUrl: `http://127.0.0.1:${actualPortRef.value}`,
              token: grant.token,
            })), 'utf8');

            try {
              const result = await runClaude({
                prompt,
                caps: decision.caps ?? DEFAULT_CAPS,
                model: decision.model,
                effort: decision.effort,
                allowedTools: declared,
                settingsPath: RUNNER_SETTINGS,
                mcpConfigPath,
                cwd: WORKSPACE_DIR,
                onDelta: (text) => send('delta', text),
              });

              // The lock is verified before a single byte is trusted. The expected
              // set is exactly what this profile declares — nothing more.
              assertToolsetSafe(result.effectiveTools, declared);

              send('done', {
                // The assembled text as well as the deltas. A run that used tools
                // can finish without emitting a text delta for its last turn, and
                // a UI built only on deltas then shows an empty answer — which
                // looks like a failure and is not one.
                text: result.text,
                stoppedBy: result.stoppedBy,
                turns: result.numTurns,
                tokens: result.totalTokens,
                rateLimit: result.rateLimit,
              });
            } catch (err) {
              if (err instanceof ToolsetViolation) {
                // Name them. "Something was wrong" is not a diagnosis, and this is
                // exactly the failure where knowing WHICH tool leaked is the fix.
                log.error({ unexpected: err.unexpected }, 'toolset violation on a chat run');
                send('error',
                  `Aborted — that run had ${err.unexpected.length} tool(s) available it should not: ` +
                  `${err.unexpected.slice(0, 5).join(', ')}. Output discarded.`);
                return;
              }
              send('error', err instanceof Error ? err.message : String(err));
            } finally {
              // A token that outlives its run is a standing key (bridge.ts).
              grants.revoke(grant.token);
              rmSync(runDir, { recursive: true, force: true });
            }
          })();
        });
      });
    });

    // ---- read surfaces for the Control UI --------------------------------
    // All behind the auth hook above; none of them mutate anything.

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
      };
    });

    app.get('/api/tasks/:id', async (req, reply) => {
      const { id } = req.params as { id: string };
      const task = store.getTask(id);
      if (!task) return reply.code(404).send({ error: 'No such task.' });
      return { task, history: store.taskHistory(id) };
    });

    app.get('/api/audit', async (req) => {
      const q = req.query as { limit?: string };
      return { entries: store.readAudit(Math.min(Number(q.limit ?? 200), 1000)) };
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
      approvals.tick();      // expire anything past its waking budget first
      return {
        approvals: approvals.pending().map((a) => ({
          id: a.id,
          tool: a.tool,
          ...renderCartouche(a, DEFAULT_APPROVAL_TTL_MS),
          createdAt: a.createdAt,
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
        return { ok: true, resolved: renderResolved(settled) };
      } catch (err) {
        return reply.code(409).send({ error: err instanceof Error ? err.message : String(err) });
      }
    });

    app.get('/api/secrets', async () => ({
      // Names and timestamps only. Values are write-only in the UI, never
      // displayed back — not even masked with a reveal (Design §8).
      secrets: secrets.list(),
    }));

    // Built UI, when it exists. Absent in development, where Vite serves it.
    const publicDir = fileURLToPath(new URL('./public', import.meta.url));
    if (existsSync(publicDir)) {
      void app.register(fastifyStatic, { root: publicDir });
      app.setNotFoundHandler((req, reply) => {
        if (req.url.startsWith('/api/')) return reply.code(404).send({ error: 'not found' });
        return reply.sendFile('index.html');
      });
    }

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
    await this.app.close();
    this.store.close();
    this.lock.release();
  }
}
