import { describe, it, expect } from 'vitest';
import {
  categorise, changes, parseLedger, readAmount, sayChanges, splitRow, type Entry,
} from '../src/library/ledger.js';

/**
 * A money ledger the owner feeds (D-93).
 *
 * No bank connection — a credentialed financial integration is exactly what the
 * profile table forbids. Every bank offers a CSV export, and a CSV the owner
 * downloaded is a file: no credential, no standing access, nothing to revoke.
 *
 * Two things decide whether this is worth having. **Parsing has to be honest**
 * — a bank export is a minefield of quoted commas, bracketed negatives and
 * columns in an order nobody agrees on, and a row silently dropped is a total
 * that quietly stops being a total. And **the useful output is not the total**:
 * "£412 on groceries" is a number nobody acts on; "60% more than the three
 * months before" is a sentence.
 */

describe('reading a row', () => {
  it('honours a quoted comma, which is most descriptions', () => {
    // Split naively, every row after this one lands in the wrong column.
    expect(splitRow('2026-01-04,"TESCO STORES 3421, LVIV",-24.10'))
      .toEqual(['2026-01-04', 'TESCO STORES 3421, LVIV', '-24.10']);
  });

  it('reads a doubled quote as one literal quote', () => {
    expect(splitRow('a,"He said ""hi""",b')).toEqual(['a', 'He said "hi"', 'b']);
  });
});

describe('reading an amount', () => {
  it('reads the shapes banks actually write', () => {
    expect(readAmount('1,234.56')).toBe(1234.56);
    expect(readAmount('£12.30')).toBe(12.3);
    expect(readAmount('-4')).toBe(-4);
  });

  it('reads a bracketed figure as negative', () => {
    // Accountancy negatives. Read as positive, a month of spending becomes a
    // month of income.
    expect(readAmount('(12.30)')).toBe(-12.3);
  });

  it('refuses something that is not a number', () => {
    expect(readAmount('')).toBeNull();
    expect(readAmount('N/A')).toBeNull();
    expect(readAmount('12.3.4')).toBeNull();
  });
});

describe('parsing an export', () => {
  const csv = [
    'Date,Description,Amount,Balance',
    '2026-01-04,"TESCO STORES, LVIV",-24.10,900.00',
    '2026-01-05,SALARY,2000.00,2900.00',
  ].join('\n');

  it('finds the columns by their headings, not their positions', () => {
    // Banks agree on nothing except that there is a header row. Guessing by
    // index is how somebody's balance column becomes their spend.
    const { entries } = parseLedger(csv);
    expect(entries).toHaveLength(2);
    expect(entries[0]).toMatchObject({ date: '2026-01-04', amount: -24.1 });
    expect(entries[1]!.amount).toBe(2000);
  });

  it('copes with a differently named description column', () => {
    // 25 cannot be a month, so this date is not ambiguous and is read.
    const other = 'Transaction Date,Narrative,Value\n25/01/2026,COFFEE,-3.50';
    expect(parseLedger(other).entries).toHaveLength(1);
  });

  it('counts what it could not read rather than dropping it silently', () => {
    // A row silently dropped is a total that quietly stops being a total.
    const messy = `${csv}\n2026-01-06,,-5.00,895.00\nnonsense`;
    const { entries, skipped } = parseLedger(messy);
    expect(entries).toHaveLength(2);
    expect(skipped).toBe(2);
  });

  it('refuses a file whose columns it cannot identify at all', () => {
    const { entries, skipped } = parseLedger('a,b,c\n1,2,3');
    expect(entries).toEqual([]);
    expect(skipped).toBe(1);
  });

  it('refuses an ambiguous date rather than guessing the month', () => {
    // 03/04/2026 is March in one country and April in another.
    expect(parseLedger('Date,Description,Amount\n03/04/2026,COFFEE,-3.50').skipped).toBe(1);
  });

  it('has a defined answer for an empty file', () => {
    expect(parseLedger('')).toEqual({ entries: [], skipped: 0 });
  });
});

describe('categorising', () => {
  const entry = (description: string): Entry =>
    ({ date: '2026-01-04', description, amount: -10 });

  it('uses the owner rules, first match wins', () => {
    const done = categorise([entry('TESCO STORES')], [
      { contains: 'tesco', category: 'groceries' },
      { contains: 'stores', category: 'other' },
    ]);
    expect(done[0]!.category).toBe('groceries');
  });

  it('leaves a transaction alone rather than guessing', () => {
    // A model classifying transactions would be confidently wrong about the
    // interesting ones and unauditable about the rest, and this is money.
    expect(categorise([entry('SOMETHING ODD')], [])[0]!.category).toBeUndefined();
  });

  it('ignores an empty rule rather than matching everything', () => {
    expect(categorise([entry('X')], [{ contains: '   ', category: 'all' }])[0]!.category)
      .toBeUndefined();
  });
});

describe('what changed', () => {
  const spend = (month: string, category: string, amount: number): Entry =>
    ({ date: `${month}-15`, description: category, amount: -amount, category });

  it('compares this month against the ones before it', () => {
    const found = changes([
      spend('2025-11', 'groceries', 100),
      spend('2025-12', 'groceries', 100),
      spend('2026-01', 'groceries', 160),
    ], '2026-01');

    expect(found).toHaveLength(1);
    expect(found[0]!.changePct).toBe(60);
    expect(found[0]!.months).toBe(2);
  });

  it('says nothing without enough history to have a usual', () => {
    expect(changes([
      spend('2025-12', 'groceries', 100), spend('2026-01', 'groceries', 400),
    ], '2026-01')).toEqual([]);
  });

  it('ignores a change too small to be worth a sentence', () => {
    expect(changes([
      spend('2025-11', 'groceries', 100),
      spend('2025-12', 'groceries', 100),
      spend('2026-01', 'groceries', 105),
    ], '2026-01')).toEqual([]);
  });

  it('ignores money coming in', () => {
    // A salary landing is not a category going up, and counting it makes every
    // month look wildly volatile for a reason nobody cares about.
    const withPay: Entry[] = [
      { date: '2025-11-01', description: 'SALARY', amount: 2000, category: 'pay' },
      { date: '2025-12-01', description: 'SALARY', amount: 2000, category: 'pay' },
      { date: '2026-01-01', description: 'SALARY', amount: 4000, category: 'pay' },
    ];
    expect(changes(withPay, '2026-01')).toEqual([]);
  });

  it('reports a fall as loudly as a rise', () => {
    const found = changes([
      spend('2025-11', 'eating out', 200),
      spend('2025-12', 'eating out', 200),
      spend('2026-01', 'eating out', 60),
    ], '2026-01');
    expect(found[0]!.changePct).toBe(-70);
  });

  it('groups anything uncategorised rather than losing it', () => {
    const loose: Entry[] = [
      { date: '2025-11-01', description: 'X', amount: -100 },
      { date: '2025-12-01', description: 'X', amount: -100 },
      { date: '2026-01-01', description: 'X', amount: -200 },
    ];
    expect(changes(loose, '2026-01')[0]!.category).toBe('uncategorised');
  });

  it('says nothing when nothing moved', () => {
    expect(sayChanges([])).toBeNull();
  });

  it('says which way it moved, in words', () => {
    const said = sayChanges(changes([
      spend('2025-11', 'groceries', 100),
      spend('2025-12', 'groceries', 100),
      spend('2026-01', 'groceries', 160),
    ], '2026-01'))!;
    expect(said).toContain('groceries');
    expect(said).toContain('60% more');
  });
});
