import type { Logger } from 'pino';
import { ApprovalBook, DEFAULT_APPROVAL_TTL_MS, type Approval } from '../tiers/approvals.js';
import { renderCartouche, renderResolved } from '../channels/cartouche.js';
import type { OwnerNotifier } from '../channels/notifier.js';
import type { DeliveredCard } from '../channels/adapter.js';
import type { Agent } from './agent.js';
import type { Store } from '../store/store.js';

/**
 * The tier-3 loop, end to end (D-11, D-15, D-32).
 *
 * The audit's sharpest finding lived here: `host_exec` refused dangerous commands
 * correctly and nothing ever called `request()`, so the blocking half worked and
 * the approving half did not exist. A control whose only reachable outcome is
 * refusal is not a control — it is an obstacle.
 *
 * The full loop is: raise -> deliver the exact payload -> the owner decides ->
 * the card is rewritten in place everywhere it landed -> the original run is
 * resumed with the answer, and carries out precisely what was approved.
 *
 * Resuming rather than holding is D-32. A `claude` process parked for up to a day
 * costs memory for nothing and dies on every restart, and on a personal Windows
 * machine a restart is a weekly event rather than an edge case.
 */

export interface ApprovalFlowDeps {
  approvals: ApprovalBook;
  notifier: OwnerNotifier;
  agent: Agent;
  store: Store;
  log: Logger;
  timezone: string;
  /**
   * A workflow step's decision is not a Claude session to resume (D-149).
   * Returns true when it took the decision; the flow then stops.
   */
  onWorkflowDecision?: (approval: Approval) => Promise<boolean>;
}

export class ApprovalFlow {
  /** Where each card landed, so a decision rewrites every copy of it. */
  private readonly delivered = new Map<string, DeliveredCard[]>();

  /** Attached after construction by the gateway, because the engine is built later. */
  onWorkflowDecision: ((approval: Approval) => Promise<boolean>) | undefined;

  constructor(private readonly deps: ApprovalFlowDeps) {
    this.onWorkflowDecision = deps.onWorkflowDecision;
  }

  /** Sends the cartouche. Called the moment a tool raises a request. */
  async deliver(approvalId: string): Promise<void> {
    const approval = this.deps.approvals.get(approvalId);
    if (!approval) return;

    const card = renderCartouche(approval, DEFAULT_APPROVAL_TTL_MS);
    const cards = await this.deps.notifier.notify(card, 'tier3');
    // Decided while the card was on its way (round 3 audit): the decision
    // found nothing to settle, so settle this card now and do not keep it.
    const now = this.deps.approvals.get(approvalId);
    if (now && now.status !== 'pending') {
      await this.deps.notifier.resolve(cards, renderResolved(now));
      return;
    }
    this.delivered.set(approvalId, cards);

    if (cards.length === 0) {
      // Not an error. With no channel connected the dashboard is the only surface,
      // and it lists pending approvals already — but saying so beats a silent hold.
      this.deps.log.warn({ approvalId }, 'approval raised with no channel to deliver it on');
    }
  }

  /**
   * Handles a button press. The value is `approve:<id>` or `deny:<id>`.
   *
   * Returns the card's replacement text, or null when there is nothing to do —
   * a stale button on an already-decided card, which is the common case when two
   * channels both carry the same cartouche.
   */
  async decide(value: string): Promise<string | null> {
    const [action, id] = value.split(':');
    if ((action !== 'approve' && action !== 'deny') || !id) return null;

    const existing = this.deps.approvals.get(id);
    if (!existing) return null;
    if (existing.status !== 'pending') return renderResolved(existing);

    const settled = action === 'approve'
      ? this.deps.approvals.approve(id)
      : this.deps.approvals.deny(id, 'Denied by the owner.');

    const text = renderResolved(settled);
    // Every copy, including the one that was pressed. The pressed channel edits
    // its own message too and that second edit is a no-op the adapter swallows —
    // cheaper than threading "which channel" through the button handler, and it
    // cannot leave a live Approve button on the other channel.
    await this.deps.notifier.resolve(this.delivered.get(id) ?? [], text);
    this.delivered.delete(id);

    // Resuming is deliberately not awaited: the button must answer immediately,
    // and the run that follows can take a minute.
    void this.resume(settled);
    return text;
  }

  /** Called from the dashboard, which resolves the approval itself. */
  async afterWebDecision(settled: Approval): Promise<void> {
    await this.deps.notifier.resolve(this.delivered.get(settled.id) ?? [], renderResolved(settled));
    this.delivered.delete(settled.id);
    void this.resume(settled);
  }

  /**
   * Continues the original run with the owner's answer (D-32).
   *
   * The resumed run calls the tool again; the one-shot grant approval created is
   * redeemed there, so the command that runs is byte-identical to the one on the
   * card. That is the whole reason the grant is keyed on the exact payload rather
   * than on the approval id — an id would authorise "whatever it asks for next".
   */
  private async resume(approval: Approval): Promise<void> {
    if (this.onWorkflowDecision && await this.onWorkflowDecision(approval)) return;

    if (!approval.claudeSessionId) {
      this.deps.log.warn({ id: approval.id }, 'approval decided but its run left no session to resume');
      await this.report(approval.status === 'approved'
        ? 'I could not pick that task back up — its session is gone. Ask me again and I will run it.'
        : 'Understood, I have dropped it.');
      return;
    }

    const outcome = this.deps.approvals.resumePayload(approval.id);

    /**
     * The payload is restated, not merely referred to.
     *
     * Resuming the session usually means the model still remembers what it asked
     * for — but "usually" is not a guarantee across a restart, and a resumed run
     * that has forgotten the request will go hunting and then report success
     * without doing anything, which is exactly what happened before this line
     * existed. Restating it is safe because the grant is keyed on the byte-exact
     * payload: the model cannot use this to run something adjacent.
     */
    const instruction = outcome.approved
      ? `The owner approved your request to run ${approval.tool}. Carry it out now, exactly as approved:\n\n` +
        `${JSON.stringify(outcome.payload, null, 2)}\n\n` +
        `Call ${approval.tool} with precisely those arguments — nothing added, nothing adjusted — ` +
        `then tell them what happened.`
      : `The owner declined your request to run ${approval.tool}. Reason: ${outcome.reason} ` +
        `Do not attempt it again or work around it. Tell them where that leaves the task.`;

    const taskId = this.deps.agent.newTaskId();
    const result = await this.deps.agent.turn({
      prompt: instruction,
      source: 'approval-resume',
      sessionKey: `task:${approval.taskId}`,
      // The conversation that raised the request, by its claude session id. The
      // session KEY is bookkeeping; this is what --resume actually needs.
      resumeSessionId: approval.claudeSessionId,
      jobProfile: null,
      taskId,
      profile: 'host-work',
      background: true,
    });

    this.deps.store.appendAudit({
      taskId: approval.taskId,
      action: 'tier3.resumed',
      detail: { id: approval.id, approved: outcome.approved, ok: result.ok },
    });

    await this.report(result.ok ? result.text : `That did not work: ${result.error ?? 'unknown error'}`);
  }

  private async report(text: string): Promise<void> {
    if (!text.trim()) return;
    await this.deps.notifier.notify({ text }, 'tier3.result');
  }

  /**
   * Expires anything past its waking budget and tells the owner.
   *
   * Silence here would be the worst version: an approval that quietly auto-denied
   * overnight looks exactly like one Cleopatra forgot about.
   */
  async tick(): Promise<void> {
    for (const approval of this.deps.approvals.tick()) {
      await this.deps.notifier.resolve(this.delivered.get(approval.id) ?? [], renderResolved(approval));
      this.delivered.delete(approval.id);
      if (this.onWorkflowDecision && await this.onWorkflowDecision(approval)) {
        await this.report('⌛ A workflow step expired without a decision, so it was not carried out.');
        continue;
      }
      await this.report(`⌛ "${approval.tool}" expired without a decision, so I did not do it.`);
    }
  }
}
