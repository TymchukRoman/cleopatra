/**
 * Money that knows what unit it is in (D-116), and what is left of an
 * allowance (D-118).
 *
 * `readAmount` in `ledger.ts` reads `£12.30`, `1,234.56` and `(12.30)` — and
 * treats every figure as the same unit. One trip abroad, or one client paid in
 * another currency, and every total silently becomes fiction. So quantities
 * combine when the unit matches and are listed separately when it does not. A
 * total that converts at a rate nobody supplied is worse than two totals.
 */

export interface Money {
  amount: number;
  /** ISO code, or null when the figure carried no unit at all. */
  currency: string | null;
}

const SYMBOLS: Record<string, string> = {
  '£': 'GBP', $: 'USD', '€': 'EUR', '¥': 'JPY', '₴': 'UAH', '₹': 'INR', '₺': 'TRY',
};

const BACK: Record<string, string> = Object.fromEntries(
  Object.entries(SYMBOLS).map(([symbol, code]) => [code, symbol]),
);

/**
 * A figure with whatever unit it was written in.
 *
 * A bare number gets `null` rather than the owner's own currency. Defaulting is
 * how a column of dollars silently becomes pounds, and the caller can then
 * decide — which is a decision, rather than an assumption nobody made.
 */
export function readMoney(raw: string): Money | null {
  const text = raw.trim();
  if (!text) return null;

  const negative = /^\(.*\)$/.test(text);
  const inner = negative ? text.slice(1, -1).trim() : text;

  let currency: string | null = null;
  for (const [symbol, code] of Object.entries(SYMBOLS)) {
    if (inner.includes(symbol)) { currency = code; break; }
  }
  if (!currency) {
    const code = /\b([A-Z]{3})\b/.exec(inner);
    if (code && !/^\d/.test(code[1]!)) currency = code[1]!;
  }

  const figure = inner
    .replace(/[^\d.,-]/g, '')
    // A comma is a thousands separator in most of the world's exports and a
    // decimal point in some. Treated as a separator unless it is the only one
    // and has exactly two digits after it.
    .replace(/,(\d{2})$/, '.$1')
    .replace(/,/g, '');

  if (!/^-?\d+(\.\d+)?$/.test(figure)) return null;
  const amount = Number(figure);
  return { amount: negative ? -Math.abs(amount) : amount, currency };
}

/** A figure written back the way it came in. */
export function sayMoney(money: Money): string {
  const figure = Math.abs(money.amount).toFixed(2);
  const signed = money.amount < 0 ? `-${figure}` : figure;
  if (!money.currency) return signed;
  const symbol = BACK[money.currency];
  return symbol ? `${money.amount < 0 ? '-' : ''}${symbol}${figure}` : `${signed} ${money.currency}`;
}

export interface Spend {
  date: string;
  category: string;
  money: Money;
}

export interface BudgetLine {
  category: string;
  spent: number;
  allowed: number;
  /** What last month left over, or overspent. The difference from a report. */
  broughtForward: number;
  left: number;
}

/**
 * What is left of an allowance, with last month carried in.
 *
 * Rollover is the whole difference between a budget and a report: without it an
 * underspent month is forgotten and an overspent one is a fresh start, which is
 * exactly the accounting that makes people stop believing a budget.
 *
 * Only categories the owner set an allowance for. A budget line nobody chose is
 * a number invented by the software.
 */
export function budget(
  entries: Spend[],
  allowances: Record<string, number>,
  month: string,
): BudgetLine[] {
  const previous = (): string => {
    const [year, m] = month.split('-').map(Number) as [number, number];
    return m === 1 ? `${year - 1}-12` : `${year}-${String(m - 1).padStart(2, '0')}`;
  };

  const spentIn = (target: string, category: string): number => entries
    .filter((e) => e.date.startsWith(target) && e.category === category)
    // Money coming in is not a category going down.
    .filter((e) => e.money.amount < 0)
    .reduce((sum, e) => sum + Math.abs(e.money.amount), 0);

  const last = previous();
  /**
   * Rollover needs evidence that last month happened.
   *
   * A month with no entries is a month with **no data**, not a month where
   * nothing was spent — the owner had not started, or had not imported the
   * export yet. Carrying a full unspent allowance forward from it would hand
   * them a windfall the software invented, which is the same class of mistake
   * as reading a bare figure as pounds.
   */
  const lastMonthHappened = entries.some((e) => e.date.startsWith(last));

  return Object.entries(allowances).map(([category, allowed]) => {
    const spent = spentIn(month, category);
    const broughtForward = lastMonthHappened ? allowed - spentIn(last, category) : 0;
    return {
      category,
      spent,
      allowed,
      broughtForward,
      left: allowed + broughtForward - spent,
    };
  }).sort((a, b) => a.left - b.left);
}

/** Built from a character code rather than an escape (D-89). */
const LINE = new RegExp(String.fromCharCode(13) + '?' + String.fromCharCode(10));

export interface ReceiptLine {
  what: string;
  money: Money;
}

export interface Receipt {
  shop: string | null;
  items: ReceiptLine[];
  total: Money | null;
  /**
   * Whether the items add up to the printed total.
   *
   * Null when there was no total to check against. A misread line is otherwise
   * invisible, and this is the only check available — the receipt checks itself.
   */
  addsUp: boolean | null;
}

/** Lines that are a summary rather than a thing bought. */
const SUMMARY = /^\s*(total|subtotal|sub-total|balance|change|cash|card|visa|mastercard|amex|vat|tax|tender|due)\b/i;

/**
 * A photographed receipt, as lines (D-119, ledger #283).
 *
 * Capture takes a photograph and reads it (`seeing.ts`); the ledger takes a CSV
 * (D-93). There was no path from the first to the second, so the receipt in
 * somebody's hand was either typed in or lost — and the **itemised** detail,
 * which is the one thing a bank export never has, was lost either way.
 *
 * The totals are deliberately not items: a bank export already knows the total,
 * and it is the part the owner already knew.
 */
export function readReceipt(text: string): Receipt {
  const lines = text.split(LINE).map((l) => l.trim()).filter(Boolean);
  if (lines.length === 0) return { shop: null, items: [], total: null, addsUp: null };

  const items: ReceiptLine[] = [];
  let total: Money | null = null;

  for (const line of lines.slice(1)) {
    // The figure at the end of the line, which is where a till prints it.
    const figure = /([£$€¥]?\s?-?\d[\d,]*[.,]\d{2})\s*$/.exec(line);
    if (!figure) continue;

    const money = readMoney(figure[1]!);
    if (!money) continue;

    if (SUMMARY.test(line)) {
      // The first total wins: a receipt often prints it again beside the card.
      total ??= money;
      continue;
    }

    const what = line.slice(0, figure.index).trim();
    if (what) items.push({ what, money });
  }

  const summed = items.reduce((n, i) => n + i.money.amount, 0);
  return {
    shop: lines[0] ?? null,
    items,
    total,
    // To the penny, allowing for the rounding a float introduces.
    addsUp: total === null ? null : Math.abs(summed - total.amount) < 0.005,
  };
}
