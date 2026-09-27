import type { Priority } from './todo.js';

/**
 * Work that is tracked somewhere else (ledger #138).
 *
 * If anything is written down in another tool it is invisible here, so she
 * plans against a list that is always incomplete — and a planner working from
 * half the picture is worse than one working from none, because it looks
 * right.
 *
 * ## Paste, not an integration
 *
 * Every task manager exports, and every one of them exports one of two shapes:
 * a markdown checklist or a CSV. Reading those needs no account, no API key, no
 * OAuth dance and no third party in the path — which is the whole argument for
 * a self-hosted workspace. An integration per tool would be four credentials
 * and four things to break.
 *
 * ## It never invents a due date
 *
 * A date it could not read is left absent rather than guessed. An imported item
 * that quietly acquires "today" would be overdue by the evening and the owner
 * would have no idea why.
 */

export interface Importable {
  title: string;
  priority?: Priority;
  dueAt?: string;
  notes?: string;
}

/** `- [ ] Thing` and `* [x] Done thing`. Checked items are skipped. */
const CHECKLIST = /^\s*[-*+]\s*\[( |x|X)\]\s*(.+)$/;

/** `!!!`, `!!`, `!` or `p1`/`p2`/`p3` — the two conventions that exist. */
function priorityIn(text: string): { priority?: Priority; rest: string } {
  const bang = /(?:^|\s)(!{1,3})(?:\s|$)/.exec(text);
  const pn = /(?:^|\s)[pP]([123])(?:\s|$)/.exec(text);

  const level = bang ? bang[1]!.length : pn ? Number(pn[1]) : null;
  if (level === null) return { rest: text };

  const priority: Priority = level === 1 && bang ? 'could'
    : level === 3 && bang ? 'must'
      : level === 1 ? 'must'
        : level === 3 ? 'could'
          : 'should';

  return { priority, rest: text.replace(bang?.[0] ?? pn![0], ' ').trim() };
}

/** `due:2026-09-01` or a bare ISO date. Anything else is left alone. */
function dueIn(text: string): { dueAt?: string; rest: string } {
  const tagged = /(?:^|\s)due:(\d{4}-\d{2}-\d{2})(?:\s|$)/.exec(text);
  if (tagged) {
    return { dueAt: `${tagged[1]}T09:00:00`, rest: text.replace(tagged[0], ' ').trim() };
  }
  return { rest: text };
}

/**
 * A markdown checklist into importable items.
 *
 * Unchecked only: importing what somebody already finished fills the list with
 * work that is done, which is the fastest way to make a new list untrustworthy.
 */
export function fromChecklist(source: string): Importable[] {
  const out: Importable[] = [];

  for (const line of source.split(/\r?\n/)) {
    const match = CHECKLIST.exec(line);
    if (!match) continue;
    if (match[1] !== ' ') continue;

    const withPriority = priorityIn(match[2]!.trim());
    const withDue = dueIn(withPriority.rest);
    const title = withDue.rest.trim();
    if (!title) continue;

    out.push({
      title,
      ...(withPriority.priority ? { priority: withPriority.priority } : {}),
      ...(withDue.dueAt ? { dueAt: withDue.dueAt } : {}),
    });
  }
  return out;
}

/** Splits a CSV line, honouring quotes. */
function csvCells(line: string): string[] {
  const cells: string[] = [];
  let cell = '';
  let quoted = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') { cell += '"'; i += 1; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { cells.push(cell); cell = ''; }
    else cell += ch;
  }
  cells.push(cell);
  return cells.map((c) => c.trim());
}

/**
 * A CSV export into importable items.
 *
 * Column names rather than positions, because every tool orders them
 * differently and a positional reader turns a "notes" column into a title the
 * first time someone exports from a different app.
 */
export function fromCsv(source: string): Importable[] {
  const lines = source.split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2) return [];

  const headers = csvCells(lines[0]!).map((h) => h.toLowerCase());
  const find = (...names: string[]): number =>
    headers.findIndex((h) => names.some((n) => h === n || h.includes(n)));

  const titleAt = find('task', 'title', 'name', 'content', 'subject');
  if (titleAt === -1) return [];

  const dueAt = find('due', 'deadline', 'date');
  const priorityAt = find('priority', 'importance');
  const notesAt = find('note', 'description', 'detail');

  const out: Importable[] = [];
  for (const line of lines.slice(1)) {
    const cells = csvCells(line);
    const title = (cells[titleAt] ?? '').trim();
    if (!title) continue;

    const rawDue = dueAt === -1 ? '' : (cells[dueAt] ?? '').trim();
    // Only an unambiguous ISO date. "01/02" is a different day either side of
    // the Atlantic, and a wrong due date is worse than none.
    const iso = /^\d{4}-\d{2}-\d{2}/.test(rawDue) ? `${rawDue.slice(0, 10)}T09:00:00` : '';

    const rawPriority = priorityAt === -1 ? '' : (cells[priorityAt] ?? '').toLowerCase();
    const priority: Priority | undefined =
      /^(1|high|must|urgent)$/.test(rawPriority) ? 'must'
        : /^(3|low|could|someday)$/.test(rawPriority) ? 'could'
          : /^(2|medium|normal|should)$/.test(rawPriority) ? 'should'
            : undefined;

    out.push({
      title,
      ...(priority ? { priority } : {}),
      ...(iso ? { dueAt: iso } : {}),
      ...(notesAt !== -1 && cells[notesAt] ? { notes: cells[notesAt]! } : {}),
    });
  }
  return out;
}

/** Reads whichever shape was pasted. */
export function parseImport(source: string): Importable[] {
  const checklist = fromChecklist(source);
  if (checklist.length > 0) return checklist;
  return fromCsv(source);
}
