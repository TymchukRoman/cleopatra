import { describe, it, expect } from 'vitest';
import {
  correspondentIn, datesIn, documentDate, fileIt, kindOf, SURE,
} from '../src/library/filing.js';

/**
 * Filing a document by what it says (D-86).
 *
 * The whole feature is one claim: **a bill scanned in March is a January bill**,
 * and a system that files it under March has quietly destroyed the one ordering
 * that makes an archive worth having. Everything else is convenience.
 *
 * The failure to guard against hardest is confidence. A filing system that is
 * confidently wrong is worse than one that puts things in a pile, because a pile
 * is visibly a pile and a wrong folder is invisible until the day it matters —
 * which, for paperwork, is the worst possible day.
 */

describe('finding the dates in it', () => {
  it('reads an unambiguous numeric date', () => {
    expect(datesIn('Issued 2026-01-14 by post')).toEqual(['2026-01-14']);
  });

  it('reads a day/month/year where the day cannot be a month', () => {
    expect(datesIn('14/01/2026')).toEqual(['2026-01-14']);
    expect(datesIn('01/14/2026')).toEqual(['2026-01-14']);
  });

  it('refuses one that is genuinely ambiguous', () => {
    /**
     * `03/04/2026` is March in one country and April in another. A filing
     * system that silently picks is wrong half the time in a way nobody
     * notices for a year, and no date at all is the honest answer.
     */
    expect(datesIn('Dated 03/04/2026')).toEqual([]);
  });

  it('reads a written month, in either order', () => {
    expect(datesIn('14 January 2026')).toEqual(['2026-01-14']);
    expect(datesIn('Jan 14, 2026')).toEqual(['2026-01-14']);
    expect(datesIn('14th Feb 2026')).toEqual(['2026-02-14']);
  });

  it('ignores a number that cannot be a date', () => {
    // Account numbers, totals and phone numbers all look like dates to a
    // careless regex.
    expect(datesIn('Account 99/99/2026, total 4500.00')).toEqual([]);
    expect(datesIn('Ref 2026-13-45')).toEqual([]);
  });

  it('ignores a year from before anybody scanned anything', () => {
    expect(datesIn('Established 1801-01-01')).toEqual([]);
  });

  it('does not repeat the same date twice', () => {
    expect(datesIn('2026-01-14 ... 14 January 2026')).toEqual(['2026-01-14']);
  });
});

describe('the date the document is about', () => {
  it('prefers the one a label points at', () => {
    // A document is full of dates and only one of them is its own.
    const found = documentDate('Due 2026-02-28\nInvoice date: 2026-01-14\nPrinted 2026-03-02');
    expect(found!.value).toBe('2026-01-14');
    expect(found!.confidence).toBeGreaterThanOrEqual(SURE);
  });

  it('falls back to the earliest, and says it is guessing', () => {
    // A bill's own date comes before its due date; filing under the due date
    // puts January's bill in February.
    const found = documentDate('Payment due 2026-02-28. Period 2026-01-01 to 2026-01-31.');
    expect(found!.value).toBe('2026-01-01');
    expect(found!.confidence).toBeLessThan(SURE);
  });

  it('is fairly sure when there is only one date in the whole thing', () => {
    const found = documentDate('Some prose and then 2026-01-14 and more prose.');
    expect(found!.confidence).toBeGreaterThanOrEqual(SURE);
  });

  it('has no answer for a document with no date', () => {
    expect(documentDate('Just some words about nothing in particular.')).toBeNull();
  });
});

describe('what kind of thing it is', () => {
  it('recognises the common ones', () => {
    expect(kindOf('INVOICE\nAmount due: 40.00').value).toBe('invoice');
    expect(kindOf('Thank you for your order. Subtotal 12.00').value).toBe('receipt');
    expect(kindOf('Opening balance 100. Closing balance 40.').value).toBe('statement');
    expect(kindOf('Dear Sir,\n...\nYours faithfully').value).toBe('letter');
  });

  it('puts the specific type before the general one', () => {
    /**
     * The ordering rule. A car insurance renewal says "policy number" *and*
     * "amount due"; filing it as an invoice is technically defensible and
     * useless when you are looking for your insurance.
     */
    expect(kindOf('Policy number AB123\nAmount due: 300.00').value).toBe('insurance');
  });

  it('says "other" with low confidence rather than guessing', () => {
    const guess = kindOf('A postcard from the seaside.');
    expect(guess.value).toBe('other');
    expect(guess.confidence).toBeLessThan(SURE);
  });
});

describe('who it is from', () => {
  it('takes the first line that reads like a name', () => {
    const found = correspondentIn('Acme Utilities Ltd\n14 January 2026\nINVOICE');
    expect(found!.value).toBe('Acme Utilities Ltd');
  });

  it('skips a line that is plainly not a name', () => {
    expect(correspondentIn('2026-01-14\nINVOICE\nAcme Utilities Ltd')!.value)
      .toBe('Acme Utilities Ltd');
  });

  it('has no answer rather than a bad one', () => {
    expect(correspondentIn('2026-01-14\n99999999\n')).toBeNull();
  });
});

describe('where it ends up', () => {
  it('files a clear document by its own year and type', () => {
    const filed = fileIt('Acme Utilities Ltd\nINVOICE\nInvoice date: 2026-01-14\nAmount due 40.00');
    expect(filed.folder).toBe('documents/2026/invoice');
    expect(filed.date).toBe('2026-01-14');
    expect(filed.correspondent).toBe('Acme Utilities Ltd');
    expect(filed.sorted).toBe(true);
  });

  it('files by the document date, not by when it was scanned', () => {
    // The whole feature, in one assertion.
    const filed = fileIt('INVOICE\nInvoice date: 2025-01-14\nAmount due 40.00');
    expect(filed.folder).toContain('2025');
  });

  it('puts an uncertain one in the pile rather than in a wrong folder', () => {
    const filed = fileIt('A postcard from the seaside. Lovely weather.');
    expect(filed.folder).toBe('documents/unsorted');
    expect(filed.sorted).toBe(false);
  });

  it('puts a dated but unrecognisable document in the pile too', () => {
    // Knowing when it is from is not knowing what it is.
    const filed = fileIt('2026-01-14\nSome notes I typed and scanned.');
    expect(filed.sorted).toBe(false);
  });

  it('always says what it was standing on', () => {
    // A person has to be able to check the machine's work without re-reading
    // the document.
    const filed = fileIt('Acme Ltd\nINVOICE\nInvoice date: 2026-01-14');
    expect(filed.because.join(' ')).toMatch(/date —/);
    expect(filed.because.join(' ')).toMatch(/type —/);
  });

  it('survives an empty document', () => {
    const filed = fileIt('');
    expect(filed.sorted).toBe(false);
    expect(filed.date).toBeNull();
  });
});
