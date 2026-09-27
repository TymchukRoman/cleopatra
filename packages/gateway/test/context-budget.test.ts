import { describe, it, expect } from 'vitest';
import { assembleContext, budgetFor, estimateTokens } from '../src/agent/context-budget.js';

describe('assembleContext (Blueprint §4 — signal per token)', () => {
  it('includes everything when it fits', () => {
    const r = assembleContext([
      { id: 'a', tokens: 100, priority: 'normal' },
      { id: 'b', tokens: 100, priority: 'low' },
    ], 1000);
    expect(r.included).toEqual(['a', 'b']);
    expect(r.compacted).toBe(false);
  });

  it('drops low priority first when the budget is tight', () => {
    const r = assembleContext([
      { id: 'low', tokens: 500, priority: 'low' },
      { id: 'high', tokens: 500, priority: 'high' },
    ], 600);
    expect(r.included).toContain('high');
    expect(r.dropped).toContain('low');
  });

  it('never drops the standing profile, even over budget', () => {
    // An agent that forgets its own standing rules because a long conversation
    // crowded them out is worse than one with no memory at all.
    const r = assembleContext([
      { id: 'profile', tokens: 5000, priority: 'pinned' },
      { id: 'chatter', tokens: 100, priority: 'low' },
    ], 1000);
    expect(r.included).toContain('profile');
  });

  it('never includes quarantined content at any budget', () => {
    const r = assembleContext([
      { id: 'tainted', tokens: 1, priority: 'high', quarantined: true },
    ], 1_000_000);
    expect(r.included).not.toContain('tainted');
    expect(r.dropped).toContain('tainted');
  });

  it('reports when it had to compact, so bloat is visible', () => {
    const r = assembleContext([{ id: 'big', tokens: 5000, priority: 'normal' }], 100);
    expect(r.compacted).toBe(true);
  });

  it('budgets a heartbeat far below a research run', () => {
    expect(budgetFor('heartbeat')).toBeLessThan(budgetFor('research'));
  });

  it('falls back to a default budget for an unknown task type', () => {
    expect(budgetFor('something-new')).toBeGreaterThan(0);
  });

  it('estimates tokens from length', () => {
    expect(estimateTokens('x'.repeat(400))).toBe(100);
  });
});
