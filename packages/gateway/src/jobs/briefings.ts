import { randomUUID } from 'node:crypto';
import type { Store } from '../store/store.js';
import type { DigestInput, Digest } from './digest.js';
import { composeDigest } from './digest.js';

/**
 * More than one briefing (ledger #146).
 *
 * There was the morning digest: one message, at one time, about everything.
 * A weekly review, an end-of-day summary, or a briefing about one subject all
 * had to be that same message or nothing — so the digest either carried
 * everything and was skimmed, or was tuned for one thing and lost the rest.
 *
 * ## A briefing is a schedule plus a subject
 *
 * It reuses `composeDigest` rather than inventing a second composer, so every
 * rule that message already obeys — six items, decisions first, silent when
 * there is nothing — holds here without being restated. What a briefing adds is
 * *which sources it draws on*, which is what makes two of them different
 * messages rather than the same one sent twice.
 *
 * The morning digest is not one of these. It stays exactly where it is: it is
 * the one briefing everybody has, and moving it into a table nobody has filled
 * in would mean a fresh clone gets no morning at all.
 */

/** What a briefing may draw on. The digest's own inputs, named. */
export const SOURCES = [
  'calendar', 'followups', 'watches', 'todos', 'highlights', 'unreachable', 'cost', 'failures',
] as const;

export type Source = (typeof SOURCES)[number];

export interface Briefing {
  id: string;
  name: string;
  /** Five-field cron, in the owner's timezone like every other schedule. */
  expression: string;
  sources: Source[];
  channel: string | null;
  enabled: boolean;
  createdAt: string;
  lastSentAt: string | null;
}

export class BadBriefing extends Error {}

/** More than this and the list is a second inbox rather than a briefing. */
export const MAX_BRIEFINGS = 6;

function parseSources(raw: string): Source[] {
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter((s): s is Source => (SOURCES as readonly string[]).includes(s));
}

export class BriefingBook {
  constructor(private readonly store: Store) {}

  list(): Briefing[] {
    return this.store.listBriefings().map((b) => ({
      ...b,
      sources: parseSources(b.sources),
    }));
  }

  get(id: string): Briefing | null {
    return this.list().find((b) => b.id === id) ?? null;
  }

  create(input: { name: string; expression: string; sources: string[]; channel?: string | null }): Briefing {
    const name = input.name.trim().slice(0, 60);
    if (!name) throw new BadBriefing('A briefing needs a name.');
    if (this.list().length >= MAX_BRIEFINGS) {
      throw new BadBriefing(`${MAX_BRIEFINGS} briefings is already more than anyone reads.`);
    }

    const sources = input.sources.filter((s): s is Source =>
      (SOURCES as readonly string[]).includes(s));
    // A briefing about nothing would be silent for ever, which looks exactly
    // like a broken one.
    if (sources.length === 0) {
      throw new BadBriefing('Say what the briefing should be about.');
    }

    const briefing: Briefing = {
      id: randomUUID(),
      name,
      expression: input.expression.trim(),
      sources,
      channel: input.channel ?? null,
      enabled: true,
      createdAt: new Date().toISOString(),
      lastSentAt: null,
    };
    this.save(briefing);
    return briefing;
  }

  setEnabled(id: string, enabled: boolean): boolean {
    const briefing = this.get(id);
    if (!briefing) return false;
    this.save({ ...briefing, enabled });
    return true;
  }

  recordSent(id: string): void {
    const briefing = this.get(id);
    if (briefing) this.save({ ...briefing, lastSentAt: new Date().toISOString() });
  }

  remove(id: string): boolean {
    return this.store.deleteBriefing(id);
  }

  private save(b: Briefing): void {
    this.store.putBriefing({ ...b, sources: b.sources.join(',') });
  }
}

/**
 * Narrows a full digest input to the sources a briefing asked for.
 *
 * Removal rather than a second composer: everything `composeDigest` knows about
 * ranking, silence and the six-item cap applies unchanged, and a briefing
 * cannot accidentally grow rules of its own that drift from the morning's.
 */
export function narrow(input: DigestInput, sources: Source[]): DigestInput {
  const has = (s: Source): boolean => sources.includes(s);

  return {
    ...input,
    calendar: has('calendar') ? input.calendar : { status: 'unconfigured' },
    followUpsDue: has('followups') ? input.followUpsDue : [],
    watchChanges: has('watches') ? input.watchChanges : [],
    ...(has('todos') ? {} : { todosOverdue: 0 }),
    ...(has('highlights') ? {} : { highlightsWaiting: 0 }),
    ...(has('unreachable') ? {} : { unreachable: { links: 0, endpoints: 0 } }),
    ...(has('cost') ? {} : { weekCostUsd: 0 }),
    activity: has('failures')
      ? input.activity
      // Approvals are never narrowed away: something waiting on the owner is
      // not a topic, it is a block, and a briefing that hid it would be worse
      // than one that never ran.
      : { ...input.activity, failures: 0 },
  };
}

/** Composes one briefing from the day's facts. */
export function composeBriefing(input: DigestInput, briefing: Briefing): Digest {
  return composeDigest(narrow(input, briefing.sources));
}
