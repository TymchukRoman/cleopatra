/**
 * The same document, kept twice (D-114, ledger #279).
 *
 * Nothing noticed that the bank statement was filed in January and again in
 * March under a different name. The Library grows, the duplicate is found only
 * by a person scrolling, and the pile it makes is the reason people stop
 * trusting a document store.
 *
 * ## It proposes; it never removes
 *
 * A file wrongly called a duplicate and deleted is unrecoverable, and the whole
 * argument for the Library is that it is where things are safe. So this returns
 * candidates with how sure it is, the owner decides, and removal goes through
 * the same armed button every other deletion does (D-58).
 *
 * ## Three kinds of certainty, and only one of them is one
 *
 * Identical text is the same document — several thousand characters do not
 * coincide. Identical size, or the same name in two folders, are *worth
 * looking at* and nothing more. Presenting the second kind as the first is how
 * a tidying tool loses somebody's only copy of something.
 */

export interface LibraryFile {
  path: string;
  name: string;
  bytes: number;
  /** Extracted text where there is any. Empty for an image or an unread format. */
  text: string;
  modifiedAt: string;
}

export interface Duplicate {
  paths: string[];
  /** `certain` only for identical text. Everything else is a suggestion. */
  sure: 'certain' | 'maybe';
  /** What matched, in the owner's words. */
  why: string;
}

const extension = (name: string): string =>
  (/\.([a-zA-Z0-9]+)$/.exec(name)?.[1] ?? '').toLowerCase();

/**
 * Files that look like copies of each other.
 *
 * Grouped rather than paired: three copies of a statement is one finding with
 * three paths, not three findings. A list that reports the same document twice
 * is one nobody reads to the bottom of.
 */
export function duplicates(files: LibraryFile[]): Duplicate[] {
  const found: Duplicate[] = [];
  const spoken = new Set<string>();

  const group = (
    key: (f: LibraryFile) => string | null,
    sure: Duplicate['sure'],
    why: string,
  ): void => {
    const buckets = new Map<string, LibraryFile[]>();
    for (const file of files) {
      // Already reported as a stronger match. Saying it again under a weaker
      // heading is noise that makes the strong findings harder to see.
      if (spoken.has(file.path)) continue;
      const at = key(file);
      if (at === null) continue;
      buckets.set(at, [...(buckets.get(at) ?? []), file]);
    }

    for (const bucket of buckets.values()) {
      if (bucket.length < 2) continue;
      for (const file of bucket) spoken.add(file.path);
      found.push({ paths: bucket.map((f) => f.path), sure, why });
    }
  };

  /**
   * Identical text. The only thing worth calling certain.
   *
   * Trimmed, because a trailing newline is not a difference anybody means.
   * Empty text is skipped — every image and every unread format would otherwise
   * match every other one, burying the real findings on the very first run.
   */
  group(
    (f) => (f.text.trim().length > 0 ? `text:${f.text.trim()}` : null),
    'certain',
    'the same text, word for word',
  );

  // The same name in two folders. Usually a re-download, occasionally two
  // genuinely different things — hence a suggestion.
  group(
    (f) => (f.name.trim() ? `name:${f.name.trim().toLowerCase()}` : null),
    'maybe',
    'the same filename, filed in two places',
  );

  /**
   * The same size and the same kind.
   *
   * A coincidence at small sizes is entirely possible, and a zero-byte file
   * matches every other zero-byte file — so both are excluded rather than
   * offered as findings nobody can act on.
   */
  group(
    (f) => (f.bytes > 0 ? `size:${f.bytes}:${extension(f.name)}` : null),
    'maybe',
    'the same size and the same kind of file',
  );

  return found.sort((a, b) => (a.sure === b.sure ? 0 : a.sure === 'certain' ? -1 : 1));
}
