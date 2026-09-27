import { describe, it, expect } from 'vitest';
import {
  awayBrief, gatherAway,
  type AwayInput, type AwaySources, type GatheredActivity,
} from '../src/jobs/away.js';

/**
 * "What happened while I was away" (D-72).
 *
 * D-52 taught her to catch up on work missed over a restart, and D-50 gave
 * every run a journal — so by this point she *did* things unattended and kept
 * a full record of them, and the owner coming back to the screen was shown the
 * same Home as someone who had never left. The blueprint's §10 Home Brief
 * lesson is exactly this gap: the record existed and the arrival did not.
 *
 * The composition rules are the digest's, for the same reason: a brief that
 * appears every time you open a tab is one you stop reading, and a brief that
 * lists everything is one you never finish.
 */

const HOUR = 60 * 60_000;
const NOW = new Date('2026-08-26T18:00:00Z');

function input(over: Partial<AwayInput> = {}): AwayInput {
  return {
    since: new Date(NOW.getTime() - 5 * HOUR),
    now: NOW,
    ran: [],
    changed: [],
    fired: [],
    approvalsPending: 0,
    ...over,
  };
}

describe('the brief you get on coming back', () => {
  it('says nothing when nothing happened', () => {
    /**
     * Silence is a feature (Blueprint §3). A panel that says "nothing to
     * report" every time the tab is opened is one that trains the owner to
     * skip the place where the real thing will eventually appear.
     */
    expect(awayBrief(input()).show).toBe(false);
  });

  it('says nothing about a short gap, however much happened in it', () => {
    // Making tea is not being away.
    const brief = awayBrief(input({
      since: new Date(NOW.getTime() - 10 * 60_000),
      changed: [{ what: 'The pricing page', at: new Date(NOW.getTime() - 5 * 60_000) }],
    }));
    expect(brief.show).toBe(false);
  });

  it('says nothing when there is no record of the owner ever being here', () => {
    expect(awayBrief(input({ since: null })).show).toBe(false);
  });

  it('leads with a decision waiting, ahead of anything informational', () => {
    const brief = awayBrief(input({
      approvalsPending: 2,
      changed: [{ what: 'The pricing page', at: new Date(NOW.getTime() - HOUR) }],
    }));
    expect(brief.show).toBe(true);
    expect(brief.lines[0]).toMatch(/2 approvals/);
  });

  it('counts only what happened after the owner left', () => {
    const brief = awayBrief(input({
      changed: [
        { what: 'Before they left', at: new Date(NOW.getTime() - 9 * HOUR) },
        { what: 'The pricing page', at: new Date(NOW.getTime() - HOUR) },
      ],
    }));
    expect(brief.lines.join(' ')).toContain('The pricing page');
    expect(brief.lines.join(' ')).not.toContain('Before they left');
  });

  it('names a failure rather than folding it into a count of runs', () => {
    const brief = awayBrief(input({
      ran: [
        { what: 'Morning digest', at: new Date(NOW.getTime() - HOUR), failed: false },
        { what: 'Weekly sweep', at: new Date(NOW.getTime() - HOUR), failed: true },
      ],
    }));
    const text = brief.lines.join(' ');
    expect(text).toContain('Weekly sweep');
    // The successful run is a count; the failure is a name.
    expect(text).toMatch(/1 job ran/);
  });

  it('says how long the gap was, in words', () => {
    expect(awayBrief(input({
      approvalsPending: 1,
    })).headline).toMatch(/5 hours/);

    expect(awayBrief(input({
      since: new Date(NOW.getTime() - 50 * HOUR),
      approvalsPending: 1,
    })).headline).toMatch(/2 days/);
  });

  it('stays short even when a great deal happened', () => {
    const many = Array.from({ length: 30 }, (_, n) => ({
      what: `Page ${n}`, at: new Date(NOW.getTime() - HOUR),
    }));
    const brief = awayBrief(input({ changed: many, approvalsPending: 3, fired: many }));
    expect(brief.lines.length).toBeLessThanOrEqual(5);
  });

  it('reports a fired reminder, which is the one thing that was addressed to them', () => {
    const brief = awayBrief(input({
      fired: [{ what: 'call the bank', at: new Date(NOW.getTime() - 2 * HOUR) }],
    }));
    expect(brief.show).toBe(true);
    expect(brief.lines.join(' ')).toContain('call the bank');
  });
});

/**
 * The gathering, which was inline in the route and therefore untested.
 *
 * `awayBrief` composes; something has to decide what to hand it, and that
 * decision has real judgement in it — a chat is work the owner was present for,
 * a running job has not happened yet, a watch fires through `changed` and must
 * not also arrive as `fired`. All three lived in a route body where the only
 * way to reach them was over HTTP.
 */
describe('deciding what to hand the brief', () => {
  const activity = (over: Partial<GatheredActivity> = {}): GatheredActivity => ({
    kind: 'job', label: 'A sweep', state: 'done',
    updatedAt: new Date(NOW.getTime() - 2 * HOUR).toISOString(),
    ...over,
  });

  function sources(over: Partial<AwaySources> = {}): AwaySources {
    return {
      seenAt: new Date(NOW.getTime() - 5 * HOUR).toISOString(),
      activities: [],
      watchChanges: [],
      trackers: [],
      approvalsPending: 0,
      ...over,
    };
  }

  it('leaves out chats, which the owner was there for', () => {
    const got = gatherAway(sources({
      activities: [activity({ kind: 'chat', label: 'About the pricing' }), activity()],
    }), NOW);
    expect(got.ran.map((r) => r.what)).toEqual(['A sweep']);
  });

  it('leaves out work that has not finished', () => {
    const got = gatherAway(sources({ activities: [activity({ state: 'running' })] }), NOW);
    expect(got.ran).toEqual([]);
  });

  it('marks a failure as one', () => {
    const got = gatherAway(sources({ activities: [activity({ state: 'failed' })] }), NOW);
    expect(got.ran[0]?.failed).toBe(true);
  });

  it('does not report a watch twice', () => {
    /**
     * A watch reaches the brief through `changed`. Letting it through `fired`
     * as well would say the same thing in two lines of a five-line brief.
     */
    const at = new Date(NOW.getTime() - HOUR).toISOString();
    const got = gatherAway(sources({
      watchChanges: [{ what: 'The pricing page', at }],
      trackers: [
        { kind: 'watch', what: 'The pricing page', firedAt: at },
        { kind: 'reminder', what: 'call the bank', firedAt: at },
      ],
    }), NOW);
    expect(got.changed.map((c) => c.what)).toEqual(['The pricing page']);
    expect(got.fired.map((f) => f.what)).toEqual(['call the bank']);
  });

  it('leaves out a tracker that never fired', () => {
    const got = gatherAway(sources({
      trackers: [{ kind: 'reminder', what: 'cancelled instead', firedAt: null }],
    }), NOW);
    expect(got.fired).toEqual([]);
  });

  it('reports no absence at all when there is no moment on record', () => {
    // A fresh install is not an absence, and nothing should be read for one.
    const got = gatherAway(sources({ seenAt: null, activities: [activity()] }), NOW);
    expect(got.since).toBeNull();
    expect(awayBrief(got).show).toBe(false);
  });
});
