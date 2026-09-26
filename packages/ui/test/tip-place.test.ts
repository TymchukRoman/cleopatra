import { describe, it, expect } from 'vitest';
import { placeTip } from '../src/ui/tip-place.js';

/**
 * Where a tooltip goes (owner report, round 3): every one was drawn above
 * its control by CSS alone, so near the top of a page it went under the
 * top bar, on every screen. It is placed against the window and the bar.
 */
const view = { width: 1440, height: 900, ceiling: 56 };
const bubble = { width: 120, height: 30 };
const host = (left: number, top: number) => ({ left, top, right: left + 32, bottom: top + 32, width: 32, height: 32 });

describe('placing a tooltip', () => {
  it('goes above its control when there is room under the top bar', () => {
    expect(placeTip(host(600, 400), bubble, view, 'top')).toEqual({ side: 'top', top: 400 - 8 - 30, left: 616 - 60 });
  });

  it('goes below instead when above would be under the top bar', () => {
    expect(placeTip(host(600, 70), bubble, view, 'top')).toMatchObject({ side: 'bottom', top: 70 + 32 + 8 });
  });

  it('goes above when asked for below and there is no room below', () => {
    expect(placeTip(host(600, 860), bubble, view, 'bottom')).toMatchObject({ side: 'top' });
  });

  it('stays inside the window at either edge', () => {
    expect(placeTip(host(1420, 400), bubble, view, 'top').left).toBe(1440 - 120 - 8);
    expect(placeTip(host(0, 400), bubble, view, 'top').left).toBe(8);
  });
});
