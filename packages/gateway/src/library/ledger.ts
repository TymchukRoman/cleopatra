/**
 * A money ledger the owner feeds (D-93, ledger #251).
 *
 * Every product in this category reads a bank feed. Cleo cannot and should not:
 * a credentialed financial integration is exactly what the profile table
 * forbids, and it was ruled out explicitly when `http_request` was built. What
 * every bank *does* offer is a CSV export, and a CSV the owner downloaded and
 * dropped in is a file — no credential, no standing access, nothing to revoke.
 *
 * ## The useful half is not the total
 *
 * "You spent £412 on groceries" is a number nobody acts on. **"You spent 60%
 * more on groceries than the three months before"** is a sentence, and it is
 * the one thing a spreadsheet does not tell you without being asked. This is a
 * monitoring problem, and Cleo is a monitoring product.
 *
 * ## Categories are the owner's rules, not a model's guess
 *
 * A substring and a category name, in the order written — the same shape as a
 * mail filter and for the same reason: the owner can read the list and see why
 * something landed where it did. A model classifying transactions would be
 * confidently wrong about the interesting ones and unauditable about the rest,
 * and this is somebody's money.
 */

export interface Entry {
  date: string;
  description: string;
  /** Negative is money out. Kept signed, because a refund is not a purchase. */
  amount: number;
  category?: string;
}

export interface Rule {
  /** Matched case-insensitively against the description. */
  contains: string;
  category: string;
}

/**
 * Split one CSV line, honouring quotes.
 *
 * Bank exports quote any description containing a comma, which is most of them
 * — "TESCO STORES 3421, LVIV" split naively becomes two fields and every row
 * after it lands in the wrong column.
 */
export function splitRow(line: string): string[] {
  const out: string[] = [];
  let field = '';
  let quoted = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"') {
        // A doubled quote inside a quoted field is one literal quote.
        if (line[i + 1] === '"') { field += '"'; i += 1; } else quoted = false;
      } else field += ch;
      continue;
    }
    if (ch === '"') { quoted = true; continue; }
    if (ch === ',') { out.push(field); field = ''; continue; }
    field += ch;
  }
  out.push(field);
  return out.map((f) => f.trim());
}

/** A number as banks write them: 1,234.56, (12.30) for negative, £ or $ prefixed. */
export function readAmount(raw: string): number | null {
  const cleaned = raw.replace(/[£$€\s]/g, '');
  if (!cleaned) return null;
  // Accountancy negatives: (12.30) means -12.30.
  const bracketed = /^\((.*)\)$/.exec(cleaned);
  const body = (bracketed ? bracketed[1]! : cleaned).replace(/,/g, '');
  if (!/^-?\d+(\.\d+)?$/.test(body)) return null;
  const value = Number(body);
  return bracketed ? -value : value;
}

/** A date in any of the shapes an export uses, or null. */
function readDate(raw: string): string | null {
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(raw.trim());
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const slashed = /^(\d{1,2})[/.](\d{1,2})[/.](\d{4})$/.exec(raw.trim());
  if (slashed) {
    const a = Number(slashed[1]);
    const b = Number(slashed[2]);
    // Only when one of the two cannot be a month. Guessing is how a year of
    // March lands in April.
    if (a > 12 && b <= 12) return `${slashed[3]}-${String(b).padStart(2, '0')}-${String(a).padStart(2, '0')}`;
    if (b > 12 && a <= 12) return `${slashed[3]}-${String(a).padStart(2, '0')}-${String(b).padStart(2, '0')}`;
  }
  return null;
}

/**
 * Parse an export, finding the columns by their headings.
 *
 * Banks agree on nothing except that there is a header row. Column *positions*
 * differ between every one of them, so guessing by index is how somebody's
 * balance column becomes their spend.
 */
export function parseLedger(csv: string): { entries: Entry[]; skipped: number } {
  const lines = csv.split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2) return { entries: [], skipped: 0 };

  const head = splitRow(lines[0]!).map((h) => h.toLowerCase());
  const find = (...names: string[]): number =>
    head.findIndex((h) => names.some((n) => h.includes(n)));

  const dateAt = find('date');
  const descAt = find('description', 'details', 'narrative', 'reference', 'payee');
  const amountAt = find('amount', 'value', 'debit');

  if (dateAt < 0 || descAt < 0 || amountAt < 0) return { entries: [], skipped: lines.length - 1 };

  const entries: Entry[] = [];
  let skipped = 0;

  for (const line of lines.slice(1)) {
    const cells = splitRow(line);
    const date = readDate(cells[dateAt] ?? '');
    const amount = readAmount(cells[amountAt] ?? '');
    const description = (cells[descAt] ?? '').trim();

    // A row missing any of the three is skipped and counted. Silently dropping
    // rows is how a total quietly stops being a total.
    if (!date || amount === null || !description) { skipped += 1; continue; }
    entries.push({ date, description, amount });
  }

  return { entries, skipped };
}

/** The owner's rules, in the order written. First match wins. */
export function categorise(entries: Entry[], rules: Rule[]): Entry[] {
  return entries.map((entry) => {
    const hit = rules.find((r) =>
      r.contains.trim() && entry.description.toLowerCase().includes(r.contains.toLowerCase()));
    return hit ? { ...entry, category: hit.category } : entry;
  });
}

export interface Change {
  category: string;
  /** What went out this month, positive. */
  spent: number;
  /** The mean of the months before it. */
  usual: number;
  /** Positive means more than usual. */
  changePct: number;
  months: number;
}

/** Below this many prior months, there is no "usual" to compare against. */
const ENOUGH_MONTHS = 2;
/** Below this, a change is noise with a percentage sign on it. */
const WORTH_SAYING = 25;

/**
 * What changed, by category, against the months before.
 *
 * Money *out* only. A salary landing is not a category going up, and including
 * income makes every month look wildly volatile for a reason nobody cares
 * about.
 */
export function changes(entries: Entry[], thisMonth: string): Change[] {
  const spend = new Map<string, Map<string, number>>();

  for (const entry of entries) {
    if (entry.amount >= 0) continue;
    const category = entry.category ?? 'uncategorised';
    const month = entry.date.slice(0, 7);
    const byMonth = spend.get(category) ?? new Map<string, number>();
    byMonth.set(month, (byMonth.get(month) ?? 0) + Math.abs(entry.amount));
    spend.set(category, byMonth);
  }

  const found: Change[] = [];
  for (const [category, byMonth] of spend) {
    const current = byMonth.get(thisMonth);
    if (current === undefined) continue;

    const before = [...byMonth.entries()].filter(([m]) => m < thisMonth).map(([, v]) => v);
    if (before.length < ENOUGH_MONTHS) continue;

    const usual = before.reduce((sum, v) => sum + v, 0) / before.length;
    if (usual === 0) continue;

    const changePct = Math.round(((current - usual) / usual) * 100);
    if (Math.abs(changePct) < WORTH_SAYING) continue;

    found.push({
      category,
      spent: Math.round(current * 100) / 100,
      usual: Math.round(usual * 100) / 100,
      changePct,
      months: before.length,
    });
  }

  // Biggest move first, up or down: a category that halved is as worth knowing
  // as one that doubled.
  return found.sort((a, b) => Math.abs(b.changePct) - Math.abs(a.changePct));
}

/** One line per change, for a briefing. Null when nothing moved. */
export function sayChanges(found: Change[]): string | null {
  if (found.length === 0) return null;
  return found.slice(0, 4).map((c) => {
    const way = c.changePct > 0 ? 'more' : 'less';
    return `${c.category}: ${Math.abs(c.changePct)}% ${way} than the previous `
      + `${c.months} month${c.months === 1 ? '' : 's'}`;
  }).join(String.fromCharCode(10));
}
