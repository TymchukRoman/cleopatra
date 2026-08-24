import { describe, it, expect } from 'vitest';

import { signalCount, EDGE_POOL } from '../src/design/Brain.js';

/**
 * The brain is showing something (D-49).
 *
 * It would be easy for this to be an ornament that happens to move, and the
 * difference is not visible in a screenshot: a constellation pulsing at a fixed
 * rate looks identical to one whose density tracks what is actually running.
 * So the claim gets a test rather than an assurance.
 */

describe('how much of the brain lights up', () => {
  it('shows more paths when more is running', () => {
    // The property that makes it information rather than decoration.
    expect(signalCount('idle', 3)).toBeGreaterThan(signalCount('idle', 0));
    expect(signalCount('thinking', 5)).toBeGreaterThan(signalCount('thinking', 1));
  });

  it('makes working look loudly different from resting', () => {
    // Asked for directly: a busy brain has to be recognisable across a room, so
    // the gap is several times over rather than a nudge.
    expect(signalCount('thinking', 6)).toBeGreaterThan(signalCount('idle', 0) * 4);
  });

  it('keeps a quiet workspace legibly sparse', () => {
    /**
     * The busy case only reads as busy if the quiet one visibly is not — an idle
     * brain with half its paths lit has nowhere to go.
     *
     * Expressed against the edge pool rather than as a number. The field has
     * grown three times now (150 → 400 → 760 edges) and each time a hard-coded
     * bound failed for the wrong reason: the *property* is "a small share of the
     * paths", and that never changed.
     */
    expect(signalCount('idle', 0) / EDGE_POOL).toBeLessThan(0.02);
  });

  it('caps how many can run at once, so a busy moment is not a fog', () => {
    // Bounded well below the pool, which is what "not a fog" means.
    expect(signalCount('thinking', 50) / EDGE_POOL).toBeLessThan(0.1);
    // And it stops rising: more running work must not mean an unbounded blaze.
    expect(signalCount('thinking', 500)).toBe(signalCount('thinking', 50));
  });

  it('lights a signal at rest, rather than none at all', () => {
    /**
     * Regression. Signals were selected as `poolIndex % 13`, but the spokes take
     * the first 44 slots of the pool and force them off — so every slot the rule
     * chose at rest fell inside that range and **nothing ever lit when idle**.
     * Working showed 13 of an intended 32 for the same reason.
     *
     * Found by counting lit paths in the browser, not by looking: two missing
     * sparks in a field of 360 is not something the eye reports.
     */
    expect(signalCount('idle', 0)).toBeGreaterThan(0);
  });

  it('goes dark when the gateway is not answering', () => {
    // Nothing is running, because nothing can be. A shape still pulsing while
    // she is unreachable is the interface lying about its own state.
    expect(signalCount('offline', 9)).toBe(0);
  });

  it('quietens rather than races when something is wrong', () => {
    // Failure is not busyness. Faster motion for a broken state reads as
    // urgency about work that is not happening.
    expect(signalCount('failed', 9)).toBeLessThan(signalCount('thinking', 9));
  });

  it('does not use motion alone to say a decision is waiting', () => {
    /**
     * `awaiting` is deliberately not "more signals". It differs from idle by
     * pulse and by hue and is written in words beside the shape, because
     * reduced motion must not also mean reduced information (D-19 §2, §4).
     */
    expect(signalCount('awaiting', 0)).toBeGreaterThan(0);
    expect(signalCount('awaiting', 9)).toBe(signalCount('awaiting', 0));
  });
});
