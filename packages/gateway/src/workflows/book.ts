import {
  validateWorkflow, untrustedNodes, untrustedArgs, taintProblems, MAX_CALL_DEPTH,
  Workflow as WorkflowSchema, type Workflow, type Problem, type WorkflowInput, type TaintContext,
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

export type CheckResult =
  | { ok: false; problems: Problem[] }
  | { ok: true; workflow: Workflow; staticPayloads: ReturnType<typeof validateWorkflow>['staticPayloads'] };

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
  /** Empty for a workflow that validates; otherwise why it will not run. */
  problems: string[];
  /** Whether a call to it returns only trusted content (round 2). */
  outputTrusted: boolean;
  /**
   * For one on a schedule: its automation, whether that is on, and when it
   * next runs (round 3). Null when it runs by hand.
   */
  schedule: { job: string; enabled: boolean; nextRun: string | null } | null;
}

function rawDescription(spec: string): string {
  try { const d = (JSON.parse(spec) as { description?: unknown }).description; return typeof d === 'string' ? d : ''; }
  catch { return ''; }
}

export interface WorkflowBookDeps {
  store: WorkflowStore;
  grants: GrantBook;
  jobBook: JobBook;
  endpoints: EndpointBook;
  tools: { get(name: string): unknown | null };
  onScheduleChanged: () => void;
  /** Whether Pause all is on, which holds a workflow's schedule too (row 318). */
  paused?: () => boolean;
  /** When a job next runs, from the scheduler (round 3). */
  nextRun?: (job: string) => string | null;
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
  /** A stored spec, checked against the schema only: enough to read a call target. */
  private peek(name: string): Workflow | null {
    const row = this.deps.store.get(name);
    if (!row) return null;
    try { const p = WorkflowSchema.safeParse(JSON.parse(row.spec)); return p.success ? p.data : null; } catch { return null; }
  }

  /**
   * What the stored workflows say about calls (round 2): a called workflow
   * can return outside content unless nothing in it is untrusted, given which
   * of its inputs this call fills from outside. A call that cannot be read,
   * loops, or goes deeper than MAX_CALL_DEPTH counts as outside content.
   */
  taintContext(untrustedInputs: ReadonlySet<string> = new Set()): TaintContext {
    const trusted = (name: string, inputs: ReadonlySet<string>, stack: string[]): boolean => {
      if (stack.includes(name) || stack.length >= MAX_CALL_DEPTH) return false;
      const child = this.peek(name);
      if (!child) return false;
      return untrustedNodes(child, { untrustedInputs: inputs, childOutputTrusted: (n, i) => trusted(n, i, [...stack, name]) }).size === 0;
    };
    return { untrustedInputs, childOutputTrusted: (n, i) => trusted(n, i, []) };
  }

  /** Validation as the gateway sees it: the shared rules, with what the stored workflows imply. */
  validate(raw: unknown): ReturnType<typeof validateWorkflow> {
    return validateWorkflow(raw, this.taintContext());
  }

  /**
   * Everything a save would say, without saving (workflow test, 2026-09-26).
   *
   * `cleo workflow validate` passed a workflow whose endpoint was not
   * registered, and the save that followed refused it. And a call to a
   * workflow that did not exist yet was judged by what it could return,
   * which is nothing trusted, so the author read that a value "came from
   * outside" and went looking at trust. It is missing, and it says so; the
   * save is refused for that either way.
   */
  check(raw: unknown, opts: { endpoints?: Iterable<string> } = {}): CheckResult {
    const parsed = WorkflowSchema.safeParse(raw);
    const missing = new Set(parsed.success
      ? parsed.data.nodes.flatMap((n) => (n.kind === 'workflow' && !this.peek(n.params.workflow) ? [n.params.workflow] : []))
      : []);
    const strict = this.taintContext();
    const v = validateWorkflow(raw, { ...strict, childOutputTrusted: (n, i) => missing.has(n) || strict.childOutputTrusted!(n, i) });
    // Endpoints a drafted workflow proposes count as registered: they are, the
    // moment the owner saves it (workflow author spec §4).
    const problems = [...v.problems, ...(parsed.success ? this.bindingProblems(parsed.data, new Set(opts.endpoints ?? [])) : [])];
    if (!v.ok || !v.workflow || problems.length > 0) return { ok: false, problems };
    return { ok: true, workflow: v.workflow, staticPayloads: v.staticPayloads };
  }

  /** The chain of calls from `from` that reaches `target`, or null. */
  private callPath(from: string, target: string, stack: string[]): string[] | null {
    if (stack.includes(from) || stack.length > MAX_CALL_DEPTH + 1) return null;
    const w = this.peek(from);
    if (!w) return null;
    for (const node of w.nodes) {
      if (node.kind !== 'workflow') continue;
      if (node.params.workflow === target) return [from, target];
      const rest = this.callPath(node.params.workflow, target, [...stack, from]);
      if (rest) return [from, ...rest];
    }
    return null;
  }

  save(raw: unknown, source: 'ui' | 'chat' | 'cli', opts: { create?: boolean } = {}): SaveResult {
    const name = WorkflowSchema.safeParse(raw).data?.name;
    if (opts.create && name !== undefined && this.deps.store.get(name)) {
      return { ok: false, taken: true, problems: [{ node: null, field: 'name',
        message: `A workflow called "${name}" already exists. Open it to change it, or pick another name.` }] };
    }

    const v = this.check(raw);
    if (!v.ok) return { ok: false, problems: v.problems };
    const w = v.workflow;

    const row = this.deps.store.put({ name: w.name, spec: JSON.stringify(w), source });
    const approvals = this.deps.grants.reconcile(w, this.deps.grants.needs(w, v.staticPayloads));
    this.syncSchedule(w);

    return { ok: true, workflow: w, version: row.version, approvals, grants: this.deps.grants.stateFor(w.name) };
  }

  /** The checks only the gateway can make. */
  private bindingProblems(w: Workflow, proposed: ReadonlySet<string> = new Set()): Problem[] {
    const problems: Problem[] = [];

    for (const node of w.nodes) {
      if (node.kind === 'tool' && !this.deps.tools.get(node.params.tool)) {
        problems.push({ node: node.id, field: 'params.tool',
          message: `There is no tool called "${node.params.tool}". Make it first, or pick one from the Tools screen.` });
      }
      if (node.kind === 'http' && !proposed.has(node.params.endpoint) && !this.deps.endpoints.get(node.params.endpoint)) {
        problems.push({ node: node.id, field: 'params.endpoint',
          message: `There is no endpoint called "${node.params.endpoint}". Register it on the Tools screen first.` });
      }
    }

    // Calls (round 2): the target exists, gets its required inputs, does not
    // come back here, and is not handed outside content it would run on this PC.
    const ctx = this.taintContext();
    for (const node of w.nodes) {
      if (node.kind !== 'workflow') continue;
      const child = this.peek(node.params.workflow);
      if (!child) {
        problems.push({ node: node.id, field: 'params.workflow', message: `There is no workflow called "${node.params.workflow}".` });
        continue;
      }
      for (const input of child.inputs) {
        if (!input.optional && input.default === undefined && !(input.name in node.params.args)) {
          problems.push({ node: node.id, field: `params.args.${input.name}`, message: `"${child.name}" needs "${input.label}" (${input.name}); give it a value here.` });
        }
      }
      const loop = this.callPath(child.name, w.name, []);
      if (loop) {
        problems.push({ node: node.id, field: 'params.workflow', message: `Calling "${child.name}" comes back to "${w.name}": ${loop.join(' → ')}.` });
        continue;
      }
      const outside = untrustedArgs(w, node.id, ctx);
      if (outside.size > 0) {
        const leak = taintProblems(child, this.taintContext(outside))[0];
        if (leak) {
          const ref = /"\{\{[^"]*\}\}"/.exec(leak.message)?.[0] ?? '';
          problems.push({ node: node.id, field: 'params.args',
            message: `Passing outside content into "${child.name}" would reach a script on this PC there (${leak.node}: ${ref}).` });
        }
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
    let raw: unknown;
    try { raw = JSON.parse(row.spec); } catch { return null; }
    const parsed = this.validate(raw);
    // A stored spec always validated when it was saved; one that no longer
    // does is not runnable, and `list` and `problemsWith` say why.
    if (!parsed.ok || !parsed.workflow) return null;
    return {
      workflow: parsed.workflow, version: row.version, source: row.source,
      createdAt: row.createdAt, updatedAt: row.updatedAt,
      grants: this.deps.grants.stateFor(name), trigger: this.triggerOf(parsed.workflow),
    };
  }

  /**
   * Every workflow kept, including one whose stored spec no longer validates
   * (a schema tightened since it was saved). That one is listed with its
   * problems rather than vanishing: the owner can open the problems, re-save
   * it, or delete it, and nothing runs it meanwhile.
   */
  /**
   * The trigger in words, and whether it will actually fire (row 318).
   *
   * A schedule switched off on the Jobs screen, or held by Pause all, read as
   * live here: "every day at 09:00" while nothing was going to run.
   */
  private scheduleOf(workflow: Workflow): WorkflowSummary['schedule'] {
    const start = workflow.nodes.find((n) => n.kind === 'start');
    if (!start || start.kind !== 'start' || start.params.trigger.kind !== 'schedule') return null;
    const job = scheduleJobName(workflow.name);
    const row = this.deps.jobBook.get(job);
    return { job, enabled: row ? row.enabled : true, nextRun: this.deps.nextRun?.(job) ?? null };
  }

  private triggerOf(workflow: Workflow): string {
    const words = describeTrigger(workflow);
    const start = workflow.nodes.find((n) => n.kind === 'start');
    if (!start || start.kind !== 'start' || start.params.trigger.kind !== 'schedule') return words;
    const job = this.deps.jobBook.get(scheduleJobName(workflow.name));
    if (job && !job.enabled) return `${words}, schedule switched off`;
    if (this.deps.paused?.()) return `${words}, paused with everything else`;
    return words;
  }

  list(): WorkflowSummary[] {
    return this.deps.store.list().map((row) => {
      const last = this.deps.store.listRuns(row.name, 1)[0] ?? null;
      const lastRun = last ? { id: last.id, status: last.status, startedAt: last.startedAt, endedAt: last.endedAt } : null;
      const stored = this.get(row.name);
      if (!stored) {
        const problems = this.problemsWith(row.name) ?? [];
        return {
          name: row.name, description: rawDescription(row.spec), version: row.version, source: row.source,
          trigger: 'does not run until it is fixed', inputs: 0, grants: this.deps.grants.stateFor(row.name),
          lastRun, updatedAt: row.updatedAt, problems: problems.map((p) => (p.node ? `${p.node}: ${p.message}` : p.message)),
          outputTrusted: false, schedule: null,
        };
      }
      return {
        name: row.name, description: stored.workflow.description, version: row.version, source: row.source,
        trigger: stored.trigger, inputs: stored.workflow.inputs.length, grants: stored.grants,
        lastRun, updatedAt: row.updatedAt, problems: [],
        outputTrusted: untrustedNodes(stored.workflow, this.taintContext()).size === 0,
        schedule: this.scheduleOf(stored.workflow),
      };
    });
  }

  /** Every kept save of one workflow, newest first (round 2). */
  versions(name: string): { version: number; source: string; savedAt: string }[] {
    return this.deps.store.listVersions(name);
  }

  /** One kept save, parsed when it still validates; null when there is no such save. */
  version(name: string, version: number): { version: number; source: string; savedAt: string; workflow: Workflow | null; problems: Problem[] } | null {
    const row = this.deps.store.getVersion(name, version);
    if (!row) return null;
    let raw: unknown = null;
    try { raw = JSON.parse(row.spec); } catch { /* reported below */ }
    const v = validateWorkflow(raw);
    return { version: row.version, source: row.source, savedAt: row.savedAt, workflow: v.ok ? v.workflow : null, problems: v.problems };
  }

  /**
   * An earlier save, saved again as the newest (round 2). Through `save`, so
   * it is validated, bound and approved exactly like any other save: a script
   * restored from last week asks again if its grant has since changed.
   */
  restore(name: string, version: number): SaveResult | null {
    const row = this.deps.store.getVersion(name, version);
    if (!row) return null;
    let raw: unknown;
    try { raw = JSON.parse(row.spec); } catch { return { ok: false, problems: [{ node: null, field: null, message: 'That save is not JSON.' }] }; }
    return this.save(raw, 'ui');
  }

  /** Why a stored workflow does not validate: null when there is none by that name, [] when it is fine. */
  problemsWith(name: string): Problem[] | null {
    const row = this.deps.store.get(name);
    if (!row) return null;
    try { return validateWorkflow(JSON.parse(row.spec)).problems; }
    catch { return [{ node: null, field: null, message: 'The stored spec is not JSON.' }]; }
  }

  remove(name: string): boolean {
    const jobName = scheduleJobName(name);
    if (this.deps.jobBook.get(jobName)) { this.deps.jobBook.remove(jobName); this.deps.onScheduleChanged(); }
    this.deps.grants.withdrawAll(name);
    return this.deps.store.remove(name);
  }
}
