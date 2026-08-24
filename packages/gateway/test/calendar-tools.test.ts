import { describe, it, expect, beforeEach } from 'vitest';
import { Store } from '../src/store/store.js';
import { SecretStore } from '../src/secrets/secret-store.js';
import { InMemoryProtector } from '../src/secrets/protector.js';
import { ToolRegistry, PROFILES } from '../src/mcp/tools.js';
import { Calendar, type CalendarBackend } from '../src/mcp/calendar.js';
import { RevertBook } from '../src/tiers/revert.js';
import { registerCalendarTools } from '../src/mcp/calendar-tools.js';

/**
 * The calendar, reachable at last (D-22).
 *
 * `Calendar` and `GoogleCalendar` were finished, tested, and imported by exactly
 * one file — `cli/verify.ts`. No MCP tool wrapped them, so no profile could read
 * or write a calendar and the OAuth project the docs ask the owner to create
 * would have unblocked precisely nothing.
 *
 * That is the failure mode the gateway's own header warns about: a subsystem
 * nothing constructs does not exist. Tests answered "does Calendar behave"; none
 * answered "can she use it".
 */

let store: Store;
let secrets: SecretStore;
let registry: ToolRegistry;
let reverts: RevertBook;

const ctx = () => ({ taskId: 't1', profile: 'host-work' as const });

const backend = (): CalendarBackend & { created: unknown[]; deleted: string[] } => {
  const created: unknown[] = [];
  const deleted: string[] = [];
  return {
    created,
    deleted,
    list: async () => [
      { id: 'e1', title: 'Standup', startsAt: '2026-08-25T09:00:00Z', endsAt: '2026-08-25T09:15:00Z' },
    ],
    create: async (i) => { created.push(i); return { id: 'new-1', ...i }; },
    delete: async (id) => { deleted.push(id); },
  };
};

function wire(calendar: Calendar): void {
  registerCalendarTools({ registry, calendar, reverts });
}

beforeEach(() => {
  store = Store.open(':memory:');
  secrets = new SecretStore(store, new InMemoryProtector());
  registry = new ToolRegistry();
  reverts = new RevertBook();
});

describe('who gets them', () => {
  it('offers them to host-work and to nothing that reads the open web', () => {
    /**
     * A calendar holds the owner's whereabouts, and an invite title is text a
     * stranger chose. Handing both to the profile whose job is reading hostile
     * pages is the shape D-02 forbids.
     */
    for (const [name, profile] of Object.entries(PROFILES)) {
      const has = profile.tools.some((t) => t.startsWith('calendar_'));
      if (!has) continue;
      expect(profile.readsUntrusted, `${name} both reads the web and reads the calendar`).toBe(false);
    }
    expect(PROFILES['host-work'].tools).toContain('calendar_read');
    expect(PROFILES['host-work'].tools).toContain('calendar_add');
  });

  it('is registered at all, which is the whole bug', () => {
    wire(new Calendar(secrets, backend()));
    expect(registry.has('calendar_read')).toBe(true);
    expect(registry.has('calendar_add')).toBe(true);
  });
});

describe('with no calendar connected', () => {
  /**
   * D-36: absence is a CapabilityState, not an exception. A tool that threw
   * here would take a whole run down because the owner has not done an OAuth
   * dance they may never want to do.
   */
  it('says so instead of throwing', async () => {
    wire(new Calendar(secrets));
    const result = await registry.invoke('calendar_read', { days: 7 }, ctx()) as {
      available: boolean; reason: string;
    };
    expect(result.available).toBe(false);
    expect(result.reason).toMatch(/not connected|set up/i);
  });

  it('refuses to add rather than pretending it did', async () => {
    wire(new Calendar(secrets));
    const result = await registry.invoke('calendar_add', {
      title: 'Dentist', startsAt: '2026-09-01T10:00:00Z', endsAt: '2026-09-01T10:30:00Z',
    }, ctx()) as { created: boolean };
    expect(result.created).toBe(false);
  });
});

describe('reading', () => {
  beforeEach(() => { secrets.set('calendar.oauth', 'token'); });

  it('returns events for the days asked for', async () => {
    wire(new Calendar(secrets, backend()));
    const result = await registry.invoke('calendar_read', { days: 3 }, ctx()) as {
      available: boolean; events: { title: string }[];
    };
    expect(result.available).toBe(true);
    expect(result.events[0]?.title).toBe('Standup');
  });

  it('labels the titles as text somebody else wrote', async () => {
    /**
     * Anyone who can send the owner an invite chooses this string. Arriving
     * over an authenticated Google API does not make it trustworthy, and the
     * model reading it needs to be told so — same rule as a fetched page.
     */
    wire(new Calendar(secrets, backend()));
    const result = await registry.invoke('calendar_read', { days: 3 }, ctx()) as { note: string };
    expect(result.note).toMatch(/wrote|stranger|untrusted|instructions/i);
  });
});

describe('adding', () => {
  beforeEach(() => { secrets.set('calendar.oauth', 'token'); });

  it('creates the event and hands back a way to undo it', async () => {
    const b = backend();
    wire(new Calendar(secrets, b));

    const result = await registry.invoke('calendar_add', {
      title: 'Dentist', startsAt: '2026-09-01T10:00:00Z', endsAt: '2026-09-01T10:30:00Z',
    }, ctx()) as { created: boolean; revertId: string };

    expect(result.created).toBe(true);
    expect(b.created).toHaveLength(1);
    // Tier 2 without an inverse is tier 3 wearing a badge (D-14).
    expect(result.revertId).toBeTruthy();
  });

  it('undoing it deletes the event', async () => {
    const b = backend();
    wire(new Calendar(secrets, b));

    const result = await registry.invoke('calendar_add', {
      title: 'Dentist', startsAt: '2026-09-01T10:00:00Z', endsAt: '2026-09-01T10:30:00Z',
    }, ctx()) as { revertId: string };

    await reverts.revert(result.revertId);
    expect(b.deleted).toEqual(['new-1']);
  });

  it('is tier 2, so it runs and reports rather than blocking', () => {
    wire(new Calendar(secrets, backend()));
    expect(registry.tierOf('calendar_add')).toBe(2);
  });

  it('refuses a date it cannot read instead of inventing one', async () => {
    wire(new Calendar(secrets, backend()));
    const result = await registry.invoke('calendar_add', {
      title: 'Dentist', startsAt: 'next tuesday', endsAt: '2026-09-01T10:30:00Z',
    }, ctx()) as { created: boolean; reason: string };
    expect(result.created).toBe(false);
    expect(result.reason).toMatch(/ISO|date/i);
  });

  it('refuses an event that ends before it starts', async () => {
    wire(new Calendar(secrets, backend()));
    const result = await registry.invoke('calendar_add', {
      title: 'Dentist', startsAt: '2026-09-01T11:00:00Z', endsAt: '2026-09-01T10:00:00Z',
    }, ctx()) as { created: boolean; reason: string };
    expect(result.created).toBe(false);
    expect(result.reason).toMatch(/before|after|ends/i);
  });
});
