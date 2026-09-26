import { readGuardrails, writeGuardrails, type Guardrails } from './guardrails.js';
import { Branches, findsCycle, readBranches } from './branches.js';
import { Cron } from 'croner';

import { MAX_ACTIVE_JOBS } from './automations.js';
import type { Store } from '../store/store.js';

/**
 * Automations the owner writes (D-49).
 *
 * The Jobs page listed five hardcoded things that run unattended — approval
 * expiry, heartbeat, digest, backup — and offered no way to add a
 * sixth. "Every Monday at 9, summarise what is due this week" was impossible,
 * which made the *automate* pillar of D-49 something you read rather than
 * something you use.
 *
 * A custom job is a name, a cron expression, and a prompt. It runs as background
 * work through the same agent as everything else, and its answer is delivered
 * the way a digest is.
 *
 * ## Most of this file is refusals, and that is the point
 *
 * A recurring job is the one thing in the product that spends money while nobody
 * is watching. Every way it can be wrong is a way to find the week's quota gone
 * on Monday morning:
 *
 *   **A schedule that does not parse** is a job that silently never runs, and
 *   the owner cannot tell that apart from one that ran and found nothing.
 *
 *   **A schedule that fires constantly** is the expensive one. `* * * * *`
 *   against a frontier model is 1,440 runs a day. The quota governor would warn
 *   (D-09) and by then the window is spent, so the ceiling belongs here — at the
 *   point the job is written, where there is a person to tell.
 *
 *   **A name that shadows a built-in** would mean "Run now" on the digest
 *   silently ran the owner's job, because the scheduler resolves by name.
 *
 * The cap is ten, the number `automations.ts` already names. A cap that can be
 * raised silently is not a cap.
 */

/** Names the scheduler already owns. A custom job may not take one. */
const BUILT_IN = ['approval-expiry', 'heartbeat', 'digest', 'backup', 'watches'];

/**
 * The floor on how often a job may fire.
 *
 * Fifteen minutes is the same cadence the watch sweep runs at, and it is well
 * below anything a useful automation needs — "summarise my week" does not want
 * to happen four times an hour.
 */
export const MIN_INTERVAL_MS = 15 * 60_000;

export class InvalidSchedule extends Error {
  constructor(detail: string) {
    super(detail);
    this.name = 'InvalidSchedule';
  }
}

/** A fallback or follow-on naming an automation that is not there. */
export class UnknownJob extends Error {
  constructor(name: string) {
    super(`There is no automation called "${name}".`);
    this.name = 'UnknownJob';
  }
}

export class TooManyJobs extends Error {
  constructor() {
    super(
      `That would be more than ${MAX_ACTIVE_JOBS} active automations. `
      + 'Pause or delete one first — a cap that can be raised quietly is not a cap.',
    );
    this.name = 'TooManyJobs';
  }
}

/**
 * Where an automation's answer goes (D-49).
 *
 * `notify` sends it to the chat channels, which is right for "three things are
 * due" and wrong for anything worth keeping — a weekly summary that exists only
 * as a Telegram message cannot be searched, diffed, or opened next month.
 * `artifact` writes a file into the Library instead; `both` does each.
 */
export type Delivery = 'notify' | 'artifact' | 'both';

export const DELIVERIES: Delivery[] = ['notify', 'artifact', 'both'];

export interface CustomJob {
  name: string;
  expression: string;
  prompt: string;
  enabled: boolean;
  createdAt: string;
  lastRunAt: string | null;
  lastResult: string | null;
  deliver: Delivery;
  /** ISO when this runs once and then stops. Null means recurring (D-60). */
  runAt: string | null;
  /** Which channel its answer goes to. Null means all of them (D-62). */
  channel: import('../channels/adapter.js').ChannelId | null;
  /**
   * What to do when it fails (ledger #152).
   *
   * `notify` is the old behaviour and the default: report and carry on.
   * `pause` stops it after `PAUSE_AFTER` consecutive failures, so a job broken
   * on Monday is not still failing loudly on Friday. `run:<name>` runs another
   * automation instead — the fallback.
   */
  onFailure: string;
  /** What this job may reach and how hard it may think (D-81). Null for none. */
  guardrails: import('./guardrails.js').Guardrails | null;
  /** Conditional next steps (D-92). Empty means "use thenRun", the old shape. */
  branches: import('./branches.js').Branches;
  /**
   * An automation to run when this one succeeds (ledger #153).
   *
   * Every automation was a leaf, so shared steps were copied between them and
   * drifted. One level only: anything that branches is a workflow (D-149),
   * which has its own graph, conditions and ceilings.
   */
  thenRun: string | null;
  /** Consecutive failures. Reset by any success. */
  failCount: number;
  /** A workflow to run instead of the prompt, with the input values it gets (D-149). */
  workflow: string | null;
  workflowArgs: Record<string, string> | null;
}

/** JSON from the column, or null. An unreadable value means "no args", never a crash. */
function readArgs(raw: string | null): Record<string, string> | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return Object.fromEntries(Object.entries(parsed as Record<string, unknown>).map(([k, v]) => [k, String(v)]));
  } catch {
    return null;
  }
}

/** Consecutive failures before `on_failure: pause` gives up (ledger #152). */
export const PAUSE_AFTER = 3;

/** An instant she can act on, or a refusal that says why. */
function isoOrThrow(value: string): string {
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) {
    throw new InvalidSchedule(`"${value}" is not a time I can read. Use ISO 8601.`);
  }
  return at.toISOString();
}

/** A name that is safe as an identifier and readable in a list. */
const NAME = /^[a-z][a-z0-9-]{1,39}$/;

/**
 * Checks a cron expression, and how often it would fire.
 *
 * Returns the parsed job so the caller does not parse twice. Croner accepts a
 * good deal that is not obviously valid, so the interval is measured from two
 * actual next-run times rather than inferred from the string.
 */
function validate(expression: string, timezone?: string): Cron {
  let cron: Cron;
  try {
    cron = new Cron(expression, { timezone: timezone ?? 'UTC', paused: true });
  } catch {
    throw new InvalidSchedule(`"${expression}" is not a schedule I can read.`);
  }

  const first = cron.nextRun();
  const second = first ? cron.nextRun(first) : null;
  if (!first || !second) {
    throw new InvalidSchedule(`"${expression}" never comes round again.`);
  }

  const gap = second.getTime() - first.getTime();
  if (gap < MIN_INTERVAL_MS) {
    const minutes = Math.max(1, Math.round(gap / 60_000));
    throw new InvalidSchedule(
      `That would run every ${minutes === 1 ? 'minute' : `${minutes} minutes`}. `
      + 'The floor is every 15 — an automation firing faster than that spends a '
      + 'week of quota overnight with nobody watching.',
    );
  }
  return cron;
}

/**
 * A cron expression in words.
 *
 * `0 9 * * 1` is not a thing most people can read, and a schedule you cannot
 * read is one you cannot check. The common shapes are spelled out and anything
 * else says so plainly rather than inventing a confident sentence about the
 * wrong schedule.
 */
export function describeSchedule(expression: string): string {
  try {
    new Cron(expression, { paused: true });
  } catch {
    return 'not a schedule I can read';
  }

  const parts = expression.trim().split(/\s+/);
  if (parts.length !== 5) return `on this schedule (${expression})`;

  const [min, hour, dom, mon, dow] = parts as [string, string, string, string, string];
  const at = (h: string, m: string): string => `${h.padStart(2, '0')}:${m.padStart(2, '0')}`;
  const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

  const plain = /^\d+$/;
  if (plain.test(min) && plain.test(hour) && dom === '*' && mon === '*') {
    if (dow === '*') return `every day at ${at(hour, min)}`;
    if (plain.test(dow)) return `every ${DAYS[Number(dow) % 7]} at ${at(hour, min)}`;
    // Weekdays, weekends, or a short list of days (workflow test, 2026-09-26).
    if (dow === '1-5') return `weekdays at ${at(hour, min)}`;
    if (/^\d(,\d)+$/.test(dow)) {
      const days = [...new Set(dow.split(',').map((d) => Number(d) % 7))].sort((a, b) => (a || 7) - (b || 7));
      if (days.length === 2 && days[0] === 6 && days[1] === 0) return `weekends at ${at(hour, min)}`;
      const names = days.map((d) => DAYS[d]!);
      return `every ${names.slice(0, -1).join(', ')} and ${names.at(-1)!} at ${at(hour, min)}`;
    }
  }
  if (plain.test(min) && hour === '*' && dom === '*' && mon === '*' && dow === '*') {
    return `every hour, at ${min} past`;
  }
  const everyN = /^\*\/(\d+)$/.exec(min);
  if (everyN && hour === '*' && dom === '*' && mon === '*' && dow === '*') {
    return `every ${everyN[1]} minutes`;
  }
  return `on this schedule (${expression})`;
}

export class JobBook {
  constructor(
    private readonly store: Store,
    private readonly timezone?: string,
  ) {}

  list(): CustomJob[] {
    return this.store.listCustomJobs().map((j) => ({
      ...j,
      deliver: (DELIVERIES as string[]).includes(j.deliver) ? j.deliver as Delivery : 'notify',
      /**
       * Narrowed on the way out, not trusted from the column.
       *
       * A row edited by hand could name a channel that does not exist; null
       * means "everywhere", which is the safe reading of an unrecognised one.
       */
      channel: j.channel === 'telegram' || j.channel === 'discord' ? j.channel : null,
      // Read through a validator, never trusted from the column: a value that
      // does not parse means "no guardrail", which is the old behaviour rather
      // than a job that silently cannot work (D-81).
      guardrails: readGuardrails(j.guardrails),
      // Read through a validator, never trusted from the column: an unreadable
      // value means "no branching", which is the behaviour every automation
      // had before this existed (D-92).
      branches: readBranches(j.branches),
      workflow: j.workflow ?? null,
      workflowArgs: readArgs(j.workflowArgs),
    }));
  }

  /**
   * The one place a job is written.
   *
   * `CustomJob` carries guardrails as a parsed object and the column holds
   * JSON, so every `putCustomJob` spread would otherwise have to remember to
   * serialise — and the one that forgot would store `[object Object]`, which
   * reads back as "no guardrail" and looks exactly like a job that never had
   * one. One funnel is cheaper than eight chances to get it wrong.
   */
  /**
   * Keep what a job says now, before replacing it (D-82).
   *
   * Only for the fields an owner actually edits — the schedule, the prompt and
   * the guardrails. `lastRunAt` and `failCount` change on every run and
   * snapshotting those would bury the four edits a year under four hundred
   * bookkeeping rows.
   */
  private snapshot(job: CustomJob, note: string): void {
    this.store.keepJobVersion({
      name: job.name,
      expression: job.expression,
      prompt: job.prompt,
      guardrails: writeGuardrails(job.guardrails),
      note,
    });
  }

  /**
   * Set what runs next, refusing a chain that loops (D-92).
   *
   * A cycle is not a clever workflow; it is a job that runs for ever spending
   * quota unattended, which is what the single-step fallback already refuses.
   * Checked here rather than at run time because a loop discovered at 4am has
   * already cost something.
   */
  setBranches(name: string, raw: unknown): boolean {
    const job = this.get(name);
    if (!job) return false;

    const parsed = Branches.safeParse(raw ?? []);
    if (!parsed.success) throw new InvalidSchedule('That is not a chain I can follow.');

    for (const branch of parsed.data) {
      if (!this.get(branch.run)) throw new UnknownJob(branch.run);
    }

    const branchesOf = (of: string): Branches =>
      (of === name ? parsed.data : this.get(of)?.branches ?? []);
    if (findsCycle(name, branchesOf)) {
      throw new InvalidSchedule('That chain comes back to itself and would run for ever.');
    }

    this.snapshot(job, 'before the chain changed');
    this.write({ ...job, branches: parsed.data });
    return true;
  }

  /** What a job used to say, newest first (D-82). */
  versions(name: string, limit = 20): ReturnType<Store['jobVersions']> {
    return this.store.jobVersions(name, limit);
  }

  /**
   * Put a job back the way it was.
   *
   * The current state is snapshotted first, so a restore is itself undoable —
   * a one-way restore is how somebody loses the version they meant to keep
   * while trying to look at an old one.
   */
  restore(name: string, versionId: string): boolean {
    const job = this.get(name);
    if (!job) return false;
    const version = this.store.jobVersions(name, 200).find((v) => v.id === versionId);
    if (!version) return false;

    this.snapshot(job, 'before restoring an earlier version');
    /**
     * Straight to the store, because a version row already holds `guardrails`
     * as the serialised string the column wants — `write` would serialise it a
     * second time. The chain is deliberately *not* restored: a version records
     * what a job said, and what runs after it is a property of the graph rather
     * than of this job's text.
     */
    this.store.putCustomJob({
      ...job,
      expression: version.expression,
      prompt: version.prompt,
      guardrails: version.guardrails,
      branches: job.branches.length > 0 ? JSON.stringify(job.branches) : null,
      workflowArgs: job.workflowArgs ? JSON.stringify(job.workflowArgs) : null,
    });
    return true;
  }

  private write(job: CustomJob): void {
    this.store.putCustomJob({
      ...job,
      guardrails: writeGuardrails(job.guardrails),
      branches: job.branches.length > 0 ? JSON.stringify(job.branches) : null,
      workflowArgs: job.workflowArgs ? JSON.stringify(job.workflowArgs) : null,
    });
  }

  /**
   * Sets what a job may do, or clears it (D-81).
   *
   * Validated here rather than only on read: a bad value stored is a job that
   * behaves normally until someone looks, and the point of a ceiling is that it
   * is in force.
   */
  setGuardrails(name: string, g: Guardrails | null): boolean {
    const job = this.get(name);
    if (!job) return false;
    this.snapshot(job, 'before the limits changed');
    this.write({ ...job, guardrails: g });
    return true;
  }

  /** Changes where an existing job's answer goes. */
  setDelivery(name: string, deliver: Delivery): boolean {
    const job = this.get(name);
    if (!job) return false;
    this.write({ ...job, deliver });
    return true;
  }

  get(name: string): CustomJob | null {
    return this.list().find((j) => j.name === name) ?? null;
  }

  create(input: {
    name: string; prompt: string; expression: string; deliver?: Delivery;
    onFailure?: string; thenRun?: string | null;
    /** A workflow this schedule runs instead of the prompt (D-149). */
    workflow?: string; workflowArgs?: Record<string, string>;
    /**
     * ISO instant for work that happens once (D-60).
     *
     * When present, `expression` is still stored — a one-off needs no cron and
     * the column is NOT NULL — but the scheduler consults `runAt` instead.
     */
    runAt?: string;
    /** One channel, or absent for all of them (D-62). */
    channel?: import('../channels/adapter.js').ChannelId;
  }): CustomJob {
    const name = input.name.trim().toLowerCase();
    const prompt = input.prompt.trim();

    if (!NAME.test(name)) {
      throw new InvalidSchedule(
        'A name is lowercase letters, digits and hyphens — it appears in the schedule and in the ledger.',
      );
    }
    if (!prompt) throw new Error('Say what to do when it runs.');
    if (BUILT_IN.includes(name) || this.get(name)) {
      throw new Error(`There is already an automation called "${name}".`);
    }
    // A workflow's schedule is `wf-<name>` (D-149). A hand-made job by that
    // name would be adopted by the workflow's next save and run as a prompt.
    if (name.startsWith('wf-') && !input.workflow) {
      throw new Error('Names starting with "wf-" belong to workflow schedules. Pick another name.');
    }

    // Enabled jobs only: pausing one to make room for another is the whole
    // reason pausing exists.
    if (this.list().filter((j) => j.enabled).length >= MAX_ACTIVE_JOBS) throw new TooManyJobs();

    validate(input.expression, this.timezone);

    const job: CustomJob = {
      name,
      expression: input.expression.trim(),
      prompt,
      enabled: true,
      createdAt: new Date().toISOString(),
      lastRunAt: null,
      lastResult: null,
      // The old behaviour by default: report the failure and carry on. A job
      // that quietly paused itself the first time anyone made one would be a
      // worse default than the one this replaces (ledger #152).
      onFailure: 'notify',
      thenRun: null,
      failCount: 0,
      // The old behaviour, for anyone who does not say otherwise.
      deliver: input.deliver && DELIVERIES.includes(input.deliver) ? input.deliver : 'notify',
      /**
       * A moment rather than a schedule (D-60).
       *
       * Validated here so an unreadable date is refused at the door, not
       * discovered by `oneOffState` deciding it is recurring and quietly
       * turning a one-off into a repeating job.
       */
      runAt: input.runAt ? isoOrThrow(input.runAt) : null,
      // Null is "everywhere", which is what every automation written before
      // this one gets and what most people want.
      channel: input.channel ?? null,
      // No ceiling by default: a new automation behaves exactly as one written
      // before guardrails existed, and the owner opts into a limit (D-81).
      guardrails: null,
      branches: [],
      workflow: input.workflow ?? null,
      workflowArgs: input.workflowArgs ?? null,
    };
    this.write(job);
    return job;
  }

  /**
   * Would this schedule be accepted? The sentence, or null (D-149).
   *
   * The workflow book asks before saving anything, so a cap or a floor lands
   * on the Start node as a problem rather than on a workflow that has already
   * been stored with a schedule that silently never runs.
   */
  checkSchedule(expression: string, isNew: boolean): string | null {
    try {
      validate(expression, this.timezone);
    } catch (err) {
      return err instanceof Error ? err.message : String(err);
    }
    if (isNew && this.list().filter((j) => j.enabled).length >= MAX_ACTIVE_JOBS) return new TooManyJobs().message;
    return null;
  }

  setWorkflowArgs(name: string, args: Record<string, string>): boolean {
    const job = this.get(name);
    if (!job) return false;
    this.write({ ...job, workflowArgs: args });
    return true;
  }

  /**
   * Move a one-off to a different time (D-64).
   *
   * It could only be deleted and written again, which loses the name and the
   * prompt for the sake of changing a clock. Refuses one that has already run:
   * its moment is gone, and re-arming it would be a timer nobody asked for.
   */
  reschedule(name: string, runAt: string): boolean {
    const job = this.get(name);
    if (!job || !job.runAt || job.lastRunAt) return false;

    this.write({ ...job, runAt: isoOrThrow(runAt) });
    return true;
  }

  /**
   * Forgets one-offs that ran long enough ago to be history (D-65).
   *
   * A finished one-off sat in the list forever, disabled, reading "ran once" —
   * so a month of "draft the note at 5pm" left thirty dead rows above the
   * automations that still matter. Its answer survives in the run history,
   * which is where a record belongs.
   *
   * Recurring automations are never touched: they are the owner's standing
   * instructions and only the owner removes one.
   */
  pruneFinishedOneOffs(cutoff: string): number {
    let removed = 0;
    for (const job of this.list()) {
      if (!job.runAt || !job.lastRunAt) continue;
      if (job.lastRunAt >= cutoff) continue;
      if (this.store.deleteCustomJob(job.name)) removed += 1;
    }
    return removed;
  }

  /**
   * Changes what happens around a run (ledger #152, #153).
   *
   * Only these two fields. The prompt and the schedule have their own paths
   * with their own validation, and widening this into a general patch is how a
   * cron expression gets written without being checked.
   *
   * A fallback or a follow-on naming an automation that does not exist is
   * refused here: discovering it at three in the morning, in a job that was
   * already failing, is the worst possible moment.
   */
  update(name: string, patch: { onFailure?: string; thenRun?: string | null }): boolean {
    const job = this.get(name);
    if (!job) return false;

    const named = (value: string | null | undefined): string | null => {
      if (!value) return null;
      if (!this.get(value)) throw new UnknownJob(value);
      return value;
    };

    const onFailure = patch.onFailure ?? job.onFailure;
    if (onFailure.startsWith('run:')) named(onFailure.slice(4));
    else if (!['notify', 'pause'].includes(onFailure)) {
      throw new InvalidSchedule(`"${onFailure}" is not something to do on failure.`);
    }
    // A job whose fallback is itself loops for ever the first time it fails.
    if (onFailure === `run:${name}`) {
      throw new InvalidSchedule('An automation cannot fall back to itself.');
    }

    const thenRun = patch.thenRun === undefined ? job.thenRun : named(patch.thenRun);
    if (thenRun === name) {
      throw new InvalidSchedule('An automation cannot run itself afterwards.');
    }

    this.write({ ...job, onFailure, thenRun });
    return true;
  }

  setEnabled(name: string, enabled: boolean): boolean {
    const job = this.get(name);
    if (!job) return false;
    this.write({ ...job, enabled });
    return true;
  }

  /** What happened last time, so the page can say rather than only promise. */
  /**
   * Counts a failure, and returns how many in a row (ledger #152).
   *
   * Consecutive, not total: three bad days a month apart are three unrelated
   * failures, and a policy that paused on the third would be punishing an
   * automation that mostly works.
   */
  recordFailure(name: string): number {
    const job = this.get(name);
    if (!job) return 0;
    const failCount = (job.failCount ?? 0) + 1;
    this.write({
      ...job, failCount, lastRunAt: new Date().toISOString(),
      lastResult: `Failed (${failCount} in a row)`,
    });
    return failCount;
  }

  recordRun(name: string, result: string): void {
    const job = this.get(name);
    if (!job) return;
    this.write({
      ...job,
      lastRunAt: new Date().toISOString(),
      // Any success clears the run of failures, so a job that mostly works is
      // never paused by three bad days spread across a month (ledger #152).
      failCount: 0,
      // Bounded: this is a summary line on a list, not a transcript.
      lastResult: result.slice(0, 400),
    });

    /**
     * And kept, not only overwritten (D-64) — when there is something to keep.
     *
     * `lastResult` is one slot, so a weekly summary could be compared with
     * nothing and "has this been getting shorter" had no answer. Swept on the
     * journal's own retention — a record to glance back over, not an archive.
     *
     * An empty answer is not one (D-65). A job that ran and produced nothing
     * still updates `lastRunAt` above, because it *did* run; putting a blank
     * row in the history would fill the comparison with nothing to compare.
     */
    if (result.trim()) this.store.appendAutomationRun(name, result);
  }

  /**
   * Change what a job does or when (D-82).
   *
   * The one edit path that was missing: the prompt and the schedule could only
   * be changed by deleting the automation and writing it again, which threw
   * away its run history along with it.
   */
  revise(name: string, patch: { expression?: string; prompt?: string; note?: string }): boolean {
    const job = this.get(name);
    if (!job) return false;

    const expression = patch.expression?.trim() || job.expression;
    const prompt = patch.prompt?.trim() || job.prompt;
    if (expression === job.expression && prompt === job.prompt) return true;

    // Refuses before anything is written, so a bad expression cannot leave a
    // version row recording a change that did not happen.
    validate(expression, this.timezone);

    this.snapshot(job, patch.note ?? 'edited');
    this.write({ ...job, expression, prompt });
    return true;
  }

  remove(name: string): boolean {
    // The history goes with it. A version list for a job that no longer
    // exists is a row nothing can reach and nothing will ever prune.
    this.store.deleteJobVersions(name);
    return this.store.deleteCustomJob(name);
  }
}
