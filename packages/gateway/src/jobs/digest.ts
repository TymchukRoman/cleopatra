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
  /**
   * Addresses she keeps that no longer answer (D-64).
   *
   * The weekly sweep recorded both and told nobody, so the morning — the one
   * message whose job is "here is what you would otherwise have to go and
   * check" — never mentioned the thing it had just checked.
   */
  unreachable?: { links: number; endpoints: number };
  /**
   * Topics the owner has asked to see less of (D-72).
   *
   * Applied after composition rather than during: every source still runs, so
   * turning a topic back on shows it again immediately instead of waiting for
   * whatever produced it to happen a second time.
   */
  suppressed?: string[];
  /**
   * What the last seven days cost, imputed (D-70).
   *
   * `spendByDay` was added in D-65 and lives on one screen. The morning is the
   * message whose job is "here is what you would otherwise have to go and look
   * up", and this is the number nobody would otherwise look up at all.
   *
   * **Never a gate (D-08).** Reported, and nothing consults it.
   */
  weekCostUsd?: number;
  /**
   * Work the owner said they would do and has not (ledger #132).
   *
   * A count, not a list. The morning is a front page and a to-do list read out
   * in full is the thing people stop opening — the number is what decides
   * whether to go and look.
   */
  todosOverdue?: number;
  /**
   * Passages waiting to be seen again (ledger #117).
   *
   * A count, and low priority: this is an invitation, not a demand. A review
   * queue that shouts is the one people stop opening.
   */
  highlightsWaiting?: number;
  /**
   * The forecast, already decided to be worth mentioning (ledger #151).
   *
   * A sentence built from typed fields by `capabilities/weather.ts`, never a
   * string a service handed over. Absent on the many days the weather is
   * unremarkable, which is the point — weather every morning is furniture.
   */
  weather?: string;
  /**
   * What was going on a year ago today (D-80).
   *
   * The lowest-priority thing in the morning and the only one that is purely a
   * pleasure. It earns its line because the record is already there and is only
   * ever read forwards — every screen is reverse-chronological, so this is the
   * one thing in the product that looks sideways.
   */
  onThisDay?: { kind: string; at: string; what: string }[];
  activity: DigestActivity;
}

export interface DigestItem {
  /** Lower sorts first. */
  priority: number;
  text: string;
  /**
   * How firmly this is known (D-128).
   *
   * Every line used to arrive in the same voice at the same weight, whether it
   * was a date off a passport or an estimate from how long a bottle usually
   * lasts. Absent means firm, which is every item to date.
   */
  sure?: 'guess';
  /**
   * When in the day this is worth hearing (D-146).
   *
   * Quiet hours decide *whether* to deliver and the composer decides *what*;
   * neither decided **when**. A thing worth knowing before you leave the house
   * and a thing worth knowing at the end of the afternoon both arrived at
   * 07:30, and the second was gone by the time it was useful.
   *
   * Absent means whenever, which is most things and every item to date.
   */
  when?: 'morning' | 'afternoon' | 'evening';
  /**
   * What this item is *about*, for "less of this" (D-72).
   *
   * A stable key, not the sentence — the text changes every morning and a
   * signal attached to it would suppress one wording rather than one subject.
   * Absent where suppression makes no sense: a follow-up you asked for is not
   * something to be shown less of.
   */
  topic?: string;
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

  /**
   * A year ago, at the very bottom.
   *
   * One item, never a list, and last — it is the thing you read if you are
   * still reading, and putting it any higher would push something with a date
   * on it below the fold.
   */
  const then = input.onThisDay ?? [];
  if (then.length > 0) {
    const first = then[0]!;
    const years = Math.max(1, Number(input.date.toISOString().slice(0, 4)) - Number(first.at.slice(0, 4)));
    items.push({
      priority: 8,
      topic: 'onthisday',
      text: `${years} year${years === 1 ? '' : 's'} ago today: ${first.what}`,
    });
  }

  /**
   * Weather with the day, not among the alarms (ledger #151).
   *
   * Priority 2 puts it beside the calendar: it is context for what is about to
   * happen rather than something she noticed and wants acted on.
   */
  if (input.weather) {
    items.push({ priority: 2, topic: 'weather', text: input.weather });
  }

  if (input.calendar.status === 'ready') {
    for (const e of input.calendar.events) {
      items.push({ priority: 2, text: `${e.at} — ${e.what}` });
    }
  }

  for (const c of input.watchChanges) {
    // Keyed by the watch, so "less of this" silences that page rather than
    // every watch (D-72).
    items.push({ priority: 3, text: `${c.what}: ${c.detail}`, topic: `watch:${c.what}` });
  }

  /**
   * Addresses that stopped answering (D-64).
   *
   * Low priority on purpose: it is a tidy-up, not an alarm, and it must not
   * push a due follow-up off a bounded list. Said once as a count rather than
   * once per address — a morning that lists forty dead bookmarks is one nobody
   * reads to the end of.
   */
  const dead = (input.unreachable?.links ?? 0) + (input.unreachable?.endpoints ?? 0);
  if (dead > 0) {
    const parts: string[] = [];
    if (input.unreachable?.links) parts.push(`${input.unreachable.links} kept link${input.unreachable.links === 1 ? '' : 's'}`);
    if (input.unreachable?.endpoints) parts.push(`${input.unreachable.endpoints} endpoint${input.unreachable.endpoints === 1 ? '' : 's'}`);
    // Agrees with the count, like the attention band's row.
    items.push({
      priority: 5,
      text: `${parts.join(' and ')} no longer ${dead === 1 ? 'answers' : 'answer'}.`,
    });
  }

  /**
   * Said only when it is worth saying (D-70).
   *
   * A morning that opens with "$0.00" every day is a morning that trains the
   * owner to skip the first line. Low priority for the same reason as the dead
   * addresses: it is a fact to have, not a thing to act on.
   */
  if ((input.weekCostUsd ?? 0) >= 0.01) {
    items.push({
      priority: 6, topic: 'cost',
      text: `The last seven days have cost about $${input.weekCostUsd!.toFixed(2)}.`,
    });
  }

  /**
   * Overdue work, above the tidy-ups and below the day itself (ledger #132).
   *
   * Priority 2 puts it with the calendar rather than with the housekeeping: it
   * is about today, and it is the owner's own commitment rather than something
   * she noticed.
   */
  if ((input.todosOverdue ?? 0) > 0) {
    const n = input.todosOverdue!;
    items.push({
      priority: 2, topic: 'todos',
      text: `${n} thing${n === 1 ? '' : 's'} on your list ${n === 1 ? 'is' : 'are'} past due.`,
    });
  }

  if ((input.highlightsWaiting ?? 0) > 0) {
    const n = input.highlightsWaiting!;
    items.push({
      priority: 6, topic: 'highlights',
      text: `${n} passage${n === 1 ? '' : 's'} you kept ${n === 1 ? 'is' : 'are'} ready to look at again.`,
    });
  }

  if (input.activity.failures > 0) {
    items.push({
      priority: 4,
      text: `${input.activity.failures} job${input.activity.failures === 1 ? '' : 's'} failed overnight.`,
    });
  }

  /**
   * Dropped after composing, before ranking (D-72).
   *
   * An item with no topic is never suppressed: those are the ones the owner
   * asked for directly, and silencing a follow-up you set is not a preference
   * the digest gets to infer.
   */
  const quiet = new Set(input.suppressed ?? []);
  const ranked = items
    .filter((i) => !i.topic || !quiet.has(i.topic))
    .sort((a, b) => a.priority - b.priority)
    .slice(0, MAX_ITEMS);

  const footer = [
    `${input.activity.tasksRun} job${input.activity.tasksRun === 1 ? '' : 's'}`,
    `${input.activity.tokensUsed.toLocaleString()} tokens`,
    `${input.activity.failures} failure${input.activity.failures === 1 ? '' : 's'}`,
  ].join(' · ');

  /**
   * Some items are not, by themselves, a reason to send a morning (D-80).
   *
   * A quiet digest is deliberately never sent, because a daily message that is
   * usually furniture is one you stop reading — and then the one that matters
   * is missed too. "A year ago today you kept this article" is a pleasure and
   * not news, so a morning containing only that is still a quiet morning. It
   * rides along on the days there was something to say.
   *
   * The item is kept in `items` rather than dropped: a briefing the owner asked
   * for by hand should still carry it.
   */
  const GARNISH = new Set(['onthisday']);
  const news = ranked.filter((i) => !i.topic || !GARNISH.has(i.topic));

  return { items: ranked, footer, quiet: news.length === 0 };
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
