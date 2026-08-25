import { Cron } from 'croner';

import { MAX_ACTIVE_JOBS } from './automations.js';
import type { Store } from '../store/store.js';

/**
 * Automations the owner writes (D-49).
 *
 * The Jobs page listed five hardcoded things that run unattended — approval
 * expiry, heartbeat, digest, dreaming, backup — and offered no way to add a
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
const BUILT_IN = ['approval-expiry', 'heartbeat', 'digest', 'dreaming', 'backup', 'watches'];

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
    }));
  }

  /** Changes where an existing job's answer goes. */
  setDelivery(name: string, deliver: Delivery): boolean {
    const job = this.get(name);
    if (!job) return false;
    this.store.putCustomJob({ ...job, deliver });
    return true;
  }

  get(name: string): CustomJob | null {
    return this.list().find((j) => j.name === name) ?? null;
  }

  create(input: {
    name: string; prompt: string; expression: string; deliver?: Delivery;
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
      // The old behaviour, for anyone who does not say otherwise.
      deliver: input.deliver && DELIVERIES.includes(input.deliver) ? input.deliver : 'notify',
    };
    this.store.putCustomJob(job);
    return job;
  }

  setEnabled(name: string, enabled: boolean): boolean {
    const job = this.get(name);
    if (!job) return false;
    this.store.putCustomJob({ ...job, enabled });
    return true;
  }

  /** What happened last time, so the page can say rather than only promise. */
  recordRun(name: string, result: string): void {
    const job = this.get(name);
    if (!job) return;
    this.store.putCustomJob({
      ...job,
      lastRunAt: new Date().toISOString(),
      // Bounded: this is a summary line on a list, not a transcript.
      lastResult: result.slice(0, 400),
    });
  }

  remove(name: string): boolean {
    return this.store.deleteCustomJob(name);
  }
}
