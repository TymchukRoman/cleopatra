/**
 * When a notification is allowed to make a noise (D-19, D-49).
 *
 * Quiet hours existed and governed exactly one thing: whether an approval's
 * clock ran (D-15). Notifications ignored them entirely — so a watch firing at
 * 03:40 buzzed the owner's phone, and the *monitor* pillar's reward for working
 * well was to become the reason the channel gets muted.
 *
 * Muting the channel is the failure this exists to prevent. Every notification
 * shares one pipe with the approval cards, so noise at 3 a.m. does not cost you
 * a price alert — it costs you the thing you actually needed to see.
 *
 * ## Held, not dropped
 *
 * A held notification is delivered when quiet hours end, not discarded. The
 * distinction is the whole feature: "you were not woken up" is a service,
 * "you were never told" is a bug. Held items go to a table rather than a queue
 * in memory, for the reason D-47 gives about approvals and `followups.ts`
 * repeats about trackers — this machine restarts weekly, and a promise that does
 * not survive a restart is not a promise.
 *
 * ## What breaks through
 *
 * Approvals, and nothing else. A tier-3 request is a run standing still waiting
 * for an answer, and holding it until morning turns a five-minute pause into an
 * eight-hour one. Everything else can wait, which is precisely why everything
 * else is what makes people mute a channel.
 */

export type Severity = 'urgent' | 'normal';

/**
 * Which kinds break through, by the `kind` string `OwnerNotifier.notify` is
 * already given. Anything unlisted is `normal`, so a new kind is quiet by
 * default and has to argue its way to urgent rather than inheriting it.
 */
const URGENT = new Set([
  'approval',
  'approval.raised',
  'approval.resolved',
  // The owner asked a question and is waiting for the answer; it is not
  // unsolicited by any reading.
  'chat',
  'reply',
]);

export function severityOf(kind: string): Severity {
  return URGENT.has(kind) ? 'urgent' : 'normal';
}

/** `HH:MM` as minutes past midnight, or null when it is not a time. */
function minutes(hhmm: string): number | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm);
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

/**
 * Is `at` inside the owner's quiet window, in their timezone?
 *
 * The window wraps midnight in the ordinary case (22:00–08:00), so the
 * comparison is "start > end means the window spans midnight" rather than a
 * plain between. Getting this backwards makes quiet hours apply for fourteen
 * hours a day instead of ten, which is the kind of bug that reads as "the
 * notifications stopped working".
 */
export function inQuietHours(
  at: Date,
  window: { start: string; end: string; timezone: string },
): boolean {
  const start = minutes(window.start);
  const end = minutes(window.end);
  if (start === null || end === null) return false;
  // A zero-length window is "no quiet hours", not "always quiet".
  if (start === end) return false;

  let local: string;
  try {
    local = new Intl.DateTimeFormat('en-GB', {
      timeZone: window.timezone, hour: '2-digit', minute: '2-digit', hour12: false,
    }).format(at);
  } catch {
    // A bad timezone must not make everything quiet forever.
    return false;
  }

  const now = minutes(local.replace(/^24:/, '00:'));
  if (now === null) return false;

  return start > end
    ? now >= start || now < end   // spans midnight
    : now >= start && now < end;
}

export interface DeliveryDecision {
  deliver: boolean;
  /** Recorded on a held item, so the owner can see why it waited. */
  reason: string;
}

/**
 * Deliver now, or hold until morning.
 *
 * `enabled` is the owner's switch. Off means the window is ignored entirely —
 * some people want the alert at 3 a.m., and a quiet-hours feature you cannot
 * turn off is one that loses somebody a delivery slot.
 */
export function decideDelivery(input: {
  kind: string;
  at: Date;
  window: { start: string; end: string; timezone: string };
  enabled: boolean;
}): DeliveryDecision {
  if (!input.enabled) return { deliver: true, reason: 'quiet hours are off' };
  if (severityOf(input.kind) === 'urgent') {
    return { deliver: true, reason: 'urgent — it breaks through quiet hours' };
  }
  if (!inQuietHours(input.at, input.window)) return { deliver: true, reason: 'outside quiet hours' };

  return {
    deliver: false,
    reason: `held until ${input.window.end} — quiet hours`,
  };
}
