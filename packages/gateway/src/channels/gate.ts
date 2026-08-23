import type { Store } from '../store/store.js';

/**
 * Who is allowed to talk to Cleopatra (Concerns §3).
 *
 * A bot is reachable by anyone who finds it, so "it responds in my chat" is not
 * authentication. This gate runs before anything else — before the command router,
 * long before any model call — and it is shared by every adapter so a control
 * implemented for Telegram cannot be forgotten for Discord.
 *
 * Note the default when nothing is configured: closed. D-36 says Cleopatra must
 * *start* without credentials; it does not say she should answer strangers while
 * she waits for some.
 */

export interface AdmitRequest {
  channel: string;
  /** Numeric platform id. Never a username — those change and are spoofable. */
  senderId: string;
  username?: string;
  isGroup: boolean;
}

export type AdmitResult =
  | { ok: true }
  | { ok: false; reason: 'unconfigured' | 'not_allowlisted' | 'group_chat' | 'rate_limited' };

export interface GateOptions {
  ownerId: string | null;
  perSenderPerMinute: number;
  globalPerMinute: number;
  /** Group chats stay off unless deliberately enabled (Blueprint §2). */
  allowGroups?: boolean;
}

export class ChannelGate {
  private readonly hits = new Map<string, number[]>();

  constructor(
    private readonly store: Store,
    private readonly options: GateOptions,
  ) {}

  admit(req: AdmitRequest): AdmitResult {
    if (!this.options.ownerId) return this.reject(req, 'unconfigured');
    if (req.senderId !== this.options.ownerId) return this.reject(req, 'not_allowlisted');
    if (req.isGroup && !this.options.allowGroups) return this.reject(req, 'group_chat');

    if (!this.underLimit(`sender:${req.senderId}`, this.options.perSenderPerMinute)) {
      return this.reject(req, 'rate_limited');
    }
    if (!this.underLimit('global', this.options.globalPerMinute)) {
      return this.reject(req, 'rate_limited');
    }
    return { ok: true };
  }

  private underLimit(key: string, limit: number): boolean {
    const now = Date.now();
    const window = (this.hits.get(key) ?? []).filter((t) => now - t < 60_000);
    if (window.length >= limit) {
      this.hits.set(key, window);
      return false;
    }
    window.push(now);
    this.hits.set(key, window);
    return true;
  }

  private reject(req: AdmitRequest, reason: Exclude<AdmitResult, { ok: true }>['reason']): AdmitResult {
    // Rejections are logged, never answered — replying confirms the bot exists.
    this.store.recordRejectedSender(req.channel, req.senderId);
    this.store.appendAudit({
      taskId: null,
      action: 'channel.rejected',
      detail: { channel: req.channel, senderId: req.senderId, reason },
    });
    return { ok: false, reason };
  }
}
