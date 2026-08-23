import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/store/store.js';
import { MemoryStore } from '../src/memory/memory-store.js';
import { ProposalBook } from '../src/memory/proposals.js';
import { assembleContext, budgetFor, estimateTokens } from '../src/memory/context-budget.js';
import { dream, type Observation } from '../src/memory/dreaming.js';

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

describe('dream (Blueprint §4 — consolidation, still gated)', () => {
  let dir: string;
  let memory: MemoryStore;
  let book: ProposalBook;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'cleo-dream-'));
    memory = new MemoryStore(dir);
    book = new ProposalBook(Store.open(':memory:'), memory);
  });
  afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

  const obs = (occurrences: number): Observation => ({
    kind: 'preference', statement: 'Prefers aisle seats.', occurrences,
  });

  it('proposes rather than writing — no privileged path of its own', () => {
    const r = dream([obs(5)], memory, book);
    expect(r.proposal).not.toBeNull();
    // The crucial assertion: memory is untouched until a human approves.
    expect(memory.read('preferences', 'learned')).toBeNull();
  });

  it('lands only after approval', () => {
    const r = dream([obs(5)], memory, book);
    book.approve(r.proposal!.id);
    expect(memory.read('preferences', 'learned')).toContain('aisle seats');
  });

  it('ignores a one-off — that is a coincidence, not a pattern', () => {
    const r = dream([obs(1)], memory, book);
    expect(r.proposal).toBeNull();
    expect(r.summary).toMatch(/nothing/i);
  });

  it('produces at most one proposal, however much it noticed', () => {
    const r = dream([obs(5), obs(6), obs(7)], memory, book);
    expect(book.pending()).toHaveLength(1);
    expect(r.promoted).toBe(3);
  });

  it('appends rather than rewriting, so the diff stays reviewable', () => {
    memory.write('preferences', 'learned', '- Existing note.', 'agent-reviewed');
    const r = dream([obs(5)], memory, book);
    expect(r.proposal!.content).toContain('Existing note.');
    expect(r.proposal!.diff).not.toContain('- Existing note.');
  });

  it('explains itself to the owner without jargon', () => {
    expect(dream([obs(5)], memory, book).summary).not.toMatch(/consolidat|namespace|proposal id/i);
  });
});
