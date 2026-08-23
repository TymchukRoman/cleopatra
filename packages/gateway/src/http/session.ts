import { randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * Dashboard sessions (D-34).
 *
 * In memory on purpose: a restart logging you out is correct behaviour for a
 * single-user local tool, and it means a stolen database file carries no live
 * session with it.
 *
 * Tokens are compared in constant time. The window is small — a local attacker
 * measuring timing against loopback has bigger opportunities — but a lookup that
 * exits early on the first differing byte is the kind of thing that gets copied
 * into somewhere it matters.
 */

export interface SessionOptions {
  ttlMs: number;
}

export const DEFAULT_SESSION_TTL_MS = 12 * 60 * 60 * 1000;

export class SessionStore {
  private readonly tokens = new Map<string, number>();

  constructor(private readonly options: SessionOptions = { ttlMs: DEFAULT_SESSION_TTL_MS }) {}

  create(): string {
    const token = randomBytes(32).toString('base64url');
    this.tokens.set(token, Date.now() + this.options.ttlMs);
    return token;
  }

  verify(token: string): boolean {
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
  }

  /** Used when the password changes, so old sessions cannot outlive it. */
  revokeAll(): void {
    this.tokens.clear();
  }
}
