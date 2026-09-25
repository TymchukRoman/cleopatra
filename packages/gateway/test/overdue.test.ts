import { describe, it, expect } from 'vitest';
import { Cron } from 'croner';
import { isOverdue } from '../src/jobs/overdue.js';

/**
 * Has this job actually been running? (D-52)
 *
 * The original asked croner, via `previousRun()`. That returns the last time
 * *this Cron object* fired, which is `null` for one that was constructed at
 * boot and has not come round yet — so every job read as healthy for as long as
 * its own interval, and a weekly job read as healthy for a week after every
 * restart. The badge on the Jobs screen was therefore off precisely when the
 * owner had most reason to look at it, and a catch-up sweep that consulted it
 * at boot would find nothing, every time, forever.
 *
 * The schedule is the source of truth here, not the object's history: two
 * future occurrences give the interval, and the interval gives the occurrences
 * that have already gone by.
 */

const cron = (expression: string) => new Cron(expression, { timezone: 'UTC', paused: true });
const ago = (ms: number, now: number) => new Date(now - ms).toISOString();

const DAY = 86_400_000;
const NOW = Date.parse('2026-08-25T15:00:00Z');

describe('deciding that a job has stopped running', () => {
  it('is not overdue when it ran on its last turn', () => {
    // Nightly at 03:00; it ran this morning.
    expect(isOverdue(cron('0 3 * * *'), ago(12 * 3_600_000, NOW), NOW)).toBe(false);
  });

  it('is overdue when the last two turns both passed without it', () => {
    expect(isOverdue(cron('0 3 * * *'), ago(4 * DAY, NOW), NOW)).toBe(true);
  });

  it('forgives a single miss, which is usually a restart', () => {
    // Yesterday's 03:00 went by while the machine was rebooting. That is not a
    // broken job, and flagging it would train the owner to ignore the flag.
    expect(isOverdue(cron('0 3 * * *'), ago(36 * 3_600_000, NOW), NOW)).toBe(false);
  });

  it('works for a weekly job, which the old check could never see', () => {
    // Sundays at 23:00. `previousRun()` is null for a week after every restart,
    // so this case reported healthy no matter how long it had been.
    expect(isOverdue(cron('0 23 * * 0'), ago(30 * DAY, NOW), NOW)).toBe(true);
    expect(isOverdue(cron('0 23 * * 0'), ago(2 * DAY, NOW), NOW)).toBe(false);
  });

  it('does not judge a job that has never run', () => {
    // A fresh install lighting up with five warnings about jobs whose first
    // turn has not come round is worse than saying nothing. `lastError` is what
    // covers a job that is genuinely broken out of the gate.
    expect(isOverdue(cron('0 3 * * *'), null, NOW)).toBe(false);
  });

  it('says nothing about an expression with no future at all', () => {
    // A one-off date in the past has no next run, so there is no schedule to
    // be late against.
    expect(isOverdue(cron('0 0 30 2 *'), ago(400 * DAY, NOW), NOW)).toBe(false);
  });

  it('is not fooled by a frequent job', () => {
    // Every fifteen minutes. An hour of silence is four missed turns.
    expect(isOverdue(cron('*/15 * * * *'), ago(60 * 60_000, NOW), NOW)).toBe(true);
    expect(isOverdue(cron('*/15 * * * *'), ago(10 * 60_000, NOW), NOW)).toBe(false);
  });
});
