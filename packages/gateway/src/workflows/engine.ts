import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Logger } from 'pino';
import {
  type Workflow, type Node, type NodeResult, type WorkflowRun, type RunTrigger, type Condition, type RunPlan,
  topologicalOrder, repeatBodies, bodyOf, incoming, outgoing, nodeMap, renderTemplate, untrustedNodes, taintProblems, ancestorsOf,
  firstNumber, validateWorkflow, MAX_ITERATIONS, MAX_OUTPUT_BYTES, KEPT_OUTPUT_BYTES, REPEAT_BOUNDS, boundInput,
  MAX_CALL_DEPTH, untrustedArgs, resultText, nodeField, localDay, localTime, type TaintContext,
} from '@cleo/shared';
import { extractValue } from './extract.js';
import { validateValues, type ToolInput } from '../tools-creator/spec.js';
import type { WorkflowStore } from '../store/workflows.js';
import type { ActivityBook } from '../activity/activity.js';

/**
 * The workflow engine (D-149, spec §3).
 *
 * A graph walk. Nodes are visited in one deterministic order; a node runs when
 * every incoming edge has settled and at least one fired; the rest is
 * dispatch. Nothing here touches the host, the sandbox, a model or the
 * network — every kind that does is a `StepRunner` handed in, and those go
 * through the collaborators that already enforce tiers, audit and quota.
 *
 * Taint is decided once, statically, from the spec (`untrustedNodes`), and
 * stamped on each result here. A runner has no say in it: a runner that
 * could declare its own output trusted would be the boundary with a text box.
 */

export type StepOutcome =
  | { kind: 'ran'; ok: boolean; output: string; exitCode?: number | null; file?: string | null; error?: string | null }
  | { kind: 'awaiting-approval'; approvalId: string }
  | { kind: 'blocked'; reason: string };

export interface StepContext {
  run: WorkflowRun;
  workflow: Workflow;
  node: Node;
  /** Renders a template against inputs, earlier results and run facts. Throws `MissingReference`. */
  render: (template: string) => string;
  result: (nodeId: string) => NodeResult | undefined;
  /** Per run, under `<state>/workflow-runs/<id>/`. Scripts and files land here. */
  runDir: string;
  signal: AbortSignal;
  report: (text: string) => void;
  /** Inside a repeat body a node cannot park the run; it blocks instead (§3.2). */
  inRepeatBody: boolean;
  /** The approval that licenses this node on a resume, or null. */
  approvedBy: string | null;
}

export interface StepRunner { run(ctx: StepContext): Promise<StepOutcome> }
export type RunnerKind = 'shell' | 'script' | 'tool' | 'prompt' | 'http' | 'notify' | 'overlay' | 'artifact';

export interface EngineDeps {
  store: WorkflowStore;
  runners: Record<RunnerKind, StepRunner>;
  runsDir: string;
  activities?: ActivityBook;
  log: Logger;
  now?: () => number;
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  /** Arms `fn` after `ms` and returns the disarm; injectable so a test can fire a deadline. */
  timer?: (ms: number, fn: () => void) => () => void;
  /** Other workflows, for `workflow` nodes (round 2): load one as it is now, and what the stored ones imply about trust. */
  calls?: {
    load(name: string): { workflow: Workflow; version: number } | null;
    taintContext(untrustedInputs?: ReadonlySet<string>): TaintContext;
  };
}

export interface StartInput {
  workflow: Workflow; version: number; args: Record<string, string>; trigger: RunTrigger;
  /** Up to a node, or again from one (round 2). */
  plan?: RunPlan;
  /** Results carried over from an earlier run; those nodes are not run again. */
  seed?: Record<string, NodeResult>;
}
export interface Started { run: WorkflowRun; settled: Promise<WorkflowRun> }

export class MissingReference extends Error {
  constructor(refs: string[]) { super(`Nothing to put in ${refs.map((r) => `{{ ${r} }}`).join(', ')}.`); this.name = 'MissingReference'; }
}
export class RunStopped extends Error { constructor() { super('Stopped.'); this.name = 'RunStopped'; } }
export class Ceiling extends Error { constructor(detail: string) { super(detail); this.name = 'Ceiling'; } }
/** Something about this run, said as a sentence: it fails the run and is not a fault to log. */
export class RunProblem extends Error { constructor(detail: string) { super(detail); this.name = 'RunProblem'; } }

export function defaultSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(new RunStopped()); return; }
    const onAbort = (): void => { clearTimeout(timer); reject(new RunStopped()); };
    const timer = setTimeout(() => { signal.removeEventListener('abort', onAbort); resolve(); }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

export function defaultTimer(ms: number, fn: () => void): () => void {
  const t = setTimeout(fn, ms);
  return () => clearTimeout(t);
}

/** The declared inputs in the shape the generated-tool validator reads. */
function asToolInputs(workflow: Workflow): ToolInput[] {
  return workflow.inputs.map((i): ToolInput => {
    const optional = i.optional === true ? { optional: true } : {};
    switch (i.kind) {
      case 'select': return { kind: 'select', name: i.name, label: i.label, options: i.options ?? [], ...optional };
      case 'file': return { kind: 'file', name: i.name, label: i.label, ...optional };
      case 'number': return { kind: 'number', name: i.name, label: i.label, ...optional };
      default: return { kind: 'text', name: i.name, label: i.label, ...optional };
    }
  });
}

/**
 * Binds supplied values to the declared inputs: defaults filled, every problem
 * keyed by field — the same validator generated tools use, so a form and a CLI
 * are refused identically.
 */
export function checkArgs(workflow: Workflow, supplied: Record<string, string>): { ok: boolean; fields: Record<string, string>; args: Record<string, string> } {
  const args: Record<string, string> = {};
  for (const input of workflow.inputs) {
    const value = supplied[input.name] ?? input.default;
    if (value !== undefined && value !== '') args[input.name] = value;
  }
  const problems = validateValues({ inputs: asToolInputs(workflow) }, args);
  return { ok: problems.ok, fields: problems.fields, args };
}

type Exec = { kind: 'result'; result: NodeResult } | { kind: 'awaiting'; approvalId: string } | { kind: 'blocked'; reason: string };
interface View { get(id: string): NodeResult | undefined }

interface WalkState {
  run: WorkflowRun; workflow: Workflow; nodes: Map<string, Node>; order: string[];
  bodies: Map<string, Set<string>>; enclosing: Map<string, string>; untrusted: Set<string>;
  deadline: number; runDir: string; signal: AbortSignal; report: (text: string) => void;
  /** Which inputs came from outside and what called workflows return: the taint the walk judged by. */
  ctx: TaintContext;
  iterations: number; resume: { node: string; approvedBy: string } | null;
}

function skipped(at: string): NodeResult {
  return { ok: true, skipped: true, output: '', number: null, exitCode: null, file: null, untrusted: false, port: null, error: null, startedAt: at, endedAt: at };
}

function stopsOnError(node: Node): boolean {
  return 'onError' in node.params ? node.params.onError === 'stop' : true;
}

export class WorkflowEngine {
  private readonly aborts = new Map<string, AbortController>();
  /** The node each live run is on, so the canvas can light it (not persisted; a restart ends every run). */
  private readonly current = new Map<string, string>();
  private readonly now: () => number;
  private readonly sleep: (ms: number, signal: AbortSignal) => Promise<void>;
  private readonly timer: (ms: number, fn: () => void) => () => void;

  constructor(private readonly deps: EngineDeps) {
    this.now = deps.now ?? Date.now;
    this.sleep = deps.sleep ?? defaultSleep;
    this.timer = deps.timer ?? defaultTimer;
  }

  start(input: StartInput): Started {
    const id = randomUUID();
    const runDir = join(this.deps.runsDir, id);
    // A carried-over output longer than the row keeps goes into this run's
    // own directory, where a later resume reads it back (rehydrated()).
    if (input.seed) {
      mkdirSync(runDir, { recursive: true });
      for (const [node, r] of Object.entries(input.seed)) {
        if (r.output.length > KEPT_OUTPUT_BYTES) writeFileSync(join(runDir, `${node}.output.txt`), r.output, 'utf8');
      }
    }
    const run: WorkflowRun = {
      id, name: input.workflow.name, version: input.version, trigger: input.trigger,
      args: this.materialise(input.workflow, input.args, runDir), status: 'running',
      nodes: input.seed ? Object.fromEntries(Object.entries(input.seed).map(([k, r]) => [k, kept(r)])) : {}, error: null,
      plan: input.plan ?? null,
      awaitingNode: null, awaitingApprovalId: null, pausedMs: 0,
      startedAt: new Date(this.now()).toISOString(), endedAt: null,
    };
    this.deps.store.putRun(run);
    return { run, settled: this.walk(run, input.workflow, null) };
  }

  active(): string[] { return [...this.aborts.keys()]; }

  currentNode(runId: string): string | null { return this.current.get(runId) ?? null; }

  /**
   * Again from `from`, after a failure (round 2; n8n's "retry from here").
   *
   * Every result that does not depend on `from` is carried over, outputs in
   * full; `from` and everything after it run again with the same arguments.
   * Only for a finished run of the version saved now: a result from another
   * version could feed a node that no longer expects it.
   */
  rerun(runId: string, from: string, workflow: Workflow, version: number, trigger: RunTrigger = 'ui'): Started {
    const old = this.deps.store.getRun(runId);
    if (!old) throw new RunProblem('There is no run by that id.');
    if (old.status === 'running' || old.status === 'awaiting-approval') throw new RunProblem('That run has not finished.');
    if (old.version !== version) throw new RunProblem('The workflow was saved since this run. Run it again from the start.');
    if (!workflow.nodes.some((n) => n.id === from && n.kind !== 'start')) throw new RunProblem(`There is no node "${from}" to run again from.`);
    const target = bodyOf(workflow).get(from) ?? from;
    const redo = descendantsOf(workflow, target);
    redo.add(target);
    const oldDir = join(this.deps.runsDir, old.id);
    const seed = Object.fromEntries(Object.entries(old.nodes)
      .filter(([id]) => !redo.has(id))
      .map(([id, r]) => [id, rehydrated(r, oldDir, id)]));
    return this.start({ workflow, version, args: old.args, trigger, plan: { from: target, rerunOf: old.id }, seed });
  }

  /**
   * A `file` input is base64 on the wire and a file under `<runDir>/inputs/`
   * on disk; the argument becomes its path, which is what a template renders
   * (§1.2). Only content travels — a path from the wire would let a chat turn
   * name any file on this machine and have a run copy it.
   */
  private materialise(workflow: Workflow, args: Record<string, string>, runDir: string): Record<string, string> {
    const out = { ...args };
    for (const input of workflow.inputs) {
      const value = out[input.name];
      if (input.kind !== 'file' || value === undefined) continue;
      const dir = join(runDir, 'inputs');
      mkdirSync(dir, { recursive: true });
      const file = join(dir, input.name);   // the name is FIELD_NAME-validated, so it is a file name
      writeFileSync(file, Buffer.from(value, 'base64'));
      out[input.name] = file;
    }
    return out;
  }

  /** Why a run was stopped, when it was not the owner pressing Stop. */
  private readonly stopReasons = new Map<string, string>();

  stop(runId: string, reason?: string): boolean {
    const abort = this.aborts.get(runId);
    if (!abort) return false;
    if (reason) this.stopReasons.set(runId, reason);
    abort.abort();
    return true;
  }

  /**
   * Every live run, with one reason (gateway audit A8): at shutdown, so a shell
   * node's child is signalled rather than left running after the gateway, and
   * the run says why it ended. Returns how many were stopped.
   */
  stopAll(reason: string): number {
    let n = 0;
    for (const id of [...this.aborts.keys()]) if (this.stop(id, reason)) n += 1;
    return n;
  }

  /** Continues a parked run at the node that asked (§3.3). */
  async resume(runId: string, workflow: Workflow, decision: { approved: boolean; approvalId: string; reason: string; pausedMs: number }): Promise<WorkflowRun> {
    const run = this.deps.store.getRun(runId);
    if (!run) throw new Error(`No run ${runId}.`);
    if (run.status !== 'awaiting-approval' || !run.awaitingNode) return run;
    const node = run.awaitingNode;
    run.awaitingNode = null; run.awaitingApprovalId = null; run.pausedMs += decision.pausedMs;
    if (!decision.approved) {
      run.status = 'failed'; run.error = `"${workflow.nodes.find((n) => n.id === node)?.label ?? node}" was not approved: ${decision.reason}`;
      run.endedAt = new Date(this.now()).toISOString();
      this.deps.store.putRun(run);
      return run;
    }
    run.status = 'running';
    this.deps.store.putRun(run);
    return this.walk(run, workflow, { node, approvedBy: decision.approvalId });
  }

  /** At boot: nothing survives a restart mid-run, and the row says so. */
  failInterrupted(): number {
    let n = 0;
    for (const run of this.deps.store.runningRuns()) {
      run.status = 'failed'; run.error = 'The gateway restarted while this was running.';
      run.endedAt = new Date(this.now()).toISOString();
      this.deps.store.putRun(run); n += 1;
    }
    return n;
  }

  /**
   * Never rejects. Callers fire and forget this (the run route answers 202 and
   * does not wait), so a rejection here was an unhandled one, and the setup
   * below (a directory, an activity card) touches the disk and the database.
   * Whatever escapes becomes a failed run with a sentence.
   */
  private async walk(run: WorkflowRun, workflow: Workflow, resume: WalkState['resume']): Promise<WorkflowRun> {
    try {
      return await this.walkInner(run, workflow, resume);
    } catch (err) {
      this.deps.log.error({ err, run: run.id }, 'workflow run could not start');
      this.aborts.delete(run.id);
      this.current.delete(run.id);
      run.status = 'failed';
      run.error = `The run could not start: ${err instanceof Error ? err.message : String(err)}`;
      run.endedAt = new Date(this.now()).toISOString();
      try { this.deps.store.putRun(run); } catch { /* the log has it */ }
      return run;
    }
  }

  private async walkInner(run: WorkflowRun, workflow: Workflow, resume: WalkState['resume']): Promise<WorkflowRun> {
    const abort = new AbortController();
    let clockExpired = false;
    this.aborts.set(run.id, abort);
    // The directory first: if it cannot be made, no activity card is left
    // spinning for a run that never started.
    const runDir = join(this.deps.runsDir, run.id);
    mkdirSync(runDir, { recursive: true });
    const activity = this.deps.activities?.start({ kind: 'workflow', label: `Workflow ${run.name}`, taskId: `workflow-run:${run.id}` });
    const report = (text: string): void => { if (activity) this.deps.activities!.step(activity.id, text); };

    // A called run judges its own inputs by what its caller filled from outside.
    const outsideInputs = new Set(run.plan?.untrustedInputs ?? []);
    const ctx: TaintContext = this.deps.calls?.taintContext(outsideInputs) ?? { untrustedInputs: outsideInputs };
    const state: WalkState = {
      run, workflow, nodes: nodeMap(workflow), order: topologicalOrder(workflow) ?? [], ctx,
      bodies: repeatBodies(workflow), enclosing: bodyOf(workflow), untrusted: untrustedNodes(workflow, ctx),
      deadline: Date.parse(run.startedAt) + workflow.limits.wallClockMinutes * 60_000 + run.pausedMs,
      runDir, signal: abort.signal, report, iterations: 0, resume,
    };
    // The wall clock is a timer, not only a check between nodes: a node that
    // outlives it is cut off through its signal, and the run settles even if
    // the runner ignores the signal (the walk races every runner against it).
    const disarm = this.timer(Math.max(0, state.deadline - this.now()), () => { clockExpired = true; abort.abort(); });
    // On a resume the row holds the first 8 KB of each output; the rest is in
    // the run directory, and a template after the park must see all of it.
    const results = new Map<string, NodeResult>(Object.entries(run.nodes).map(([id, r]) => [id, rehydrated(r, runDir, id)]));
    const view: View = { get: (id) => results.get(id) };
    const persist = (): void => { run.nodes = Object.fromEntries([...results].map(([id, r]) => [id, kept(r)])); this.deps.store.putRun(run); };
    const settle = (status: WorkflowRun['status'], error: string | null): void => {
      run.status = status; run.error = error; run.endedAt = new Date(this.now()).toISOString(); persist();
      if (!activity) return;
      if (status === 'done') this.deps.activities!.finish(activity.id, { detail: 'Done.' });
      else this.deps.activities!.fail(activity.id, error ?? status);
    };

    try {
      // The book validated this spec when it was saved and again when it was
      // loaded; this is the third look, for any caller that did neither.
      // Nothing reaches the host from a spec that carries untrusted content there.
      const taint = taintProblems(workflow, state.ctx);
      if (taint.length > 0) { settle('blocked', `A step would carry untrusted content onto this PC: ${taint[0]!.message}`); return run; }

      // Up to a node: that node and what it needs, nothing after or beside it.
      // A node inside a repeat means the whole repeat.
      const stopAfter = run.plan?.stopAfter ? (state.enclosing.get(run.plan.stopAfter) ?? run.plan.stopAfter) : null;
      const needed = stopAfter ? new Set([...(ancestorsOf(workflow).get(stopAfter) ?? []), stopAfter]) : null;

      /**
       * The walk, in batches (round 2). A node is ready when every node before
       * it has settled; up to `limits.concurrency` ready nodes run at once, in
       * topological order. With one, that is the first node of the order each
       * time: the walk as it always was. A node that cannot fire is skipped as
       * soon as it is ready, without taking a place in the batch.
       */
      const width = Math.max(1, workflow.limits.concurrency ?? 1);
      const todo = state.order.filter((id) => !state.enclosing.has(id) && !results.has(id) && (!needed || needed.has(id)));
      const settledBefore = (id: string): boolean => incoming(workflow, id).every((e) => results.has(e.from));
      let finishedAt: string | null = null;

      while (todo.length > 0 && finishedAt === null) {
        this.checkClock(state);
        for (let i = 0; i < todo.length;) {
          const id = todo[i]!;
          const node = state.nodes.get(id)!;
          if (node.kind !== 'start' && settledBefore(id) && !this.fired(workflow, id, view)) { results.set(id, skipped(this.iso())); todo.splice(i, 1); continue; }
          i += 1;
        }
        const batch = todo.filter((id) => state.nodes.get(id)!.kind === 'start' || settledBefore(id)).slice(0, width);
        if (batch.length === 0) break;
        for (const id of batch) todo.splice(todo.indexOf(id), 1);

        // Siblings share a signal of their own: a failure that ends the run
        // stops the others; a question does not, it waits for them.
        const batchAbort = new AbortController();
        const batchState: WalkState = { ...state, signal: AbortSignal.any([state.signal, batchAbort.signal]) };
        const ends = (out: Exec, node: Node): boolean =>
          out.kind === 'blocked' || (out.kind === 'result' && !out.result.ok && !out.result.skipped && stopsOnError(node));
        const outcomes = await Promise.allSettled(batch.map(async (id) => {
          const node = state.nodes.get(id)!;
          report(node.label);
          this.current.set(run.id, id);
          const approvedBy = resume && resume.node === id ? resume.approvedBy : null;
          const out = await this.execute(node, view, batch.length > 1 ? batchState : state, false, approvedBy);
          if (ends(out, node)) batchAbort.abort();
          return { id, node, out };
        }));

        // Run-level trouble first (Stop, the clock, a ceiling), as before.
        for (const o of outcomes) {
          if (o.status === 'rejected' && !(o.reason instanceof RunStopped && batchAbort.signal.aborted && !state.signal.aborted)) throw o.reason;
        }
        // Then in order: record what ran; the first ending decides the run.
        let parked: { id: string; approvalId: string } | null = null;
        let ended: { status: 'failed' | 'blocked'; error: string } | null = null;
        for (const o of outcomes) {
          if (o.status !== 'fulfilled') continue;   // a sibling stopped because another ended the run
          const { id, node, out } = o.value;
          if (out.kind === 'awaiting') { parked ??= { id, approvalId: out.approvalId }; continue; }
          if (out.kind === 'blocked') { ended ??= { status: 'blocked', error: out.reason }; continue; }
          results.set(id, out.result);
          if (!out.result.ok && !out.result.skipped && stopsOnError(node)) ended ??= { status: 'failed', error: `"${node.label}" failed: ${out.result.error ?? 'no detail'}` };
          if (id === stopAfter) finishedAt = id;
        }
        persist();
        if (ended) { settle(ended.status, ended.error); return run; }
        if (parked) {
          run.status = 'awaiting-approval'; run.awaitingNode = parked.id; run.awaitingApprovalId = parked.approvalId; persist();
          if (activity) this.deps.activities!.finish(activity.id, { detail: 'Waiting for your approval.' });
          return run;
        }
      }
      settle('done', null);
    } catch (err) {
      if (clockExpired) settle('failed', `It ran longer than ${workflow.limits.wallClockMinutes} minutes.`);
      else if (err instanceof RunStopped || abort.signal.aborted) settle('stopped', this.stopReasons.get(run.id) ?? 'Stopped by the owner.');
      else {
        settle('failed', err instanceof Error ? err.message : String(err));
        if (!(err instanceof Ceiling) && !(err instanceof MissingReference) && !(err instanceof RunProblem)) this.deps.log.error({ err, run: run.id }, 'workflow run failed');
      }
    } finally {
      disarm();
      this.aborts.delete(run.id);
      this.current.delete(run.id);
      this.stopReasons.delete(run.id);
    }
    return run;
  }

  private iso(): string { return new Date(this.now()).toISOString(); }

  /** The runner's answer, or RunStopped the moment the signal fires — a runner that ignores it does not hold the run. */
  private untilAborted<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
    if (signal.aborted) return Promise.reject(new RunStopped());
    return new Promise<T>((resolve, reject) => {
      const onAbort = (): void => reject(new RunStopped());
      signal.addEventListener('abort', onAbort, { once: true });
      work.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
    });
  }

  private checkClock(state: WalkState): void {
    if (state.signal.aborted) throw new RunStopped();
    if (this.now() > state.deadline) throw new Ceiling(`It ran longer than ${state.workflow.limits.wallClockMinutes} minutes.`);
  }

  /** At least one incoming edge fired. */
  private fired(workflow: Workflow, id: string, view: View): boolean {
    return incoming(workflow, id).some((e) => { const r = view.get(e.from); return r !== undefined && !r.skipped && r.port === e.port; });
  }

  private resolver(state: WalkState, view: View): (ref: string) => string | null {
    return (ref) => {
      if (ref === 'now') return this.iso();
      if (ref === 'today') return localDay(new Date(this.now()));
      if (ref === 'time') return localTime(new Date(this.now()));
      if (ref === 'run.id') return state.run.id;
      if (ref === 'run.startedAt') return state.run.startedAt;
      if (ref === 'workflow.name') return state.workflow.name;
      const p = ref.split('.');
      if (p[0] === 'inputs' && p[1] !== undefined) return state.run.args[p[1]] ?? null;
      if (p[0] === 'nodes' && p[1] !== undefined) {
        const r = view.get(p[1]);
        return r && p[2] !== undefined ? nodeField(r, p[2]) : null;
      }
      return null;
    };
  }

  private evaluate(c: Condition, view: View, state: WalkState, render: (t: string) => string): boolean {
    if (c.check === 'input') return (state.run.args[c.name] ?? '').trim() !== '';
    const r = view.get(c.node);
    if (!r || r.skipped) return false;
    switch (c.check) {
      case 'ok': return r.ok;
      case 'failed': return !r.ok;
      case 'contains': return r.output.toLowerCase().includes(render(c.phrase).toLowerCase());
      case 'lacks': return !r.output.toLowerCase().includes(render(c.phrase).toLowerCase());
      case 'above': return r.number !== null && r.number > c.value;
      case 'below': return r.number !== null && r.number < c.value;
      case 'changed': return r.ok && this.changedSinceLastRun(c.node, r.output, state);
      default: return false;
    }
  }

  /**
   * Whether a node's output differs from the last run's (round 3). The row
   * keeps the first KEPT_OUTPUT_BYTES of an output and the run directory the
   * whole of a longer one; without that file, only the kept part is compared,
   * so a missing file cannot make every run look new.
   */
  private changedSinceLastRun(nodeId: string, output: string, state: WalkState): boolean {
    const last = this.deps.store.lastOutput(state.run.name, nodeId, state.run.startedAt);
    if (!last) return true;
    if (last.output.length < KEPT_OUTPUT_BYTES) return last.output.trim() !== output.trim();
    try {
      return readFileSync(join(this.deps.runsDir, last.runId, `${nodeId}.output.txt`), 'utf8').trim() !== output.trim();
    } catch {
      return last.output !== output.slice(0, KEPT_OUTPUT_BYTES);
    }
  }

  private async execute(node: Node, view: View, state: WalkState, inRepeatBody: boolean, approvedBy: string | null): Promise<Exec> {
    const startedAt = this.iso();
    const resolve = this.resolver(state, view);
    const render = (template: string): string => {
      const out = renderTemplate(template, resolve);
      if (out.missing.length > 0) throw new MissingReference(out.missing);
      return out.text;
    };
    const base = (partial: Partial<NodeResult>): NodeResult => ({
      ok: true, skipped: false, output: '', number: null, exitCode: null, file: null,
      untrusted: state.untrusted.has(node.id), port: 'out', error: null, startedAt, endedAt: this.iso(), ...partial,
    });

    switch (node.kind) {
      case 'start': return { kind: 'result', result: base({}) };
      case 'if': {
        const yes = this.evaluate(node.params.when, view, state, render);
        return { kind: 'result', result: base({ port: yes ? 'true' : 'false', output: yes ? 'true' : 'false' }) };
      }
      case 'wait': {
        await this.sleep(Math.min(node.params.seconds * 1000, Math.max(0, state.deadline - this.now())), state.signal);
        this.checkClock(state);
        return { kind: 'result', result: base({}) };
      }
      case 'repeat': return this.repeat(node, view, state, render, base);
      case 'extract': {
        const source = view.get(node.params.from);
        const label = state.nodes.get(node.params.from)?.label ?? node.params.from;
        if (!source || source.skipped) return { kind: 'result', result: base({ ok: false, error: `"${label}" did not run, so there is nothing to read.` }) };
        const out = extractValue(source.output, label, node.params);
        return { kind: 'result', result: out.ok
          ? base({ output: out.value, number: firstNumber(out.value) })
          : base({ ok: false, error: out.error }) };
      }
      case 'workflow': return this.call(node, state, render, base);
      default: {
        const runner = this.deps.runners[node.kind];
        // Tried again on an ordinary failure, never on a question or a block:
        // those are answers, not flakes (round 2).
        const retry = node.params as { retries?: number; retryDelaySeconds?: number };
        const tries = 1 + (retry.retries ?? 0);
        let attempts = 0;
        let outcome: StepOutcome;
        for (;;) {
          attempts += 1;
          outcome = await this.untilAborted(runner.run({
            run: state.run, workflow: state.workflow, node, render, result: (id) => view.get(id),
            runDir: state.runDir, signal: state.signal, report: state.report, inRepeatBody, approvedBy,
          }), state.signal);
          this.checkClock(state);
          if (outcome.kind !== 'ran' || outcome.ok || attempts >= tries) break;
          state.report(`${node.label}: try ${attempts + 1} of ${tries}`);
          const delay = Math.min((retry.retryDelaySeconds ?? 10) * 1000, Math.max(0, state.deadline - this.now()));
          if (delay > 0) await this.sleep(delay, state.signal);
          this.checkClock(state);
        }
        if (outcome.kind === 'awaiting-approval') return { kind: 'awaiting', approvalId: outcome.approvalId };
        if (outcome.kind === 'blocked') return { kind: 'blocked', reason: outcome.reason };
        if (Buffer.byteLength(outcome.output, 'utf8') > MAX_OUTPUT_BYTES) {
          return { kind: 'result', result: base({ ok: false, error: `It produced more than ${MAX_OUTPUT_BYTES / 1000} KB, which is more than a result should be.` }) };
        }
        if (outcome.output.length > KEPT_OUTPUT_BYTES) writeFileSync(join(state.runDir, `${node.id}.output.txt`), outcome.output, 'utf8');
        return { kind: 'result', result: base({
          ok: outcome.ok, output: outcome.output, number: firstNumber(outcome.output),
          exitCode: outcome.exitCode ?? null, file: outcome.file ?? null, error: outcome.error ?? null,
          ...(attempts > 1 ? { attempts } : {}),
        }) };
      }
    }
  }

  /**
   * One workflow run as a step of another (round 2).
   *
   * The child is loaded as it is now and the trust check is made again: it
   * may have changed since the caller was saved, and a child that now runs an
   * input on this PC must not be handed outside content. It runs as its own
   * run (on its own Runs list, marked as called), under the caller's Stop,
   * and its result text becomes this node's output. A child that parks for an
   * approval blocks the call; the caller cannot wait inside a step.
   */
  private async call(node: Node & { kind: 'workflow' }, state: WalkState, render: (t: string) => string, base: (p: Partial<NodeResult>) => NodeResult): Promise<Exec> {
    const fail = (error: string): Exec => ({ kind: 'result', result: base({ ok: false, error }) });
    const calls = this.deps.calls;
    if (!calls) return fail('Calling another workflow is not available here.');
    const name = node.params.workflow;
    const depth = (state.run.plan?.depth ?? 0) + 1;
    const chain = state.run.plan?.chain ?? [state.workflow.name];
    if (depth > MAX_CALL_DEPTH) return fail(`Workflows call each other more than ${MAX_CALL_DEPTH} deep; "${name}" was not run.`);
    if (chain.includes(name)) return fail(`Calling "${name}" would come back round: ${[...chain, name].join(' → ')}.`);
    const loaded = calls.load(name);
    if (!loaded) return fail(`There is no workflow called "${name}" that can run.`);

    // Trust first: it needs no values, and nothing is rendered for a call
    // that must not happen.
    const outside = untrustedArgs(state.workflow, node.id, state.ctx);
    const leak = taintProblems(loaded.workflow, calls.taintContext(outside))[0];
    if (leak) {
      return fail(`Calling "${name}" now would carry outside content onto this PC (${leak.node}). It has changed since this workflow was saved; save this one again to see why.`);
    }

    const args = Object.fromEntries(Object.entries(node.params.args).map(([k, t]) => [k, render(t)]));
    const bound = checkArgs(loaded.workflow, args);
    if (!bound.ok) return fail(`"${name}" is missing: ${Object.values(bound.fields).join(' ')}`);

    const started = this.start({
      workflow: loaded.workflow, version: loaded.version, args: bound.args, trigger: 'workflow',
      plan: { calledBy: state.run.id, depth, chain: [...chain, name], untrustedInputs: [...outside] },
    });
    state.report(`${node.label}: running ${name}`);
    const onAbort = (): void => { this.stop(started.run.id); };
    state.signal.addEventListener('abort', onAbort, { once: true });
    let finished: WorkflowRun;
    try { finished = await started.settled; } finally { state.signal.removeEventListener('abort', onAbort); }
    // The caller was stopped (by the owner or its own clock): so is this step.
    if (state.signal.aborted) throw new RunStopped();

    if (finished.status === 'done') {
      const output = resultText(finished, loaded.workflow);
      return { kind: 'result', result: base({ output, number: firstNumber(output) }) };
    }
    if (finished.status === 'awaiting-approval') {
      return { kind: 'blocked', reason: `"${name}" is waiting for your approval of "${finished.awaitingNode ?? '?'}". Decide it on Approvals, then run this again.` };
    }
    return fail(`"${name}" ${finished.status}: ${finished.error ?? 'no detail'}`);
  }

  private async repeat(node: Node & { kind: 'repeat' }, view: View, state: WalkState, render: (t: string) => string, base: (p: Partial<NodeResult>) => NodeResult): Promise<Exec> {
    const p = node.params;
    const body = state.bodies.get(node.id) ?? new Set<string>();
    const bodyOrder = state.order.filter((id) => body.has(id));
    const collect = p.collect ?? bodyOrder.find((id) => outgoing(state.workflow, id).length === 0) ?? null;
    const outputs: string[] = []; const numbers: number[] = [];
    let count = 0; let last: Record<string, NodeResult> = {};
    const loopStart = this.now();
    // A bound may read a number input (round 2); it is checked here, where
    // the value is known, against the same range the schema gives a number.
    const bound = (field: keyof typeof REPEAT_BOUNDS): number | undefined => {
      const v = p[field];
      if (v === undefined || typeof v === 'number') return v;
      const name = boundInput(v) ?? '';
      const raw = (state.run.args[name] ?? '').trim();
      const n = Number(raw);
      if (raw === '' || !Number.isInteger(n) || n < 1 || n > REPEAT_BOUNDS[field]) {
        throw new RunProblem(`"${node.label}" needs a whole number from 1 to ${REPEAT_BOUNDS[field]} for "${field}"; the input "${name}" was ${raw || 'empty'}.`);
      }
      return n;
    };
    const times = bound('times'); const forSeconds = bound('forSeconds'); const everySeconds = bound('everySeconds');
    const limitTimes = times ?? Number.POSITIVE_INFINITY;
    const limitMs = forSeconds !== undefined ? forSeconds * 1000 : Number.POSITIVE_INFINITY;

    while (count < limitTimes && this.now() - loopStart < limitMs) {
      if (state.iterations >= MAX_ITERATIONS) throw new Ceiling(`More than ${MAX_ITERATIONS} repeat iterations in one run.`);
      this.checkClock(state);
      const iterationStart = this.now();
      const local = new Map<string, NodeResult>();
      const partial: NodeResult = base({ count, outputs: [...outputs], numbers: [...numbers], port: 'each' });
      const scoped: View = { get: (id) => local.get(id) ?? (id === node.id ? partial : view.get(id)) };

      for (const id of bodyOrder) {
        const bn = state.nodes.get(id)!;
        const fired = incoming(state.workflow, id).some((e) => {
          if (e.from === node.id) return e.port === 'each';
          const r = scoped.get(e.from); return r !== undefined && !r.skipped && r.port === e.port;
        });
        if (!fired) { local.set(id, skipped(this.iso())); continue; }
        state.report(`${node.label} ${count + 1}: ${bn.label}`);
        this.current.set(state.run.id, id);
        const out = await this.execute(bn, scoped, state, true, null);
        if (out.kind === 'awaiting') {
          return { kind: 'blocked', reason: `"${bn.label}" needs your approval and runs inside "${node.label}", which cannot wait. Make its script static so it is approved when the workflow is saved.` };
        }
        if (out.kind === 'blocked') return out;
        local.set(id, out.result);
        if (!out.result.ok && stopsOnError(bn)) {
          return { kind: 'result', result: base({ ok: false, port: null, error: `"${bn.label}" failed on pass ${count + 1}: ${out.result.error ?? 'no detail'}`, count, outputs, numbers, lastIteration: Object.fromEntries(local) }) };
        }
      }

      count += 1; state.iterations += 1; last = Object.fromEntries(local);
      if (collect) { const r = local.get(collect); if (r && !r.skipped) { outputs.push(r.output); if (r.number !== null) numbers.push(r.number); } }
      if (p.until && this.evaluate(p.until, scoped, state, render)) break;

      if (everySeconds !== undefined && count < limitTimes) {
        const remaining = everySeconds * 1000 - (this.now() - iterationStart);
        const untilLimit = limitMs - (this.now() - loopStart);
        const wait = Math.min(remaining, untilLimit, state.deadline - this.now());
        if (wait > 0) await this.sleep(wait, state.signal);   // Review Focus 2: never negative, never past a bound
      }
    }

    return { kind: 'result', result: base({
      output: outputs.join('\n'), number: firstNumber(outputs.join('\n')), port: 'done',
      count, outputs, numbers, lastIteration: last,
    }) };
  }
}

/** The whole output again, when the row kept only the first 8 KB and the run directory has the rest. */
function rehydrated(r: NodeResult, runDir: string, id: string): NodeResult {
  if (r.output.length < KEPT_OUTPUT_BYTES) return r;
  const full = join(runDir, `${id}.output.txt`);
  return existsSync(full) ? { ...r, output: readFileSync(full, 'utf8') } : r;
}

/** Every node downstream of `id`, not including it. */
function descendantsOf(w: Workflow, id: string): Set<string> {
  const seen = new Set<string>();
  const stack = [id];
  while (stack.length > 0) {
    for (const e of outgoing(w, stack.pop()!)) if (!seen.has(e.to)) { seen.add(e.to); stack.push(e.to); }
  }
  return seen;
}

/** What a row keeps of what a repeat collected, in all (performance audit, round 3). */
const KEPT_OUTPUTS_BYTES = 64 * 1024;

/**
 * What the row keeps: the first 8 KB of each output (the rest is in the run
 * directory), and of a repeat's collected outputs, the first ones up to 64 KB
 * — a thousand passes of 200 KB were rewritten whole on every persist and
 * read every 700 ms by the run's page. The run itself has them all.
 */
function kept(r: NodeResult): NodeResult {
  const trim = (x: NodeResult): NodeResult => (x.output.length > KEPT_OUTPUT_BYTES ? { ...x, output: x.output.slice(0, KEPT_OUTPUT_BYTES) } : x);
  let out = trim(r);
  if (out.outputs) {
    const outputs: string[] = [];
    let size = 2;
    for (const o of out.outputs) {
      const item = o.length > KEPT_OUTPUT_BYTES ? o.slice(0, KEPT_OUTPUT_BYTES) : o;
      size += JSON.stringify(item).length + 1;
      if (size > KEPT_OUTPUTS_BYTES) break;
      outputs.push(item);
    }
    if (outputs.length !== out.outputs.length || outputs.some((o, i) => o !== out.outputs![i])) out = { ...out, outputs };
  }
  return out.lastIteration
    ? { ...out, lastIteration: Object.fromEntries(Object.entries(out.lastIteration).map(([k, v]) => [k, trim(v)])) }
    : out;
}

/** Re-reads a stored spec; the engine never trusts a column blindly. */
export function parseStoredSpec(spec: string): Workflow | null {
  try { const v = validateWorkflow(JSON.parse(spec)); return v.ok ? v.workflow : null; } catch { return null; }
}
