import { describe, it, expect } from 'vitest';
import { Provenance, describeSources } from '../src/agent/provenance.js';

/**
 * What shaped this answer (ledger #112).
 *
 * The receipt said which engine, which model, which effort and which profile —
 * everything about *how* she answered and nothing about what she answered
 * *from*. So a reply grounded in three memory documents and a kept file was
 * indistinguishable from one the model made up, which is the single most
 * useful thing to know about an assistant's answer.
 *
 * The list is built as context is assembled, not guessed afterwards, because a
 * guess is exactly the thing this exists to eliminate.
 */

describe('collecting what fed an answer', () => {
  it('records each source once, in the order it was used', () => {
    const p = new Provenance();
    p.used('memory', 'profile/owner');
    p.used('artifact', 'notes/pricing.md');
    p.used('memory', 'profile/owner');

    expect(p.list().map((s) => s.ref)).toEqual(['profile/owner', 'notes/pricing.md']);
  });

  it('keeps the kind, so a screen can group and link them', () => {
    const p = new Provenance();
    p.used('memory', 'people/ana');
    expect(p.list()[0]).toMatchObject({ kind: 'memory', ref: 'people/ana' });
  });

  it('is empty when nothing was consulted, rather than inventing a source', () => {
    /**
     * The important direction. An answer with no sources is a model answering
     * from its own weights, and saying so plainly is the whole value — a
     * provenance list that always has something in it tells you nothing.
     */
    expect(new Provenance().list()).toEqual([]);
    expect(new Provenance().any()).toBe(false);
  });

  it('ignores a source with no reference', () => {
    const p = new Provenance();
    p.used('memory', '   ');
    expect(p.list()).toEqual([]);
  });

  it('is bounded, so one run cannot record a thousand sources', () => {
    const p = new Provenance();
    for (let n = 0; n < 200; n += 1) p.used('artifact', `file-${n}.md`);
    expect(p.list().length).toBeLessThanOrEqual(40);
  });

  it('can be merged, because context is assembled in more than one place', () => {
    const a = new Provenance();
    a.used('memory', 'profile/owner');
    const b = new Provenance();
    b.used('skill', 'research-memo');

    a.merge(b);
    expect(a.list().map((s) => s.ref)).toEqual(['profile/owner', 'research-memo']);
  });
});

describe('saying it', () => {
  it('names them in a sentence a person reads', () => {
    const p = new Provenance();
    p.used('memory', 'profile/owner');
    p.used('artifact', 'notes/pricing.md');
    expect(describeSources(p.list())).toBe('From profile/owner and notes/pricing.md.');
  });

  it('says plainly when nothing fed it', () => {
    expect(describeSources([])).toBe('Nothing of yours fed this answer.');
  });

  it('does not list twenty things in a sentence', () => {
    const p = new Provenance();
    for (let n = 0; n < 12; n += 1) p.used('artifact', `file-${n}.md`);
    const text = describeSources(p.list());
    expect(text).toMatch(/and \d+ more/);
  });
});
