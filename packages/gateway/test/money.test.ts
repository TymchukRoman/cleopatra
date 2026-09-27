import { describe, it, expect } from 'vitest';
import {
  readMoney, sayMoney, budget, readReceipt,
} from '../src/library/money.js';

/**
 * Money that knows what unit it is in, and what is still coming (D-116, D-117,
 * D-118).
 *
 * `readAmount` in `ledger.ts` reads `£12.30`, `1,234.56` and `(12.30)` and
 * treats every figure as the same unit. One trip abroad, or one client paid in
 * another currency, and every total silently becomes fiction.
 *
 * And the ledger looks **backwards only** — it reports what changed. Cleo knows
 * the subscriptions, their renewal dates and their amounts, and could not add
 * them up against a date. "Three renewals and the insurance land in the same
 * week" is the sentence that changes a decision.
 *
 * The claim under test throughout: **two currencies are never added together.**
 * It is the same rule `meals.ts` follows for units, for the same reason: a total
 * that silently converts at a rate nobody supplied is worse than two totals.
 */

describe('reading an amount with its unit', () => {
  it('reads the symbol as the currency', () => {
    expect(readMoney('£12.30')).toEqual({ amount: 12.3, currency: 'GBP' });
    expect(readMoney('$40')).toEqual({ amount: 40, currency: 'USD' });
    expect(readMoney('€9,99')).toMatchObject({ currency: 'EUR' });
  });

  it('reads a three-letter code, before or after', () => {
    expect(readMoney('120 PLN')).toEqual({ amount: 120, currency: 'PLN' });
    expect(readMoney('USD 120')).toEqual({ amount: 120, currency: 'USD' });
  });

  it('reads a bracketed figure as negative, as accountants write it', () => {
    expect(readMoney('(£12.30)')).toEqual({ amount: -12.3, currency: 'GBP' });
  });

  it('has no currency for a bare number rather than assuming one', () => {
    /**
     * The refusal that makes the rest safe. Defaulting a bare 40 to the owner's
     * own currency is how a column of dollars silently becomes pounds.
     */
    expect(readMoney('40')).toEqual({ amount: 40, currency: null });
  });

  it('refuses something that is not a figure', () => {
    expect(readMoney('N/A')).toBeNull();
    expect(readMoney('')).toBeNull();
  });

  it('writes an amount back with its symbol', () => {
    expect(sayMoney({ amount: 12.3, currency: 'GBP' })).toBe('£12.30');
    expect(sayMoney({ amount: 120, currency: 'PLN' })).toBe('120.00 PLN');
    expect(sayMoney({ amount: 40, currency: null })).toBe('40.00');
  });
});

describe('a budget with rollover', () => {
  const spent = (month: string, category: string, amount: number): {
    date: string; category: string; money: { amount: number; currency: string | null };
  } => ({ date: `${month}-15`, category, money: { amount: -amount, currency: 'GBP' } });

  it('reports what is left of an allowance', () => {
    const found = budget([spent('2026-08', 'groceries', 120)], { groceries: 200 }, '2026-08');
    expect(found[0]).toMatchObject({ category: 'groceries', spent: 120, allowed: 200, left: 80 });
  });

  it('carries nothing forward from a month with no entries at all', () => {
    /**
     * A month with no data is not a month where nothing was spent. Rolling a
     * full unspent allowance forward from the month before the owner started
     * would hand them a windfall the software invented.
     */
    const found = budget([spent('2026-08', 'groceries', 120)], { groceries: 200 }, '2026-08');
    expect(found[0]!.broughtForward).toBe(0);
  });

  it('carries what was left over into the next month', () => {
    /**
     * The difference between a budget and a report. Without rollover, an
     * underspent month is forgotten and an overspent one is a fresh start —
     * which is exactly the accounting that makes budgets stop working.
     */
    const found = budget([
      spent('2026-07', 'groceries', 150),
      spent('2026-08', 'groceries', 120),
    ], { groceries: 200 }, '2026-08');
    expect(found[0]!.broughtForward).toBe(50);
    expect(found[0]!.left).toBe(130);
  });

  it('carries an overspend forward as a debt', () => {
    const found = budget([
      spent('2026-07', 'groceries', 260),
      spent('2026-08', 'groceries', 100),
    ], { groceries: 200 }, '2026-08');
    expect(found[0]!.broughtForward).toBe(-60);
    expect(found[0]!.left).toBe(40);
  });

  it('ignores money coming in', () => {
    const paid = {
      date: '2026-08-01', category: 'groceries',
      money: { amount: 500, currency: 'GBP' },
    };
    expect(budget([paid], { groceries: 200 }, '2026-08')[0]!.spent).toBe(0);
  });

  it('says nothing about a category with no allowance set', () => {
    // A budget line nobody chose is a number invented by the software.
    expect(budget([spent('2026-08', 'odd', 50)], { groceries: 200 }, '2026-08')
      .map((b) => b.category)).toEqual(['groceries']);
  });

  it('has a defined answer with no allowances at all', () => {
    expect(budget([spent('2026-08', 'groceries', 50)], {}, '2026-08')).toEqual([]);
  });
});

describe('a receipt, read', () => {
  const receipt = [
    'TESCO STORES 3421',
    '26/08/2026  14:32',
    'MILK 2L            1.85',
    'BREAD SEEDED       2.40',
    'ONIONS 1KG         0.99',
    'TOTAL              5.24',
    'VISA               5.24',
  ].join('\n');

  it('takes the line items and leaves the totals out', () => {
    /**
     * The whole reason to read a receipt rather than a bank export: the export
     * has the total, and the total is the part you already knew.
     */
    const read = readReceipt(receipt);
    expect(read.items.map((i) => i.what)).toEqual(['MILK 2L', 'BREAD SEEDED', 'ONIONS 1KG']);
    expect(read.total?.amount).toBe(5.24);
  });

  it('reads the shop from the first line', () => {
    expect(readReceipt(receipt).shop).toBe('TESCO STORES 3421');
  });

  it('checks the items against the printed total and says when they disagree', () => {
    // A misread line is invisible unless something adds up. This is the only
    // check available and it is free.
    const wrong = receipt.replace('TOTAL              5.24', 'TOTAL              9.99');
    expect(readReceipt(wrong).addsUp).toBe(false);
    expect(readReceipt(receipt).addsUp).toBe(true);
  });

  it('says nothing adds up when there is no printed total to check against', () => {
    const noTotal = 'SHOP\nMILK 1.85\nBREAD 2.40';
    expect(readReceipt(noTotal).addsUp).toBeNull();
  });

  it('skips a line with no figure on it', () => {
    expect(readReceipt('SHOP\nThank you for shopping\nMILK 1.85').items).toHaveLength(1);
  });

  it('has a defined answer for something that is not a receipt', () => {
    expect(readReceipt('')).toMatchObject({ items: [], shop: null, total: null });
  });
});
