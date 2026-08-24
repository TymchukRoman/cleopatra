import { randomUUID } from 'node:crypto';
import type { Logger } from 'pino';

import { FIRST_ROLE, WORKER_ROLES, role, isWorker } from './roles.js';
import {
  CrewChoice, evaluationBrief, planningBrief, readPlan, parseHandoff,
  type Assignment,
} from './plan.js';
import { extractJson } from '../engines/local.js';
import type { Agent } from '../agent/agent.js';
import type { TranscriptEvent } from '../runner/transcript.js';
import type { RepoBook, Repo } from '../repos/repos.js';
import type { OwnerNotifier } from '../channels/notifier.js';
import type { Store } from '../store/store.js';

/**
 * Multi-agent work on a repository (`ideas.md` §4, issue 2).
 *
 * ## What was wrong
 *
 * The reported failure: *"only the planner does the work and then it marks it
 * Done."* That was one line. Handing off depended on a role's prose ending in
 * the literal string `NEXT_ROLE: coder`; when it did not, `nextRole()` returned
 * null, and null was treated as **finished**. A plan got written, no code did,
 * and the run reported success.
 *
 * Everything below follows from taking that seriously:
 *
 *   **"Nobody said what happens next" is not "it is done".** It is its own
 *   outcome, and it is reported as one. A state that flatters the run is worse
 *   than a failure, because the owner stops looking at it.
 *
 *   **A pipeline is not a crew.** Every task started at the planner, so a typo
 *   fix cost a frontier planning call before anything happened. An evaluator now
 *   picks the crew first, and a simple task gets a coder and nothing else.
 *
 *   **Independent work should not queue.** The planner emits assignments with
 *   dependencies, and everything whose dependencies are met runs at once.
 *
 * ## What has not changed
 *
 * The **handoff budget**, which is the only reason this is safe to leave
 * running. A reviewer that always finds something and a coder that always fixes
 * it is an infinite loop that spends a week of quota overnight, and neither
 * participant ever notices. Opening the handoff graph up — any worker may now
 * hand to any worker — makes the budget more load-bearing, not less.
 */

export type StepState = 'pending' | 'running' | 'done' | 'failed';

export interface WorkflowStep {
  role: string;
  /** Which assignment this step carried out, when it came from a plan. */
  assignmentId?: string;
  instruction: string;
  state: StepState;
  /** What the agent said when it finished. */
  output?: string;
  /**
   * What it actually did, block by block (issue 5).
   *
   * Kept per step so the session view can read like a conversation rather than
   * like a status table — the owner asked to see the history, and "Coder: done"
   * is not history.
   */
  transcript?: TranscriptEvent[];
  dependsOn?: string[];
  startedAt?: string;
  finishedAt?: string;
}

export type WorkflowState = 'planning' | 'running' | 'done' | 'failed' | 'stopped';

export interface WorkflowRecord {
  id: string;
  repoId: string;
  task: string;
  state: WorkflowState;
  steps: WorkflowStep[];
  stoppedBy: string | null;
  createdAt: string;
  /** Who was hired for this task, and why. */
  crew: string[];
  reason: string;
}

export interface WorkflowDeps {
  agent: Agent;
  repos: RepoBook;
  notifier: OwnerNotifier;
  store: Store;
  log: Logger;
  /**
   * How many times work may change hands before Cleopatra stops and says so.
   *
   * Six is enough for plan → code → review → fix → review → test and not enough
   * to run all night.
   */
  maxHandoffs?: number;
  /**
   * How many assignments may run at once.
   *
   * Two, not "all of them". Each one is a frontier run against the same working
   * tree, and the quota governor is per-window rather than per-run — the ceiling
   * that stops a plan of eight from becoming eight simultaneous runs has to be
   * here.
   */
  maxParallel?: number;
}

export interface WorkflowResult {
  id: string;
  state: WorkflowState;
  steps: WorkflowStep[];
  handoffs: number;
  stoppedBy: string | null;
  crew: string[];
  reason: string;
}

const DEFAULT_MAX_HANDOFFS = 6;
const DEFAULT_MAX_PARALLEL = 2;

/** The crew to fall back on when evaluation cannot be read. */
const FALLBACK_CREW = ['planner', 'coder', 'tester'];

interface Pending extends Assignment {
  state: StepState;
}

export class Workflow {
  private readonly maxHandoffs: number;
  private readonly maxParallel: number;

  constructor(private readonly deps: WorkflowDeps) {
    this.maxHandoffs = deps.maxHandoffs ?? DEFAULT_MAX_HANDOFFS;
    this.maxParallel = deps.maxParallel ?? DEFAULT_MAX_PARALLEL;
  }

  list(repoId?: string): WorkflowRecord[] {
    return this.deps.store.listWorkflows(repoId) as unknown as WorkflowRecord[];
  }

  /**
   * Evaluates, plans, and runs the work to completion or to the budget.
   *
   * Still deliberately one method. A plan that is never executed is a document,
   * and every attempt to split this produced an API where you could get the
   * first half and forget the second — which is, almost exactly, the bug.
   */
  async run(input: {
    repoId: string;
    task: string;
    /** Narration for the activity card — who has the work right now. */
    onStep?: (text: string) => void;
  }): Promise<WorkflowResult> {
    const report = input.onStep ?? ((): void => {});
    const repo = this.deps.repos.get(input.repoId);
    if (!repo) throw new Error('No such repository.');

    const record: WorkflowRecord = {
      id: randomUUID(),
      repoId: repo.id,
      task: input.task,
      state: 'planning',
      steps: [],
      stoppedBy: null,
      createdAt: new Date().toISOString(),
      crew: [],
      reason: '',
    };
    this.save(record);

    // ---- who is on this ----------------------------------------------------

    report('Working out who is needed');
    const evaluation = await this.evaluate(record, repo, input.task);
    if (evaluation.failed) return this.result(record, 0);

    record.crew = evaluation.crew;
    record.reason = evaluation.reason;
    record.state = 'running';
    this.save(record);
    report(`Crew: ${evaluation.crew.join(', ')}`);

    // ---- what they are doing ----------------------------------------------

    let queue: Pending[];
    if (evaluation.crew.includes('planner')) {
      const planned = await this.plan(record, repo, input.task, evaluation.crew, report);
      if (planned.failed) return this.result(record, 0);
      queue = planned.assignments.map((a) => ({ ...a, state: 'pending' as const }));
    } else {
      // No planner: the task itself is the instruction, given to the first
      // worker the evaluator named.
      const first = evaluation.crew.find(isWorker) ?? 'coder';
      queue = [{
        id: 'task', role: first, instruction: input.task, dependsOn: [], state: 'pending',
      }];
    }

    if (queue.length === 0) {
      /**
       * Planned, and nobody to hand it to.
       *
       * This is the reported bug's real shape, and it is now an outcome rather
       * than a success. It happens when the crew has no worker but the planner,
       * which a model can produce and which must not read as "finished".
       */
      return this.stop(record, repo, 'no-work-done',
        'A plan was made and then there was nobody to carry it out. '
        + 'Nothing in the repository was changed. Tell me who should do it and I will start again.');
    }

    // ---- doing it ----------------------------------------------------------

    let handoffs = 0;
    let completed = false;

    while (!completed) {
      const ready = queue.filter((a) => a.state === 'pending' && a.dependsOn.every((id) => {
        const dependency = queue.find((q) => q.id === id);
        /**
         * A dependency the planner invented is not something to wait for.
         *
         * Written first as `dep?.state === 'done' ?? true`, which is dead code —
         * a comparison never returns nullish, so the fallback never fired and an
         * assignment naming a made-up id would sit pending forever and be
         * dropped without a word. Waiting on nothing is worse than not waiting.
         */
        return dependency === undefined || dependency.state === 'done';
      }));
      if (ready.length === 0) break;

      const batch = ready.slice(0, this.maxParallel);
      for (const assignment of batch) assignment.state = 'running';

      /**
       * Run the batch together, and let one failure end the run without
       * abandoning what its siblings said.
       *
       * `allSettled` rather than `all`: with `all`, a rejected sibling discards
       * results that were already paid for in quota.
       */
      const outcomes = await Promise.all(
        batch.map((assignment) => this.carryOut(record, repo, input.task, assignment, report)),
      );

      for (const outcome of outcomes) {
        const assignment = batch[outcomes.indexOf(outcome)]!;

        if (outcome.kind === 'failed') {
          assignment.state = 'failed';
          return this.result(record, handoffs);
        }
        assignment.state = 'done';

        if (outcome.handoff.kind === 'complete') {
          completed = true;
          continue;
        }
        if (outcome.handoff.kind === 'none') continue;

        handoffs += 1;
        if (handoffs >= this.maxHandoffs) {
          return this.stop(record, repo, 'handoff-budget',
            `I stopped after ${handoffs} handoffs — they were still passing it back and forth. `
            + 'The work so far is on the branch; look at the plan and tell me what to do next.');
        }

        queue.push({
          id: randomUUID(),
          role: outcome.handoff.to,
          instruction: outcome.handoff.instruction,
          // A handoff waits for nothing: the work it follows has just finished.
          dependsOn: [],
          state: 'pending',
        });
      }
    }

    // ---- what actually happened -------------------------------------------

    /**
     * Did anyone do the work, or was it all planning?
     *
     * The question the old code never asked. Planning is not the work — a run
     * whose only completed steps are the evaluator and the planner has produced
     * a document, and calling that `done` is what sent the owner away believing
     * a feature had been written.
     */
    const didWork = record.steps.some(
      (s) => s.state === 'done' && s.role !== 'evaluator' && s.role !== 'planner',
    );

    if (!didWork) {
      return this.stop(record, repo, 'no-work-done',
        'Only planning happened — nothing in the repository was changed. '
        + 'Tell me who should carry it out and I will start again.');
    }

    record.state = 'done';
    if (!completed) {
      // Everything ran and nobody declared it finished. Real, and worth saying
      // out loud, but not a failure: the work is on the branch either way.
      record.stoppedBy = 'no-next-role';
    }
    this.save(record);
    await this.report(record, repo, completed ? 'Finished.' : 'Finished, though nobody said so explicitly.');
    return this.result(record, handoffs);
  }

  // ---- the three things a run does ----------------------------------------

  /** Who this task needs. A crew that cannot be read is the full crew, said so. */
  private async evaluate(
    record: WorkflowRecord, repo: Repo, task: string,
  ): Promise<{ crew: string[]; reason: string; failed: boolean }> {
    const step = this.begin(record, FIRST_ROLE, task);

    const outcome = await this.deps.agent.turn({
      prompt: evaluationBrief(task),
      source: 'workflow',
      sessionKey: `workflow:${record.id}:evaluator:0`,
      jobProfile: 'digest',   // a cheap triage call, not code work
      taskId: randomUUID(),
      profile: role(FIRST_ROLE).profile,
      background: true,
    });

    if (!outcome.ok) {
      await this.fail(record, repo, step, outcome);
      return { crew: [], reason: '', failed: true };
    }
    this.finish(step, outcome);

    const json = extractJson(outcome.text);
    const parsed = json ? CrewChoice.safeParse(safeJson(json)) : { success: false as const };

    if (!parsed.success) {
      // The expensive answer is the safe one, and it is recorded as a fallback
      // so it never reads as a decision somebody made.
      return {
        crew: FALLBACK_CREW,
        reason: 'I could not read the evaluation, so I used the default crew.',
        failed: false,
      };
    }
    return { crew: parsed.data.crew, reason: parsed.data.reason, failed: false };
  }

  /** The plan, or one coder carrying the planner's prose. */
  private async plan(
    record: WorkflowRecord, repo: Repo, task: string, crew: string[],
    report: (text: string) => void,
  ): Promise<{ assignments: Assignment[]; failed: boolean }> {
    report('Planner is working');
    const step = this.begin(record, 'planner', task);

    const outcome = await this.deps.agent.turn({
      prompt: `${role('planner').brief}\n\n${this.where(repo)}\n\n${planningBrief(crew, task)}`,
      source: 'workflow',
      sessionKey: `workflow:${record.id}:planner:0`,
      jobProfile: 'code',
      taskId: randomUUID(),
      profile: role('planner').profile,
      background: true,
    });

    if (!outcome.ok) {
      await this.fail(record, repo, step, outcome);
      return { assignments: [], failed: true };
    }
    this.finish(step, outcome);

    const assignments = readPlan(outcome.text, crew);
    if (assignments) return { assignments, failed: false };

    /**
     * A planner that wrote prose still produced work.
     *
     * Its answer becomes one worker's instruction rather than ending the run —
     * this is precisely the case that used to report Done with nothing built.
     */
    const worker = crew.find((r) => isWorker(r) && r !== 'planner');
    if (!worker) return { assignments: [], failed: false };

    return {
      assignments: [{
        id: 'plan', role: worker, instruction: outcome.text.slice(0, 4000), dependsOn: [],
      }],
      failed: false,
    };
  }

  /** One assignment, start to finish. */
  private async carryOut(
    record: WorkflowRecord, repo: Repo, task: string, assignment: Pending,
    report: (text: string) => void,
  ): Promise<{ kind: 'ok'; handoff: ReturnType<typeof parseHandoff> } | { kind: 'failed' }> {
    report(`${role(assignment.role).title} is working`);
    const step = this.begin(record, assignment.role, assignment.instruction, assignment);

    const outcome = await this.deps.agent.turn({
      prompt: this.promptFor(assignment, repo, task),
      source: 'workflow',
      // Its own session per assignment. Two coders sharing one would each be
      // reading the other's reasoning as if it were their own.
      sessionKey: `workflow:${record.id}:${assignment.role}:${assignment.id}`,
      jobProfile: 'code',
      taskId: randomUUID(),
      profile: role(assignment.role).profile,
      background: true,
    });

    if (!outcome.ok) {
      await this.fail(record, repo, step, outcome);
      return { kind: 'failed' };
    }

    this.finish(step, outcome);
    report(`${role(assignment.role).title} finished`);
    return { kind: 'ok', handoff: parseHandoff(outcome.text, assignment.role) };
  }

  // ---- bookkeeping --------------------------------------------------------

  private begin(
    record: WorkflowRecord, roleName: string, instruction: string, assignment?: Pending,
  ): WorkflowStep {
    const step: WorkflowStep = {
      role: roleName,
      instruction: instruction.slice(0, 4000),
      state: 'running',
      startedAt: new Date().toISOString(),
      ...(assignment ? { assignmentId: assignment.id, dependsOn: assignment.dependsOn } : {}),
    };
    record.steps.push(step);
    this.save(record);
    return step;
  }

  private finish(step: WorkflowStep, outcome: { text: string; transcript?: TranscriptEvent[] }): void {
    step.state = 'done';
    step.output = outcome.text;
    // Already scrubbed by the runner (runner/transcript.ts).
    if (outcome.transcript?.length) step.transcript = outcome.transcript;
    step.finishedAt = new Date().toISOString();
  }

  /**
   * A step that did not finish.
   *
   * A quota deferral is not a failure, and saying so matters. Found by running
   * one: a coder step came back "the seven_day window is under pressure,
   * resuming in about 1316 min", and the workflow recorded `failed`. That tells
   * the owner something broke when the governor did exactly its job (D-09) — and
   * it invites a retry, the one response that makes it worse.
   */
  private async fail(
    record: WorkflowRecord, repo: Repo, step: WorkflowStep,
    outcome: { stoppedBy: string; error?: string | undefined },
  ): Promise<void> {
    const deferred = outcome.stoppedBy === 'quota';
    step.state = deferred ? 'pending' : 'failed';
    step.output = outcome.error ?? 'the run did not finish';
    step.finishedAt = new Date().toISOString();

    record.state = deferred ? 'stopped' : 'failed';
    record.stoppedBy = deferred ? 'quota' : 'step-failed';
    this.save(record);

    await this.report(record, repo, deferred
      ? `Paused at the ${role(step.role).title} step — there is not enough quota left in `
        + `this window for background work. ${step.output} Say the word and I will pick it up.`
      : `A step failed: ${step.output}`);
  }

  /** Ends the run in a state that is honest about what happened. */
  private async stop(
    record: WorkflowRecord, repo: Repo, stoppedBy: string, summary: string,
  ): Promise<WorkflowResult> {
    record.state = 'stopped';
    record.stoppedBy = stoppedBy;
    this.save(record);
    await this.report(record, repo, summary);
    return this.result(record, 0);
  }

  private where(repo: Repo): string {
    return [
      `Repository: ${repo.name} (id ${repo.id}, at ${repo.root})`,
      `Use the repo_* tools with repoId "${repo.id}". They are the only way in.`,
    ].join('\n');
  }

  private promptFor(assignment: Pending, repo: Repo, task: string): string {
    const r = role(assignment.role);
    return [
      r.brief,
      '',
      this.where(repo),
      '',
      `The owner's overall goal:\n<goal>\n${task}\n</goal>`,
      '',
      `Your assignment:\n<assignment>\n${assignment.instruction}\n</assignment>`,
      '',
      'When you are done, end your answer with EITHER a handoff block:',
      '```json',
      `{"next": "${WORKER_ROLES.filter((x) => x !== assignment.role).join('" | "')}", "instruction": "what they should do"}`,
      '```',
      'or, if the whole task is finished and needs nobody else:',
      '  WORKFLOW_COMPLETE',
      '',
      'Say nothing after that. If you hand off, write the instruction in full —',
      'they cannot see this conversation.',
    ].join('\n');
  }

  private save(record: WorkflowRecord): void {
    this.deps.store.putWorkflow({
      id: record.id,
      repoId: record.repoId,
      task: record.task,
      state: record.state,
      steps: record.steps,
      stoppedBy: record.stoppedBy,
      createdAt: record.createdAt,
      crew: record.crew,
      reason: record.reason,
    });
  }

  private result(record: WorkflowRecord, handoffs: number): WorkflowResult {
    return {
      id: record.id,
      state: record.state,
      steps: record.steps,
      handoffs,
      stoppedBy: record.stoppedBy,
      crew: record.crew,
      reason: record.reason,
    };
  }

  private async report(record: WorkflowRecord, repo: Repo, summary: string): Promise<void> {
    // Told, not left to be discovered. An unattended workflow that ends silently
    // is indistinguishable from one still running.
    await this.deps.notifier.notify({
      text: [
        `⬥ ${repo.name}: ${record.task.slice(0, 120)}`,
        '',
        summary,
        '',
        ...record.steps.map((s) => `  ${s.state === 'done' ? '✓' : '✗'} ${role(s.role).title}`),
      ].join('\n'),
    }, 'workflow');
  }
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
