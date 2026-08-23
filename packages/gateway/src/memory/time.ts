/**
 * Time awareness (Blueprint §4).
 *
 * A model with no clock cannot tell whether "I'll get back to you" was five
 * minutes ago or last Tuesday, and answers identically either way. Giving it now,
 * the timezone, elapsed time and the part of day is most of what makes an agent
 * feel like it has been present rather than reconstructed from a transcript.
 */

export interface TimeContext {
  iso: string;
  timezone: string;
  localTime: string;
  localDate: string;
  partOfDay: 'morning' | 'afternoon' | 'evening' | 'night';
  /** Human phrasing, null when there is no previous message. */
  sinceLastMessage: string | null;
}

function partOfDay(hour: number): TimeContext['partOfDay'] {
  if (hour < 5) return 'night';
  if (hour < 12) return 'morning';
  if (hour < 18) return 'afternoon';
  if (hour < 22) return 'evening';
  return 'night';
}

function humanGap(ms: number): string {
  const seconds = Math.round(ms / 1000);
  if (seconds < 45) return 'just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'} ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'} ago`;
  const days = Math.round(hours / 24);
  return `${days} day${days === 1 ? '' : 's'} ago`;
}

export function timeContext(at: Date, timezone: string, previousMessageAt?: Date): TimeContext {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone, hour: '2-digit', minute: '2-digit', hour12: false,
    year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(at);
  const get = (type: string): string => parts.find((p) => p.type === type)?.value ?? '00';

  return {
    iso: at.toISOString(),
    timezone,
    localTime: `${get('hour')}:${get('minute')}`,
    localDate: `${get('year')}-${get('month')}-${get('day')}`,
    partOfDay: partOfDay(Number(get('hour'))),
    sinceLastMessage: previousMessageAt ? humanGap(at.getTime() - previousMessageAt.getTime()) : null,
  };
}
