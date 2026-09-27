/**
 * A folder on this machine, watched (D-130, ledger #294).
 *
 * Every other watch mode is a URL. The inbox sweep (D-86) is a scheduled scan
 * rather than a watch, so "tell me when something lands in this folder" was
 * unavailable on the one machine Cleo actually runs on — which is the machine
 * the scanner, the browser and everything else put files onto.
 *
 * ## Names and counts, never contents
 *
 * A file dropped into a watched folder by anything other than the owner is
 * untrusted content, and a watch that read it would be a channel straight past
 * D-02 — one that fires on a schedule, with no prompt for anybody to inspect.
 * So the state is a count and a sorted list of names, and reading a file stays
 * `read_document`, behind the tiers, exactly as it already was.
 */

/** How many names an alert reads out before it stops being a sentence. */
const NAMED = 5;

/**
 * The folder as a comparable string.
 *
 * Sorted, because a filesystem promises no order and a watch that fired on
 * `readdir`'s mood would fire constantly and mean nothing.
 */
export function folderState(names: string[]): string {
  const sorted = [...names].sort();
  return `${sorted.length}:${sorted.join('|')}`;
}

const namesIn = (state: string): string[] => {
  const listed = state.slice(state.indexOf(':') + 1);
  return listed ? listed.split('|') : [];
};

export interface FolderVerdict {
  fired: boolean;
  state: string;
  message: string | null;
}

/**
 * Whether anything landed.
 *
 * **Only appearances.** A file the owner filed or deleted themselves firing an
 * alert is the watch reporting their own actions back at them, which is the
 * fastest way to make somebody turn a watch off.
 *
 * Nothing fires on the first look, or a folder with two hundred files in it
 * announces all of them the moment the watch is made.
 */
export function folderVerdict(names: string[], previous: string | null): FolderVerdict {
  const state = folderState(names);
  if (previous === null || previous === state) {
    return { fired: false, state, message: null };
  }

  const before = new Set(namesIn(previous));
  const arrived = [...names].sort().filter((n) => !before.has(n));
  if (arrived.length === 0) return { fired: false, state, message: null };

  const listed = arrived.slice(0, NAMED).join(', ');
  const rest = arrived.length > NAMED ? `, and ${arrived.length - NAMED} more` : '';

  return {
    fired: true,
    state,
    message: `${arrived.length} new: ${listed}${rest}.`,
  };
}
