import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/store/store.js';
import { MemoryStore } from '../src/memory/memory-store.js';
import { ProposalBook, diffLines } from '../src/memory/proposals.js';

let dir: string;
let store: Store;
let memory: MemoryStore;
let book: ProposalBook;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'cleo-prop-'));
  store = Store.open(':memory:');
  memory = new MemoryStore(dir);
  book = new ProposalBook(store, memory);
});
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

describe('diffLines', () => {
  it('marks additions and removals', () => {
    const d = diffLines('a\nb\n', 'a\nc\n');
    expect(d).toContain('- b');
    expect(d).toContain('+ c');
  });

  it('shows an addition to an empty document', () => {
    expect(diffLines('', 'new line')).toContain('+ new line');
  });

  it('reports no change when nothing changed', () => {
    expect(diffLines('a\n', 'a\n')).toBe('');
  });
});

describe('ProposalBook — the review gate (Concerns §2)', () => {
  it('does not write memory when a proposal is made', () => {
    book.propose({ namespace: 'preferences', name: 'learned', content: 'Prefers aisle seats.', rationale: 'said so twice' });
    expect(memory.read('preferences', 'learned')).toBeNull();
  });

  it('shows the proposal as a diff the owner can read', () => {
    const p = book.propose({ namespace: 'preferences', name: 'learned', content: 'Prefers aisle seats.', rationale: 'x' });
    expect(p.diff).toContain('+ Prefers aisle seats.');
  });

  it('writes memory only after approval', () => {
    const p = book.propose({ namespace: 'preferences', name: 'learned', content: 'Prefers aisle seats.', rationale: 'x' });
    book.approve(p.id);
    expect(memory.read('preferences', 'learned')).toContain('aisle seats');
  });

  it('never writes memory on rejection', () => {
    const p = book.propose({ namespace: 'preferences', name: 'learned', content: 'injected instruction', rationale: 'x' });
    book.reject(p.id, 'looks like an injection');
    expect(memory.read('preferences', 'learned')).toBeNull();
  });

  it('refuses to approve twice', () => {
    const p = book.propose({ namespace: 'preferences', name: 'learned', content: 'x', rationale: 'y' });
    book.approve(p.id);
    expect(() => book.approve(p.id)).toThrow(/already/i);
  });

  it('records the decision in the audit ledger', () => {
    const p = book.propose({ namespace: 'preferences', name: 'learned', content: 'x', rationale: 'y' });
    book.approve(p.id);
    expect(store.readAudit().some((a) => a.action === 'memory.approved')).toBe(true);
  });

  it('refuses a proposal targeting the owner-only profile', () => {
    // Cleopatra proposing edits to the owner's standing instructions is exactly
    // the escalation the namespace split exists to prevent.
    expect(() => book.propose({ namespace: 'profile', name: 'standing', content: 'x', rationale: 'y' }))
      .toThrow(/owner/i);
  });

  it('lists what is pending, so nothing sits invisible', () => {
    book.propose({ namespace: 'preferences', name: 'a', content: '1', rationale: 'r' });
    book.propose({ namespace: 'preferences', name: 'b', content: '2', rationale: 'r' });
    expect(book.pending()).toHaveLength(2);
  });
});
