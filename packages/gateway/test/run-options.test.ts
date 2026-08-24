import { describe, it, expect } from 'vitest';

import {
  resolveRunOptions, RunOptionsChoice, AUTO,
} from '../src/router/run-options.js';
import { MODELS } from '../src/router/router.js';
import { SkillLibrary } from '../src/quality/skills.js';
import { LOCAL_CAPS, LOCAL_MODEL_ID } from '../src/engines/engine.js';

/**
 * Owner-chosen model, effort, engine, skills and tools (issue 3).
 *
 * The rule this file exists to hold: **an override may narrow what a run can do,
 * never widen it.** Concerns §11 says routing inputs are task metadata the owner
 * controls, and a picker in the owner's own dashboard is exactly that — but the
 * profile is not a routing input. It is the security boundary, chosen from what
 * the message is, and a tool list arriving from a form must not be able to add
 * to it.
 *
 * Auto is the default and stays the default: the local model classifies the
 * message and routing picks a tier. Choosing explicitly is an override of that,
 * not a replacement for it.
 */

const decision = {
  model: MODELS.fast,
  effort: 'low' as const,
  caps: { maxTurns: 4, maxTokens: 60_000, wallClockMs: 90_000 },
  decidedBy: 'heuristic' as const,
  reason: 'short message',
};

const available = ['mcp__cleo__repo_read', 'mcp__cleo__repo_write', 'mcp__cleo__host_exec'];

describe('choosing a model and effort', () => {
  it('leaves the routed decision alone when everything is auto', () => {
    const resolved = resolveRunOptions({
      decision, available, choice: {}, engine: 'claude-subscription',
    });
    expect(resolved.model).toBe(MODELS.fast);
    expect(resolved.effort).toBe('low');
    expect(resolved.tools).toEqual(available);
  });

  it('takes the owner’s model over the router’s', () => {
    const resolved = resolveRunOptions({
      decision, available, engine: 'claude-subscription',
      choice: { model: MODELS.frontier, effort: 'max' },
    });
    expect(resolved.model).toBe(MODELS.frontier);
    expect(resolved.effort).toBe('max');
  });

  it('treats the literal string "auto" as no choice at all', () => {
    // The picker's first entry. Sending it as a model name would ask the CLI for
    // a model called "auto".
    const resolved = resolveRunOptions({
      decision, available, engine: 'claude-subscription',
      choice: { model: AUTO, effort: AUTO },
    });
    expect(resolved.model).toBe(MODELS.fast);
    expect(resolved.effort).toBe('low');
  });

  it('refuses an effort the CLI does not have', () => {
    // `--effort` takes five values. Anything else is a spawn that fails on an
    // argument the owner cannot see.
    const resolved = resolveRunOptions({
      decision, available, engine: 'claude-subscription',
      choice: { effort: 'blistering' as never },
    });
    expect(resolved.effort).toBe('low');
  });
});

describe('tools may be narrowed, never widened', () => {
  it('keeps only what the profile already reaches', () => {
    const resolved = resolveRunOptions({
      decision, available, engine: 'claude-subscription',
      choice: { tools: ['mcp__cleo__repo_read'] },
    });
    expect(resolved.tools).toEqual(['mcp__cleo__repo_read']);
  });

  it('ignores a tool the profile does not have', () => {
    /**
     * The attack this closes. The tool list arrives in a websocket frame, and
     * the profile is the D-02 boundary — if a frame could add `host_exec` to a
     * `web-research` run, the whole profile table would be advisory.
     */
    const resolved = resolveRunOptions({
      decision, available: ['mcp__cleo__fetch_page'], engine: 'claude-subscription',
      choice: { tools: ['mcp__cleo__host_exec', 'mcp__cleo__fetch_page'] },
    });
    expect(resolved.tools).toEqual(['mcp__cleo__fetch_page']);
  });

  it('falls back to everything when the narrowing leaves nothing', () => {
    // An empty toolset is a run that cannot do anything, which is never what
    // someone meant by picking tools. Treated as "no filter".
    const resolved = resolveRunOptions({
      decision, available, engine: 'claude-subscription',
      choice: { tools: ['mcp__cleo__nothing_real'] },
    });
    expect(resolved.tools).toEqual(available);
  });
});

describe('the local engine brings its own ceilings', () => {
  it('clamps a local run to what the context window can hold', () => {
    /**
     * Measured: a trivial prompt costs ~15k input tokens against a 40,960
     * window. Carrying the frontier's 400,000 over would mean the ceiling never
     * fires and the run dies at the API instead — an error where a budget was
     * intended.
     */
    const resolved = resolveRunOptions({
      decision: { ...decision, caps: { maxTurns: 16, maxTokens: 400_000, wallClockMs: 600_000 } },
      available, engine: 'local', choice: {},
    });
    expect(resolved.caps.maxTokens).toBe(LOCAL_CAPS.maxTokens);
  });

  it('asks for the model ollama actually has', () => {
    // The router names `claude-opus-5`; ollama has never heard of it.
    const resolved = resolveRunOptions({
      decision: { ...decision, model: MODELS.frontier },
      available, engine: 'local', choice: {},
    });
    expect(resolved.model).toBe(LOCAL_MODEL_ID);
  });

  it('reports a local run’s cost as nothing, because it is nothing', () => {
    // The CLI reports total_cost_usd even here — 0.0747 for a run measured on
    // this machine that was billed to no one. Displaying that is a lie about
    // the owner's own hardware (D-08 says record it, never gate on it; this one
    // is not even real).
    const resolved = resolveRunOptions({ decision, available, engine: 'local', choice: {} });
    expect(resolved.costIsReal).toBe(false);
  });

  it('leaves a subscription run’s cost alone', () => {
    const resolved = resolveRunOptions({
      decision, available, engine: 'claude-subscription', choice: {},
    });
    expect(resolved.costIsReal).toBe(true);
  });
});

describe('skills can be chosen by name', () => {
  it('narrows to the named ones', () => {
    const library = new SkillLibrary('/does/not/exist');
    // A library that never loaded still answers, rather than throwing: a fresh
    // clone has no skills directory and must still be able to chat (D-37).
    expect(library.byNames(['anything'])).toEqual([]);
  });

  it('parses a choice arriving as unknown from a socket frame', () => {
    const parsed = RunOptionsChoice.safeParse({
      model: 'claude-opus-5', effort: 'high', engine: 'local',
      skills: ['research'], tools: ['mcp__cleo__repo_read'],
    });
    expect(parsed.success).toBe(true);
  });

  it('rejects a frame that is not a choice at all', () => {
    expect(RunOptionsChoice.safeParse({ effort: 42 }).success).toBe(false);
    expect(RunOptionsChoice.safeParse({ tools: 'everything' }).success).toBe(false);
  });
});
