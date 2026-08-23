import type { CapabilityState } from '@cleo/shared';
import { registerTier2, type ReversibleAction } from '../tiers/revert.js';
import type { SecretStore } from '../secrets/secret-store.js';

/**
 * Calendar (D-22).
 *
 * The only cloud personal-data integration that survived the email cut, which
 * makes it the only one whose outage matters. Reads are tier 1; creating and
 * moving events is tier 2 with a Revert, because a calendar write is exactly the
 * kind of unattended action nobody is watching a toast for.
 *
 * Event text is untrusted content. An invite title is attacker-controllable by
 * anyone who can send the owner an invite, so it goes through the same extract
 * discipline as a fetched page rather than being treated as trustworthy because
 * it arrived over an authenticated API.
 */

export interface CalendarEvent {
  id: string;
  /** Bounded — an invite title is attacker-controllable text. */
  title: string;
  startsAt: string;
  endsAt: string;
}

export interface CreateEventInput {
  title: string;
  startsAt: string;
  endsAt: string;
}

export interface CalendarBackend {
  list(from: Date, to: Date): Promise<CalendarEvent[]>;
  create(input: CreateEventInput): Promise<CalendarEvent>;
  delete(eventId: string): Promise<void>;
}

const MAX_TITLE = 300;

/** Applied to anything arriving from the calendar API, before it reaches a prompt. */
export function sanitiseEvent(raw: { id: string; title: string; startsAt: string; endsAt: string }): CalendarEvent {
  return {
    id: raw.id.slice(0, 200),
    title: raw.title.slice(0, MAX_TITLE),
    startsAt: raw.startsAt.slice(0, 40),
    endsAt: raw.endsAt.slice(0, 40),
  };
}

export class Calendar {
  constructor(
    private readonly secrets: SecretStore,
    private readonly backend: CalendarBackend | null = null,
  ) {}

  capability(): CapabilityState {
    if (!this.secrets.has('calendar.oauth')) {
      return { status: 'unconfigured', needs: ['calendar.oauth'], setupHref: '/connections/calendar' };
    }
    if (!this.backend) {
      return { status: 'degraded', reason: 'Connected, but the calendar client is not running yet.' };
    }
    return { status: 'ready' };
  }

  async list(from: Date, to: Date): Promise<CalendarEvent[]> {
    if (!this.backend) return [];
    return (await this.backend.list(from, to)).map(sanitiseEvent);
  }

  /**
   * Tier 2: creates the event, then hands back a Revert that deletes it.
   * `registerTier2` refuses to build this without the inverse.
   */
  async create(input: CreateEventInput): Promise<{ event: CalendarEvent; undo: ReversibleAction<{ eventId: string }> }> {
    if (!this.backend) throw new Error('Calendar is not connected.');

    const event = sanitiseEvent(await this.backend.create(input));
    const backend = this.backend;

    const undo = registerTier2<{ eventId: string }>('calendar.create', {
      describes: `Created "${event.title}" on ${event.startsAt}`,
      receipt: { eventId: event.id },
      revert: async ({ eventId }) => { await backend.delete(eventId); },
    });

    return { event, undo };
  }
}
