import { randomUUID } from 'node:crypto';
import type { Store } from '../store/store.js';

/**
 * Session continuity (Blueprint §4).
 *
 * Two rules that are easy to get wrong:
 *
 *   - A **long-running main session** for chat, but a **fresh session per job**.
 *     Sharing one would make every cron run inherit the whole chat history, which
 *     is both expensive and a way for yesterday's conversation to steer today's
 *     digest.
 *   - Idle sessions **expire**, so context does not grow without bound. The
 *     claude session id is kept regardless, because D-32 resumes by it after an
 *     approval and that can happen well after the session went quiet.
 */

export interface SessionRecord {
  id: string;
  key: string;
  claudeSessionId: string | null;
  tokensUsed: number;
}

export interface SessionOptions {
  idleExpiryMs: number;
  now?: () => number;
}

export class SessionModel {
  private readonly now: () => number;

  constructor(private readonly store: Store, private readonly options: SessionOptions) {
    this.now = options.now ?? Date.now;
  }

  /** Returns the live session for this key, or starts a new one. */
  open(key: string): SessionRecord {
    const existing = this.store.latestSession(key);

    if (existing) {
      const lastUsed = Date.parse(String(existing['last_used_at']));
      const idle = this.now() - lastUsed;
      if (idle < this.options.idleExpiryMs) {
        return {
          id: String(existing['id']),
          key,
          claudeSessionId: (existing['claude_session_id'] as string | null) ?? null,
          tokensUsed: Number(existing['tokens_used']),
        };
      }
    }

    const id = randomUUID();
    this.store.createSession(id, key, new Date(this.now()).toISOString());
    return { id, key, claudeSessionId: null, tokensUsed: 0 };
  }

  recordRun(key: string, claudeSessionId: string | null, tokensUsed: number): void {
    const session = this.open(key);
    this.store.touchSession(session.id, claudeSessionId, tokensUsed, new Date(this.now()).toISOString());
  }
}
