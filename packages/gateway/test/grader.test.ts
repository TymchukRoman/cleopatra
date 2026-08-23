import { describe, it, expect } from 'vitest';
import { grade, nextIteration, describeLoopCost, type Rubric } from '../src/quality/grader.js';

const rubric: Rubric = {
  deliverable: 'weekly report',
  passThreshold: 0.75,
  criteria: [
    { id: 'sources', requirement: 'Every claim cites a source.', mandatory: true },
    { id: 'length', requirement: 'Under 500 words.', mandatory: false },
    { id: 'tone', requirement: 'Plain, no filler.', mandatory: false },
    { id: 'recency', requirement: 'Covers the last seven days.', mandatory: false },
  ],
};

const pass = (id: string) => ({ id, passed: true, note: '' });
const fail = (id: string, note = '') => ({ id, passed: false, note });

describe('grade', () => {
  it('passes when mandatory criteria hold and the score clears the threshold', () => {
    const r = grade(rubric, [pass('sources'), pass('length'), pass('tone'), pass('recency')]);
    expect(r.passed).toBe(true);
    expect(r.score).toBe(1);
  });

  it('fails on a mandatory criterion regardless of score', () => {
    // Everything else perfect; the one thing that matters is wrong.
    const r = grade(rubric, [fail('sources'), pass('length'), pass('tone'), pass('recency')]);
    expect(r.passed).toBe(false);
  });

  it('fails when the optional score is below the threshold', () => {
    const r = grade(rubric, [pass('sources'), fail('length'), fail('tone'), pass('recency')]);
    expect(r.score).toBeCloseTo(1 / 3);
    expect(r.passed).toBe(false);
  });

  it('treats a missing verdict as a failure — silence is not consent', () => {
    const r = grade(rubric, [pass('length'), pass('tone'), pass('recency')]);
    expect(r.passed).toBe(false);
  });

  it('returns feedback naming what to fix, not just that it failed', () => {
    const r = grade(rubric, [pass('sources'), fail('length', 'came to 900 words'), pass('tone'), pass('recency')]);
    expect(r.feedback).toContain('Under 500 words');
    expect(r.feedback).toContain('900 words');
  });

  it('returns no feedback when it passed', () => {
    expect(grade(rubric, [pass('sources'), pass('length'), pass('tone'), pass('recency')]).feedback).toBe('');
  });
});

describe('nextIteration', () => {
  const state = (attempt: number) => ({ attempt, maxAttempts: 3, graderTurnsUsed: attempt });

  it('accepts a passing result', () => {
    const d = nextIteration(state(1), grade(rubric, [pass('sources'), pass('length'), pass('tone'), pass('recency')]));
    expect(d.action).toBe('accept');
  });

  it('retries with the feedback attached', () => {
    const r = grade(rubric, [fail('sources')]);
    const d = nextIteration(state(1), r);
    expect(d.action).toBe('retry');
    if (d.action === 'retry') {
      expect(d.attempt).toBe(2);
      expect(d.feedback).toContain('cites a source');
    }
  });

  it('delivers the best attempt when the budget runs out, rather than nothing', () => {
    // Producing nothing after spending the quota is the worst of both outcomes.
    const d = nextIteration(state(3), grade(rubric, [fail('sources')]));
    expect(d.action).toBe('give-up');
    if (d.action === 'give-up') expect(d.deliverBest).toBe(true);
  });

  it('says plainly that a given-up deliverable is flagged', () => {
    const d = nextIteration(state(3), grade(rubric, [fail('sources')]));
    if (d.action === 'give-up') expect(d.reason).toMatch(/flagged/i);
  });
});

describe('describeLoopCost', () => {
  it('reports grader turns separately from worker turns', () => {
    // Folded together, the anomaly baseline absorbs them and stops detecting.
    const out = describeLoopCost({ workerTurns: 12, graderTurns: 6, attempts: 3 });
    expect(out).toContain('12 worker turns');
    expect(out).toContain('6 grader turns');
  });
});
