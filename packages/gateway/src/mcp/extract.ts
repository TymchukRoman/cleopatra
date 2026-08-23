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
 * Validates data leaving the sandbox.
 *
 * `strict` matters as much as the bounds: a tool returning more fields than it
 * promised is the other way prose gets across, and Zod strips unknown keys by
 * default rather than complaining. Here an undeclared field is a refusal.
 *
 * Nothing is truncated. Truncating an over-long field would let the first two
 * thousand characters of an injection through, which is not meaningfully better
 * than letting all of it through.
 */
export function crossBoundary<T>(extract: ExtractSchema<T>, data: unknown): T {
  const strict = extract.schema instanceof z.ZodObject
    ? (extract.schema as unknown as z.ZodObject<z.ZodRawShape>).strict()
    : extract.schema;

  const parsed = strict.safeParse(data);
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
