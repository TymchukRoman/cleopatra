import { randomUUID } from 'node:crypto';
import { inQuietHours, type QuietHours } from '../sched/schedule.js';
import type { Store } from '../store/store.js';

/**
 * Tier-3 approvals (D-11, D-15, D-32).
 *
 * Three decisions live here, and each exists because the obvious version is wrong:
 *
 *   **The run does not wait.** When a tool requests a tier-3 action the child
 *   process exits and the `session_id` is persisted. Holding a `claude` process
 *   for up to a day costs memory for nothing and dies on every restart — and on a
 *   personal Windows machine a restart is a weekly event, not an edge case. On a
 *   decision, a fresh `claude --resume` continues with the outcome injected.
 *
 *   **Expiry pauses during quiet hours.** A six-hour expiry plus silenced
 *   overnight notifications meant an approval could arrive at 23:00, be silenced
 *   by design, and auto-deny before the owner woke. A control whose only reachable
 *   overnight outcome is failure is not a control.
 *
 *   **Expiry always resolves to deny.** There is no configuration that expires
 *   into approval, because the failure mode of the alternative is "Cleopatra sent
 *   it because you were asleep".
 */

export type ApprovalStatus = 'pending' | 'approved' | 'denied' | 'expired';

export interface ApprovalRequest {
  taskId: string;
  /** Resumed by this after a decision (D-32). */
  claudeSessionId: string | null;
  tool: string;
  /** The EXACT payload. Never a summary of intent (Concerns §7). */
  payload: unknown;
  /** Why Cleopatra wants it, shown behind a disclosure. */
  rationale: string;
  /** Absolute deadline that overrides the quiet-hours pause. */
  hardDeadline?: Date;
}

export interface Approval extends ApprovalRequest {
  id: string;
  status: ApprovalStatus;
  createdAt: Date;
  /** Waking milliseconds consumed so far. */
  wakingElapsedMs: number;
  decidedAt?: Date;
  denialReason?: string;
}

export interface ApprovalOptions {
  /** Waking time an approval may sit before auto-denying. */
  ttlWakingMs: number;
  quietHours: QuietHours;
  now?: () => number;
}

export const DEFAULT_APPROVAL_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * A payload's identity for grant purposes.
 *
 * Byte-exact, deliberately. D-11 says the owner approves *the exact payload*, so
 * the grant that approval produces has to be keyed on the same thing — a grant
 * matched on "a command like this one" would let a second, different command ride
 * in on a decision the owner made about the first.
 */
function fingerprint(tool: string, payload: unknown): string {
  return `${tool}\0${JSON.stringify(payload)}`;
}

export class ApprovalBook {
  private readonly approvals = new Map<string, Approval>();
  /**
   * Approved payloads that may be carried out exactly once (fingerprint -> id).
   *
   * Without this, approving does nothing: the resumed run calls the tool again,
   * the classifier sees the same tier-3 command, and it is refused a second time.
   * Single-use because an approval is a decision about one action, not a standing
   * permission — the difference between "yes, do that" and "you may always do that".
   */
  private readonly grants = new Map<string, string>();
  private readonly now: () => number;
  private lastTick: number;

  constructor(private readonly store: Store, private readonly options: ApprovalOptions) {
    this.now = options.now ?? Date.now;
    this.lastTick = this.now();
    this.restore();
  }

  /**
   * Reads back what was pending when the process last stopped.
   *
   * This is the whole reason approvals are on disk. They were held in this Map
   * and nothing ever read them, so a tier-3 request raised at 22:00 was gone the
   * moment the service bounced — silently in both directions: the owner never
   * saw a decision that had been raised, and the task sat in `awaiting_approval`
   * with nothing left alive that could resolve it.
   *
   * Decided ones are loaded too, so `get` can still answer for them; only
   * `pending()` filters. A decision is part of the audit trail whether or not it
   * is still part of the queue.
   *
   * The **grants** are deliberately not restored. A grant is a one-shot licence
   * to run an exact payload, and losing one means the command is refused and a
   * fresh approval is raised — which fails closed. Persisting it would mean a
   * crash could leave a live licence to execute lying on disk, which is the
   * failure that actually matters.
   */
  private restore(): void {
    for (const row of this.store.listApprovals()) {
      this.approvals.set(row.id, {
        id: row.id,
        taskId: row.taskId,
        claudeSessionId: row.claudeSessionId,
        tool: row.tool,
        payload: row.payload,
        rationale: row.rationale,
        status: row.status as ApprovalStatus,
        wakingElapsedMs: row.wakingElapsedMs,
        createdAt: new Date(row.createdAt),
        ...(row.decidedReason ? { denialReason: row.decidedReason } : {}),
      });
    }
  }

  /** Writes one through. Called on every state change, including expiry. */
  private persist(approval: Approval): void {
    this.store.putApproval({
      id: approval.id,
      taskId: approval.taskId,
      claudeSessionId: approval.claudeSessionId,
      tool: approval.tool,
      payload: approval.payload,
      rationale: approval.rationale,
      status: approval.status,
      wakingElapsedMs: approval.wakingElapsedMs,
      decidedReason: approval.denialReason ?? null,
      createdAt: approval.createdAt.toISOString(),
    });
  }

  request(req: ApprovalRequest): Approval {
    const approval: Approval = {
      ...req,
      id: randomUUID(),
      status: 'pending',
      createdAt: new Date(this.now()),
      wakingElapsedMs: 0,
    };
    this.approvals.set(approval.id, approval);
    this.persist(approval);

    this.store.appendAudit({
      taskId: req.taskId,
      action: 'tier3.requested',
      detail: { id: approval.id, tool: req.tool },
    });
    return approval;
  }

  /**
   * Advances the waking clock and expires anything past its budget.
   *
   * Time spent inside quiet hours does not count — the owner cannot answer a
   * notification that was deliberately silenced.
   */
  tick(): Approval[] {
    const at = this.now();
    const elapsed = Math.max(0, at - this.lastTick);
    this.lastTick = at;

    const quiet = inQuietHours(new Date(at), this.options.quietHours);
    const expired: Approval[] = [];

    for (const approval of this.approvals.values()) {
      if (approval.status !== 'pending') continue;

      if (!quiet) {
        approval.wakingElapsedMs += elapsed;
        // Written through, or a restart silently resets the expiry budget and an
        // approval outlives the window the owner was told it had.
        this.persist(approval);
      }

      const hardLapsed = approval.hardDeadline !== undefined && at >= approval.hardDeadline.getTime();
      const budgetSpent = approval.wakingElapsedMs >= this.options.ttlWakingMs;

      if (hardLapsed || budgetSpent) {
        approval.status = 'expired';
        this.persist(approval);
        approval.decidedAt = new Date(at);
        expired.push(approval);
        this.store.appendAudit({
          taskId: approval.taskId,
          action: 'tier3.expired',
          detail: { id: approval.id, tool: approval.tool, hardDeadline: hardLapsed },
        });
      }
    }
    return expired;
  }

  private settle(id: string): Approval {
    const approval = this.approvals.get(id);
    if (!approval) throw new Error(`No such approval: ${id}`);
    if (approval.status !== 'pending') {
      throw new Error(`Approval ${id} was already ${approval.status}.`);
    }
    return approval;
  }

  approve(id: string): Approval {
    const approval = this.settle(id);
    approval.status = 'approved';
    approval.decidedAt = new Date(this.now());
    this.grants.set(fingerprint(approval.tool, approval.payload), id);
    this.persist(approval);
    this.store.appendAudit({
      taskId: approval.taskId,
      action: 'tier3.approved',
      detail: { id, tool: approval.tool, payload: approval.payload },
    });
    return approval;
  }

  deny(id: string, reason: string): Approval {
    const approval = this.settle(id);
    approval.status = 'denied';
    approval.denialReason = reason;
    approval.decidedAt = new Date(this.now());
    this.persist(approval);
    this.store.appendAudit({ taskId: approval.taskId, action: 'tier3.denied', detail: { id, reason } });
    return approval;
  }

  /**
   * Redeems a one-shot grant for an exact payload, or null if there is none.
   *
   * Consuming is the point: it is removed as it is read, so a retry loop cannot
   * turn one approval into several executions.
   */
  consumeGrant(tool: string, payload: unknown): string | null {
    const key = fingerprint(tool, payload);
    const id = this.grants.get(key);
    if (id === undefined) return null;
    this.grants.delete(key);
    this.store.appendAudit({
      taskId: this.approvals.get(id)?.taskId ?? null,
      action: 'tier3.carried-out',
      detail: { id, tool },
    });
    return id;
  }

  /**
   * Records the claude session an approval belongs to (D-32).
   *
   * Attached after the fact because the session id is not known when the tool
   * raises the request — the child process is still mid-run. The approval is
   * created first and learns where to resume when the run reports it.
   */
  attachSession(taskId: string, claudeSessionId: string | null): void {
    if (!claudeSessionId) return;
    for (const approval of this.approvals.values()) {
      if (approval.taskId === taskId && approval.claudeSessionId === null) {
        approval.claudeSessionId = claudeSessionId;
      }
    }
  }

  get(id: string): Approval | undefined {
    return this.approvals.get(id);
  }

  /**
   * What has already been decided (D-62).
   *
   * Every decision carries `decidedAt` and, for a denial, the reason — and no
   * screen ever showed one. That is the tier-3 audit trail, and the moment you
   * want it most is after something went wrong: "did I approve that, and what
   * exactly did I approve?" had to be answered from the raw ledger.
   *
   * Newest first, and bounded: this is a recent history, not an archive.
   */
  decided(limit = 25): Approval[] {
    return [...this.approvals.values()]
      .filter((a) => a.status !== 'pending')
      .sort((a, b) => (b.decidedAt?.getTime() ?? 0) - (a.decidedAt?.getTime() ?? 0))
      .slice(0, limit);
  }

  pending(): Approval[] {
    return [...this.approvals.values()].filter((a) => a.status === 'pending');
  }

  /** What to hand a resumed run as the tool's result (D-32). */
  resumePayload(id: string): { approved: boolean; payload?: unknown; reason: string } {
    const approval = this.approvals.get(id);
    if (!approval) return { approved: false, reason: 'The approval no longer exists.' };

    switch (approval.status) {
      case 'approved':
        return { approved: true, payload: approval.payload, reason: 'Approved by the owner.' };
      case 'denied':
        return { approved: false, reason: approval.denialReason ?? 'Denied by the owner.' };
      case 'expired':
        return { approved: false, reason: 'Expired without a decision, so it was not carried out.' };
      default:
        return { approved: false, reason: 'Still waiting on a decision.' };
    }
  }
}
