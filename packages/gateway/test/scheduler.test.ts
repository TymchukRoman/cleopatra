import { describe, it, expect } from 'vitest';
import { inQuietHours, nextFireTime, describeSchedule } from '../src/sched/schedule.js';

describe('quiet hours', () => {
  const quiet = { start: '22:00', end: '08:00', timezone: 'Europe/Kyiv' };

  it('is quiet inside an overnight window that wraps midnight', () => {
    expect(inQuietHours(new Date('2026-08-23T23:30:00+03:00'), quiet)).toBe(true);
    expect(inQuietHours(new Date('2026-08-24T03:00:00+03:00'), quiet)).toBe(true);
  });

  it('is not quiet during the day', () => {
    expect(inQuietHours(new Date('2026-08-23T14:00:00+03:00'), quiet)).toBe(false);
  });

  it('handles a same-day window that does not wrap', () => {
    const lunch = { start: '12:00', end: '13:00', timezone: 'Europe/Kyiv' };
    expect(inQuietHours(new Date('2026-08-23T12:30:00+03:00'), lunch)).toBe(true);
    expect(inQuietHours(new Date('2026-08-23T14:00:00+03:00'), lunch)).toBe(false);
  });

  it('treats the boundaries consistently — start inclusive, end exclusive', () => {
    expect(inQuietHours(new Date('2026-08-23T22:00:00+03:00'), quiet)).toBe(true);
    expect(inQuietHours(new Date('2026-08-24T08:00:00+03:00'), quiet)).toBe(false);
  });
});

describe('nextFireTime', () => {
  it('computes the next occurrence of a daily cron in the job timezone', () => {
    const next = nextFireTime('0 7 * * *', 'Europe/Kyiv', new Date('2026-08-23T05:00:00Z'));
    expect(next).toBeInstanceOf(Date);
    expect(next!.getTime()).toBeGreaterThan(new Date('2026-08-23T05:00:00Z').getTime());
  });

  it('returns null for an invalid expression rather than throwing', () => {
    // A bad cron in a job definition must not take the scheduler down.
    expect(nextFireTime('not a cron', 'Europe/Kyiv', new Date())).toBeNull();
  });

  it('survives a DST transition without drifting', () => {
    // Concerns §12: DST bugs in a proactive agent mean 5 a.m. wake-up messages.
    const before = nextFireTime('0 7 * * *', 'Europe/Kyiv', new Date('2026-10-24T12:00:00Z'));
    const after = nextFireTime('0 7 * * *', 'Europe/Kyiv', new Date('2026-10-26T12:00:00Z'));
    expect(before).not.toBeNull();
    expect(after).not.toBeNull();
    // Both must land at 07:00 local, whatever the UTC offset became.
    for (const d of [before!, after!]) {
      const local = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Europe/Kyiv', hour: '2-digit', minute: '2-digit', hour12: false,
      }).format(d);
      expect(local).toBe('07:00');
    }
  });
});

describe('describeSchedule', () => {
  it('names a job by what the owner controls, not how it is built', () => {
    // Design §10: "Morning digest", not "cron job #3".
    expect(describeSchedule('0 7 * * *', 'Europe/Kyiv')).toMatch(/07:00/);
    expect(describeSchedule('0 7 * * *', 'Europe/Kyiv')).not.toMatch(/cron|\*/);
  });
});
