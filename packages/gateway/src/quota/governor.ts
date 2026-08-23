import type { RateLimitInfo } from '../runner/events.js';

/**
 * The quota governor (D-08, D-09).
 *
 * Cleopatra and the owner draw from the same rolling windows, so an enthusiastic
 * overnight run can rate-limit the owner's morning — and unlike money, you cannot
 * buy more of it before the window rolls.
 *
 * Phase S changed how this works. The design assumed the governor would have to
 * *infer* window state by accumulating usage; the CLI actually reports it, in a
 * `rate_limit_event` carrying status, the reset timestamp, and which window is in
 * force. So this reads rather than guesses.
 *
 * The subtlety live runs exposed: **status is not binary.** Real responses returned
 * `allowed_warning`, a third value sitting between allowed and rejected. Code that
 * tests `status === 'allowed'` would treat that as a refusal, and code that tests
 * `status !== 'rejected'` would miss the warning entirely. It is pressure — enough
 * to hold background work back, not enough to refuse the owner.
 */

export interface GovernorOptions {
  /** Share of the window held back from background work. */
  reserveFraction: number;
  now?: () => number;
}

export interface AdmitRequest {
  /** Scheduled, heartbeat and monitoring work. Owner chat is not background. */
  background: boolean;
}

export interface AdmitDecision {
  admit: boolean;
  reason?: string;
}

export class QuotaGovernor {
  private latest: RateLimitInfo | null = null;
  private readonly now: () => number;

  constructor(private readonly options: GovernorOptions) {
    this.now = options.now ?? Date.now;
  }

  /** Feed every run's rate_limit_event here. */
  observe(info: RateLimitInfo): void {
    this.latest = info;
  }

  window(): RateLimitInfo | null {
    return this.latest;
  }

  private expired(): boolean {
    if (!this.latest?.resetsAt) return false;
    return this.now() >= this.latest.resetsAt * 1000;
  }

  admit(req: AdmitRequest): AdmitDecision {
    // No observation yet, or the window has rolled since the last one.
    if (!this.latest || this.expired()) return { admit: true };

    const { status } = this.latest;
    const resetsIn = this.latest.resetsAt
      ? Math.max(0, Math.round((this.latest.resetsAt * 1000 - this.now()) / 60_000))
      : null;
    const when = resetsIn === null ? 'when the window resets' : `in about ${resetsIn} min`;

    if (status === 'rejected') {
      return {
        admit: false,
        reason: `The ${this.latest.rateLimitType} quota window is exhausted. Resuming ${when}.`,
      };
    }

    // Anything that is not a clean "allowed" is pressure. Hold background work,
    // keep the owner's own requests running — that is the reserve floor's purpose.
    if (status !== 'allowed') {
      if (!req.background) return { admit: true };
      return {
        admit: false,
        reason:
          `The ${this.latest.rateLimitType} window is under pressure (${status}), so ` +
          `background work is held back to keep ${Math.round(this.options.reserveFraction * 100)}% ` +
          `in reserve for you. Resuming ${when}.`,
      };
    }

    return { admit: true };
  }
}
