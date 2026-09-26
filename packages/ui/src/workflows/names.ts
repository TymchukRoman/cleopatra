/**
 * Names for new workflows, apart from the canvas model so the list screen can
 * use them without bringing the model into the main bundle.
 */

/** `stem`, or `stem-2`, `stem-3`… when it is taken, within the forty characters a name may have. */
export function freeName(stem: string, taken: ReadonlySet<string>): string {
  let name = stem.slice(0, 40);
  for (let i = 2; taken.has(name); i++) name = `${stem.slice(0, 40 - String(i).length - 1)}-${i}`;
  return name;
}
