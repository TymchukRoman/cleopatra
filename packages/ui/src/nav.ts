/**
 * Navigation (Design §4, D-20).
 *
 * Nine destinations in three groups, and counting. "Exactly six" left two
 * specified surfaces homeless — job *definitions* (Tasks shows runs) and the
 * Digest, which Home absorbs — so the rail grew and gained grouping to stay
 * scannable. Links earned one the same way: a feature with no destination is a
 * feature nobody can reach, which is a mistake this project has already made
 * once at scale.
 *
 * Routing is a hash, not a router library. One user, eight screens, no nesting
 * past one level: a dependency here would be more machinery than navigation.
 */

export type ViewId =
  | 'home' | 'chat' | 'approvals' | 'tools'
  | 'projects'
  | 'tasks' | 'jobs' | 'memory' | 'links' | 'logs'
  | 'settings';

export interface Destination {
  id: ViewId;
  label: string;
  group: 'Operate' | 'Build' | 'Inspect' | null;
}

export const DESTINATIONS: Destination[] = [
  { id: 'home', label: 'Home', group: 'Operate' },
  { id: 'chat', label: 'Chat', group: 'Operate' },
  { id: 'approvals', label: 'Approvals', group: 'Operate' },
  { id: 'tools', label: 'Tools', group: 'Operate' },
  { id: 'projects', label: 'Projects', group: 'Build' },
  { id: 'tasks', label: 'Tasks', group: 'Inspect' },
  { id: 'jobs', label: 'Jobs', group: 'Inspect' },
  { id: 'memory', label: 'Memory', group: 'Inspect' },
  { id: 'links', label: 'Links', group: 'Inspect' },
  { id: 'logs', label: 'Logs', group: 'Inspect' },
  { id: 'settings', label: 'Settings', group: null },
];

const IDS = new Set(DESTINATIONS.map((d) => d.id));

export function currentView(hash: string = window.location.hash): ViewId {
  const id = hash.replace(/^#\/?/, '') as ViewId;
  return IDS.has(id) ? id : 'home';
}

export function go(id: ViewId): void {
  window.location.hash = `#/${id}`;
}

/** Grouped for rendering, preserving declaration order. */
export function grouped(): { group: string | null; items: Destination[] }[] {
  const out: { group: string | null; items: Destination[] }[] = [];
  for (const dest of DESTINATIONS) {
    const last = out.at(-1);
    if (last && last.group === dest.group) last.items.push(dest);
    else out.push({ group: dest.group, items: [dest] });
  }
  return out;
}
