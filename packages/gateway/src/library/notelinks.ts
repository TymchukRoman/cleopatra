/**
 * Notes that refer to each other (ledger #113).
 *
 * Nothing in the Library referred to anything else. A note about a trip and the
 * receipts from it were unconnected files in a flat list, so the only way to
 * get from one to the other was to remember both existed.
 *
 * ## Both syntaxes, because both are already in the files
 *
 * `[[wiki links]]` is what every notes tool writes and what someone moving a
 * vault in will already have. An ordinary markdown link to a *relative* path is
 * what a person writes by hand. Anything absolute or off-site is a source
 * rather than a note, and an image is an asset — neither is an edge.
 *
 * ## The backlink is the whole point
 *
 * Outgoing links are visible in the text; nobody writes the reverse by hand,
 * and it is the direction that answers "what did I already say about this".
 * Derived on read rather than stored, so a hand-edited file cannot leave a
 * stale edge behind — the files are the truth and this is a view of them.
 */

export interface Note {
  /** Normalised name: no folder, no extension, lowercased. */
  name: string;
  /** True when there is a real file, false when only something points at it. */
  exists: boolean;
  outgoing: string[];
  incoming: string[];
}

export type Graph = Map<string, Note>;

/** `notes/Kraków Trip.md` and `[[  Kraków Trip ]]` are the same note. */
function normalise(raw: string): string {
  return raw
    .trim()
    .replace(/\.(md|markdown|txt)$/i, '')
    .split(/[\\/]/)
    .at(-1)!
    .trim()
    .toLowerCase();
}

const WIKI = /\[\[([^\][|]+)(?:\|[^\]]*)?\]\]/g;
/** `[text](target)` but not `![alt](target)` — the `!` is an embed. */
const MARKDOWN = /(^|[^!])\[[^\]]*\]\(([^)\s]+)\)/g;

/** Fenced blocks are examples, not references. */
function stripCode(text: string): string {
  return text.replace(/```[\s\S]*?```/g, ' ').replace(/`[^`\n]*`/g, ' ');
}

export function parseLinks(text: string): string[] {
  const body = stripCode(text);
  const found: string[] = [];
  const seen = new Set<string>();

  const take = (raw: string): void => {
    const name = normalise(raw);
    if (!name || seen.has(name)) return;
    seen.add(name);
    found.push(name);
  };

  for (const m of body.matchAll(WIKI)) take(m[1]!);

  for (const m of body.matchAll(MARKDOWN)) {
    const target = m[2]!;
    // Off-site, absolute, or an anchor: somebody else's document, or a place
    // inside this one. Neither is a note-to-note edge.
    if (/^[a-z]+:/i.test(target) || target.startsWith('/') || target.startsWith('#')) continue;
    // An asset the note displays is not a note it refers to.
    if (/\.(png|jpe?g|gif|svg|webp|pdf|mp4|mp3)$/i.test(target)) continue;
    take(target);
  }

  return found;
}

export function buildGraph(files: { path: string; text: string }[]): Graph {
  const graph: Graph = new Map();

  const node = (name: string): Note => {
    const found = graph.get(name);
    if (found) return found;
    const made: Note = { name, exists: false, outgoing: [], incoming: [] };
    graph.set(name, made);
    return made;
  };

  // Every real file first, so `exists` is right even for one nothing points at.
  for (const file of files) node(normalise(file.path)).exists = true;

  for (const file of files) {
    const from = node(normalise(file.path));
    for (const target of parseLinks(file.text)) {
      if (target === from.name) continue;   // a note referring to itself is not an edge
      from.outgoing.push(target);
      // A link to a note that does not exist yet is kept: writing the link
      // before the note is how these tools are used, and the link is the
      // intention.
      node(target).incoming.push(from.name);
    }
  }

  return graph;
}

/**
 * Notes nothing points at.
 *
 * Not a defect — most notes are unlinked — but it is the list you want when
 * tidying, and there is no other way to get it.
 */
export function orphans(graph: Graph): string[] {
  return [...graph.values()]
    .filter((n) => n.exists && n.incoming.length === 0 && n.outgoing.length === 0)
    .map((n) => n.name)
    .sort();
}

/**
 * The notes most often referred to (D-97).
 *
 * What a collection is *about*, which is a question a flat file list cannot be
 * asked. Ordered by how many notes point at each, and a note nothing points at
 * is left out — a hub list padded with zeroes is a list of every note.
 */
export function hubs(graph: Graph): { name: string; incoming: number; outgoing: number }[] {
  return [...graph.values()]
    .filter((n) => n.incoming.length > 0)
    .map((n) => ({
      name: n.name,
      incoming: new Set(n.incoming).size,
      outgoing: new Set(n.outgoing).size,
    }))
    .sort((a, b) => b.incoming - a.incoming || a.name.localeCompare(b.name));
}

/**
 * Links pointing at notes that do not exist (D-97).
 *
 * The one genuinely actionable list the graph produces. Writing the link before
 * the note is how these tools are used, so a broken link is usually an
 * intention — and nothing else in the product will ever show you the ones you
 * did not get back to.
 *
 * Every note that points at it is named, not just the first: three notes
 * waiting on the same missing page is a different job from one.
 */
export function broken(graph: Graph): { name: string; from: string[] }[] {
  return [...graph.values()]
    .filter((n) => !n.exists && n.incoming.length > 0)
    .map((n) => ({ name: n.name, from: [...new Set(n.incoming)].sort() }))
    .sort((a, b) => b.from.length - a.from.length || a.name.localeCompare(b.name));
}
