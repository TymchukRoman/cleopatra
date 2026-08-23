/**
 * The morning digest and monitoring semantics (Blueprint §3).
 *
 * Two rules shape everything here:
 *
 *   1. **A digest is a front page, not a log.** Six items maximum, most important
 *      first, ops footer in small mono. A digest that lists everything is a digest
 *      nobody reads by week three.
 *   2. **Silence is a feature.** A monitor that reports "no change" every morning
 *      has trained you to ignore it by the time it has something to say.
 */

export interface DigestActivity {
  tasksRun: number;
  failures: number;
  tokensUsed: number;
  approvalsPending: number;
}

export interface DigestInput {
  date: Date;
  timezone: string;
  calendar: { status: 'unconfigured' } | { status: 'ready'; events: { at: string; what: string }[] };
  followUpsDue: { what: string; due: string }[];
  watchChanges: { what: string; detail: string }[];
  activity: DigestActivity;
}

export interface DigestItem {
  /** Lower sorts first. */
  priority: number;
  text: string;
}

export interface Digest {
  items: DigestItem[];
  footer: string;
  /** True when there was genuinely nothing worth saying. */
  quiet: boolean;
}

const MAX_ITEMS = 6;

export function composeDigest(input: DigestInput): Digest {
  const items: DigestItem[] = [];

  // Decisions first, always. Anything waiting on the owner outranks information.
  if (input.activity.approvalsPending > 0) {
    const n = input.activity.approvalsPending;
    items.push({
      priority: 0,
      text: `${n} approval${n === 1 ? '' : 's'} waiting for you.`,
    });
  }

  for (const f of input.followUpsDue) {
    items.push({ priority: 1, text: `${f.what} — due ${f.due}.` });
  }

  if (input.calendar.status === 'ready') {
    for (const e of input.calendar.events) {
      items.push({ priority: 2, text: `${e.at} — ${e.what}` });
    }
  }

  for (const c of input.watchChanges) {
    items.push({ priority: 3, text: `${c.what}: ${c.detail}` });
  }

  if (input.activity.failures > 0) {
    items.push({
      priority: 4,
      text: `${input.activity.failures} job${input.activity.failures === 1 ? '' : 's'} failed overnight.`,
    });
  }

  const ranked = items.sort((a, b) => a.priority - b.priority).slice(0, MAX_ITEMS);

  const footer = [
    `${input.activity.tasksRun} job${input.activity.tasksRun === 1 ? '' : 's'}`,
    `${input.activity.tokensUsed.toLocaleString()} tokens`,
    `${input.activity.failures} failure${input.activity.failures === 1 ? '' : 's'}`,
  ].join(' · ');

  return { items: ranked, footer, quiet: ranked.length === 0 };
}

export interface MonitorCheck {
  /** Null on the very first observation. */
  previous: string | null;
  current: string;
  /** For numeric values, ignore movements smaller than this. */
  numericThreshold?: number;
}

export interface MonitorVerdict {
  report: boolean;
  summary: string;
}

export function shouldReport(check: MonitorCheck): MonitorVerdict {
  // A first observation is not a change. Reporting it would fire every new
  // monitor once for no reason, which is precisely the noise that teaches people
  // to stop reading them.
  if (check.previous === null) {
    return { report: false, summary: 'First observation recorded.' };
  }

  if (check.previous === check.current) {
    return { report: false, summary: 'No change.' };
  }

  if (check.numericThreshold !== undefined) {
    const before = Number(check.previous);
    const after = Number(check.current);
    if (Number.isFinite(before) && Number.isFinite(after)) {
      const delta = Math.abs(after - before);
      if (delta < check.numericThreshold) {
        return { report: false, summary: `Changed by ${delta}, below the ${check.numericThreshold} threshold.` };
      }
      return { report: true, summary: `Changed from ${check.previous} to ${check.current}.` };
    }
  }

  return { report: true, summary: `Changed from ${check.previous} to ${check.current}.` };
}
