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
    // A guard against someone later "just adding the message text" to routing.
    // It has already fired once, on `hasTools` — which is legitimate, because it
    // is decided by the harness rather than derived from the content. Any addition
    // has to pass that bar and be acknowledged here deliberately.
    expect(ROUTING_INPUT_FIELDS).toEqual(['source', 'jobProfile', 'trusted', 'textLength', 'hasTools']);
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
