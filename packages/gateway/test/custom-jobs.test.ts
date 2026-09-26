import { describe, it, expect, beforeEach } from 'vitest';

import { JobBook, InvalidSchedule, TooManyJobs, describeSchedule } from '../src/jobs/job-book.js';
import { MAX_ACTIVE_JOBS } from '../src/jobs/automations.js';
import { Store } from '../src/store/store.js';

/**
 * Automations the owner writes (D-49).
 *
 * The five jobs on the Jobs page were hardcoded — approval expiry, heartbeat,
 * digest, dreaming, backup. "Every Monday at 9, summarise what is due this week"
 * was impossible, which made the automate pillar of D-49 a page you read rather
 * than a thing you use.
 *
 * The dangerous parts of letting someone define a recurring job are all about
 * what happens when it is wrong, so that is what most of this file is:
 *
 *   **A bad schedule must be refused, loudly.** A cron expression that does not
 *   parse, accepted and stored, is a job that silently never runs — and the
 *   owner has no way to tell that apart from one that runs and finds nothing.
 *
 *   **A schedule that fires constantly is a quota fire.** `* * * * *` on a
 *   frontier model is a run every minute, all night.
 *
 *   **There has to be a ceiling.** Ten, the same one `automations.ts` already
 *   names — a cap that can be raised silently is not a cap.
 */

let store: Store;
let jobs: JobBook;

beforeEach(() => {
  store = Store.open(':memory:');
  jobs = new JobBook(store);
});

const valid = { name: 'week-ahead', prompt: 'Summarise what is due this week.', expression: '0 9 * * 1' };

describe('creating one', () => {
  it('keeps what it was told', () => {
    const job = jobs.create(valid);
    expect(job.name).toBe('week-ahead');
    expect(job.expression).toBe('0 9 * * 1');
    expect(job.enabled).toBe(true);
  });

  it('survives a restart, because a promise to run weekly outlives a process', () => {
    jobs.create(valid);
    expect(new JobBook(store).list().map((j) => j.name)).toEqual(['week-ahead']);
  });

  it('refuses a schedule that does not parse', () => {
    // Stored anyway, this is a job that never runs and never says why.
    expect(() => jobs.create({ ...valid, expression: 'every monday-ish' })).toThrow(InvalidSchedule);
    expect(jobs.list()).toEqual([]);
  });

  it('refuses a schedule that would fire more often than every fifteen minutes', () => {
    /**
     * `* * * * *` against a frontier model is 1,440 runs a day. The quota
     * governor would warn, and by then the week is gone — the ceiling has to be
     * here, where the job is written.
     */
    expect(() => jobs.create({ ...valid, expression: '* * * * *' })).toThrow(InvalidSchedule);
    expect(() => jobs.create({ ...valid, expression: '*/5 * * * *' })).toThrow(InvalidSchedule);
    expect(() => jobs.create({ ...valid, expression: '*/15 * * * *' })).not.toThrow();
  });

  it('refuses an empty prompt', () => {
    // A job with nothing to do is a timer that wakes the model to say nothing.
    expect(() => jobs.create({ ...valid, prompt: '   ' })).toThrow(/what to do/i);
  });

  it('refuses a name that is already taken, including a built-in one', () => {
    jobs.create(valid);
    expect(() => jobs.create(valid)).toThrow(/already/i);
    // The scheduler resolves by name; shadowing `digest` would mean "Run now"
    // on the built-in silently ran the owner's.
    expect(() => jobs.create({ ...valid, name: 'digest' })).toThrow(/already/i);
  });

  it('caps how many can be active at once', () => {
    for (let i = 0; i < MAX_ACTIVE_JOBS; i += 1) {
      jobs.create({ ...valid, name: `job-${i}` });
    }
    expect(() => jobs.create({ ...valid, name: 'one-too-many' })).toThrow(TooManyJobs);
  });

  it('does not count a disabled job against the cap', () => {
    // Pausing one to make room for another is the whole reason pausing exists.
    for (let i = 0; i < MAX_ACTIVE_JOBS; i += 1) jobs.create({ ...valid, name: `job-${i}` });
    jobs.setEnabled('job-0', false);
    expect(() => jobs.create({ ...valid, name: 'replacement' })).not.toThrow();
  });
});

describe('changing one', () => {
  it('pauses and resumes without losing it', () => {
    jobs.create(valid);
    expect(jobs.setEnabled('week-ahead', false)).toBe(true);
    expect(jobs.list()[0]!.enabled).toBe(false);
    expect(new JobBook(store).list()[0]!.enabled).toBe(false);

    jobs.setEnabled('week-ahead', true);
    expect(jobs.list()[0]!.enabled).toBe(true);
  });

  it('removes one for good', () => {
    jobs.create(valid);
    expect(jobs.remove('week-ahead')).toBe(true);
    expect(new JobBook(store).list()).toEqual([]);
  });

  it('reports an unknown name rather than pretending', () => {
    expect(jobs.setEnabled('nope', false)).toBe(false);
    expect(jobs.remove('nope')).toBe(false);
  });

  it('records when it last ran, so the page can say', () => {
    jobs.create(valid);
    jobs.recordRun('week-ahead', 'Summarised 4 things.');

    const stored = new JobBook(store).list()[0]!;
    expect(stored.lastRunAt).not.toBeNull();
    expect(stored.lastResult).toBe('Summarised 4 things.');
  });
});

describe('saying what a schedule means', () => {
  it('puts common ones in words', () => {
    /**
     * `0 9 * * 1` is not a thing most people can read, and a schedule you cannot
     * read is one you cannot check. The form shows this back before saving.
     */
    expect(describeSchedule('0 9 * * 1')).toMatch(/monday/i);
    expect(describeSchedule('30 7 * * *')).toMatch(/every day/i);
    expect(describeSchedule('0 * * * *')).toMatch(/hour/i);
  });

  it('reads weekdays, weekends and a short list of days (workflow test, 2026-09-26)', () => {
    // The Workflows screen said "on this schedule (30 8 * * 1-5)" for the
    // most common schedule there is.
    expect(describeSchedule('30 8 * * 1-5')).toBe('weekdays at 08:30');
    expect(describeSchedule('0 10 * * 0,6')).toBe('weekends at 10:00');
    expect(describeSchedule('0 10 * * 6,0')).toBe('weekends at 10:00');
    expect(describeSchedule('15 18 * * 1,3,5')).toBe('every Monday, Wednesday and Friday at 18:15');
    expect(describeSchedule('0 9 * * 2,4')).toBe('every Tuesday and Thursday at 09:00');
  });

  it('says plainly when it cannot', () => {
    // Better than inventing a confident sentence about the wrong schedule.
    expect(describeSchedule('7 3 */2 * 4')).toMatch(/on this schedule|cron/i);
  });

  it('refuses to describe one that does not parse', () => {
    expect(describeSchedule('nonsense')).toMatch(/not a schedule/i);
  });
});
