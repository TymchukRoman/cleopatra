import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/store/store.js';
import {
  BriefingBook, BadBriefing, MAX_BRIEFINGS, narrow, composeBriefing, type Source,
} from '../src/jobs/briefings.js';
import type { DigestInput } from '../src/jobs/digest.js';

/**
 * More than one briefing (ledger #146).
 *
 * There was the morning digest: one message, at one time, about everything. A
 * weekly review or a briefing about one subject had to be that same message or
 * nothing, so it either carried everything and was skimmed, or was tuned for
 * one thing and lost the rest.
 *
 * The composer is reused rather than rewritten, which is what these tests are
 * mostly about: narrowing must remove sources without touching the ranking,
 * the six-item cap, or the rule that silence is a valid outcome.
 */

let dir: string;
let store: Store;
let book: BriefingBook;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'cleo-brief-'));
  store = Store.open(join(dir, 'cleopatra.sqlite'));
  book = new BriefingBook(store);
});
afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

const make = (name: string, sources: string[] = ['watches']) =>
  book.create({ name, expression: '0 18 * * *', sources });

describe('keeping briefings', () => {
  it('creates one and reads it back', () => {
    const b = make('Evening', ['watches', 'todos']);
    expect(b.sources).toEqual(['watches', 'todos']);
    expect(book.list()).toHaveLength(1);
  });

  it('survives a restart', () => {
    make('Evening');
    store.close();
    store = Store.open(join(dir, 'cleopatra.sqlite'));
    expect(new BriefingBook(store).list()).toHaveLength(1);
  });

  it('refuses one about nothing, which would be silent for ever', () => {
    // Indistinguishable from a broken briefing, which is worse than no
    // briefing at all.
    expect(() => book.create({ name: 'Empty', expression: '0 9 * * *', sources: [] }))
      .toThrow(BadBriefing);
  });

  it('drops a source it does not recognise rather than storing nonsense', () => {
    const b = book.create({
      name: 'Mixed', expression: '0 9 * * *', sources: ['watches', 'astrology'],
    });
    expect(b.sources).toEqual(['watches']);
  });

  it('refuses more than anyone reads', () => {
    for (let n = 0; n < MAX_BRIEFINGS; n += 1) make(`B${n}`);
    expect(() => make('one too many')).toThrow(BadBriefing);
  });

  it('can be turned off without being deleted', () => {
    const b = make('Evening');
    expect(book.setEnabled(b.id, false)).toBe(true);
    expect(book.get(b.id)?.enabled).toBe(false);
    expect(book.list()).toHaveLength(1);
  });

  it('records when it last went out', () => {
    const b = make('Evening');
    book.recordSent(b.id);
    expect(book.get(b.id)?.lastSentAt).not.toBeNull();
  });
});

describe('narrowing what a briefing is about', () => {
  const full: DigestInput = {
    date: new Date('2026-08-26T07:00:00Z'),
    timezone: 'UTC',
    calendar: { status: 'ready', events: [{ at: '09:00', what: 'Standup' }] },
    followUpsDue: [{ what: 'Chase Ana', due: 'today' }],
    watchChanges: [{ what: 'The pricing page', detail: 'changed' }],
    todosOverdue: 2,
    highlightsWaiting: 3,
    unreachable: { links: 1, endpoints: 0 },
    weekCostUsd: 4.5,
    activity: { tasksRun: 3, failures: 1, tokensUsed: 100, approvalsPending: 1 },
  };

  const textOf = (sources: Source[]) =>
    composeBriefing(full, {
      id: 'x', name: 'n', expression: '0 9 * * *', sources,
      channel: null, enabled: true, createdAt: '', lastSentAt: null,
    }).items.map((i) => i.text).join(' ');

  it('keeps only what was asked for', () => {
    const only = textOf(['watches']);
    expect(only).toContain('pricing page');
    expect(only).not.toContain('Chase Ana');
    expect(only).not.toContain('Standup');
  });

  it('never narrows away something waiting on the owner', () => {
    /**
     * An approval is not a topic, it is a block. A briefing that hid one
     * because it was "about watches" would be worse than one that never ran.
     */
    expect(textOf(['watches'])).toMatch(/approval/i);
  });

  it('drops the overdue count when todos were not asked for', () => {
    expect(textOf(['watches'])).not.toMatch(/past due/);
    expect(textOf(['todos'])).toMatch(/past due/);
  });

  it('drops the cost line unless it was asked for', () => {
    expect(textOf(['watches'])).not.toMatch(/\$/);
    expect(textOf(['cost'])).toMatch(/\$/);
  });

  it('keeps the composer own rules — still capped, still ranked', () => {
    const everything = textOf(['calendar', 'followups', 'watches', 'todos',
      'highlights', 'unreachable', 'cost', 'failures']);
    const items = composeBriefing(full, {
      id: 'x', name: 'n', expression: '0 9 * * *',
      sources: ['calendar', 'followups', 'watches', 'todos', 'highlights', 'unreachable', 'cost', 'failures'],
      channel: null, enabled: true, createdAt: '', lastSentAt: null,
    }).items;
    expect(items.length).toBeLessThanOrEqual(6);
    // Decisions first, as in the morning.
    expect(items[0]!.text).toMatch(/approval/i);
    expect(everything).toContain('pricing page');
  });

  it('is silent when its own sources had nothing', () => {
    const quiet: DigestInput = {
      ...full,
      calendar: { status: 'unconfigured' },
      followUpsDue: [], watchChanges: [], todosOverdue: 0, highlightsWaiting: 0,
      unreachable: { links: 0, endpoints: 0 }, weekCostUsd: 0,
      activity: { tasksRun: 0, failures: 0, tokensUsed: 0, approvalsPending: 0 },
    };
    const out = composeBriefing(quiet, {
      id: 'x', name: 'n', expression: '0 9 * * *', sources: ['watches'],
      channel: null, enabled: true, createdAt: '', lastSentAt: null,
    });
    expect(out.quiet).toBe(true);
  });

  it('leaves the original input untouched, so two briefings do not interfere', () => {
    narrow(full, ['watches']);
    expect(full.followUpsDue).toHaveLength(1);
    expect(full.calendar.status).toBe('ready');
  });
});
