/**
 * Tags the owner writes themselves (issue 4).
 *
 * The category is the model's guess and there is exactly one of it. A tag is the
 * owner's own word and there can be several — "read-later", "for the boiler
 * job", "steal this layout". Those are the things a classifier cannot know,
 * which is the whole reason to be able to type them.
 *
 * **A tag is owner-authored, always.** Nothing the classifier returns may become
 * one: a fetched page is attacker-authored text, and the extract is typed fields
 * only precisely so nothing free-form crosses that boundary (Concerns §2). A tag
 * field fed by a page would be a smuggling channel wearing a friendly name, so
 * `LinkExtract` has no tag field and a test asserts it never grows one.
 */

/** Tags per link, and characters per tag. */
const MAX_TAGS = 20;
const MAX_LENGTH = 40;

/**
 * Turns whatever was typed into a clean list.
 *
 * Accepts a string because that is what a comma-separated form field sends, and
 * an array because that is what a tool call or a second UI would send. One
 * function so the two cannot disagree about what a tag is.
 */
export function normaliseTags(input: string | string[] | null | undefined): string[] {
  if (input === null || input === undefined) return [];

  const raw = Array.isArray(input) ? input : input.split(',');
  const out: string[] = [];
  const seen = new Set<string>();

  for (const candidate of raw) {
    const tag = String(candidate).trim().slice(0, MAX_LENGTH);
    if (!tag) continue;

    // Case-insensitively unique, first spelling wins. "Boiler, boiler" is one
    // tag typed twice, and a list showing it twice looks broken rather than
    // precise.
    const key = tag.toLowerCase();
    if (seen.has(key)) continue;

    seen.add(key);
    out.push(tag);
    if (out.length >= MAX_TAGS) break;
  }
  return out;
}
