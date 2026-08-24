import { describe, it, expect } from 'vitest';

import { signalCount } from '../src/design/Brain.js';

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

  it('keeps a quiet workspace legibly sparse', () => {
    /**
     * The busy case only reads as busy if the quiet one is visibly not. An idle
     * brain with half its paths lit has nowhere to go.
     */
    expect(signalCount('idle', 0)).toBeLessThanOrEqual(3);
  });

  it('caps how many can run at once, so a busy moment is not a fog', () => {
    /**
     * Bounded, and bounded well below the edge pool — which is what "not a fog"
     * means. The number rose from 10 to 12 when the field grew from 150 edges to
     * 400: twelve lit paths in four hundred is a sparser picture than ten in a
     * hundred and fifty, so the property held while the constant moved.
     */
    expect(signalCount('thinking', 50)).toBeLessThanOrEqual(14);
    // And it stops rising: more running work must not mean an unbounded blaze.
    expect(signalCount('thinking', 500)).toBe(signalCount('thinking', 50));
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
