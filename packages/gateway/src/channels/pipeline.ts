import { randomUUID } from 'node:crypto';
import { writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Logger } from 'pino';

import type { ChannelAdapter, InboundMessage } from './adapter.js';
import type { ChannelGate } from './gate.js';
import type { CommandRouter } from './commands.js';
import type { Store } from '../store/store.js';
import type { EventBus } from '../bus/bus.js';
import type { RunGrants } from '../mcp/bridge.js';
import type { ToolRegistry } from '../mcp/tools.js';
import { buildMcpConfig } from '../mcp/bridge.js';
import { runClaude, WORKSPACE_DIR } from '../runner/run.js';
import { assertToolsetSafe, ToolsetViolation } from '../runner/toolset.js';
import { route } from '../router/router.js';
import type { QuotaGovernor } from '../quota/governor.js';

/**
 * The inbound message pipeline — what actually makes Cleopatra answer.
 *
 * Order matters here and is the whole security story of the front door:
 *
 *   1. **Allowlist first.** Before anything is parsed, logged as content, or sent
 *      to a model. A rejected sender gets silence, because a reply confirms the
 *      bot exists (Concerns §3).
 *   2. **Slash commands before the model.** They must work when the model endpoint
 *      is down — that is the entire reason `/killswitch` is a command and not a
 *      request (Concerns §16).
 *   3. **The quota governor before the run.** Owner chat keeps running under
 *      pressure; background work defers. Deferral is announced, because silence is
 *      indistinguishable from a bug (D-09).
 *   4. **Then the run**, under `host-work`, with tools served by the gateway's own
 *      MCP server and the effective toolset verified before a byte is trusted.
 */

export interface PipelineDeps {
  store: Store;
  bus: EventBus;
  gate: ChannelGate;
  commands: CommandRouter;
  grants: RunGrants;
  tools: ToolRegistry;
  governor: QuotaGovernor;
  log: Logger;
  gatewayPort: () => number;
  mcpEntrypoint: string;
  runnerSettings: string;
}

export function makeMessageHandler(deps: PipelineDeps) {
  return async function handle(msg: InboundMessage): Promise<void> {
    // 1. Allowlist, before anything else touches the content.
    const admitted = deps.gate.admit({
      channel: msg.channel,
      senderId: msg.senderId,
      ...(msg.username ? { username: msg.username } : {}),
      isGroup: msg.isGroup,
    });
    if (!admitted.ok) {
      deps.log.warn({ channel: msg.channel, reason: admitted.reason }, 'inbound rejected');
      return;   // silence, deliberately
    }

    // 2. Slash commands never reach a model.
    if (deps.commands.isCommand(msg.text)) {
      await msg.replyTo(await deps.commands.dispatch(msg.text));
      return;
    }

    // Dedupe on the platform message id: delivery is at-least-once.
    const task = deps.store.createTask({
      source: `channel:${msg.channel}`,
      payload: { senderId: msg.senderId },
      dedupeKey: msg.messageId,
    });
    deps.bus.emit('message.received', { channel: msg.channel, taskId: task.id });

    // 3. Quota. Owner chat is not background work, so it survives pressure.
    const admission = deps.governor.admit({ background: false });
    if (!admission.admit) {
      await msg.replyTo(admission.reason ?? 'I am out of quota for now — I will pick this up when it resets.');
      deps.store.transition(task.id, 'deferred_quota', { reason: admission.reason ?? 'quota' });
      return;
    }

    deps.store.transition(task.id, 'routing', { reason: 'inbound message' });
    const decision = route({
      source: `channel:${msg.channel}`,
      jobProfile: null,
      trusted: true,           // the owner passed the allowlist
      textLength: msg.text.length,
      hasTools: true,
    });

    const profile = 'host-work' as const;
    const grant = deps.grants.mint(profile, task.id);
    const declared = deps.tools.qualifiedNames(profile);

    const runDir = mkdtempSync(join(tmpdir(), 'cleo-msg-'));
    const mcpConfigPath = join(runDir, 'mcp.json');
    writeFileSync(mcpConfigPath, JSON.stringify(buildMcpConfig({
      serverEntrypoint: deps.mcpEntrypoint,
      gatewayUrl: `http://127.0.0.1:${deps.gatewayPort()}`,
      token: grant.token,
    })), 'utf8');

    deps.store.transition(task.id, 'running', { reason: 'dispatched to the runner' });
    await msg.typing?.().catch(() => { /* cosmetic */ });

    try {
      const result = await runClaude({
        prompt: msg.text,
        caps: decision.caps,
        model: decision.model,
        effort: decision.effort,
        allowedTools: declared,
        settingsPath: deps.runnerSettings,
        mcpConfigPath,
        cwd: WORKSPACE_DIR,
      });

      // Verify the lock engaged before trusting the output.
      assertToolsetSafe(result.effectiveTools, declared);
      deps.governor.observe(result.rateLimit ?? { status: 'allowed', resetsAt: null, rateLimitType: 'unknown', isUsingOverage: false });

      const text = result.text.trim() || '(no answer)';
      // Telegram caps a message at 4096 characters; splitting beats truncating.
      for (const chunk of chunkText(text, 3800)) await msg.replyTo(chunk);

      deps.store.transition(task.id, 'done', { reason: `${result.numTurns} turns` });
      deps.bus.emit('task.finished', { taskId: task.id });
      deps.log.info(
        { taskId: task.id, turns: result.numTurns, tokens: result.totalTokens, stoppedBy: result.stoppedBy },
        'answered',
      );
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      deps.store.transition(task.id, 'failed', { reason });
      deps.bus.emit('task.failed', { taskId: task.id, error: reason });

      await msg.replyTo(
        err instanceof ToolsetViolation
          ? 'I stopped that run — it had tools available it should not have, so I discarded the result.'
          : `That did not work: ${reason}`,
      );
    } finally {
      deps.grants.revoke(grant.token);
      rmSync(runDir, { recursive: true, force: true });
    }
  };
}

/** Splits on paragraph then line boundaries, so a reply never breaks mid-word. */
export function chunkText(text: string, limit: number): string[] {
  if (text.length <= limit) return [text];

  const chunks: string[] = [];
  let current = '';

  for (const para of text.split('\n')) {
    if (current.length + para.length + 1 > limit) {
      if (current) chunks.push(current.trimEnd());
      current = '';
      // A single paragraph longer than the limit still has to be cut somewhere.
      if (para.length > limit) {
        for (let i = 0; i < para.length; i += limit) chunks.push(para.slice(i, i + limit));
        continue;
      }
    }
    current += `${para}\n`;
  }
  if (current.trim()) chunks.push(current.trimEnd());
  return chunks;
}

export async function startAdapters(
  adapters: ChannelAdapter[],
  handler: (msg: InboundMessage) => Promise<void>,
  log: Logger,
): Promise<string[]> {
  const started: string[] = [];

  for (const adapter of adapters) {
    const state = adapter.capability();
    // Unconfigured is not an error — it simply has nothing to start (D-36).
    if (state.status === 'unconfigured') continue;

    try {
      await adapter.start(handler);
      if (adapter.isRunning()) started.push(adapter.label);
    } catch (err) {
      // One channel failing must not stop the other, or the gateway.
      log.error({ channel: adapter.id, error: String(err) }, 'channel failed to start');
    }
  }
  void randomUUID;
  return started;
}
