import type { RateLimitInfo } from '../runner/events.js';

/**
 * The quota governor (D-08, D-09 as amended).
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
 * **status is not binary.** Real responses return `allowed_warning`, a third
 * value sitting between allowed and rejected. Code that tests
 * `status === 'allowed'` treats it as a refusal; code that tests
 * `status !== 'rejected'` misses it entirely.
 *
 * ## What this used to get wrong
 *
 * It treated that warning as a refusal, stopped every background run, and said
 * it was "keeping 30% in reserve". Both halves were wrong, and the owner caught
 * both at 89% of a weekly window:
 *
 *   **There was no reserve.** `reserveFraction` lived in the interface, the
 *   constructor and the message string, and in no comparison anywhere. It could
 *   not have been in one: the event carries a status and a reset time, and *no
 *   remaining-quota number* to take a fraction of. The percentage was decoration
 *   describing a mechanism that was never built — the worst kind of message,
 *   because it invites you to reason about a threshold that does not exist.
 *
 *   **A warning is not an exhaustion.** At 89% there is real headroom, and
 *   idling for thirteen hours with a tenth of the week unspent is a worse
 *   outcome than the one being guarded against.
 *
 * So: **warn while there is headroom, refuse only when there is none.**
 * `rejected` is the sole state that stops anything, because it is the only one
 * where the next call fails regardless of what this class decides. Everything
 * short of that is said out loud and allowed through.
 *
 * The counterpart to that leniency is that the owner can now *choose* to spend
 * nothing: the local engine draws on no Claude window at all, and `agent.ts`
 * skips this governor entirely for a local run.
 */

export interface GovernorOptions {
  now?: () => number;
}

export interface AdmitRequest {
  /** Scheduled, heartbeat and monitoring work. Owner chat is not background. */
  background: boolean;
}

export interface AdmitDecision {
  admit: boolean;
  /** Why it was refused. Only ever set when `admit` is false. */
  reason?: string;
  /**
   * Pressure worth saying out loud, on work that is going ahead anyway.
   *
   * Absent while every window is clean — a warning that is always on is
   * furniture, and stops being read.
   */
  warning?: string;
}

export class QuotaGovernor {
  /**
   * One entry per window, keyed by `rateLimitType`.
   *
   * This was a single `latest`, so the five-hour and seven-day windows the CLI
   * reports overwrote each other and the governor budgeted against whichever
   * event arrived last. Being at 73% of one and 89% of the other is the ordinary
   * case, and only one of them was ever visible.
   */
  private readonly seen = new Map<string, RateLimitInfo>();
  private readonly now: () => number;

  constructor(options: GovernorOptions = {}) {
    this.now = options.now ?? Date.now;
  }

  /** Feed every run's rate_limit_event here. */
  observe(info: RateLimitInfo): void {
    this.seen.set(info.rateLimitType, info);
  }

  /** Windows that have not yet rolled. */
  windows(): RateLimitInfo[] {
    const live: RateLimitInfo[] = [];
    for (const [type, info] of this.seen) {
      if (this.expired(info)) {
        // Dropped rather than kept and filtered: a window that has rolled is not
        // stale data, it is data about a window that no longer exists.
        this.seen.delete(type);
        continue;
      }
      live.push(info);
    }
    return live;
  }

  /** The window under most pressure, for a caller that can only show one. */
  window(): RateLimitInfo | null {
    const live = this.windows();
    return live.find((w) => w.status === 'rejected')
      ?? live.find((w) => w.status !== 'allowed')
      ?? live[0]
      ?? null;
  }

  private expired(info: RateLimitInfo): boolean {
    if (!info.resetsAt) return false;
    return this.now() >= info.resetsAt * 1000;
  }

  private when(info: RateLimitInfo): string {
    if (!info.resetsAt) return 'when the window resets';
    const minutes = Math.max(0, Math.round((info.resetsAt * 1000 - this.now()) / 60_000));
    return `in about ${minutes} min`;
  }

  admit(req: AdmitRequest): AdmitDecision {
    void req;
    const live = this.windows();
    if (live.length === 0) return { admit: true };

    /**
     * Any exhausted window refuses, not merely the most recent one.
     *
     * The five-hour window resetting does not give back the week, so the check
     * has to be over all of them.
     */
    const exhausted = live.find((w) => w.status === 'rejected');
    if (exhausted) {
      return {
        admit: false,
        reason:
          `The ${exhausted.rateLimitType} quota window is exhausted. `
          + `Resuming ${this.when(exhausted)}. `
          + `You can switch to the local model in the meantime — it uses none of this.`,
      };
    }

    const pressured = live.find((w) => w.status !== 'allowed');
    if (pressured) {
      return {
        admit: true,
        warning:
          `The ${pressured.rateLimitType} window is close to its limit `
          + `(${pressured.status})${pressured.isUsingOverage ? ', and is into overage' : ''}. `
          + `It resets ${this.when(pressured)}. Everything still runs; `
          + `switch to the local model if you would rather not spend the rest.`,
      };
    }

    return { admit: true };
  }
}
