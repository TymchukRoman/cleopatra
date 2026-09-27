import { describe, it, expect } from 'vitest';
import { problemsFrom } from '../src/home/problems.js';
import type { ScheduledJob, Watch, CapabilityReport } from '../src/api.js';

/**
 * What Home raises, and what it stays quiet about (D-53).
 *
 * Every fact here was already computed and drawn somewhere you had to go and
 * look. The band is only worth having if it is silent on a good day — a warning
 * surface that is always populated is one the owner learns to scroll past, and
 * then the morning the backup really has been failing for a week looks exactly
 * like every other morning.
 */

const job = (over: Partial<ScheduledJob> = {}): ScheduledJob => ({
  name: 'backup', description: 'Nightly backup', expression: '0 3 * * *',
  nextRun: null, enabled: true, ...over,
});

const watch = (over: Partial<Watch> = {}): Watch => ({
  id: 'w1', url: 'https://example.com', watchingFor: 'the price', mode: 'number',
  lastCheckedAt: null, consecutiveFailures: 0, lastError: null,
  createdAt: new Date().toISOString(), checks: 0, fired: 0, failed: 0, health: 'ok',
  ...over,
});

const cap = (over: Partial<CapabilityReport> = {}): CapabilityReport => ({
  id: 'sandbox.docker', label: 'Sandbox', state: { status: 'ready' }, ...over,
} as CapabilityReport);

describe('a capability that broke after setup (D-57)', () => {
  it('is raised, with the reason it gave', () => {
    const problems = problemsFrom([], [], false, [
      cap({ state: { status: 'degraded', reason: 'Docker is not answering' } }),
    ]);
    expect(problems).toHaveLength(1);
    expect(problems[0]?.what).toBe('Sandbox has stopped working');
    expect(problems[0]?.why).toBe('Docker is not answering');
  });

  it('says nothing about one that was simply never set up', () => {
    // A fresh install has eight of these and is working as designed (D-36).
    expect(problemsFrom([], [], false, [
      cap({ state: { status: 'unconfigured', needs: ['telegram.botToken'] } }),
    ])).toEqual([]);
  });

  it('comes before the watches it breaks, because it is the cause', () => {
    const problems = problemsFrom([], [
      { id: 'w1', url: 'https://x', watchingFor: 'a price', mode: 'page',
        lastCheckedAt: null, consecutiveFailures: 4, lastError: 'no sandbox',
        createdAt: new Date().toISOString(), checks: 9, fired: 0, failed: 4,
        health: 'broken' } as Watch,
    ], false, [cap({ state: { status: 'degraded', reason: 'Docker is not answering' } })]);

    expect(problems).toHaveLength(2);
    expect(problems[0]?.key).toBe('cap-sandbox.docker');
  });
});

describe('addresses that stopped answering (D-64)', () => {
  it('raises them as one row, not one per address', () => {
    // Forty dead bookmarks is a tidy-up, not forty alarms.
    const problems = problemsFrom([], [], false, [], { links: 40, endpoints: 2 });
    expect(problems).toHaveLength(1);
    expect(problems[0]?.what).toBe('40 links and 2 endpoints no longer answer');
  });

  it('says nothing when everything still answers', () => {
    expect(problemsFrom([], [], false, [], { links: 0, endpoints: 0 })).toEqual([]);
  });

  it('names only the kind that is actually dead', () => {
    // And the verb agrees with the count.
    expect(problemsFrom([], [], false, [], { links: 0, endpoints: 1 })[0]?.what)
      .toBe('1 endpoint no longer answers');
  });
});

describe('what Home says needs attention', () => {
  it('says nothing when everything is healthy', () => {
    expect(problemsFrom([job()], [watch()], false)).toEqual([]);
  });

  it('raises a job that failed, with the reason it gave', () => {
    const problems = problemsFrom([job({ lastError: 'the remote refused the push' })], [], false);
    expect(problems).toHaveLength(1);
    expect(problems[0]?.what).toBe('backup failed');
    expect(problems[0]?.why).toBe('the remote refused the push');
  });

  it('raises a job that should have run and did not', () => {
    const problems = problemsFrom([job({ overdue: true })], [], false);
    expect(problems[0]?.what).toBe('backup has not run');
  });

  it('reports a failure once, not twice, when it is also overdue', () => {
    // A job that fails every night is overdue *and* erroring. Two rows for one
    // broken thing is how a band of three problems becomes a band of six.
    const problems = problemsFrom([job({ overdue: true, lastError: 'boom' })], [], false);
    expect(problems).toHaveLength(1);
    expect(problems[0]?.why).toBe('boom');
  });

  it('stays quiet about a job the owner paused on purpose', () => {
    // Otherwise the pause button produces a warning, and the only way to clear
    // the warning is to undo what you just chose.
    const paused = job({ enabled: false, overdue: true, lastError: 'boom' });
    expect(problemsFrom([paused], [], false)).toEqual([]);
  });

  it('raises a watch the product has already judged broken', () => {
    const broken = watch({ health: 'broken', consecutiveFailures: 4, lastError: 'timed out' });
    const problems = problemsFrom([], [broken], false);
    expect(problems[0]?.what).toBe('Not watching the price');
    expect(problems[0]?.why).toContain('4 failed checks');
  });

  it('leaves a new watch alone until it has actually failed', () => {
    expect(problemsFrom([], [watch({ health: 'new' })], false)).toEqual([]);
  });

  it('raises the global pause, because everything unattended is off', () => {
    const problems = problemsFrom([job()], [], true);
    expect(problems).toHaveLength(1);
    expect(problems[0]?.what).toBe('Background work is paused');
  });

  it('does not also list every job as broken while paused', () => {
    // Paused is one problem with one fix, not one problem per job.
    const jobs = [job({ name: 'digest', overdue: true }), job({ name: 'watches', overdue: true })];
    expect(problemsFrom(jobs, [], true)).toHaveLength(1);
  });
});
