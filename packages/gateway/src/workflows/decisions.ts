import type { Approval } from '../tiers/approvals.js';
import type { WorkflowStore } from '../store/workflows.js';
import type { GrantBook } from './grants.js';
import type { WorkflowBook } from './book.js';
import type { WorkflowEngine } from './engine.js';

/**
 * What a decision on a `workflow_step` approval means (spec §2.2, §3.3).
 *
 * Two shapes share the tool name. A **standing grant** was raised on save and
 * has a row in `workflow_grants`; deciding it changes the row. A **run-time
 * approval** was raised by a runner mid-walk and has a run parked on it;
 * deciding it resumes or fails that run. Both are ours, so both return true
 * and the approval flow never tries to resume a Claude session for them.
 */
export interface DecisionDeps {
  grants: GrantBook;
  engine: WorkflowEngine;
  book: WorkflowBook;
  store: WorkflowStore;
  notify: (text: string) => Promise<void>;
}

export function workflowDecisionHandler(deps: DecisionDeps): (approval: Approval) => Promise<boolean> {
  return async (approval) => {
    if (!deps.grants.decided(approval)) return false;

    const run = deps.store.runAwaiting(approval.id);
    if (!run) return true;   // a standing grant; the row is settled and nothing was waiting

    const stored = deps.book.get(run.name);
    if (!stored) return true;

    const approved = approval.status === 'approved';
    const reason = approval.status === 'denied'
      ? (approval.denialReason ?? 'Denied by the owner.')
      : approval.status === 'expired' ? 'Expired without a decision.' : 'Approved by the owner.';
    const pausedMs = Math.max(0, (approval.decidedAt?.getTime() ?? Date.now()) - approval.createdAt.getTime());

    // Not awaited into the decision: the button answers now; the run can take a minute.
    void deps.engine.resume(run.id, stored.workflow, { approved, approvalId: approval.id, reason, pausedMs })
      .then((finished) => deps.notify(finished.status === 'done'
        ? `Workflow ${run.name} finished after your approval.`
        : `Workflow ${run.name} ${finished.status}: ${finished.error ?? ''}`.trim()))
      .catch(() => { /* the run row carries the failure */ });
    return true;
  };
}
