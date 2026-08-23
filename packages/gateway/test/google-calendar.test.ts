import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { Store } from '../src/store/store.js';
import { SecretStore } from '../src/secrets/secret-store.js';
import { InMemoryProtector } from '../src/secrets/protector.js';
import { GoogleCalendar, parseCredentials, CalendarAuthError, CALENDAR_SCOPES } from '../src/mcp/google-calendar.js';

let secrets: SecretStore;
let fetchMock: ReturnType<typeof vi.fn>;

const creds = (scopes: string[] = [CALENDAR_SCOPES.read, CALENDAR_SCOPES.write]) => JSON.stringify({
  clientId: 'cid', clientSecret: 'csecret', refreshToken: 'rtok', scopes,
});

beforeEach(() => {
  secrets = new SecretStore(Store.open(':memory:'), new InMemoryProtector());
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => { vi.unstubAllGlobals(); });

const okToken = () => ({ ok: true, json: async () => ({ access_token: 'atok', expires_in: 3600 }) });

describe('parseCredentials', () => {
  it('accepts a complete credential', () => {
    expect(parseCredentials(creds()).refreshToken).toBe('rtok');
  });

  it('refuses one missing the refresh token', () => {
    expect(() => parseCredentials(JSON.stringify({ clientId: 'a', clientSecret: 'b' })))
      .toThrow(CalendarAuthError);
  });

  it('defaults to read-only scope when none is recorded', () => {
    const c = parseCredentials(JSON.stringify({ clientId: 'a', clientSecret: 'b', refreshToken: 'c' }));
    expect(c.scopes).toEqual([CALENDAR_SCOPES.read]);
  });
});

describe('GoogleCalendar', () => {
  it('refuses to act with no credential stored', async () => {
    await expect(new GoogleCalendar(secrets).list(new Date(), new Date()))
      .rejects.toThrow(CalendarAuthError);
  });

  it('exchanges the refresh token and caches the access token', async () => {
    secrets.set('calendar.oauth', creds());
    fetchMock.mockResolvedValueOnce(okToken())
      .mockResolvedValue({ ok: true, json: async () => ({ items: [] }) });

    const cal = new GoogleCalendar(secrets);
    await cal.list(new Date(), new Date());
    await cal.list(new Date(), new Date());

    // Token endpoint hit once, not once per request.
    const tokenCalls = fetchMock.mock.calls.filter((c) => String(c[0]).includes('oauth2'));
    expect(tokenCalls).toHaveLength(1);
  });

  it('never puts the refresh token in a URL', async () => {
    secrets.set('calendar.oauth', creds());
    fetchMock.mockResolvedValueOnce(okToken())
      .mockResolvedValue({ ok: true, json: async () => ({ items: [] }) });
    await new GoogleCalendar(secrets).list(new Date(), new Date());
    for (const call of fetchMock.mock.calls) expect(String(call[0])).not.toContain('rtok');
  });

  it('does not leak the token endpoint body into the error', async () => {
    secrets.set('calendar.oauth', creds());
    fetchMock.mockResolvedValueOnce({ ok: false, status: 400, text: async () => 'refresh_token=rtok invalid' });
    await expect(new GoogleCalendar(secrets).list(new Date(), new Date()))
      .rejects.toThrow(/returned 400/);
    await expect(new GoogleCalendar(secrets).list(new Date(), new Date()))
      .rejects.not.toThrow(/rtok/);
  });

  it('maps events, tolerating all-day entries with no dateTime', async () => {
    secrets.set('calendar.oauth', creds());
    fetchMock.mockResolvedValueOnce(okToken()).mockResolvedValue({
      ok: true,
      json: async () => ({ items: [{ id: 'e1', summary: 'Standup', start: { date: '2026-08-24' }, end: { date: '2026-08-25' } }] }),
    });
    const events = await new GoogleCalendar(secrets).list(new Date(), new Date());
    expect(events[0]).toMatchObject({ id: 'e1', title: 'Standup', startsAt: '2026-08-24' });
  });

  it('names an untitled event rather than returning an empty string', async () => {
    secrets.set('calendar.oauth', creds());
    fetchMock.mockResolvedValueOnce(okToken())
      .mockResolvedValue({ ok: true, json: async () => ({ items: [{ id: 'e1' }] }) });
    expect((await new GoogleCalendar(secrets).list(new Date(), new Date()))[0]!.title).toBe('(untitled)');
  });

  it('refuses to create when only read scope was granted (Concerns §4)', async () => {
    // A token that can only read must not be talked into creating anything.
    secrets.set('calendar.oauth', creds([CALENDAR_SCOPES.read]));
    await expect(new GoogleCalendar(secrets).create({ title: 'x', startsAt: 'a', endsAt: 'b' }))
      .rejects.toThrow(/read access only/i);
  });

  it('refuses to delete when only read scope was granted', async () => {
    secrets.set('calendar.oauth', creds([CALENDAR_SCOPES.read]));
    await expect(new GoogleCalendar(secrets).delete('e1')).rejects.toThrow(/read access only/i);
  });

  it('treats an already-deleted event as success, since Revert wanted it gone', async () => {
    secrets.set('calendar.oauth', creds());
    fetchMock.mockResolvedValueOnce(okToken()).mockResolvedValue({ ok: false, status: 410 });
    await expect(new GoogleCalendar(secrets).delete('e1')).resolves.toBeUndefined();
  });
});
