import { randomUUID } from 'node:crypto';
import type { Logger } from 'pino';

import { ROLES, FIRST_ROLE, role, canHandTo } from './roles.js';
import type { Agent } from '../agent/agent.js';
import type { RepoBook, Repo } from '../repos/repos.js';
import type { OwnerNotifier } from '../channels/notifier.js';
import type { Store } from '../store/store.js';

/**
 * Multi-agent work on a repository (`ideas.md` §4).
 *
 * A planner decomposes the task, and each step names the role that carries it
 * out. A role finishes by naming the next one — reviewer back to coder if
 * something is wrong, forward to tester if not — until someone says it is done.
 *
 * The thing that makes this safe to leave running is the **handoff budget**.
 * A reviewer that always finds something and a coder that always fixes it is an
 * infinite loop that spends a week of quota overnight, and neither participant
 * ever notices. So handoffs are counted, the ceiling is small, and running out
 * is reported rather than swallowed: an owner who is told "I stopped after six
 * handoffs" can act, where one who finds a spent quota and no explanation cannot.
 */

export type StepState = 'pending' | 'running' | 'done' | 'failed';

export interface WorkflowStep {
  role: string;
  instruction: string;
  state: StepState;
  /** What the agent said when it finished. */
  output?: string;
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
}

export interface WorkflowResult {
  id: string;
  state: WorkflowState;
  steps: WorkflowStep[];
  handoffs: number;
  stoppedBy: string | null;
}

const DEFAULT_MAX_HANDOFFS = 6;

/** Marks a role's answer as finished, so a workflow can end on its own. */
const DONE = /\bWORKFLOW[_ ]COMPLETE\b/i;
/** How a role names its successor. */
const NEXT = /\bNEXT[_ ]ROLE:\s*([a-z]+)/i;

export class Workflow {
  private readonly maxHandoffs: number;

  constructor(private readonly deps: WorkflowDeps) {
    this.maxHandoffs = deps.maxHandoffs ?? DEFAULT_MAX_HANDOFFS;
  }

  list(repoId?: string): WorkflowRecord[] {
    return this.deps.store.listWorkflows(repoId) as unknown as WorkflowRecord[];
  }

  /**
   * Plans and runs a task to completion, or to the budget.
   *
   * Deliberately one method: a plan that is never executed is a document, and
   * every attempt to split this produced an API where you could get the first
   * half and forget the second.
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
    };
    this.save(record);

    let current: string | null = FIRST_ROLE;
    let handoffs = 0;
    let lastOutput = '';

    while (current) {
      const step: WorkflowStep = {
        role: current,
        instruction: handoffs === 0 ? input.task : lastOutput.slice(0, 4000),
        state: 'running',
        startedAt: new Date().toISOString(),
      };
      record.steps.push(step);
      record.state = 'running';
      this.save(record);
      report(`${role(current).title} is working`);

      const outcome = await this.deps.agent.turn({
        prompt: this.promptFor(current, repo, input.task, lastOutput, handoffs),
        source: 'workflow',
        // Its own session per step. A reviewer inheriting the coder's session
        // would be reviewing its own reasoning rather than the change.
        sessionKey: `workflow:${record.id}:${current}:${handoffs}`,
        jobProfile: 'code',
        taskId: randomUUID(),
        profile: role(current).profile,
        background: true,
      });

      step.finishedAt = new Date().toISOString();

      if (!outcome.ok) {
        /**
         * A quota deferral is not a failure, and saying so matters.
         *
         * Found by running one: the coder step came back "the seven_day window
         * is under pressure, resuming in about 1316 min", and the workflow
         * recorded it as `failed`. That tells the owner something broke when in
         * fact the governor did exactly its job (D-09) — the reserve exists
         * precisely to stop a long agent chain from eating the week. Reported as
         * a failure it invites a retry, which is the one response that makes it
         * worse.
         */
        const deferred = outcome.stoppedBy === 'quota';
        step.state = deferred ? 'pending' : 'failed';
        step.output = outcome.error ?? 'the run did not finish';
        record.state = deferred ? 'stopped' : 'failed';
        record.stoppedBy = deferred ? 'quota' : 'step-failed';
        this.save(record);

        await this.report(
          record, repo,
          deferred
            ? `Paused at the ${role(step.role).title} step — there is not enough quota left in ` +
              `this window for background work. ${step.output} Say the word and I will pick it up.`
            : `A step failed: ${step.output}`,
        );
        return this.result(record, handoffs);
      }

      step.state = 'done';
      step.output = outcome.text;
      lastOutput = outcome.text;
      this.save(record);
      report(`${role(step.role).title} finished`);

      if (DONE.test(outcome.text)) {
        record.state = 'done';
        this.save(record);
        await this.report(record, repo, 'Finished.');
        return this.result(record, handoffs);
      }

      const next = this.nextRole(current, outcome.text);
      if (!next) {
        // No successor named and no completion marker. Treated as finished
        // rather than looped on: guessing a next role would be inventing work.
        record.state = 'done';
        record.stoppedBy = 'no-next-role';
        this.save(record);
        await this.report(record, repo, 'Finished, though nobody said so explicitly.');
        return this.result(record, handoffs);
      }

      handoffs += 1;
      if (handoffs >= this.maxHandoffs) {
        record.state = 'stopped';
        record.stoppedBy = 'handoff-budget';
        this.save(record);
        await this.report(
          record, repo,
          `I stopped after ${handoffs} handoffs — they were still passing it back and forth. ` +
          `The work so far is on the branch; look at the plan and tell me what to do next.`,
        );
        return this.result(record, handoffs);
      }
      current = next;
    }

    return this.result(record, handoffs);
  }

  /** The next role, when the answer names a legal one. */
  private nextRole(from: string, text: string): string | null {
    const named = NEXT.exec(text)?.[1]?.toLowerCase();
    if (!named) return null;
    if (!ROLES[named]) return null;
    // A reviewer cannot restart planning. The graph in roles.ts is the whole
    // reason a handoff cannot wander.
    if (!canHandTo(from, named)) return null;
    return named;
  }

  private promptFor(
    roleName: string, repo: Repo, task: string, previous: string, handoffs: number,
  ): string {
    const r = role(roleName);
    return [
      r.brief,
      '',
      `Repository: ${repo.name} (id ${repo.id}, at ${repo.root})`,
      `Use the repo_* tools with repoId "${repo.id}". They are the only way in.`,
      '',
      `The owner asked for:\n<task>\n${task}\n</task>`,
      previous ? `\nThe previous step said:\n<handoff>\n${previous.slice(0, 6000)}\n</handoff>` : '',
      '',
      `When you are done, end your answer with either:`,
      `  NEXT_ROLE: <${r.handsTo.join('|') || 'none'}>   to hand it on, or`,
      `  WORKFLOW_COMPLETE                                if the task is finished.`,
      '',
      `You are ${handoffs + 1} of at most ${this.maxHandoffs} steps. Be decisive.`,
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
    });
  }

  private result(record: WorkflowRecord, handoffs: number): WorkflowResult {
    return {
      id: record.id,
      state: record.state,
      steps: record.steps,
      handoffs,
      stoppedBy: record.stoppedBy,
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
