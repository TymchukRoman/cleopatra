/**
 * Working out what a document is, from what it says (D-86, ledger #239).
 *
 * Cleo has had `read_document` since Phase 1 and a local vision model since
 * ledger #119 — so the *text* of a scan has been reachable for months and
 * nothing has ever done anything with it. There is no inbox, no filing, and the
 * only way to find last year's insurance renewal is to remember what you called
 * the file.
 *
 * ## The document's date, not the scan's
 *
 * The part every filing system underrates and the reason this module exists.
 * A bill scanned in March is a *January* bill, and a system that files it under
 * March has quietly destroyed the one ordering that makes an archive useful.
 * Everything else here — the type, the correspondent — is a convenience; this
 * is the feature.
 *
 * ## Heuristics, and they say when they are guessing
 *
 * No model. A local vision model already turns the pixels into text and that is
 * the expensive, uncertain step; deciding "this says invoice, so it is one" does
 * not need a second one, and a model asked to classify a document it has been
 * told to obey is a prompt-injection surface for no gain.
 *
 * Every function returns a confidence and callers are expected to honour it.
 * A filing system that is confidently wrong is worse than one that puts things
 * in a pile, because the pile is visibly a pile.
 */

export type DocKind =
  | 'invoice' | 'receipt' | 'statement' | 'letter'
  | 'contract' | 'insurance' | 'medical' | 'tax' | 'other';

export interface Guess<T> {
  value: T;
  /** 0–1. Below `SURE` the caller should file it as unsorted and say so. */
  confidence: number;
  /** The text this was read from, for a person checking. Bounded. */
  because: string;
}

/** Below this, a guess is a guess and the document goes in the pile. */
export const SURE = 0.6;

/* ────────────────────────────── the date ─────────────────────────────── */

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};

/** Cheap plausibility: a real document date, not a phone number or a total. */
function plausible(y: number, m: number, d: number): boolean {
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  // Nothing before the invention of the scanner, nothing far in the future.
  return y >= 1990 && y <= new Date().getFullYear() + 2;
}

const iso = (y: number, m: number, d: number): string =>
  `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

/**
 * Every date the text appears to contain, in the order found.
 *
 * Three shapes, and the ambiguous one is deliberately excluded: `03/04/2026` is
 * March in one country and April in another, and a filing system that silently
 * picks one is wrong half the time in a way nobody notices for a year. A
 * numeric day/month pair is only read when one of the two is above twelve and
 * therefore cannot be a month.
 */
export function datesIn(text: string): string[] {
  const found: string[] = [];
  const seen = new Set<string>();
  const keep = (y: number, m: number, d: number): void => {
    if (!plausible(y, m, d)) return;
    const stamp = iso(y, m, d);
    if (seen.has(stamp)) return;
    seen.add(stamp);
    found.push(stamp);
  };

  // 2026-01-14, and 14/01/2026 or 01/14/2026 where it cannot be ambiguous.
  for (const m of text.matchAll(/\b(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})\b/g)) {
    keep(Number(m[1]), Number(m[2]), Number(m[3]));
  }
  for (const m of text.matchAll(/\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})\b/g)) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    const year = Number(m[3]);
    if (a > 12 && b <= 12) keep(year, b, a);
    else if (b > 12 && a <= 12) keep(year, a, b);
    // Both twelve or under: genuinely ambiguous, and guessing is worse than
    // having no date at all.
  }

  // 14 January 2026, Jan 14 2026, 14th Jan 2026.
  const named = new RegExp(
    '\\b(?:(\\d{1,2})(?:st|nd|rd|th)?\\s+)?'
    + '(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*'
    + '\\.?\\s+(?:(\\d{1,2})(?:st|nd|rd|th)?,?\\s+)?(\\d{4})\\b',
    'gi',
  );
  for (const m of text.matchAll(named)) {
    const day = Number(m[1] ?? m[3]);
    const month = MONTHS[(m[2] ?? '').toLowerCase()];
    const year = Number(m[4]);
    if (day && month) keep(year, month, day);
  }

  return found;
}

/**
 * The date the document is *about*.
 *
 * Prefers one that a label points at — "Invoice date:", "Issued", "Statement
 * period" — because a document is full of dates and only one of them is its
 * own. Falling back to the earliest plausible date is a deliberate choice: a
 * bill's own date comes before its due date, and filing under the due date puts
 * January's bill in February.
 */
export function documentDate(text: string): Guess<string> | null {
  const labelled = new RegExp(
    '(invoice date|date of issue|issued|statement date|date|dated|bill date)'
    + '[^\\p{L}\\d]{0,12}([^\\n]{0,32})',
    'giu',
  );

  for (const match of text.matchAll(labelled)) {
    const dates = datesIn(match[2] ?? '');
    if (dates[0]) {
      return {
        value: dates[0],
        confidence: 0.9,
        because: `${match[1]}: ${dates[0]}`,
      };
    }
  }

  const all = datesIn(text);
  if (all.length === 0) return null;

  const earliest = [...all].sort()[0]!;
  return {
    value: earliest,
    // No label to stand on. Usable, and the caller is told it is a guess.
    confidence: all.length === 1 ? 0.7 : 0.45,
    because: all.length === 1
      ? 'the only date in it'
      : `the earliest of ${all.length} dates in it`,
  };
}

/* ────────────────────────────── the type ─────────────────────────────── */

/**
 * Ordered, and the order is the rule.
 *
 * The first match wins, so the more specific words come first: a car insurance
 * renewal says "policy" *and* "total due", and filing it as an invoice would be
 * technically defensible and useless.
 */
const KINDS: { kind: DocKind; words: RegExp }[] = [
  { kind: 'insurance', words: /\b(policy number|policyholder|insured|premium|no claims)\b/i },
  { kind: 'tax', words: /\b(tax return|hmrc|p60|p45|taxable income|vat return)\b/i },
  { kind: 'medical', words: /\b(patient|prescription|diagnosis|nhs number|dosage)\b/i },
  { kind: 'contract', words: /\b(agreement|hereby agrees|terms and conditions|signatur)\b/i },
  { kind: 'statement', words: /\b(statement|opening balance|closing balance|account summary)\b/i },
  { kind: 'invoice', words: /\b(invoice|amount due|payment due|bill to|vat)\b/i },
  { kind: 'receipt', words: /\b(receipt|thank you for your (?:order|purchase)|change due|subtotal)\b/i },
  { kind: 'letter', words: /\b(dear (?:sir|madam|mr|mrs|ms)|yours (?:sincerely|faithfully))\b/i },
];

export function kindOf(text: string): Guess<DocKind> {
  for (const { kind, words } of KINDS) {
    const hit = words.exec(text);
    if (hit) {
      return { value: kind, confidence: 0.75, because: hit[0].slice(0, 60) };
    }
  }
  // Not a failure. Most paper is not one of eight things, and 'other' with a
  // low confidence is the honest answer.
  return { value: 'other', confidence: 0.2, because: 'nothing recognisable' };
}

/* ────────────────────────── who it is from ───────────────────────────── */

/**
 * Who sent it, guessed from the top of the page.
 *
 * A letterhead is nearly always the first substantial line, and nearly always
 * short. This is the weakest of the three guesses and is scored accordingly —
 * it is a convenience, and a wrong correspondent costs a search rather than a
 * lost document.
 */
export function correspondentIn(text: string): Guess<string> | null {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

  for (const line of lines.slice(0, 6)) {
    // Skip anything that is plainly not a name: dates, numbers, addresses.
    if (/\d{4}/.test(line)) continue;
    if (line.length < 3 || line.length > 60) continue;
    if (/^(invoice|receipt|statement|dear|to|from|page)\b/i.test(line)) continue;
    return { value: line, confidence: 0.5, because: 'the first line that reads like a name' };
  }
  return null;
}

/* ───────────────────────────── the filing ────────────────────────────── */

export interface Filed {
  /** `documents/2026/invoice` — year first, because that is how paper is looked for. */
  folder: string;
  kind: DocKind;
  /** Null when nothing plausible was found; the caller files it undated. */
  date: string | null;
  correspondent: string | null;
  /** True when every guess cleared `SURE`. Otherwise: the pile, and say so. */
  sorted: boolean;
  /** What each guess stood on, for a person checking the machine's work. */
  because: string[];
}

/**
 * Where a document should go, and how sure the machine is.
 *
 * `sorted: false` is a first-class outcome. A filing system that is confidently
 * wrong is worse than one that puts things in a pile, because the pile is
 * visibly a pile and a wrong folder is invisible until the day it matters.
 */
export function fileIt(text: string): Filed {
  const date = documentDate(text);
  const kind = kindOf(text);
  const who = correspondentIn(text);

  const year = date && date.confidence >= SURE ? date.value.slice(0, 4) : 'undated';
  const sorted = (date?.confidence ?? 0) >= SURE && kind.confidence >= SURE;

  return {
    folder: sorted ? `documents/${year}/${kind.value}` : 'documents/unsorted',
    kind: kind.value,
    date: date && date.confidence >= SURE ? date.value : null,
    correspondent: who && who.confidence >= 0.4 ? who.value : null,
    sorted,
    because: [
      date ? `date — ${date.because}` : 'no date found',
      `type — ${kind.because}`,
      ...(who ? [`from — ${who.because}`] : []),
    ],
  };
}
