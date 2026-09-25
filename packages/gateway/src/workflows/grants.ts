import { createHash } from 'node:crypto';
import { composeEndpointUrl, type Workflow, type StaticPayload } from '@cleo/shared';
import { classifyCommand } from '../tiers/danger.js';
import type { ApprovalBook, Approval } from '../tiers/approvals.js';
import type { EndpointBook } from '../mcp/endpoints.js';
import type { WorkflowStore } from '../store/workflows.js';

/**
 * Approve on save (D-149, spec §2.2).
 *
 * A tier-3 node whose text is fixed gets one cartouche when the workflow is
 * saved, and that grant covers every run until the text changes. The grant is
 * keyed to a hash of the exact text, so an edit — any edit — is a new question.
 *
 * Standing, not single-use: `ApprovalBook.consumeGrant` is never involved
 * here. The engine passes the approval id to `HostExec` as `approvedBy`, so the
 * ledger records which decision licensed each run.
 */

export const WORKFLOW_STEP_TOOL = 'workflow_step';

export function payloadHash(kind: 'shell' | 'http', text: string): string {
  return createHash('sha256').update(`${kind}\n${text}`).digest('hex');
}

export interface GrantNeed {
  node: string;
  kind: 'shell' | 'http';
  hash: string;
  reason: string;
  /**
   * The exact payload for the cartouche (D-11).
   *
   * No `hash` in it (row 319). The card shows every field verbatim, and a
   * sixty-four character digest is not something a person can check; the
   * grant row keeps the hash for matching, and a run-time approval is matched
   * on the payload itself (runners.ts).
   */
  payload: Record<string, unknown>;
}

export interface GrantBookDeps {
  store: WorkflowStore;
  approvals: ApprovalBook;
  endpoints: EndpointBook;
  workspace: string;
  onApprovalRaised: (approvalId: string) => void;
  /** A question withdrawn because its text changed; the gateway resolves its delivered cards. */
  onWithdrawn?: (approval: Approval) => void;
}

export class GrantBook {
  constructor(private readonly deps: GrantBookDeps) {}

  needs(workflow: Workflow, statics: StaticPayload[]): GrantNeed[] {
    const out: GrantNeed[] = [];
    const nodes = new Map(workflow.nodes.map((n) => [n.id, n]));

    for (const s of statics) {
      const node = nodes.get(s.node);
      if (!node) continue;

      if (s.kind === 'shell' && node.kind === 'shell') {
        const c = classifyCommand(s.text, this.deps.workspace);
        if (c.tier !== 3) continue;
        const hash = payloadHash('shell', s.text);
        out.push({
          node: s.node, kind: 'shell', hash, reason: c.reason,
          payload: { workflow: workflow.name, node: s.node, kind: 'shell', language: node.params.language, script: s.text },
        });
      }

      if (s.kind === 'http' && node.kind === 'http') {
        const target = this.deps.endpoints.get(node.params.endpoint);
        // A GET is tier 1 (endpoints.ts); an unknown endpoint is the book's problem, not a grant.
        if (!target || target.method === 'GET') continue;
        // The whole address, as the runner will make it: a fixed path and
        // query are part of what is approved (static, so nothing to encode).
        const url = composeEndpointUrl(target.url, node.params.path, node.params.query);
        if (url === null) continue;
        const text = `${target.method} ${url}\n${s.text}`;
        const hash = payloadHash('http', text);
        out.push({
          node: s.node, kind: 'http', hash, reason: `${target.method} to ${url} has no undo.`,
          payload: { workflow: workflow.name, node: s.node, kind: 'http', method: target.method, url, body: s.text || null },
        });
      }
    }
    return out;
  }

  reconcile(workflow: Workflow, needs: GrantNeed[]): Approval[] {
    const raised: Approval[] = [];
    const wanted = new Map(needs.map((n) => [n.node, n]));

    for (const row of this.deps.store.grantsFor(workflow.name)) {
      const need = wanted.get(row.nodeId);
      if (need && need.hash === row.hash) continue;
      this.deps.store.deleteGrant(workflow.name, row.nodeId);
      // A question still waiting is about text that no longer exists. Deciding
      // it would do nothing, and approving it by mistake is worse than nothing,
      // so it is withdrawn rather than left on Approvals until it expires.
      if (row.status === 'pending') this.withdraw(row.approvalId);
    }

    for (const need of needs) {
      const existing = this.deps.store.grant(workflow.name, need.node);
      if (existing && existing.hash === need.hash) continue;

      const node = workflow.nodes.find((n) => n.id === need.node);
      const why = node?.kind === 'shell' && node.params.why
        ? node.params.why
        : `Saved in "${workflow.name}", node "${node?.label ?? need.node}". ${need.reason}`;

      const approval = this.deps.approvals.request({
        taskId: `workflow:${workflow.name}`,
        claudeSessionId: null,
        tool: WORKFLOW_STEP_TOOL,
        payload: need.payload,
        rationale: why,
      });
      this.deps.store.putGrant({ workflow: workflow.name, nodeId: need.node, hash: need.hash, approvalId: approval.id, status: 'pending' });
      this.deps.onApprovalRaised(approval.id);
      raised.push(approval);
    }
    return raised;
  }

  /** Every pending question for this workflow, withdrawn; used when the workflow is deleted. */
  withdrawAll(workflow: string): void {
    for (const row of this.deps.store.grantsFor(workflow)) if (row.status === 'pending') this.withdraw(row.approvalId);
  }

  private withdraw(approvalId: string): void {
    if (this.deps.approvals.get(approvalId)?.status !== 'pending') return;
    const denied = this.deps.approvals.deny(approvalId, 'Replaced: the workflow was saved with different text for this step.');
    // The card on Telegram or Discord still had live buttons, and the flow kept
    // its delivery record forever (audit B5); whoever delivered it resolves it.
    this.deps.onWithdrawn?.(denied);
  }

  granted(workflow: string, node: string, hash: string): string | null {
    const row = this.deps.store.grant(workflow, node);
    return row && row.status === 'granted' && row.hash === hash ? row.approvalId : null;
  }

  /** True when the approval was a workflow step — standing or run-time. */
  decided(approval: Approval): boolean {
    if (approval.tool !== WORKFLOW_STEP_TOOL) return false;
    const row = this.deps.store.grantByApproval(approval.id);
    if (row) this.deps.store.putGrant({ ...row, status: approval.status === 'approved' ? 'granted' : 'refused' });
    return true;
  }

  stateFor(workflow: string): { pending: string[]; refused: string[] } {
    const rows = this.deps.store.grantsFor(workflow);
    return {
      pending: rows.filter((r) => r.status === 'pending').map((r) => r.nodeId),
      refused: rows.filter((r) => r.status === 'refused').map((r) => r.nodeId),
    };
  }
}
