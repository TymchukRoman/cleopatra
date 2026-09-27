/**
 * What happened while the owner was away (D-72).
 *
 * D-52 taught her to catch up on work missed over a restart, and every run
 * leaves a record. By that point she genuinely did things unattended and kept a
 * record of them — and someone coming back after a day was shown the
 * same Home as someone who had never left. The record existed; the *arrival*
 * did not. Blueprint §10 names this as the Home Brief lesson worth taking.
 *
 * ## The rules are the digest's, deliberately
 *
 * Same two, for the same reasons (`digest.ts`):
 *
 *   1. **A brief is a front page, not a log.** Five lines, decisions first.
 *   2. **Silence is a feature.** Nothing happened means nothing is shown — a
 *      panel that says "nothing to report" every time a tab is opened is one
 *      the owner learns to skip, and it is the same place the real thing will
 *      eventually appear.
 *
 * And one of its own: **a short gap is not being away.** Making tea, or
 * switching to another window for ten minutes, must not produce a briefing.
 */

export interface AwayEvent {
  what: string;
  at: Date;
}

export interface AwayInput {
  /**
   * When the owner was last actually here — not last polled.
   *
   * Null when there is no record at all, which is a fresh install and not an
   * absence. Nothing is claimed about a gap that was never measured.
   */
  since: Date | null;
  now: Date;
  /** How long a gap has to be before it is worth remarking on. */
  thresholdMinutes?: number;
  ran: (AwayEvent & { failed: boolean })[];
  changed: AwayEvent[];
  fired: AwayEvent[];
  approvalsPending: number;
}

export interface AwayBrief {
  show: boolean;
  /** ISO, or null when there was nothing to measure from. */
  since: string | null;
  headline: string;
  lines: string[];
}

const MAX_LINES = 5;
const DEFAULT_THRESHOLD_MINUTES = 120;

/**
 * What the brief is assembled from — the shapes, not the tables.
 *
 * Named here rather than taking a `Store` so the judgement below can be tested
 * without a database or an HTTP round trip, which is what it needed and did not
 * have: `gatherAway` lived in the route body, so the only way to reach it was
 * to boot a gateway (ledger, finalize pass).
 */
export interface GatheredActivity {
  kind: string;
  label: string;
  state: 'running' | 'done' | 'failed';
  updatedAt: string;
}

export interface GatheredTracker {
  kind: string;
  what: string;
  firedAt: Date | string | null;
}

export interface AwaySources {
  /** ISO, or null when the owner has never been recorded as here. */
  seenAt: string | null;
  activities: GatheredActivity[];
  watchChanges: { what: string; at: string }[];
  trackers: GatheredTracker[];
  approvalsPending: number;
}

/**
 * Turns what the store holds into what `awayBrief` reads.
 *
 * Three judgements live here, and each one is a line the owner would otherwise
 * be shown wrongly:
 *
 *   - **A chat is not unattended work.** It is something the owner did *with*
 *     her and was present for, so reporting it on their return is telling them
 *     what they already know.
 *   - **A run still going has not happened yet.** It belongs to what is
 *     happening now, which Home shows separately.
 *   - **A watch must not arrive twice.** It reaches the brief through
 *     `changed`; letting it through `fired` as well spends two lines of five
 *     saying one thing.
 */
export function gatherAway(sources: AwaySources, now: Date): AwayInput {
  const since = sources.seenAt ? new Date(sources.seenAt) : null;

  return {
    since,
    now,
    ran: sources.activities
      .filter((a) => a.kind !== 'chat' && a.state !== 'running')
      .map((a) => ({
        what: a.label, at: new Date(a.updatedAt), failed: a.state === 'failed',
      })),
    changed: sources.watchChanges.map((c) => ({ what: c.what, at: new Date(c.at) })),
    fired: sources.trackers
      .filter((t) => t.kind !== 'watch' && t.firedAt)
      .map((t) => ({ what: t.what, at: new Date(t.firedAt!) })),
    approvalsPending: sources.approvalsPending,
  };
}

/** Two hours, five hours, two days — the unit the owner would use out loud. */
function spanInWords(minutes: number): string {
  if (minutes < 60) return `${minutes} minutes`;
  const hours = Math.round(minutes / 60);
  if (hours < 36) return `${hours} hour${hours === 1 ? '' : 's'}`;
  const days = Math.round(hours / 24);
  return `${days} day${days === 1 ? '' : 's'}`;
}

const NOTHING: AwayBrief = { show: false, since: null, headline: '', lines: [] };

export function awayBrief(input: AwayInput): AwayBrief {
  if (!input.since) return NOTHING;

  const minutes = Math.round((input.now.getTime() - input.since.getTime()) / 60_000);
  if (minutes < (input.thresholdMinutes ?? DEFAULT_THRESHOLD_MINUTES)) return NOTHING;

  // Only what happened after they left. Everything else they already saw.
  const after = <T extends AwayEvent>(events: T[]): T[] =>
    events.filter((e) => e.at.getTime() > input.since!.getTime());

  const ran = after(input.ran);
  const changed = after(input.changed);
  const fired = after(input.fired);
  const failed = ran.filter((r) => r.failed);
  const succeeded = ran.length - failed.length;

  const lines: string[] = [];

  // A decision waiting outranks everything informational, as in the digest.
  if (input.approvalsPending > 0) {
    const n = input.approvalsPending;
    lines.push(`${n} approval${n === 1 ? '' : 's'} still waiting for you.`);
  }

  /**
   * A failure is named; a success is counted.
   *
   * "4 jobs ran" is the right shape for work that went fine and the wrong
   * shape for work that did not — the whole value of the line is knowing
   * *which* thing needs looking at.
   */
  for (const one of failed.slice(0, 2)) lines.push(`${one.what} failed.`);

  for (const one of fired.slice(0, 2)) lines.push(`Reminder: ${one.what}.`);

  for (const one of changed.slice(0, 2)) lines.push(`${one.what} changed.`);

  if (succeeded > 0) {
    lines.push(`${succeeded} job${succeeded === 1 ? '' : 's'} ran without needing you.`);
  }

  if (lines.length === 0) return { ...NOTHING, since: input.since.toISOString() };

  return {
    show: true,
    since: input.since.toISOString(),
    headline: `While you were away — ${spanInWords(minutes)}`,
    lines: lines.slice(0, MAX_LINES),
  };
}
