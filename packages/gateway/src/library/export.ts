/**
 * Getting everything out (D-110).
 *
 * The state repo (D-40) backs up a SQLite file. That is a **restore path**, not
 * an exit — the answer to "what if I stop using this" was "learn the schema",
 * and a personal workspace whose data cannot be read without itself is one that
 * has quietly become a hostage.
 *
 * So: Markdown and CSV, in a folder, opened by anything. No archive format, no
 * viewer, nothing to install. The same bargain the Library already makes.
 */

/** Built from a character code rather than an escape (D-89). */
const NEWLINE = String.fromCharCode(10);

/**
 * The index that makes a folder found in five years explain itself.
 *
 * Without it an export is a directory of CSVs whose provenance nobody can
 * establish, which is most of the way back to the problem it was solving.
 */
export function indexPage(files: { path: string; what: string }[], today: string): string {
  return [
    '# Everything Cleopatra had',
    '',
    `Exported ${today} by Cleopatra. Every file here is plain Markdown or CSV`
    + ' and opens in anything — a spreadsheet, a text editor, another notes app.'
    + ' Nothing here needs Cleopatra to read it.',
    '',
    ...(files.length === 0
      ? ['There was nothing to export.']
      : files.map((f) => `- \`${f.path}\` — ${f.what}`)),
    '',
  ].join(NEWLINE);
}
