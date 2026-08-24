import type { ReactElement } from 'react';
import { Icon } from './design/icons.js';

/**
 * Navigation (Design §4, D-20 as amended).
 *
 * Twelve destinations in four groups. "Exactly six" left two specified surfaces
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
 * Routing is a hash, not a router library, with one optional segment for the
 * project page: `#/projects/<id>`. One user, twelve screens, one level of
 * nesting — a router dependency here would be more machinery than navigation.
 */

export type ViewId =
  | 'home' | 'chat' | 'approvals' | 'tools'
  | 'projects' | 'repos'
  | 'tasks' | 'jobs' | 'memory' | 'links' | 'logs'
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
  { id: 'approvals', label: 'Approvals', group: 'Overview', icon: Icon.seal },

  { id: 'projects', label: 'Projects', group: 'Build', icon: Icon.project },
  { id: 'repos', label: 'Repos', group: 'Build', icon: Icon.repo },
  { id: 'tools', label: 'Tools', group: 'Build', icon: Icon.tools },

  { id: 'tasks', label: 'Tasks', group: 'Ledger', icon: Icon.tasks },
  { id: 'jobs', label: 'Jobs', group: 'Ledger', icon: Icon.clock },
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
