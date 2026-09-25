import {
  validateWorkflow, type Workflow, type Problem, type WorkflowInput,
} from '@cleo/shared';
import { describeSchedule, type JobBook } from '../jobs/job-book.js';
import type { EndpointBook } from '../mcp/endpoints.js';
import type { Approval } from '../tiers/approvals.js';
import type { WorkflowStore } from '../store/workflows.js';
import type { GrantBook } from './grants.js';

/**
 * Workflows the owner keeps (D-149, spec §5, §8).
 *
 * `save` is the one door: validate against the shared schema, then the things
 * only the gateway knows — does that tool exist, does that endpoint, will the
 * job book take that schedule — then store, reconcile grants, and sync the
 * schedule automation. Every refusal is a problem naming a node, and nothing
 * is stored when there is one.
 */

export type SaveResult =
  | { ok: false; problems: Problem[]; taken?: true }
  | { ok: true; workflow: Workflow; version: number; approvals: Approval[]; grants: { pending: string[]; refused: string[] } };

export interface StoredWorkflow {
  workflow: Workflow;
  version: number;
  source: string;
  createdAt: string;
  updatedAt: string;
  grants: { pending: string[]; refused: string[] };
  /** The trigger in words. */
  trigger: string;
}

export interface WorkflowSummary {
  name: string;
  description: string;
  version: number;
  source: string;
  trigger: string;
  inputs: number;
  grants: { pending: string[]; refused: string[] };
  lastRun: { id: string; status: string; startedAt: string; endedAt: string | null } | null;
  updatedAt: string;
}

export interface WorkflowBookDeps {
  store: WorkflowStore;
  grants: GrantBook;
  jobBook: JobBook;
  endpoints: EndpointBook;
  tools: { get(name: string): unknown | null };
  onScheduleChanged: () => void;
}

export function scheduleJobName(workflow: string): string {
  return `wf-${workflow}`;
}

/** What a scheduled run gets for each input: its default. */
export function defaultArgs(inputs: WorkflowInput[]): Record<string, string> {
  const args: Record<string, string> = {};
  for (const input of inputs) if (input.default !== undefined) args[input.name] = input.default;
  return args;
}

export function describeTrigger(w: Workflow): string {
  const start = w.nodes.find((n) => n.kind === 'start');
  if (!start || start.kind !== 'start') return 'when you run it';
  return start.params.trigger.kind === 'schedule'
    ? describeSchedule(start.params.trigger.expression)
    : 'when you run it';
}

export class WorkflowBook {
  constructor(private readonly deps: WorkflowBookDeps) {}

  /**
   * `create` refuses a name that is already taken. Save is otherwise an
   * upsert, and "New workflow" with a familiar name replaced the old one
   * without a word — there is no version history to get it back from.
   */
  save(raw: unknown, source: 'ui' | 'chat' | 'cli', opts: { create?: boolean } = {}): SaveResult {
    const v = validateWorkflow(raw);
    if (!v.ok || !v.workflow) return { ok: false, problems: v.problems };
    const w = v.workflow;

    if (opts.create && this.deps.store.get(w.name)) {
      return { ok: false, taken: true, problems: [{ node: null, field: 'name',
        message: `A workflow called "${w.name}" already exists. Open it to change it, or pick another name.` }] };
    }

    const problems = this.bindingProblems(w);
    if (problems.length > 0) return { ok: false, problems };

    const row = this.deps.store.put({ name: w.name, spec: JSON.stringify(w), source });
    const approvals = this.deps.grants.reconcile(w, this.deps.grants.needs(w, v.staticPayloads));
    this.syncSchedule(w);

    return { ok: true, workflow: w, version: row.version, approvals, grants: this.deps.grants.stateFor(w.name) };
  }

  /** The checks only the gateway can make. */
  private bindingProblems(w: Workflow): Problem[] {
    const problems: Problem[] = [];

    for (const node of w.nodes) {
      if (node.kind === 'tool' && !this.deps.tools.get(node.params.tool)) {
        problems.push({ node: node.id, field: 'params.tool',
          message: `There is no tool called "${node.params.tool}". Make it first, or pick one from the Tools screen.` });
      }
      if (node.kind === 'http' && !this.deps.endpoints.get(node.params.endpoint)) {
        problems.push({ node: node.id, field: 'params.endpoint',
          message: `There is no endpoint called "${node.params.endpoint}". Register it on the Tools screen first.` });
      }
    }

    const start = w.nodes.find((n) => n.kind === 'start');
    if (start && start.kind === 'start' && start.params.trigger.kind === 'schedule') {
      const isNew = this.deps.jobBook.get(scheduleJobName(w.name)) === null;
      const refusal = this.deps.jobBook.checkSchedule(start.params.trigger.expression, isNew);
      if (refusal) problems.push({ node: start.id, field: 'params.trigger.expression', message: refusal });

      for (const input of w.inputs) {
        if (!input.optional && input.default === undefined) {
          problems.push({ node: null, field: `inputs.${input.name}`,
            message: `A scheduled run has nobody to ask, so "${input.label}" needs a default or must be optional.` });
        }
      }
    }
    return problems;
  }

  private syncSchedule(w: Workflow): void {
    const start = w.nodes.find((n) => n.kind === 'start');
    const jobName = scheduleJobName(w.name);
    const existing = this.deps.jobBook.get(jobName);
    const trigger = start && start.kind === 'start' ? start.params.trigger : { kind: 'manual' as const };

    if (trigger.kind === 'schedule') {
      const args = defaultArgs(w.inputs);
      if (existing) {
        this.deps.jobBook.revise(jobName, { expression: trigger.expression, note: 'the workflow was saved' });
        this.deps.jobBook.setDelivery(jobName, trigger.deliver ?? 'notify');
        this.deps.jobBook.setWorkflowArgs(jobName, args);
      } else {
        this.deps.jobBook.create({
          name: jobName, prompt: `Runs the workflow ${w.name}.`, expression: trigger.expression,
          deliver: trigger.deliver ?? 'notify', workflow: w.name, workflowArgs: args,
        });
      }
    } else if (existing) {
      this.deps.jobBook.remove(jobName);
    }
    this.deps.onScheduleChanged();
  }

  get(name: string): StoredWorkflow | null {
    const row = this.deps.store.get(name);
    if (!row) return null;
    const parsed = validateWorkflow(JSON.parse(row.spec));
    // A stored spec always validated when it was saved; a schema tightened
    // since then is reported, not hidden.
    if (!parsed.ok || !parsed.workflow) return null;
    return {
      workflow: parsed.workflow, version: row.version, source: row.source,
      createdAt: row.createdAt, updatedAt: row.updatedAt,
      grants: this.deps.grants.stateFor(name), trigger: describeTrigger(parsed.workflow),
    };
  }

  list(): WorkflowSummary[] {
    return this.deps.store.list().flatMap((row) => {
      const stored = this.get(row.name);
      if (!stored) return [];
      const last = this.deps.store.listRuns(row.name, 1)[0] ?? null;
      return [{
        name: row.name, description: stored.workflow.description, version: row.version, source: row.source,
        trigger: stored.trigger, inputs: stored.workflow.inputs.length, grants: stored.grants,
        lastRun: last ? { id: last.id, status: last.status, startedAt: last.startedAt, endedAt: last.endedAt } : null,
        updatedAt: row.updatedAt,
      }];
    });
  }

  remove(name: string): boolean {
    const jobName = scheduleJobName(name);
    if (this.deps.jobBook.get(jobName)) { this.deps.jobBook.remove(jobName); this.deps.onScheduleChanged(); }
    return this.deps.store.remove(name);
  }
}
