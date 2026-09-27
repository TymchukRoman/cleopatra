import { describe, it, expect } from 'vitest';
import { PANELS, alwaysShown, arrange, shows, type HomeLayout } from '../src/home/panels.js';

/**
 * Home, arranged by the person who looks at it (D-91).
 *
 * The rail became the owner's in D-76 and Home did not, which is the wrong way
 * round. But two panels have to survive any arrangement: `now` and `firstSteps`
 * both answer "is anything wrong, and what do I do about it", and hiding those
 * produces **a dashboard that looks calm during an incident** — the one state a
 * dashboard must never be able to reach.
 */

const layout = (over: Partial<HomeLayout> = {}): HomeLayout =>
  ({ hidden: [], order: [], ...over });

describe('the panel set', () => {
  it('gives every panel a unique id and a line of explanation', () => {
    const ids = PANELS.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const panel of PANELS) {
      expect(panel.about, `${panel.id} has no explanation`).toMatch(/\S/);
      expect(panel.label).toMatch(/\S/);
    }
  });

  it('keeps the two that answer "is anything wrong" unhideable', () => {
    expect(alwaysShown('now')).toBe(true);
    expect(alwaysShown('firstSteps')).toBe(true);
    expect(alwaysShown('lately')).toBe(false);
  });
});

describe('arranging it', () => {
  it('draws everything, in the declared order, by default', () => {
    expect(arrange(layout()).map((p) => p.id)).toEqual(PANELS.map((p) => p.id));
  });

  it('honours an order the owner set', () => {
    const arranged = arrange(layout({ order: ['lately', 'today'] }));
    expect(arranged[0]!.id).toBe('lately');
    expect(arranged[1]!.id).toBe('today');
  });

  it('appends anything the stored order has never heard of', () => {
    // Adding a panel to the product must make it appear, rather than requiring
    // everybody to re-save an arrangement first.
    const arranged = arrange(layout({ order: ['lately'] }));
    expect(arranged.map((p) => p.id)).toContain('away');
    expect(arranged[0]!.id).toBe('lately');
  });

  it('leaves out what the owner hid', () => {
    expect(arrange(layout({ hidden: ['lately'] })).map((p) => p.id)).not.toContain('lately');
  });

  it('refuses to hide the ones that say something is wrong', () => {
    // A dashboard that can be made to look calm during an incident is worse
    // than no dashboard.
    const arranged = arrange(layout({ hidden: ['now', 'firstSteps', 'lately'] }));
    expect(arranged.map((p) => p.id)).toContain('now');
    expect(arranged.map((p) => p.id)).toContain('firstSteps');
    expect(shows(layout({ hidden: ['now'] }), 'now')).toBe(true);
  });

  it('ignores an id for a panel that no longer exists', () => {
    // A removed panel must not leave a hole in somebody's Home.
    const arranged = arrange(layout({ order: ['ghost', 'lately'], hidden: ['phantom'] }));
    expect(arranged.map((p) => p.id)).not.toContain('ghost');
    expect(arranged[0]!.id).toBe('lately');
  });

  it('does not draw a panel twice when the order repeats it', () => {
    const arranged = arrange(layout({ order: ['lately', 'lately'] }));
    expect(arranged.filter((p) => p.id === 'lately')).toHaveLength(1);
  });

  it('still draws the unhideable ones when everything is hidden', () => {
    const arranged = arrange(layout({ hidden: PANELS.map((p) => p.id) }));
    expect(arranged.map((p) => p.id).sort()).toEqual(['firstSteps', 'now']);
  });
});
