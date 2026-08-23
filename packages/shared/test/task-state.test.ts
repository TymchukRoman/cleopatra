import { describe, it, expect } from 'vitest';
import {
  TASK_STATES, TERMINAL_STATES, canTransition, assertTransition,
  InvalidTransition, isTerminal,
} from '../src/task-state.js';

describe('task state machine (D-33)', () => {
  it('has the eleven states the features actually need', () => {
    expect(TASK_STATES).toHaveLength(11);
    for (const s of ['queued', 'routing', 'running', 'awaiting_approval',
                     'deferred_quota', 'paused', 'steering', 'done',
                     'failed', 'cancelled', 'expired'] as const) {
      expect(TASK_STATES).toContain(s);
    }
  });

  it('routes a normal task queued -> routing -> running -> done', () => {
    expect(canTransition('queued', 'routing')).toBe(true);
    expect(canTransition('routing', 'running')).toBe(true);
    expect(canTransition('running', 'done')).toBe(true);
  });

  it('parks a run on an approval and resumes it (D-32)', () => {
    expect(canTransition('running', 'awaiting_approval')).toBe(true);
    expect(canTransition('awaiting_approval', 'running')).toBe(true);   // approved
    expect(canTransition('awaiting_approval', 'cancelled')).toBe(true); // denied
    expect(canTransition('awaiting_approval', 'expired')).toBe(true);   // lapsed
  });

  it('defers on quota without failing the task (D-09)', () => {
    expect(canTransition('queued', 'deferred_quota')).toBe(true);
    expect(canTransition('deferred_quota', 'queued')).toBe(true);
    expect(canTransition('deferred_quota', 'failed')).toBe(false);
  });

  it('allows a bounded retry out of failed', () => {
    expect(canTransition('failed', 'queued')).toBe(true);
  });

  it('treats done, cancelled and expired as terminal', () => {
    expect(TERMINAL_STATES).toEqual(['done', 'cancelled', 'expired']);
    for (const t of TERMINAL_STATES) {
      expect(isTerminal(t)).toBe(true);
      for (const s of TASK_STATES) expect(canTransition(t, s)).toBe(false);
    }
  });

  it('refuses to resurrect an expired approval into a run', () => {
    // The bug this forbids: an approval the owner let lapse coming back to life
    // and sending the message anyway.
    expect(canTransition('expired', 'running')).toBe(false);
    expect(() => assertTransition('expired', 'running')).toThrow(InvalidTransition);
  });

  it('refuses to skip routing straight into a run', () => {
    expect(canTransition('queued', 'running')).toBe(false);
  });

  it('names both states in the error, so a log line is diagnosable', () => {
    expect(() => assertTransition('done', 'queued')).toThrow(/done.*queued/);
  });
});
