import type { Logger } from 'pino';

import type { ChannelAdapter, InboundMessage } from './adapter.js';
import type { ChannelGate } from './gate.js';
import type { CommandRouter } from './commands.js';
import type { Store } from '../store/store.js';
import type { EventBus } from '../bus/bus.js';
import type { Agent } from '../agent/agent.js';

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
 *   3. **Then the turn**, which is the one shared run path: quota, routing,
 *      profile selection, memory, tools and ceilings all live in `agent/agent.ts`
 *      rather than being reimplemented per surface.
 */

export interface PipelineDeps {
  store: Store;
  bus: EventBus;
  gate: ChannelGate;
  commands: CommandRouter;
  agent: Agent;
  log: Logger;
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

    // Talking to her counts as reading what she sent. Without this the unopened
    // counter only ever climbs and the digest auto-pauses on its fifth run
    // regardless of whether anyone was reading it (jobs/automations.ts).
    deps.store.setSetting('digest.unopened', '0');

    // 2. Slash commands never reach a model.
    if (deps.commands.isCommand(msg.text)) {
      await msg.replyTo(await deps.commands.dispatch(msg.text, msg.replyTo));
      return;
    }

    // Dedupe on the platform message id: delivery is at-least-once.
    const task = deps.store.createTask({
      source: `channel:${msg.channel}`,
      payload: { senderId: msg.senderId },
      dedupeKey: msg.messageId,
    });
    deps.bus.emit('message.received', { channel: msg.channel, taskId: task.id });

    // Quota before routing, not after: `deferred_quota` is only reachable from
    // `queued`, because a deferred task goes back in line rather than failing.
    // Owner chat is not background work, so it survives pressure (D-09).
    const admission = deps.agent.admit(false);
    if (!admission.admit) {
      const reason = admission.reason ?? 'I am out of quota for now — I will pick this up when it resets.';
      deps.store.transition(task.id, 'deferred_quota', { reason });
      await msg.replyTo(reason);
      return;
    }

    deps.store.transition(task.id, 'routing', { reason: 'inbound message' });
    await msg.typing?.().catch(() => { /* cosmetic */ });
    deps.store.transition(task.id, 'running', { reason: 'dispatched to the runner' });

    const outcome = await deps.agent.turn({
      prompt: msg.text,
      source: `channel:${msg.channel}`,
      // One continuing conversation per channel. Jobs get their own keys, so a
      // cron run never inherits the chat history (Blueprint §4).
      sessionKey: `chat:${msg.channel}`,
      jobProfile: null,
      taskId: task.id,
    });

    if (!outcome.ok) {
      const reason = outcome.error ?? 'unknown error';
      deps.store.transition(task.id, 'failed', { reason });
      // Partial output survives a failure — throwing away what a stopped run
      // produced is a second failure on top of the first.
      const partial = outcome.text ? `\n\nWhat I had so far:\n${outcome.text}` : '';
      await msg.replyTo(`${reason}${partial}`);
      return;
    }

    const body = [outcome.notice, outcome.text].filter(Boolean).join('\n\n');
    // An approval card was already delivered; a bare "(no answer)" beneath it
    // would read as a failure when the run is simply waiting on the owner.
    if (body.trim()) {
      for (const chunk of chunkText(body, 3800)) await msg.replyTo(chunk);
    }

    deps.store.transition(task.id, outcome.awaitingApproval ? 'awaiting_approval' : 'done', {
      reason: `${outcome.turns} turns`,
    });
    deps.log.info(
      { taskId: task.id, turns: outcome.turns, tokens: outcome.tokens, profile: outcome.profile },
      'answered',
    );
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
  return started;
}
