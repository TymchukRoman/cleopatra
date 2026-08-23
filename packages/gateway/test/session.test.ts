import { describe, it, expect, beforeEach } from 'vitest';
import { SessionStore } from '../src/http/session.js';
import { Store } from '../src/store/store.js';

let sessions: SessionStore;
beforeEach(() => { sessions = new SessionStore({ ttlMs: 1000 }); });

describe('SessionStore', () => {
  it('issues an opaque token', () => {
    const token = sessions.create();
    expect(token).toMatch(/^[A-Za-z0-9_-]{32,}$/);
    expect(sessions.verify(token)).toBe(true);
  });

  it('rejects an unknown token', () => {
    expect(sessions.verify('made-up')).toBe(false);
  });

  it('rejects an expired token', () => {
    const s = new SessionStore({ ttlMs: -1 });
    expect(s.verify(s.create())).toBe(false);
  });

  it('revokes on logout', () => {
    const token = sessions.create();
    sessions.revoke(token);
    expect(sessions.verify(token)).toBe(false);
  });

  it('revokes everything at once — the account-recovery path', () => {
    const a = sessions.create();
    const b = sessions.create();
    sessions.revokeAll();
    expect(sessions.verify(a)).toBe(false);
    expect(sessions.verify(b)).toBe(false);
  });

  it('issues distinct tokens', () => {
    expect(sessions.create()).not.toBe(sessions.create());
  });
});

describe('sessions survive a restart (D-01)', () => {
  /**
   * Cleopatra runs as a service on a personal Windows machine, so a restart is a
   * weekly event and an upgrade is another. Every one of them used to sign the
   * owner out — and it surfaced on the chat page as "I could not open the
   * connection", which reads like a broken app rather than an expired session.
   *
   * The original in-memory design had one real argument behind it: a stolen
   * database file should carry no live session. That property is kept by storing
   * a HASH of the token rather than the token, so these tests assert both halves.
   */
  it('still recognises a token issued before the restart', () => {
    const store = Store.open(':memory:');
    const before = new SessionStore({ ttlMs: 60_000 }, store);
    const token = before.create();

    // A whole new process would build a new SessionStore over the same database.
    const after = new SessionStore({ ttlMs: 60_000 }, store);
    expect(after.verify(token)).toBe(true);
  });

  it('never writes the token itself to the database', () => {
    const store = Store.open(':memory:');
    const token = new SessionStore({ ttlMs: 60_000 }, store).create();

    const rows = store.listSessionTokens();
    expect(rows).toHaveLength(1);
    // A stolen database yields hashes, not keys to the dashboard.
    expect(rows[0]).not.toBe(token);
    expect(rows[0]).not.toContain(token);
  });

  it('forgets a revoked token across a restart', () => {
    const store = Store.open(':memory:');
    const before = new SessionStore({ ttlMs: 60_000 }, store);
    const token = before.create();
    before.revoke(token);

    expect(new SessionStore({ ttlMs: 60_000 }, store).verify(token)).toBe(false);
  });

  it('does not honour a token that expired while the service was down', () => {
    const store = Store.open(':memory:');
    const token = new SessionStore({ ttlMs: -1 }, store).create();
    expect(new SessionStore({ ttlMs: 60_000 }, store).verify(token)).toBe(false);
  });

  it('drops every session when the password changes', () => {
    const store = Store.open(':memory:');
    const before = new SessionStore({ ttlMs: 60_000 }, store);
    const token = before.create();
    before.revokeAll();

    expect(new SessionStore({ ttlMs: 60_000 }, store).verify(token)).toBe(false);
  });

  it('still works with no database at all', () => {
    // Tests construct it bare, and a durable store must never become required.
    const bare = new SessionStore({ ttlMs: 60_000 });
    expect(bare.verify(bare.create())).toBe(true);
  });
});
