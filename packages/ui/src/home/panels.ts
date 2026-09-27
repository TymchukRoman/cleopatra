/**
 * The panels Home is made of, and the owner's arrangement of them
 * (D-91, ledger #248).
 *
 * The rail became the owner's in D-76 and Home did not — which is the wrong way
 * round: Home is the screen they look at every day, and the rail is the one they
 * use to leave it. Somebody who never runs a repo does not want a panel about
 * repos above the thing they came for.
 *
 * ## Two panels cannot be hidden
 *
 * `now` and `firstSteps` both answer "is anything wrong, and what do I do about
 * it". Hiding those would produce a dashboard that looks calm during an
 * incident, which is the one state a dashboard must never be able to reach —
 * the same rule that keeps Home and Settings on the rail.
 *
 * Everything else is a preference, and the arrangement is validated on read so
 * a hand-edited settings row means the default rather than a blank screen.
 */

export interface Panel {
  id: string;
  label: string;
  /** One line, for the row in Settings. Never a paragraph. */
  about: string;
  /** True when it must always be drawn. */
  always?: boolean;
}

export const PANELS: Panel[] = [
  { id: 'away', label: 'While you were away', about: 'What happened since you last looked.' },
  { id: 'today', label: 'Today', about: 'The check-in, and how the week has been.' },
  {
    id: 'now', label: 'Needs you', always: true,
    about: 'Anything waiting on a decision, and anything that failed.',
  },
  {
    id: 'firstSteps', label: 'Getting started', always: true,
    about: 'What is not set up yet. Disappears once everything is.',
  },
  { id: 'working', label: 'Running now', about: 'What Cleo is doing at this moment.' },
  { id: 'pinned', label: 'Pinned', about: 'The handful of things you put on Home yourself.' },
  { id: 'lately', label: 'Lately', about: 'The last few things that ran.' },
];

export interface HomeLayout {
  hidden: string[];
  order: string[];
}

export const EMPTY_LAYOUT: HomeLayout = { hidden: [], order: [] };

/** A panel that may not be hidden, whatever a stored layout says. */
export function alwaysShown(id: string): boolean {
  return PANELS.find((p) => p.id === id)?.always === true;
}

/**
 * The panels to draw, in the owner's order.
 *
 * Unknown ids in a stored layout are ignored rather than drawn — a panel that
 * was removed from the product should not leave a hole in somebody's Home — and
 * panels the layout has never heard of are appended in their declared order, so
 * adding one to the product makes it appear rather than requiring everybody to
 * re-save their arrangement.
 */
export function arrange(layout: HomeLayout): Panel[] {
  const known = new Map(PANELS.map((p) => [p.id, p]));
  const hidden = new Set(layout.hidden.filter((id) => !alwaysShown(id)));

  const ordered: Panel[] = [];
  const placed = new Set<string>();

  for (const id of layout.order) {
    const panel = known.get(id);
    if (!panel || placed.has(id)) continue;
    placed.add(id);
    if (!hidden.has(id)) ordered.push(panel);
  }

  for (const panel of PANELS) {
    if (placed.has(panel.id)) continue;
    if (hidden.has(panel.id)) continue;
    ordered.push(panel);
  }

  return ordered;
}

/** Whether a given panel should be drawn at all. */
export function shows(layout: HomeLayout, id: string): boolean {
  return alwaysShown(id) || !layout.hidden.includes(id);
}
