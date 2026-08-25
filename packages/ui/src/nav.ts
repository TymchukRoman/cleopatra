import type { ReactElement } from 'react';
import { Icon } from './design/icons.js';

/**
 * Navigation (Design §4, D-20 as amended).
 *
 * Sixteen destinations in four groups. "Exactly six" left two specified surfaces
 * homeless — job *definitions* (Tasks shows runs) and the Digest, which Home
 * absorbs — and Tools, Repos and Links each earned one by being a feature
 * rather than a panel. Grouping is what keeps twelve scannable; a feature with
 * no destination is a feature nobody can reach.
 *
 * Projects and Repos are deliberately separate destinations rather than one.
 * A repo is a folder agents may write in; a project is the workspace built
 * around a piece of work, which may point at several repos, or none. They were
 * briefly the same word and it made both of them unfindable.
 *
 * Routing is a hash, not a router library, with one optional segment used by
 * the project page (`#/projects/<id>`) and by search (`#/search/<query>`, so a
 * search survives a reload and can be linked to). One user, sixteen screens,
 * one level of nesting — a router dependency here would be more machinery than
 * navigation.
 */

export type ViewId =
  | 'home' | 'chat' | 'approvals' | 'search' | 'tools'
  | 'projects' | 'repos'
  | 'tasks' | 'jobs' | 'watches' | 'digest' | 'library' | 'memory' | 'links' | 'logs'
  | 'settings';

export type NavGroup = 'Overview' | 'Build' | 'Ledger' | null;

export interface Destination {
  id: ViewId;
  label: string;
  group: NavGroup;
  icon: () => ReactElement;
}

/**
 * Group names carry the theme quietly, as the design system asks: Ledger is
 * where the record lives. The chrome stays plain — Settings is Settings.
 */
export const DESTINATIONS: Destination[] = [
  { id: 'home', label: 'Home', group: 'Overview', icon: Icon.home },
  { id: 'chat', label: 'Chat', group: 'Overview', icon: Icon.chat },
  /**
   * Search is a destination as well as a keystroke (D-49).
   *
   * ⌘K reaches it faster and is how it will mostly be used, but a capability
   * that exists only as a shortcut is one that half the people who would want it
   * never discover. It sits under Overview because "where did I put that" is an
   * overview question, not a ledger one.
   */
  { id: 'search', label: 'Search', group: 'Overview', icon: Icon.search },
  { id: 'approvals', label: 'Approvals', group: 'Overview', icon: Icon.seal },

  { id: 'projects', label: 'Projects', group: 'Build', icon: Icon.project },
  { id: 'repos', label: 'Repos', group: 'Build', icon: Icon.repo },
  { id: 'tools', label: 'Tools', group: 'Build', icon: Icon.tools },

  /**
   * Renamed from "Tasks", which the owner asked the meaning of — fairly.
   *
   * A `task` is a durable queue row and only channel messages ever became one:
   * `TaskQueue.enqueue` is called from nowhere. So the screen listed a single
   * Telegram message while the real record of her work — chats, jobs, watches,
   * tool runs — lived in `activities` and had no destination at all.
   */
  { id: 'tasks', label: 'Activity', group: 'Ledger', icon: Icon.tasks },
  { id: 'jobs', label: 'Jobs', group: 'Ledger', icon: Icon.clock },
  /**
   * Watches, out of the tracker list and onto a screen of their own.
   *
   * They were a line of text inside Jobs, so there was no way to see when one
   * last looked or whether it still worked — and the normal state of a working
   * watch is silence, which is indistinguishable from a broken one without a
   * place to look.
   */
  { id: 'watches', label: 'Watches', group: 'Ledger', icon: Icon.eye },
  /**
   * The digest archive, under Ledger because that is what it is.
   *
   * Home absorbs *today's* digest, which is why this destination did not exist:
   * the header above used to say the Digest was homeless and Home took it in.
   * That is still true for today's. What was missing is every other day — a
   * message scrolled past at 07:30 is not a record, and the quiet mornings,
   * which are most of them, left no trace at all.
   */
  { id: 'digest', label: 'Mornings', group: 'Ledger', icon: Icon.sun },
  /**
   * The Library, beside Links and Memory — the three places things are kept.
   *
   * Links are addresses, Memory is what she has learned, and this is the files.
   * Until it existed, anything she wrote to disk was findable only by knowing
   * the path.
   */
  { id: 'library', label: 'Library', group: 'Ledger', icon: Icon.book },
  { id: 'memory', label: 'Memory', group: 'Ledger', icon: Icon.memory },
  { id: 'links', label: 'Links', group: 'Ledger', icon: Icon.link },
  { id: 'logs', label: 'Logs', group: 'Ledger', icon: Icon.logs },

  { id: 'settings', label: 'Settings', group: null, icon: Icon.gear },
];

const IDS = new Set(DESTINATIONS.map((d) => d.id));

/** The hash, split into a destination and an optional id. */
export function currentRoute(hash: string = window.location.hash): { view: ViewId; id: string | null } {
  const [head, tail] = hash.replace(/^#\/?/, '').split('/');
  const view = (head ?? '') as ViewId;
  return { view: IDS.has(view) ? view : 'home', id: tail ?? null };
}

export function currentView(hash: string = window.location.hash): ViewId {
  return currentRoute(hash).view;
}

export function go(id: ViewId, sub?: string): void {
  window.location.hash = sub ? `#/${id}/${sub}` : `#/${id}`;
}

/** Grouped for rendering, preserving declaration order. */
export function grouped(): { group: NavGroup; items: Destination[] }[] {
  const out: { group: NavGroup; items: Destination[] }[] = [];
  for (const dest of DESTINATIONS) {
    const last = out.at(-1);
    if (last && last.group === dest.group) last.items.push(dest);
    else out.push({ group: dest.group, items: [dest] });
  }
  return out;
}
