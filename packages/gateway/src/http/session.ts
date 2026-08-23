import { randomBytes, createHash, timingSafeEqual } from 'node:crypto';
import type { Store } from '../store/store.js';

/**
 * Dashboard sessions (D-34).
 *
 * These used to live only in memory, with a stated rationale: a restart logging
 * you out is fine for a local tool, and a stolen database file carries no live
 * session. The first half turned out to be wrong in practice and the second half
 * is worth keeping, so the design changed to keep the second without paying for
 * the first.
 *
 * **Why it changed.** D-01 makes Cleopatra a native Windows service on a personal
 * machine: reboots are weekly, upgrades restart her, and a crash restarts her.
 * Every one of those signed the owner out — and it surfaced on the chat page as
 * "I could not open the connection", which reads like a broken application rather
 * than an expired session. A control that fires constantly for the wrong reason
 * trains people to distrust the app.
 *
 * **What is kept.** Only the SHA-256 of the token is written. A stolen database
 * yields hashes, and a hash is not a session — so the original argument survives
 * intact. The token itself exists in exactly two places: the owner's cookie jar,
 * and the response that set it.
 *
 * Hashing also removes the linear scan the in-memory version needed: lookup is by
 * primary key. The constant-time comparison is kept for the in-memory path, where
 * a scan still happens.
 */

export interface SessionOptions {
  ttlMs: number;
}

export const DEFAULT_SESSION_TTL_MS = 12 * 60 * 60 * 1000;

/** Never reversible, and never the value that authenticates. */
function fingerprint(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export class SessionStore {
  private readonly tokens = new Map<string, number>();

  /**
   * `store` is optional on purpose. Tests construct this bare, and D-36 means no
   * subsystem may start demanding infrastructure it can work without — a session
   * store that throws without a database would be one more thing between a fresh
   * clone and a working UI.
   */
  constructor(
    private readonly options: SessionOptions = { ttlMs: DEFAULT_SESSION_TTL_MS },
    private readonly store?: Store,
  ) {
    // A restart is the natural moment to sweep what aged out while it was down.
    this.store?.deleteExpiredSessions();
  }

  create(): string {
    const token = randomBytes(32).toString('base64url');
    const expiresAt = Date.now() + this.options.ttlMs;

    if (this.store) this.store.putSessionHash(fingerprint(token), new Date(expiresAt).toISOString());
    else this.tokens.set(token, expiresAt);

    return token;
  }

  verify(token: string): boolean {
    if (!token) return false;
    return this.store ? this.verifyDurable(token) : this.verifyInMemory(token);
  }

  private verifyDurable(token: string): boolean {
    const hash = fingerprint(token);
    const expiry = this.store!.getSessionExpiry(hash);
    if (expiry === null) return false;

    if (Date.now() > Date.parse(expiry)) {
      this.store!.deleteSessionHash(hash);
      return false;
    }
    return true;
  }

  /**
   * Constant-time, because this path compares the token itself.
   *
   * The window is small — a local attacker measuring timing against loopback has
   * bigger opportunities — but a lookup that exits early on the first differing
   * byte is the kind of thing that gets copied somewhere it matters.
   */
  private verifyInMemory(token: string): boolean {
    let match: string | null = null;
    const candidate = Buffer.from(token);

    for (const known of this.tokens.keys()) {
      const knownBuf = Buffer.from(known);
      if (knownBuf.length === candidate.length && timingSafeEqual(knownBuf, candidate)) {
        match = known;
      }
    }
    if (!match) return false;

    const expiry = this.tokens.get(match) ?? 0;
    if (Date.now() > expiry) {
      this.tokens.delete(match);
      return false;
    }
    return true;
  }

  revoke(token: string): void {
    this.tokens.delete(token);
    this.store?.deleteSessionHash(fingerprint(token));
  }

  /** Used when the password changes, so old sessions cannot outlive it. */
  revokeAll(): void {
    this.tokens.clear();
    this.store?.deleteAllSessions();
  }
}
