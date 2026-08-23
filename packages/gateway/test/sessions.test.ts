import { describe, it, expect, beforeEach } from 'vitest';
import { Store } from '../src/store/store.js';
import { SessionModel } from '../src/memory/sessions.js';
import { timeContext } from '../src/memory/time.js';

let store: Store;
let sessions: SessionModel;
const now = new Date('2026-08-24T07:00:00+03:00');

beforeEach(() => {
  store = Store.open(':memory:');
  sessions = new SessionModel(store, { idleExpiryMs: 60 * 60_000, now: () => now.getTime() });
});

describe('SessionModel', () => {
  it('opens a session and returns no claude session id yet', () => {
    const s = sessions.open('telegram-main');
    expect(s.claudeSessionId).toBeNull();
  });

  it('remembers the claude session id so a run can be resumed (D-32)', () => {
    sessions.open('telegram-main');
    sessions.recordRun('telegram-main', 'abc-123', 4200);
    expect(sessions.open('telegram-main').claudeSessionId).toBe('abc-123');
  });

  it('reuses a live session rather than starting a new one', () => {
    const a = sessions.open('telegram-main');
    const b = sessions.open('telegram-main');
    expect(b.id).toBe(a.id);
  });

  it('starts a fresh session once the old one has gone idle', () => {
    const a = sessions.open('telegram-main');
    const later = new SessionModel(store, {
      idleExpiryMs: 60 * 60_000,
      now: () => now.getTime() + 2 * 60 * 60_000,
    });
    expect(later.open('telegram-main').id).not.toBe(a.id);
  });

  it('accumulates token use per session so bloat is visible', () => {
    sessions.open('telegram-main');
    sessions.recordRun('telegram-main', 'abc-123', 4200);
    sessions.recordRun('telegram-main', 'abc-123', 3800);
    expect(sessions.open('telegram-main').tokensUsed).toBe(8000);
  });

  it('gives a scheduled job its own session, never the chat one', () => {
    // Blueprint §4: a long-running main session for DM small talk, fresh
    // sessions for jobs — otherwise a cron job inherits the chat's whole history.
    const chat = sessions.open('telegram-main');
    const job = sessions.open('job:digest');
    expect(job.id).not.toBe(chat.id);
  });
});

describe('timeContext', () => {
  it('gives the model now, the timezone, and the local time', () => {
    const ctx = timeContext(now, 'Europe/Kyiv');
    expect(ctx.timezone).toBe('Europe/Kyiv');
    expect(ctx.localTime).toBe('07:00');
    expect(ctx.iso).toBe(now.toISOString());
  });

  it('describes elapsed time in words a human would use', () => {
    expect(timeContext(now, 'Europe/Kyiv', new Date(now.getTime() - 90 * 60_000)).sinceLastMessage)
      .toMatch(/hour/);
    expect(timeContext(now, 'Europe/Kyiv', new Date(now.getTime() - 30_000)).sinceLastMessage)
      .toMatch(/just now|second/i);
  });

  it('says so plainly when there is no previous message', () => {
    expect(timeContext(now, 'Europe/Kyiv').sinceLastMessage).toBeNull();
  });

  it('names the part of day, which is what rhythm actually depends on', () => {
    expect(timeContext(now, 'Europe/Kyiv').partOfDay).toBe('morning');
    expect(timeContext(new Date('2026-08-24T23:00:00+03:00'), 'Europe/Kyiv').partOfDay).toBe('night');
  });
});
