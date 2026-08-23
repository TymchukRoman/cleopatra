import { describe, it, expect, beforeEach } from 'vitest';
import { SessionStore } from '../src/http/session.js';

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
