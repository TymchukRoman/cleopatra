import type { CalendarBackend, CalendarEvent, CreateEventInput } from './calendar.js';
import type { SecretStore } from '../secrets/secret-store.js';

/**
 * Google Calendar over the REST API (D-22).
 *
 * Deliberately hand-rolled against `fetch` rather than pulling in `googleapis`:
 * that package is enormous, drags in a large dependency tree, and Concerns §8 asks
 * every dependency to be pinned and audited. Four endpoints do not justify it.
 *
 * Two scopes, split on purpose (Concerns §4, least scope): reading the digest uses
 * `calendar.readonly`, and only the write path holds `calendar.events`. A token
 * that can only read cannot be talked into creating anything.
 */

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const API = 'https://www.googleapis.com/calendar/v3';

export const CALENDAR_SCOPES = {
  read: 'https://www.googleapis.com/auth/calendar.readonly',
  write: 'https://www.googleapis.com/auth/calendar.events',
} as const;

/** What the onboarding flow stores under `calendar.oauth`. */
export interface CalendarCredentials {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  /** Which scopes were actually granted. */
  scopes: string[];
}

interface GoogleEvent {
  id?: string;
  summary?: string;
  start?: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
  /** Where it is. Bounded on the way out, like the summary (D-83). */
  location?: string;
}

export class CalendarAuthError extends Error {
  constructor(detail: string) {
    super(`Calendar authorisation failed: ${detail}`);
    this.name = 'CalendarAuthError';
  }
}

export function parseCredentials(raw: string): CalendarCredentials {
  const parsed = JSON.parse(raw) as Partial<CalendarCredentials>;
  if (!parsed.clientId || !parsed.clientSecret || !parsed.refreshToken) {
    throw new CalendarAuthError('stored credential is missing clientId, clientSecret or refreshToken');
  }
  return {
    clientId: parsed.clientId,
    clientSecret: parsed.clientSecret,
    refreshToken: parsed.refreshToken,
    scopes: parsed.scopes ?? [CALENDAR_SCOPES.read],
  };
}

export class GoogleCalendar implements CalendarBackend {
  private accessToken: string | null = null;
  private expiresAt = 0;

  constructor(
    private readonly secrets: SecretStore,
    private readonly now: () => number = Date.now,
    private readonly calendarId = 'primary',
  ) {}

  private credentials(): CalendarCredentials {
    const raw = this.secrets.get('calendar.oauth');
    if (!raw) throw new CalendarAuthError('no credential stored');
    return parseCredentials(raw);
  }

  /**
   * Exchanges the refresh token for an access token, cached until just before it
   * expires. The refresh token itself never leaves the secret store and is never
   * logged — it is the long-lived half.
   */
  private async token(): Promise<string> {
    if (this.accessToken && this.now() < this.expiresAt) return this.accessToken;

    const creds = this.credentials();
    const res = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: creds.clientId,
        client_secret: creds.clientSecret,
        refresh_token: creds.refreshToken,
        grant_type: 'refresh_token',
      }),
      signal: AbortSignal.timeout(15_000),
    });

    if (!res.ok) {
      // Google echoes the request back in some errors; never surface the body.
      throw new CalendarAuthError(`token endpoint returned ${res.status}`);
    }

    const body = await res.json() as { access_token?: string; expires_in?: number };
    if (!body.access_token) throw new CalendarAuthError('token endpoint returned no access token');

    this.accessToken = body.access_token;
    // 60s of slack, so a request never starts against a token about to expire.
    this.expiresAt = this.now() + ((body.expires_in ?? 3600) - 60) * 1000;
    return this.accessToken;
  }

  private assertScope(scope: string): void {
    if (!this.credentials().scopes.includes(scope)) {
      throw new CalendarAuthError(
        `this calendar connection was granted read access only. Reconnect and allow ` +
        `event changes if you want Cleopatra to create them.`,
      );
    }
  }

  private async api<T>(path: string, init: RequestInit = {}): Promise<T> {
    const res = await fetch(`${API}${path}`, {
      ...init,
      headers: {
        ...(init.headers ?? {}),
        authorization: `Bearer ${await this.token()}`,
        'content-type': 'application/json',
      },
      signal: AbortSignal.timeout(20_000),
    });

    if (!res.ok) throw new Error(`Calendar API returned ${res.status}`);
    return res.json() as Promise<T>;
  }

  async list(from: Date, to: Date): Promise<CalendarEvent[]> {
    const params = new URLSearchParams({
      timeMin: from.toISOString(),
      timeMax: to.toISOString(),
      singleEvents: 'true',
      orderBy: 'startTime',
      maxResults: '50',
    });

    const body = await this.api<{ items?: GoogleEvent[] }>(
      `/calendars/${encodeURIComponent(this.calendarId)}/events?${params}`,
    );

    // Bounds are applied by Calendar.sanitiseEvent on the way out. Invite text is
    // attacker-controllable by anyone who can send the owner an invite, and
    // arriving over an authenticated API does not make it trustworthy.
    return (body.items ?? []).map((e) => ({
      id: e.id ?? '',
      title: e.summary ?? '(untitled)',
      startsAt: e.start?.dateTime ?? e.start?.date ?? '',
      endsAt: e.end?.dateTime ?? e.end?.date ?? '',
      ...(e.location ? { location: e.location } : {}),
    }));
  }

  async create(input: CreateEventInput): Promise<CalendarEvent> {
    this.assertScope(CALENDAR_SCOPES.write);

    const created = await this.api<GoogleEvent>(
      `/calendars/${encodeURIComponent(this.calendarId)}/events`,
      {
        method: 'POST',
        body: JSON.stringify({
          summary: input.title,
          start: { dateTime: input.startsAt },
          end: { dateTime: input.endsAt },
        }),
      },
    );

    return {
      id: created.id ?? '',
      title: created.summary ?? input.title,
      startsAt: created.start?.dateTime ?? input.startsAt,
      endsAt: created.end?.dateTime ?? input.endsAt,
    };
  }

  async delete(eventId: string): Promise<void> {
    this.assertScope(CALENDAR_SCOPES.write);
    const res = await fetch(
      `${API}/calendars/${encodeURIComponent(this.calendarId)}/events/${encodeURIComponent(eventId)}`,
      {
        method: 'DELETE',
        headers: { authorization: `Bearer ${await this.token()}` },
        signal: AbortSignal.timeout(20_000),
      },
    );
    // 410 means it is already gone, which is the outcome a Revert wanted anyway.
    if (!res.ok && res.status !== 404 && res.status !== 410) {
      throw new Error(`Calendar API returned ${res.status}`);
    }
  }
}
