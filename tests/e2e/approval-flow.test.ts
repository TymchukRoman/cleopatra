import { describe, it, expect, beforeEach } from 'vitest';
import type { Logger } from 'pino';

import { Store } from '../../packages/gateway/src/store/store.js';
import { ApprovalBook, DEFAULT_APPROVAL_TTL_MS } from '../../packages/gateway/src/tiers/approvals.js';
import { OwnerNotifier } from '../../packages/gateway/src/channels/notifier.js';
import { ApprovalFlow } from '../../packages/gateway/src/agent/approval-flow.js';
import type {
  ChannelAdapter, OutboundCard, DeliveredCard, DecisionHandler, InboundMessage,
} from '../../packages/gateway/src/channels/adapter.js';
import type { Agent } from '../../packages/gateway/src/agent/agent.js';

/**
 * The tier-3 cartouche, from raised to decided to rewritten.
 *
 * This is the loop the feature audit found half-built: `host_exec` refused
 * dangerous commands and nothing ever delivered a card, so the only reachable
 * outcome was refusal. Unit tests all passed. So this suite deliberately tests
 * the *composition* — a real store, a real ApprovalBook, a real notifier, and
 * channels that record what they were actually asked to send.
 */

/** A channel that remembers everything, so the test can read what a user would see. */
class FakeChannel implements ChannelAdapter {
  readonly label: string;
  sent: OutboundCard[] = [];
  edits: { ref: string; text: string }[] = [];
  running = true;
  private decide: DecisionHandler | null = null;
  private counter = 0;

  constructor(readonly id: 'telegram' | 'discord') {
    this.label = id;
  }

  capability() { return { status: 'ready' } as const; }
  isRunning() { return this.running; }
  onDecision(handler: DecisionHandler) { this.decide = handler; }
  async start(_: (m: InboundMessage) => Promise<void>) { /* not exercised here */ }
  async stop() { this.running = false; }

  async notifyOwner(card: OutboundCard): Promise<DeliveredCard | null> {
    if (!this.running) return null;
    this.sent.push(card);
    return { channel: this.id, ref: `ref-${++this.counter}` };
  }

  async resolveCard(ref: string, text: string): Promise<void> {
    this.edits.push({ ref, text });
  }

  /** What a person pressing a button does. */
  async press(value: string): Promise<string | null> {
    return this.decide ? this.decide(value) : null;
  }
}

const silent = {
  info: () => {}, warn: () => {}, error: () => {}, debug: () => {},
} as unknown as Logger;

let store: Store;
let approvals: ApprovalBook;
let telegram: FakeChannel;
let discord: FakeChannel;
let flow: ApprovalFlow;
let resumed: { prompt: string; sessionKey: string; resumeSessionId?: string | null }[];

/** Stands in for the model. The loop's job is to CALL it; what it says is not the test. */
const fakeAgent = (): Agent => ({
  newTaskId: () => 'resumed-task',
  turn: async (req: { prompt: string; sessionKey: string; resumeSessionId?: string | null }) => {
    resumed.push({
      prompt: req.prompt,
      sessionKey: req.sessionKey,
      resumeSessionId: req.resumeSessionId ?? null,
    });
    return {
      ok: true, text: 'Done.', notice: '', profile: 'host-work' as const,
      turns: 1, tokens: 10, stoppedBy: 'end', awaitingApproval: false,
    };
  },
} as unknown as Agent);

function raise(taskId = 'task-1', sessionId: string | null = 'session-1'): string {
  const approval = approvals.request({
    taskId,
    claudeSessionId: sessionId,
    tool: 'host_exec',
    payload: { command: 'rm -rf C:\\Windows\\System32' },
    rationale: 'Clearing space.',
  });
  return approval.id;
}

beforeEach(() => {
  store = Store.open(':memory:');
  approvals = new ApprovalBook(store, {
    ttlWakingMs: DEFAULT_APPROVAL_TTL_MS,
    quietHours: { start: '22:00', end: '08:00', timezone: 'Europe/Kyiv' },
  });
  telegram = new FakeChannel('telegram');
  discord = new FakeChannel('discord');
  resumed = [];
  flow = new ApprovalFlow({
    approvals,
    notifier: new OwnerNotifier([telegram, discord], store),
    agent: fakeAgent(),
    store,
    log: silent,
    timezone: 'Europe/Kyiv',
  });
  // Exactly what the gateway does at boot, before any adapter starts: no press
  // may arrive unhandled.
  for (const channel of [telegram, discord]) channel.onDecision((v) => flow.decide(v));
});

describe('a raised approval reaches the owner', () => {
  it('delivers the card on every running channel', async () => {
    await flow.deliver(raise());

    expect(telegram.sent).toHaveLength(1);
    // Fan-out, because "which one is he on right now" is not knowable and a
    // missed approval is worse than a duplicate one.
    expect(discord.sent).toHaveLength(1);
  });

  it('shows the exact command and both buttons', async () => {
    await flow.deliver(raise());
    const card = telegram.sent[0]!;

    // Rendered as JSON, so the backslashes arrive escaped. What matters is that
    // the command is present verbatim rather than described (D-11).
    expect(card.text).toContain('rm -rf C:\\\\Windows\\\\System32');
    expect(card.buttons?.map((b) => b.action)).toEqual(['approve', 'deny']);
  });

  it('does not fall over when no channel is connected', async () => {
    // The normal state on a fresh clone (D-36). The dashboard still lists it.
    telegram.running = false;
    discord.running = false;

    await expect(flow.deliver(raise())).resolves.toBeUndefined();
    expect(approvals.pending()).toHaveLength(1);
  });
});

describe('pressing a button settles it everywhere', () => {
  it('approves, rewrites the card, and resumes the run', async () => {
    const id = raise();
    await flow.deliver(id);

    const replacement = await telegram.press(`approve:${id}`);
    expect(replacement).toContain('Approved');
    expect(approvals.get(id)?.status).toBe('approved');

    // The other channel's copy is rewritten too — a live Approve button left on
    // Discord after the Telegram one was pressed is a second chance to act.
    await new Promise((r) => setTimeout(r, 0));
    expect(discord.edits.map((e) => e.text).join()).toContain('Approved');
  });

  it('resumes the ORIGINAL run, not a fresh conversation (D-32)', async () => {
    const id = raise('task-42', 'session-42');
    await flow.deliver(id);
    await telegram.press(`approve:${id}`);
    await new Promise((r) => setTimeout(r, 0));

    expect(resumed).toHaveLength(1);
    expect(resumed[0]!.sessionKey).toBe('task:task-42');
    expect(resumed[0]!.prompt).toContain('approved');
  });

  it('resumes the claude session that raised the request, not a fresh one', async () => {
    /**
     * The bug this pins, found by running the app: the flow passed only a
     * session KEY, the agent looked it up, found nothing, and started cold. The
     * resumed run was told "the owner approved your request" with no idea what
     * the request had been — it searched the workspace, found nothing, and
     * reported success without doing anything.
     */
    const id = raise('task-7', 'claude-session-7');
    await flow.deliver(id);
    await telegram.press(`approve:${id}`);
    await new Promise((r) => setTimeout(r, 0));

    expect(resumed[0]!.resumeSessionId).toBe('claude-session-7');
  });

  it('restates the exact payload, so a forgetful resume still does the right thing', async () => {
    // Safe to restate because the grant is keyed on the byte-exact payload: the
    // model cannot use this to run something adjacent to what was approved.
    const id = raise();
    await flow.deliver(id);
    await telegram.press(`approve:${id}`);
    await new Promise((r) => setTimeout(r, 0));

    expect(resumed[0]!.prompt).toContain('rm -rf');
  });

  it('tells a denied run not to work around it', async () => {
    const id = raise();
    await flow.deliver(id);
    await telegram.press(`deny:${id}`);
    await new Promise((r) => setTimeout(r, 0));

    expect(approvals.get(id)?.status).toBe('denied');
    expect(resumed[0]!.prompt).toMatch(/do not attempt it again or work around it/i);
  });

  it('ignores a second press on an already-decided card', async () => {
    const id = raise();
    await flow.deliver(id);
    await telegram.press(`approve:${id}`);

    // The Discord copy still shows buttons for a moment. Pressing one must not
    // approve anything a second time.
    const second = await discord.press(`deny:${id}`);
    expect(second).toContain('Approved');
    expect(approvals.get(id)?.status).toBe('approved');
  });

  it('ignores a press for an approval that no longer exists', async () => {
    expect(await telegram.press('approve:nope')).toBeNull();
  });

  it('ignores a malformed callback value', async () => {
    expect(await telegram.press('nonsense')).toBeNull();
  });
});

describe('expiry is announced, never silent', () => {
  it('rewrites the card and says it did not happen', async () => {
    const clock = { now: Date.parse('2026-08-23T10:00:00Z') };
    const shortLived = new ApprovalBook(store, {
      ttlWakingMs: 1000,
      quietHours: { start: '22:00', end: '08:00', timezone: 'Europe/Kyiv' },
      now: () => clock.now,
    });
    const expiring = new ApprovalFlow({
      approvals: shortLived,
      notifier: new OwnerNotifier([telegram], store),
      agent: fakeAgent(),
      store, log: silent, timezone: 'Europe/Kyiv',
    });
    telegram.onDecision((v) => expiring.decide(v));

    const approval = shortLived.request({
      taskId: 't', claudeSessionId: 's', tool: 'host_exec',
      payload: { command: 'shutdown /s' }, rationale: 'x',
    });
    await expiring.deliver(approval.id);
    telegram.sent = [];

    clock.now += 60_000;
    await expiring.tick();

    // An approval that quietly auto-denied overnight looks exactly like one
    // Cleopatra forgot about, which is why silence is not an option here.
    expect(telegram.edits.map((e) => e.text).join()).toContain('Expired');
    expect(telegram.sent.map((c) => c.text).join()).toContain('expired without a decision');
  });
});

describe('the ledger records the whole loop', () => {
  it('logs request, decision, and carrying it out', async () => {
    const id = raise();
    await flow.deliver(id);
    await telegram.press(`approve:${id}`);
    approvals.consumeGrant('host_exec', { command: 'rm -rf C:\\Windows\\System32' });

    const actions = store.readAudit(50).map((e) => e.action);
    expect(actions).toContain('tier3.requested');
    expect(actions).toContain('tier3.approved');
    expect(actions).toContain('tier3.carried-out');
  });
});
