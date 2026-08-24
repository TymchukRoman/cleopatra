import { describe, it, expect } from 'vitest';
import { route, ROUTING_INPUT_FIELDS, MODELS } from '../src/router/router.js';

describe('route — metadata in, {model, effort, caps} out', () => {
  it('sends small talk to the cheap model with low effort', () => {
    const r = route({ source: 'telegram', jobProfile: null, trusted: true, textLength: 12 });
    expect(r.model).toBe(MODELS.fast);
    expect(r.effort).toBe('low');
  });

  it('sends a known cheap job type to the cheap model without asking a model', () => {
    const r = route({ source: 'cron', jobProfile: 'digest', trusted: true, textLength: 0 });
    expect(r.model).toBe(MODELS.fast);
    expect(r.decidedBy).toBe('heuristic');
  });

  it('gives research work the frontier model', () => {
    const r = route({ source: 'cron', jobProfile: 'research', trusted: true, textLength: 0 });
    expect(r.model).toBe(MODELS.frontier);
    expect(r.effort).not.toBe('low');
  });

  it('caps every route with turn, token and wall-clock ceilings', () => {
    const r = route({ source: 'telegram', jobProfile: null, trusted: true, textLength: 12 });
    expect(r.caps.maxTurns).toBeGreaterThan(0);
    expect(r.caps.maxTokens).toBeGreaterThan(0);
    expect(r.caps.wallClockMs).toBeGreaterThan(0);
  });

  it('gives a cheap route tighter caps than an expensive one', () => {
    const cheap = route({ source: 'telegram', jobProfile: null, trusted: true, textLength: 12 });
    const rich = route({ source: 'cron', jobProfile: 'research', trusted: true, textLength: 0 });
    expect(cheap.caps.maxTokens).toBeLessThan(rich.caps.maxTokens);
  });

  it('refuses to escalate untrusted work — a hostile page cannot buy the frontier model', () => {
    // Concerns §11: routing inputs come from task metadata the owner controls,
    // never from the content being processed.
    const r = route({ source: 'webhook', jobProfile: 'research', trusted: false, textLength: 999_999 });
    expect(r.model).toBe(MODELS.fast);
    expect(r.reason).toMatch(/untrusted/i);
  });

  it('records why it chose, so miscalibration is auditable', () => {
    expect(route({ source: 'cron', jobProfile: 'research', trusted: true, textLength: 0 }).reason).toBeTruthy();
  });

  it('exposes exactly which fields it is allowed to see', () => {
    /**
     * A guard against someone later "just adding the message text" to routing.
     * It has now fired twice, and both additions were argued for here rather
     * than waved through:
     *
     *   `hasTools`   — decided by the harness, not derived from content.
     *   `complexity` — the first input that IS derived from the message, and so
     *                  the one that had to earn it: `router/classifier.ts`
     *                  refuses to produce it for anything not owner-authored,
     *                  and the untrusted ceiling below ignores it regardless.
     *                  A verdict, not the text; three values, not prose.
     */
    expect(ROUTING_INPUT_FIELDS).toEqual(
      ['source', 'jobProfile', 'trusted', 'textLength', 'hasTools', 'complexity'],
    );
    for (const forbidden of ['text', 'content', 'body', 'prompt', 'message']) {
      expect(ROUTING_INPUT_FIELDS).not.toContain(forbidden);
    }
  });
});

describe('turn budgets account for tool use', () => {
  it('gives a tool-capable run room to decide, call and answer', () => {
    // Calibrated in Phase 1 with no tools; the first tool-using chat run died at
    // turn 5 against a ceiling of 4. The ceiling was wrong, not the run.
    const bare = route({ source: 'webchat', jobProfile: null, trusted: true, textLength: 30 });
    const tooled = route({ source: 'webchat', jobProfile: null, trusted: true, textLength: 30, hasTools: true });
    expect(tooled.caps.maxTurns).toBeGreaterThan(bare.caps.maxTurns);
    expect(tooled.caps.maxTurns).toBeGreaterThanOrEqual(8);
  });

  it('keeps the cheap MODEL even when it raises the turn budget', () => {
    const tooled = route({ source: 'webchat', jobProfile: null, trusted: true, textLength: 30, hasTools: true });
    expect(tooled.model).toBe(MODELS.fast);
  });

  it('still pins untrusted work to the cheap tier regardless of tools', () => {
    const r = route({ source: 'webhook', jobProfile: 'research', trusted: false, textLength: 999, hasTools: true });
    expect(r.model).toBe(MODELS.fast);
  });
});

describe('routing on a complexity verdict (Concerns §11)', () => {
  it('keeps ROUTING_INPUT_FIELDS honest', () => {
    // This guard has fired once already, which is why it stays. Adding a field
    // without thinking about §11 is exactly the mistake it catches.
    expect(ROUTING_INPUT_FIELDS).toEqual(
      ['source', 'jobProfile', 'trusted', 'textLength', 'hasTools', 'complexity'],
    );
  });

  it('never escalates untrusted work, whatever the complexity claims', () => {
    /**
     * The ceiling that matters. If a fetched page could arrive carrying
     * complexity: 'hard', it would route itself onto the frontier model and
     * spend the owner's week arguing with itself.
     */
    const decision = route({
      source: 'fetched', jobProfile: null, trusted: false,
      textLength: 10, hasTools: false, complexity: 'hard',
    });
    expect(decision.model).toBe(MODELS.fast);
  });

  it('sends a long but trivial message to the cheap tier', () => {
    // Length alone used to decide this, and a rambling "how are you" got the
    // frontier model for its word count.
    const decision = route({
      source: 'webchat', jobProfile: null, trusted: true,
      textLength: 900, hasTools: true, complexity: 'trivial',
    });
    expect(decision.model).toBe(MODELS.fast);
  });

  it('sends a short but hard message to the frontier tier', () => {
    // "Refactor the auth layer" is nineteen characters of real work.
    const decision = route({
      source: 'webchat', jobProfile: null, trusted: true,
      textLength: 24, hasTools: true, complexity: 'hard',
    });
    expect(decision.model).toBe(MODELS.frontier);
  });

  it('records that the classifier decided, and why', () => {
    const decision = route({
      source: 'webchat', jobProfile: null, trusted: true,
      textLength: 900, hasTools: true, complexity: 'hard',
    });
    expect(decision.decidedBy).toBe('classifier');
    expect(decision.reason).toMatch(/complex/i);
  });

  it('behaves exactly as before when no verdict is given', () => {
    // Auto is opt-in. With the setting off, nothing about routing changes.
    const before = route({ source: 'webchat', jobProfile: null, trusted: true, textLength: 900, hasTools: true });
    expect(before.model).toBe(MODELS.frontier);
    expect(before.decidedBy).toBe('heuristic');
  });

  it('lets a known job type win over a verdict', () => {
    // A digest is a digest. Letting a classifier promote it would undo the whole
    // point of naming job types and giving them fixed budgets.
    const decision = route({
      source: 'cron', jobProfile: 'digest', trusted: true,
      textLength: 900, hasTools: false, complexity: 'hard',
    });
    expect(decision.model).toBe(MODELS.fast);
  });
});
