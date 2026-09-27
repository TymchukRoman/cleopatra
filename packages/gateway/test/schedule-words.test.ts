import { describe, it, expect } from 'vitest';
import { cronFromWords } from '../src/jobs/schedule-words.js';

/**
 * A schedule in the words people use (D-60).
 *
 * `create_automation` has always taken plain words, because the *model* writes
 * the cron when you ask her in chat. The dashboard form had no such help: it
 * demanded five fields, so the one place a person types a schedule by hand was
 * the one place they had to know cron.
 *
 * Deliberately small. This recognises the shapes people actually ask for and
 * returns null for everything else — the expression box is still there, and a
 * confident wrong guess about a schedule is far worse than no guess at all.
 */

describe('turning words into a schedule', () => {
  it('reads a daily time', () => {
    expect(cronFromWords('every day at 9')).toBe('0 9 * * *');
    expect(cronFromWords('daily at 07:30')).toBe('30 7 * * *');
  });

  it('reads am and pm', () => {
    expect(cronFromWords('every day at 5pm')).toBe('0 17 * * *');
    expect(cronFromWords('daily at 12am')).toBe('0 0 * * *');
    expect(cronFromWords('every day at 12pm')).toBe('0 12 * * *');
  });

  it('reads a weekday', () => {
    expect(cronFromWords('every monday at 9')).toBe('0 9 * * 1');
    expect(cronFromWords('sundays at 23:00')).toBe('0 23 * * 0');
  });

  it('reads weekdays as a group', () => {
    expect(cronFromWords('weekdays at 08:30')).toBe('30 8 * * 1-5');
  });

  it('reads an interval', () => {
    expect(cronFromWords('every 15 minutes')).toBe('*/15 * * * *');
    expect(cronFromWords('hourly')).toBe('0 * * * *');
    expect(cronFromWords('every 2 hours')).toBe('0 */2 * * *');
  });

  it('refuses what it does not recognise, rather than guessing', () => {
    // The expensive failure: a job that runs at a time nobody asked for, found
    // out about weeks later. Null sends the owner to the expression box.
    expect(cronFromWords('when the price drops')).toBeNull();
    expect(cronFromWords('on the last Friday of the quarter')).toBeNull();
    expect(cronFromWords('')).toBeNull();
  });

  it('refuses an hour that is not an hour', () => {
    expect(cronFromWords('every day at 27')).toBeNull();
    expect(cronFromWords('every day at 9:75')).toBeNull();
  });

  it('passes a cron expression straight through', () => {
    // Someone who already knows what they want should not be second-guessed.
    expect(cronFromWords('0 9 * * 1')).toBe('0 9 * * 1');
  });
});
