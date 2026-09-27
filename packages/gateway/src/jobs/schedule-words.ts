/**
 * A schedule in the words people use (D-60).
 *
 * `create_automation` has always accepted plain words, because when you ask her
 * in chat the *model* writes the cron. The dashboard form had no such help — it
 * demanded five fields, so the one place a person types a schedule by hand was
 * the one place they had to know cron.
 *
 * ## Deliberately small
 *
 * This recognises the shapes people actually ask for and returns `null` for
 * everything else. The expression box stays, and null is what sends the owner
 * to it. That asymmetry is the whole design: a job that silently runs at a time
 * nobody asked for is discovered weeks later, while "I did not understand
 * that" is discovered immediately and costs one retype.
 *
 * No model is involved. A local model could parse more, and would make the
 * dashboard's schedule field depend on ollama being up — for a field whose job
 * is to be typed once.
 */

const DAYS: Record<string, number> = {
  sunday: 0, monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6,
};

/** Five whitespace-separated fields is already a cron; leave it alone. */
const LOOKS_LIKE_CRON = /^\s*\S+(\s+\S+){4}\s*$/;

/**
 * Hour and minute out of "9", "07:30", "5pm", "12am".
 *
 * Returns null for anything outside a real clock, so "every day at 27" is a
 * refusal rather than a job that never fires.
 */
function readTime(hour: string, minute: string | undefined, meridiem: string | undefined):
{ h: number; m: number } | null {
  let h = Number(hour);
  const m = minute === undefined ? 0 : Number(minute);
  if (!Number.isInteger(h) || !Number.isInteger(m)) return null;
  if (m < 0 || m > 59) return null;

  if (meridiem) {
    if (h < 1 || h > 12) return null;
    // 12am is midnight and 12pm is noon — the one case a naive `+12` gets wrong.
    if (meridiem === 'am') h = h === 12 ? 0 : h;
    else h = h === 12 ? 12 : h + 12;
  }
  if (h < 0 || h > 23) return null;
  return { h, m };
}

export function cronFromWords(input: string): string | null {
  const text = input.trim().toLowerCase();
  if (!text) return null;
  if (LOOKS_LIKE_CRON.test(text)) return input.trim();

  // "every 15 minutes" / "every 2 hours"
  const interval = /^every\s+(\d+)\s+(minute|minutes|hour|hours)$/.exec(text);
  if (interval) {
    const n = Number(interval[1]);
    const unit = interval[2]!;
    if (n < 1) return null;
    if (unit.startsWith('minute')) return n > 59 ? null : `*/${n} * * * *`;
    return n > 23 ? null : `0 */${n} * * *`;
  }

  if (text === 'hourly' || text === 'every hour') return '0 * * * *';

  const time = /(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\s*$/;

  // "weekdays at 08:30"
  const weekdays = /^(?:every\s+)?weekdays?\s+/.test(text) || text.startsWith('weekdays');
  if (weekdays) {
    const t = time.exec(text);
    const at = t ? readTime(t[1]!, t[2], t[3]) : null;
    return at ? `${at.m} ${at.h} * * 1-5` : null;
  }

  // "every monday at 9" / "sundays at 23:00"
  const day = /^(?:every\s+)?(sunday|monday|tuesday|wednesday|thursday|friday|saturday)s?\b/.exec(text);
  if (day) {
    const t = time.exec(text);
    const at = t ? readTime(t[1]!, t[2], t[3]) : null;
    return at ? `${at.m} ${at.h} * * ${DAYS[day[1]!]}` : null;
  }

  // "every day at 9" / "daily at 07:30"
  if (/^(?:every\s+day|daily|each\s+day)\b/.test(text)) {
    const t = time.exec(text);
    const at = t ? readTime(t[1]!, t[2], t[3]) : null;
    return at ? `${at.m} ${at.h} * * *` : null;
  }

  return null;
}
