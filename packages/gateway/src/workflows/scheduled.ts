import { resultText } from '@cleo/shared';
import { checkArgs, type WorkflowEngine } from './engine.js';
import type { WorkflowBook } from './book.js';

/**
 * A schedule that runs a workflow instead of a prompt (D-149, §8), the way the
 * scheduler calls it: the string is what the automation delivers, a throw is
 * what its failure policy counts.
 *
 * A run that parks for an approval is neither. It used to be booked as a
 * failure — the count went up, the on-failure policy fired, and the owner
 * read "The run ended awaiting-approval." as if something had broken. It is
 * delivered as the sentence below instead; the result of the resumed run
 * then arrives as a workflow notification, not through the job's own
 * delivery (D-149 costs).
 */
export interface ScheduledDeps { book: Pick<WorkflowBook, 'get'>; engine: Pick<WorkflowEngine, 'start'> }
export interface ScheduledJob { workflow: string; workflowArgs?: Record<string, string> | null }

export async function runScheduledWorkflow(deps: ScheduledDeps, job: ScheduledJob): Promise<string> {
  const stored = deps.book.get(job.workflow);
  if (!stored) throw new Error(`The workflow "${job.workflow}" no longer exists.`);
  const bound = checkArgs(stored.workflow, job.workflowArgs ?? {});
  if (!bound.ok) throw new Error(`Inputs missing for a scheduled run: ${Object.values(bound.fields).join(' ')}`);

  const finished = await deps.engine.start({
    workflow: stored.workflow, version: stored.version, args: bound.args, trigger: 'schedule',
  }).settled;

  if (finished.status === 'awaiting-approval') {
    const label = stored.workflow.nodes.find((n) => n.id === finished.awaitingNode)?.label ?? finished.awaitingNode ?? '?';
    return `Workflow ${stored.workflow.name} is waiting for your approval of "${label}" on Approvals. It carries on once you decide, and the result arrives as a notification.`;
  }
  if (finished.status !== 'done') throw new Error(finished.error ?? `The run ended ${finished.status}.`);
  return resultText(finished, stored.workflow);
}
