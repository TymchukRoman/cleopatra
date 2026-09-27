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
  /**
   * Where it is, when the invite says (D-83).
   *
   * Bounded and sanitised exactly like the title, and for exactly the same
   * reason: it is written by whoever sent the invite. Nothing reads it as
   * *text* — the planner only asks whether it is non-empty, because "there is
   * somewhere to be" is the whole signal and the address itself is only ever
   * shown back to the owner.
   */
  location?: string;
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
/** Shorter than a title: an address is an address, not a paragraph. */
const MAX_LOCATION = 200;

/** Applied to anything arriving from the calendar API, before it reaches a prompt. */
export function sanitiseEvent(raw: {
  id: string; title: string; startsAt: string; endsAt: string; location?: string;
}): CalendarEvent {
  const where = raw.location?.trim().slice(0, MAX_LOCATION) ?? '';
  return {
    id: raw.id.slice(0, 200),
    title: raw.title.slice(0, MAX_TITLE),
    startsAt: raw.startsAt.slice(0, 40),
    endsAt: raw.endsAt.slice(0, 40),
    // Dropped rather than kept empty: an absent location and a blank one mean
    // the same thing, and one of them is a field every consumer has to test
    // twice.
    ...(where ? { location: where } : {}),
  };
}

export class Calendar {
  constructor(
    private readonly secrets: SecretStore,
    private readonly backend: CalendarBackend | null = null,
  ) {}

  capability(): CapabilityState {
    if (!this.secrets.has('calendar.oauth')) {
      return { status: 'unconfigured', needs: ['calendar.oauth'] };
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
