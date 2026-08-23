import { z } from 'zod';

/**
 * The boundary between untrusted content and everything else (Concerns §2).
 *
 * Under D-02, the read/act split is not one control among several — it is the
 * whole defence. Fetched text is read in a container by a profile with no host
 * execution, and what leaves is a **structured extract**.
 *
 * The failure this file exists to prevent is subtle and extremely easy to commit:
 * someone adds a `summary: z.string()` field because a summary is obviously useful,
 * and the extract silently becomes a raw-text channel wearing a schema. Everything
 * still typechecks. Every test still passes. The boundary is gone.
 *
 * So schemas are validated at *definition* time: every string must carry a bound,
 * and the bound must be small enough that the field cannot hold prose. A field that
 * needs to be longer than that is not an extract field — it is content, and content
 * does not cross.
 */

/** Above this, a "bounded" string is just prose with a ceiling. */
export const MAX_EXTRACT_STRING = 2048;

export class UnboundedField extends Error {
  constructor(path: string, detail: string) {
    super(
      `Extract field "${path}" ${detail}. Every string crossing the untrusted ` +
        `boundary must be bounded to ${MAX_EXTRACT_STRING} characters or fewer — ` +
        `an unbounded string is a prose channel, not a typed field (Concerns §2).`,
    );
    this.name = 'UnboundedField';
  }
}

export class TaintError extends Error {
  constructor(name: string, detail: string) {
    super(`Extract "${name}" refused at the boundary: ${detail}`);
    this.name = 'TaintError';
  }
}

/** Walks a schema and throws on the first string that could carry prose. */
function assertBounded(schema: z.ZodType, path: string): void {
  const def = (schema as unknown as { def: { type: string } }).def;

  switch (def.type) {
    case 'string': {
      const checks = (schema as unknown as { def: { checks?: { _zod?: { def?: { check?: string; maximum?: number } } }[] } })
        .def.checks ?? [];
      const max = checks
        .map((c) => c._zod?.def)
        .find((d) => d?.check === 'max_length' || d?.check === 'length_equals')?.maximum;

      if (max === undefined) throw new UnboundedField(path, 'has no maximum length');
      if (max > MAX_EXTRACT_STRING) {
        throw new UnboundedField(path, `allows ${max} characters`);
      }
      return;
    }

    case 'object': {
      const shape = (schema as unknown as { def: { shape: Record<string, z.ZodType> } }).def.shape;
      for (const [key, child] of Object.entries(shape)) {
        assertBounded(child, path ? `${path}.${key}` : key);
      }
      return;
    }

    case 'array':
      assertBounded((schema as unknown as { def: { element: z.ZodType } }).def.element, `${path}[]`);
      return;

    case 'optional':
    case 'nullable':
    case 'default':
      assertBounded((schema as unknown as { def: { innerType: z.ZodType } }).def.innerType, path);
      return;

    // Enums, numbers, booleans, dates and literals are bounded by construction.
    default:
      return;
  }
}

export interface ExtractSchema<T> {
  name: string;
  schema: z.ZodType<T>;
}

/**
 * Declares a schema for data crossing out of the untrusted tier.
 *
 * Throws at definition time — i.e. at import, i.e. at the first test run — so an
 * unbounded field can never reach production.
 */
export function defineExtract<T>(name: string, schema: z.ZodType<T>): ExtractSchema<T> {
  assertBounded(schema, '');
  return { name, schema };
}

/**
 * Refuses any key the schema did not declare, at every depth.
 *
 * Two attempts at this are worth recording, because the first was wrong in a way
 * that typechecked and passed:
 *
 *   `.strict()` applies to the object it is called on and nothing beneath it. A
 *   search extract shaped `{ hits: [{ title, url }] }` was therefore strict about
 *   `hits` and wide open about what each hit contained — a `snippet` field full of
 *   attacker-chosen prose was silently *stripped*, and the refusal is the whole
 *   mechanism.
 *
 *   Rebuilding the schema with strict objects all the way down fixed that and
 *   quietly discarded every check on the way: `z.array(...).max(10)` came back as
 *   an unbounded array. Trading a bound for a strictness is not a fix.
 *
 * So the check walks the DATA against the schema and refuses undeclared keys,
 * leaving the schema itself — and every bound on it — exactly as declared.
 */
function assertNoUnknownKeys(schema: z.ZodType, data: unknown, path: string): void {
  const def = (schema as unknown as { def: { type: string } }).def;

  switch (def.type) {
    case 'object': {
      if (data === null || typeof data !== 'object' || Array.isArray(data)) return;
      const shape = (schema as unknown as { def: { shape: Record<string, z.ZodType> } }).def.shape;

      for (const key of Object.keys(data as Record<string, unknown>)) {
        const child = shape[key];
        if (!child) {
          throw new TaintError(
            path || '(root)',
            `undeclared field "${path ? `${path}.${key}` : key}" — a tool returning ` +
              `more than it promised is how prose gets across the boundary`,
          );
        }
        assertNoUnknownKeys(child, (data as Record<string, unknown>)[key], path ? `${path}.${key}` : key);
      }
      return;
    }

    case 'array': {
      if (!Array.isArray(data)) return;
      const element = (schema as unknown as { def: { element: z.ZodType } }).def.element;
      data.forEach((item, i) => assertNoUnknownKeys(element, item, `${path}[${i}]`));
      return;
    }

    case 'optional':
    case 'nullable':
    case 'default': {
      if (data === undefined || data === null) return;
      assertNoUnknownKeys((schema as unknown as { def: { innerType: z.ZodType } }).def.innerType, data, path);
      return;
    }

    default:
      return;
  }
}

export function crossBoundary<T>(extract: ExtractSchema<T>, data: unknown): T {
  // Undeclared keys first, so "you sent me something I did not ask for" is
  // reported as exactly that rather than as a shape mismatch further in.
  assertNoUnknownKeys(extract.schema, data, '');

  const parsed = extract.schema.safeParse(data);
  if (!parsed.success) {
    throw new TaintError(
      extract.name,
      parsed.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; '),
    );
  }
  return parsed.data as T;
}

/** The shape a fetched page is allowed to become on the other side. */
export interface PageExtractShape {
  url: string;
  title: string;
  headline?: string | undefined;
  wordCount: number;
  fetchedAt: string;
  contentType: 'html' | 'pdf' | 'text' | 'unknown';
}

/** The extract a fetched web page is allowed to become. */
export const PageExtract: ExtractSchema<PageExtractShape> = defineExtract(
  'page',
  z.object({
    url: z.string().max(2048),
    title: z.string().max(300),
    /** Bounded hard: enough to identify a page, never enough to carry a payload. */
    headline: z.string().max(500).optional(),
    wordCount: z.number().int().nonnegative(),
    fetchedAt: z.string().max(40),
    contentType: z.enum(['html', 'pdf', 'text', 'unknown']),
  }),
);

/** One search hit. Bounded hard: enough to choose a link, never enough to instruct. */
export interface SearchHitShape {
  title: string;
  url: string;
}

export interface SearchExtractShape {
  query: string;
  hits: SearchHitShape[];
  fetchedAt: string;
}

/**
 * The extract a web search is allowed to become.
 *
 * No snippets. A result snippet is attacker-chosen prose in a field that exists to
 * be read — the single most convenient injection channel a search tool can offer,
 * and the reason `defineExtract` refuses unbounded strings at all. A title and a
 * URL are enough to decide what to open; the page itself is then fetched under a
 * profile that cannot act.
 */
export const SearchExtract: ExtractSchema<SearchExtractShape> = defineExtract(
  'search',
  z.object({
    query: z.string().max(400),
    hits: z.array(z.object({
      title: z.string().max(300),
      url: z.string().max(2048),
    })).max(10),
    fetchedAt: z.string().max(40),
  }),
);
