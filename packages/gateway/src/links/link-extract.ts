import { z } from 'zod';
import { defineExtract, type ExtractSchema } from '../mcp/extract.js';

/**
 * What a pasted link is allowed to become (Concerns §2).
 *
 * Classifying a link means *fetching* it, which means the answer is shaped by a
 * page Cleopatra did not write. So it crosses the same boundary as anything else
 * from the open web, and the schema is built to make the obvious mistakes
 * impossible rather than discouraged.
 *
 * **`icon` is an enum, never a string.** A URL there would be two problems at
 * once: an asset the artifact CSP blocks anyway, and a field whose contents an
 * attacker-authored page chooses. An enum can only ever name something we ship.
 *
 * **There is no description field.** It is the field everyone wants and it is
 * exactly the prose channel `defineExtract` refuses — a paragraph of
 * page-authored text, rendered in the owner's dashboard, right where they are
 * deciding whether to trust it.
 */

export const LINK_CATEGORIES = [
  'dev', 'docs', 'design', 'infra', 'ai', 'finance', 'social', 'media',
  'shopping', 'reference', 'work', 'personal', 'unsorted',
] as const;

export type LinkCategory = (typeof LINK_CATEGORIES)[number];

/**
 * Named glyphs we render ourselves.
 *
 * Deliberately small. A long list is a list nobody keeps consistent, and every
 * entry has to exist in the UI or it renders as nothing.
 */
export const LINK_ICONS = [
  'code', 'book', 'palette', 'server', 'spark', 'chart',
  'people', 'play', 'cart', 'bookmark', 'briefcase', 'home', 'globe',
] as const;

export type LinkIcon = (typeof LINK_ICONS)[number];

export interface LinkExtractShape {
  category: LinkCategory;
  /** The product or site, in its own words: "GitHub", "Figma". */
  service: string;
  icon: LinkIcon;
  /** What the owner will read in the list. Short by construction. */
  title: string;
}

export const LinkExtract: ExtractSchema<LinkExtractShape> = defineExtract(
  'link',
  z.object({
    category: z.enum(LINK_CATEGORIES),
    service: z.string().max(60),
    icon: z.enum(LINK_ICONS),
    title: z.string().max(120),
  }),
);

/** The icon each category falls back to when classification does not happen. */
export const CATEGORY_ICON: Record<LinkCategory, LinkIcon> = {
  dev: 'code',
  docs: 'book',
  design: 'palette',
  infra: 'server',
  ai: 'spark',
  finance: 'chart',
  social: 'people',
  media: 'play',
  shopping: 'cart',
  reference: 'bookmark',
  work: 'briefcase',
  personal: 'home',
  unsorted: 'globe',
};
