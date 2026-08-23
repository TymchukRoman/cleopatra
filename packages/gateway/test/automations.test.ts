import { describe, it, expect } from 'vitest';
import {
  weighTopics, suppressedTopics, shouldAutoPause, canAddJob, resolveChains,
  AUTO_PAUSE_AFTER_UNOPENED, MAX_ACTIVE_JOBS,
} from '../src/jobs/automations.js';

const NOW = new Date('2026-08-24T10:00:00Z');
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 24 * 3_600_000);

describe('weighTopics — a briefing that does not learn becomes noise', () => {
  it('raises a topic the owner asked for more of', () => {
    const w = weighTopics([{ topic: 'ai-news', signal: 1, at: NOW }], NOW);
    expect(w[0]!.weight).toBeGreaterThan(1);
  });

  it('lowers one they asked for less of', () => {
    const w = weighTopics([{ topic: 'sports', signal: -1, at: NOW }], NOW);
    expect(w[0]!.weight).toBeLessThan(1);
  });

  it('weights a recent signal more heavily than an old one', () => {
    // A thumbs-down from March should not still be suppressing things in September.
    const recent = weighTopics([{ topic: 't', signal: -1, at: NOW }], NOW)[0]!.weight;
    const old = weighTopics([{ topic: 't', signal: -1, at: daysAgo(28) }], NOW)[0]!.weight;
    expect(recent).toBeLessThan(old);
  });

  it('floors at zero rather than going negative', () => {
    // "Never show me this" is a real preference; "show me the opposite" is not.
    const many = Array.from({ length: 20 }, () => ({ topic: 't', signal: -1 as const, at: NOW }));
    expect(weighTopics(many, NOW)[0]!.weight).toBe(0);
  });

  it('lists what to suppress entirely', () => {
    const many = Array.from({ length: 20 }, () => ({ topic: 'sports', signal: -1 as const, at: NOW }));
    expect(suppressedTopics(weighTopics(many, NOW))).toEqual(['sports']);
  });

  it('ranks the most wanted first', () => {
    const w = weighTopics([
      { topic: 'sports', signal: -1, at: NOW },
      { topic: 'ai-news', signal: 1, at: NOW },
    ], NOW);
    expect(w[0]!.topic).toBe('ai-news');
  });
});

describe('shouldAutoPause', () => {
  const health = (over = {}) => ({ jobId: 'j1', name: 'AI news', runsSinceOpened: 0, paused: false, ...over });

  it('leaves a job alone while it is being read', () => {
    expect(shouldAutoPause(health({ runsSinceOpened: 2 })).pause).toBe(false);
  });

  it('pauses one whose output has gone unopened', () => {
    expect(shouldAutoPause(health({ runsSinceOpened: AUTO_PAUSE_AFTER_UNOPENED })).pause).toBe(true);
  });

  it('does not re-pause an already paused job', () => {
    expect(shouldAutoPause(health({ runsSinceOpened: 99, paused: true })).pause).toBe(false);
  });

  it('says what happened and how to undo it', () => {
    const d = shouldAutoPause(health({ runsSinceOpened: 6 }));
    expect(d.message).toContain('AI news');
    expect(d.message).toMatch(/start it again/i);
  });

  it('reassures that nothing was lost', () => {
    expect(shouldAutoPause(health({ runsSinceOpened: 6 })).message).toMatch(/nothing is lost/i);
  });
});

describe('canAddJob', () => {
  it('allows a job below the cap', () => {
    expect(canAddJob(MAX_ACTIVE_JOBS - 1).allowed).toBe(true);
  });

  it('refuses at the cap and explains the choice', () => {
    const d = canAddJob(MAX_ACTIVE_JOBS);
    expect(d.allowed).toBe(false);
    expect(d.message).toMatch(/pause one|raise the limit/i);
  });
});

describe('resolveChains — declared by the owner, never inferred', () => {
  const chains = [
    { whenFinished: 'research', thenRun: 'summarise', onlyIfProduced: true },
    { whenFinished: 'research', thenRun: 'archive', onlyIfProduced: false },
  ];

  it('runs both when the first job produced something', () => {
    expect(resolveChains(chains, 'research', true)).toEqual(['summarise', 'archive']);
  });

  it('skips the conditional one when nothing was produced', () => {
    expect(resolveChains(chains, 'research', false)).toEqual(['archive']);
  });

  it('chains nothing from an unrelated job', () => {
    expect(resolveChains(chains, 'digest', true)).toEqual([]);
  });
});
