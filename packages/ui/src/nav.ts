import type { ReactElement } from 'react';
import { Icon } from './design/icons.js';

/**
 * Navigation (Design §4, D-20 as amended).
 *
 * Eleven destinations: ten in two groups, and Settings pinned to the rail's
 * foot. Overview is what the owner looks at and reaches for; Ledger is the
 * record of what happened and what is kept. A feature with no destination is a
 * feature nobody can reach, and a destination nobody opens is a feature that
 * should go — eleven is what was left after the second rule was applied.
 *
 * `tests/e2e/rail.test.ts` measures the rail against a 1440×900 laptop, so
 * the next destination pays for itself there.
 *
 * Routing is a hash, not a router library, with one optional segment used by
 * the tool page (`#/tools/<name>`) and by chat (`#/chat/<id>`). One user,
 * eleven screens, one level of nesting — a router dependency here would be
 * more machinery than navigation.
 */

export type ViewId =
  | 'home' | 'chat' | 'todos' | 'approvals' | 'tools' | 'workflows' | 'overlays'
  | 'jobs' | 'digest' | 'library' | 'links' | 'logs'
  | 'settings';

export type NavGroup = 'Overview' | 'Ledger' | null;

export interface Destination {
  id: ViewId;
  label: string;
  group: NavGroup;
  icon: () => ReactElement;
  /**
   * Pinned to the foot of the rail rather than listed in a group (ledger #160).
   *
   * The design requirements have said "Settings, pinned bottom" since they were
   * written, and it was not: it sat at the end of the list, which was fine while
   * the list fitted. When the list stopped fitting the end of it was cut off —
   * so the two controls you reach for when a screen has gone wrong were the two
   * the screen would not show you.
   *
   * A pinned destination is outside the scroll region, so no number of
   * destinations above it can push it off.
   */
  pinned?: true;
}

/**
 * Group names carry the theme quietly, as the design system asks: Ledger is
 * where the record lives. The chrome stays plain — Settings is Settings.
 */
export const DESTINATIONS: Destination[] = [
  { id: 'home', label: 'Home', group: 'Overview', icon: Icon.home },
  { id: 'chat', label: 'Chat', group: 'Overview', icon: Icon.chat },
  /**
   * The owner's own list, under Overview rather than Ledger (ledger #132).
   *
   * The Ledger group is *her* record — what she ran, what she keeps, what she
   * watched. This is the one list on the dashboard that belongs to the owner,
   * and it is looked at daily, which is what Overview is for.
   */
  { id: 'todos', label: 'To do', group: 'Overview', icon: Icon.check },
  { id: 'approvals', label: 'Approvals', group: 'Overview', icon: Icon.seal },
  /** Tools, skills and endpoints — what the owner has taught her to reach. */
  { id: 'tools', label: 'Tools', group: 'Overview', icon: Icon.tools },
  /** Workflows — programs of nodes that run on this PC (D-149). */
  { id: 'workflows', label: 'Workflows', group: 'Overview', icon: Icon.flow },
  /** Overlays — panels over other apps, kept to open again (D-150). */
  { id: 'overlays', label: 'Overlays', group: 'Overview', icon: Icon.overlay },

  /**
   * Automations, and everything else that runs without being asked: the
   * built-in jobs, the owner's own, and the reminders, follow-ups and watches
   * waiting on the clock.
   */
  { id: 'jobs', label: 'Jobs', group: 'Ledger', icon: Icon.clock },
  /**
   * The digest archive, under Ledger because that is what it is.
   *
   * Home absorbs *today's* digest. What was missing is every other day — a
   * message scrolled past at 07:30 is not a record, and the quiet mornings,
   * which are most of them, left no trace at all.
   */
  { id: 'digest', label: 'Mornings', group: 'Ledger', icon: Icon.sun },
  /**
   * The Library, beside Links — the two places things are kept.
   *
   * Links are addresses, and this is the files. Until it existed, anything she
   * wrote to disk was findable only by knowing the path.
   */
  { id: 'library', label: 'Library', group: 'Ledger', icon: Icon.book },
  { id: 'links', label: 'Links', group: 'Ledger', icon: Icon.link },
  { id: 'logs', label: 'Logs', group: 'Ledger', icon: Icon.logs },

  { id: 'settings', label: 'Settings', group: null, icon: Icon.gear, pinned: true },
];

const IDS = new Set(DESTINATIONS.map((d) => d.id));

/**
 * The two that can never be taken off the rail.
 *
 * Home is where every other route falls back to, and Settings is where the
 * switch that hid things lives — hiding it would be a one-way door. A setting
 * that can strand you is a setting nobody dares use.
 */
export const ALWAYS_SHOWN: ViewId[] = ['home', 'settings'];

/** Every destination the owner is allowed to hide, in rail order. */
export function hideable(): Destination[] {
  return DESTINATIONS.filter((d) => !ALWAYS_SHOWN.includes(d.id));
}

/**
 * Hidden means off the rail, not gone.
 *
 * ⌘K still lists it, `g x` still goes there, and a link into it still works.
 * The rail is a shortcut bar, and this is the owner saying which shortcuts they
 * want — not which parts of the product exist.
 */
function shown(hidden: readonly string[]): Destination[] {
  return DESTINATIONS.filter(
    (d) => ALWAYS_SHOWN.includes(d.id) || !hidden.includes(d.id),
  );
}

/** The hash, split into a destination and an optional id. */
export function currentRoute(hash: string = window.location.hash): { view: ViewId; id: string | null; query: string | null } {
  // The query string is split off before matching, so a link that carries one
  // still lands on its screen rather than silently falling back to Home, and
  // is handed to the view as `query` (the workflow page reads ?run=1 there).
  const bare = hash.replace(/^#\/?/, '');
  const at = bare.indexOf('?');
  const path = at >= 0 ? bare.slice(0, at) : bare;
  const query = at >= 0 ? bare.slice(at + 1) : null;
  const [head, tail] = path.split('/');
  const view = (head ?? '') as ViewId;
  return { view: IDS.has(view) ? view : 'home', id: tail ?? null, query };
}

export function currentView(hash: string = window.location.hash): ViewId {
  return currentRoute(hash).view;
}

export function go(id: ViewId, sub?: string): void {
  window.location.hash = sub ? `#/${id}/${sub}` : `#/${id}`;
}

/**
 * Grouped for rendering, preserving declaration order.
 *
 * Pinned destinations are not here — they are rendered by the rail's foot, and a
 * destination in both places would be two buttons for one screen.
 */
export function grouped(hidden: readonly string[] = []): { group: NavGroup; items: Destination[] }[] {
  const out: { group: NavGroup; items: Destination[] }[] = [];
  for (const dest of shown(hidden)) {
    if (dest.pinned) continue;
    const last = out.at(-1);
    if (last && last.group === dest.group) last.items.push(dest);
    else out.push({ group: dest.group, items: [dest] });
  }
  return out;
}

/** The destinations the rail keeps in its foot, in declaration order. */
export function pinned(): Destination[] {
  return DESTINATIONS.filter((d) => d.pinned === true);
}

/** A group with every one of its destinations hidden draws no heading. */
export function groupsWithItems(
  hidden: readonly string[] = [],
): { group: NavGroup; items: Destination[] }[] {
  return grouped(hidden).filter((g) => g.items.length > 0);
}
