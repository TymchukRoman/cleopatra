import { describe, it, expect } from 'vitest';
import { awake, ignored, retrospective } from '../src/jobs/attention.js';

/**
 * Not now, and what you never acted on (D-126, D-127, D-129).
 *
 * Watches can be snoozed and reminders can be snoozed. Nothing the **digest**
 * raises can be — so "your passport expires in 60 days" arrives every morning
 * for sixty mornings, which is precisely how a person learns to skim the one
 * message that mattered.
 *
 * And `digest_feedback` records "less of this" only when the button is pressed.
 * The item you silently never acted on is the commoner signal and the more
 * informative one, and nothing was looking at it.
 *
 * The claim under test: **a snooze ends.** A suppression with no end date is a
 * deletion the owner did not know they were making, and the thing they snoozed
 * in March is exactly the thing they needed in June.
 */

const TODAY = '2026-08-26';

describe('not now', () => {
  it('holds back a topic that is asleep', () => {
    expect(awake('passport', [{ topic: 'passport', until: '2026-09-30' }], TODAY)).toBe(false);
  });

  it('lets it through once the snooze is over', () => {
    /**
     * The refusal that makes snoozing safe. A suppression with no end is a
     * deletion nobody chose, and the thing snoozed in March is the thing needed
     * in June.
     */
    expect(awake('passport', [{ topic: 'passport', until: '2026-08-01' }], TODAY)).toBe(true);
  });

  it('lets a topic through on the day the snooze ends', () => {
    expect(awake('passport', [{ topic: 'passport', until: TODAY }], TODAY)).toBe(true);
  });

  it('does not hold back a different topic', () => {
    expect(awake('boiler', [{ topic: 'passport', until: '2026-09-30' }], TODAY)).toBe(true);
  });

  it('lets everything through when nothing is snoozed', () => {
    expect(awake('anything', [], TODAY)).toBe(true);
  });
});

describe('what she raised and you never acted on', () => {
  const morning = (day: string, ...topics: string[]): { at: string; topics: string[] } =>
    ({ at: `${day}T07:30:00.000Z`, topics });

  it('names a topic raised again and again with nothing done about it', () => {
    const found = ignored([
      morning('2026-08-20', 'passport'), morning('2026-08-21', 'passport'),
      morning('2026-08-22', 'passport'), morning('2026-08-23', 'passport'),
      morning('2026-08-24', 'passport'),
    ], []);
    expect(found.map((i) => i.topic)).toEqual(['passport']);
    expect(found[0]!.raised).toBe(5);
  });

  it('says nothing about a topic raised only a couple of times', () => {
    // Twice is not a pattern, it is Tuesday and Wednesday.
    expect(ignored([morning('2026-08-20', 'boiler'), morning('2026-08-21', 'boiler')], []))
      .toEqual([]);
  });

  it('leaves out a topic the owner has already answered', () => {
    /**
     * Pressing "less of this" is acting on it. Reporting it again as ignored
     * would be the product complaining that its own feedback button was used.
     */
    const raised = Array.from({ length: 5 }, (_, i) => morning(`2026-08-2${i}`, 'passport'));
    expect(ignored(raised, [{ topic: 'passport', at: '2026-08-22T09:00:00.000Z' }])).toEqual([]);
  });

  it('counts a topic raised twice in one morning once', () => {
    const twice = { at: '2026-08-20T07:30:00.000Z', topics: ['passport', 'passport'] };
    expect(ignored([twice, morning('2026-08-21', 'passport')], [])).toEqual([]);
  });

  it('has a defined answer with no mornings at all', () => {
    expect(ignored([], [])).toEqual([]);
  });
});

describe('a retrospective longer than a day', () => {
  it('counts what changed over the period', () => {
    const found = retrospective({
      todosDone: [{ completedAt: '2026-04-01T00:00:00.000Z' }],
      kept: [{ createdAt: '2026-05-01T00:00:00.000Z' }],
      mornings: [{ at: '2026-06-01T00:00:00.000Z', quiet: false }],
    }, '2026-01-01', '2026-12-31');

    expect(found.todosFinished).toBe(1);
    expect(found.passagesKept).toBe(1);
  });

  it('says how many of the mornings were quiet, which is the honest half', () => {
    // "Eleven of fourteen mornings had nothing worth saying" is the difference
    // between monitoring that works and monitoring that is noise.
    const found = retrospective({
      todosDone: [], kept: [],
      mornings: [
        { at: '2026-06-01T00:00:00.000Z', quiet: true },
        { at: '2026-06-02T00:00:00.000Z', quiet: false },
      ],
    }, '2026-01-01', '2026-12-31');
    expect(found.quietMornings).toBe(1);
    expect(found.mornings).toBe(2);
  });

  it('leaves out anything outside the period', () => {
    const found = retrospective({
      todosDone: [{ completedAt: '2020-01-01T00:00:00.000Z' }], kept: [], mornings: [],
    }, '2026-01-01', '2026-12-31');
    expect(found.todosFinished).toBe(0);
  });

  it('has a defined answer for a period in which nothing happened', () => {
    const found = retrospective(
      { todosDone: [], kept: [], mornings: [] },
      '2026-01-01', '2026-12-31',
    );
    expect(found.said).toContain('Nothing');
  });
});
