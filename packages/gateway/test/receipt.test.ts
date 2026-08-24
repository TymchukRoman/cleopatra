import { describe, it, expect, beforeEach } from 'vitest';
import { Store } from '../src/store/store.js';
import { ActivityBook } from '../src/activity/activity.js';
import { QuotaGovernor } from '../src/quota/governor.js';
import { describeStop, describeReceipt, isFault, type RunReceipt } from '../src/activity/receipt.js';

/**
 * What a run cost, and why it ran that way (D-08, D-49).
 *
 * Three complaints, one cause. The router picked a model on rules nobody could
 * see; the CLI reported a cost that was recorded and shown to no one; and every
 * early stop surfaced as "failed" whether it was denied, ran out of turns, or
 * could not reach a provider. Nothing wrote down what happened, so nothing could
 * say it afterwards.
 */

const receipt = (over: Partial<RunReceipt> = {}): RunReceipt => ({
  engine: 'claude-subscription',
  model: 'claude-opus-5',
  effort: 'medium',
  why: 'Judged to need several steps — standard tier.',
  turns: 3,
  tokens: 12_400,
  costUsd: 0.041,
  stoppedBy: 'end',
  ...over,
});

describe('why a run ended', () => {
  it('tells a turn ceiling apart from a failure', () => {
    /**
     * The distinction that matters most. "Failed" for a run that was still
     * working and hit its ceiling sends the owner looking for a bug; the truth
     * sends them to ask again with more room.
     */
    expect(describeStop('max_turns')).toMatch(/turn ceiling/i);
    expect(isFault('max_turns')).toBe(false);
  });

  it('names the ones the owner can act on', () => {
    expect(describeStop('quota')).toMatch(/local engine/i);
    expect(describeStop('no-provider')).toMatch(/Settings/i);
    expect(describeStop('denied')).toMatch(/denied/i);
  });

  it('carries the real error through, when there is one', () => {
    expect(describeStop('error', 'ENOENT: claude not found')).toContain('ENOENT');
  });

  it('says something rather than nothing for an error with no detail', () => {
    expect(describeStop('error')).toMatch(/did not report/i);
  });

  it('counts only genuine faults as faults', () => {
    expect(isFault('error')).toBe(true);
    expect(isFault('no-provider')).toBe(true);
    expect(isFault('end')).toBe(false);
    expect(isFault('timeout')).toBe(false);
  });
});

describe('the receipt as one line', () => {
  it('names the model and what it took', () => {
    const line = describeReceipt(receipt());
    expect(line).toContain('claude-opus-5');
    expect(line).toContain('3 turns');
    expect(line).toContain('12,400');
  });

  it('names the engine only when it is not the ordinary one', () => {
    // "(claude-subscription)" after every run is furniture.
    expect(describeReceipt(receipt())).not.toContain('claude-subscription');
    expect(describeReceipt(receipt({ engine: 'local' }))).toContain('on local');
  });

  it('shows a sub-cent run as sub-cent, not as free', () => {
    expect(describeReceipt(receipt({ costUsd: 0.004 }))).toContain('<$0.01');
  });

  it('says nothing about cost when there is no honest number', () => {
    // A local run reports a `total_cost_usd` and it is fiction (D-08).
    expect(describeReceipt(receipt({ engine: 'local', costUsd: null }))).not.toContain('$');
  });
});

describe('the activity that carries it', () => {
  let store: Store;
  let activities: ActivityBook;

  beforeEach(() => {
    store = Store.open(':memory:');
    activities = new ActivityBook(store);
  });

  it('records the routing decision while the run is still going', () => {
    const a = activities.start({ kind: 'chat', label: 'hello' });
    activities.routed(a.id, {
      engine: 'claude-subscription', model: 'claude-opus-5', effort: 'high', why: 'Judged complex',
    });

    expect(activities.get(a.id)?.receipt?.why).toBe('Judged complex');
  });

  it('keeps the routing half when the run finishes without a new receipt', () => {
    /**
     * A caller that finishes without one has learned nothing new about the
     * cost. Blanking it would lose what `onRouted` already knew.
     */
    const a = activities.start({ kind: 'chat', label: 'hello' });
    activities.routed(a.id, { engine: 'local', model: 'qwen3:14b', effort: 'low', why: 'short' });
    activities.finish(a.id, { detail: 'done' });

    expect(activities.get(a.id)?.receipt?.model).toBe('qwen3:14b');
  });

  it('keeps a receipt on a failure, so a dead run still says what it cost', () => {
    const a = activities.start({ kind: 'chat', label: 'hello' });
    activities.fail(a.id, 'stopped', receipt({ stoppedBy: 'max_turns', turns: 8 }));

    const row = activities.get(a.id);
    expect(row?.state).toBe('failed');
    expect(row?.receipt?.stoppedBy).toBe('max_turns');
    expect(row?.receipt?.turns).toBe(8);
  });

  it('remembers which task raised it, so an approval can be shown beside its cause', () => {
    const a = activities.start({ kind: 'chat', label: 'hello', taskId: 'task-1' });
    expect(activities.get(a.id)?.taskId).toBe('task-1');
  });

  it('survives a restart, receipt and all', () => {
    const a = activities.start({ kind: 'chat', label: 'hello' });
    activities.finish(a.id, { receipt: receipt() });

    expect(new ActivityBook(store).get(a.id)?.receipt?.costUsd).toBe(0.041);
  });
});

describe('the quota forecast', () => {
  let clock: number;
  let governor: QuotaGovernor;

  const observe = (type: string, resetsInMinutes: number) => {
    governor.observe({
      status: 'allowed',
      rateLimitType: type,
      resetsAt: Math.floor((clock + resetsInMinutes * 60_000) / 1000),
      isUsingOverage: false,
    });
  };

  beforeEach(() => {
    clock = Date.parse('2026-08-25T10:00:00Z');
    governor = new QuotaGovernor({ now: () => clock });
  });

  it('says nothing at all before a window has been seen', () => {
    /**
     * The honest empty state. Before a run reports a rate-limit event nothing is
     * known about the window, and a forecast built on nothing is exactly the
     * mistake the reserve percentage was.
     */
    expect(governor.forecast()).toEqual([]);
  });

  it('reports a window with nothing spent as such', () => {
    observe('seven_day', 60);
    const [f] = governor.forecast();
    expect(f?.spent).toBe(0);
    expect(f?.summary).toMatch(/Nothing spent/i);
  });

  it('works out a rate from what it watched', () => {
    observe('seven_day', 600);
    governor.observeSpend(10_000);
    clock += 2 * 3_600_000;          // two hours later
    governor.observeSpend(10_000);

    const [f] = governor.forecast();
    expect(f?.spent).toBe(20_000);
    expect(f?.perHour).toBe(10_000);
  });

  it('projects forward to the reset', () => {
    observe('seven_day', 120);
    governor.observeSpend(5_000);
    clock += 3_600_000;              // one hour

    const [f] = governor.forecast();
    // 5,000/h with roughly an hour to go.
    expect(f?.projectedFurther).toBeGreaterThan(3_000);
    expect(f?.summary).toMatch(/before it resets/i);
  });

  it('says "watched", never "used"', () => {
    /**
     * The owner's own Claude sessions draw on the same window and are invisible
     * here. Claiming to know the total would be the same class of mistake as
     * the reserve percentage that never existed.
     */
    observe('seven_day', 60);
    governor.observeSpend(1_000);
    expect(governor.forecast()[0]?.summary).toMatch(/watched/i);
  });

  it('forgets a window’s spend when the window rolls', () => {
    observe('five_hour', 30);
    governor.observeSpend(9_000);

    clock += 31 * 60_000;            // past the reset
    expect(governor.forecast()).toEqual([]);

    // A fresh window starts from nothing, not from last window's total.
    observe('five_hour', 300);
    expect(governor.forecast()[0]?.spent).toBe(0);
  });

  it('tracks the five-hour and seven-day windows apart', () => {
    observe('five_hour', 60);
    observe('seven_day', 6000);
    governor.observeSpend(4_000);

    const byWindow = Object.fromEntries(governor.forecast().map((f) => [f.window, f.spent]));
    expect(byWindow['five_hour']).toBe(4_000);
    expect(byWindow['seven_day']).toBe(4_000);
  });
});
