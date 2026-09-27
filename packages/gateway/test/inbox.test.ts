import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sweepInbox, sayInbox } from '../src/library/inbox.js';

/**
 * The pile, sorted (D-86).
 *
 * Two things decide whether an inbox is worth having.
 *
 * **It must empty itself.** One that leaves what it processed behind processes
 * everything twice and is never done — and "is this pile finished?" becomes a
 * question again, which is the question the feature exists to abolish.
 *
 * **It must admit when it does not know.** A document filed confidently into
 * the wrong folder is invisible until the day it matters, which for paperwork
 * is the worst possible day. The pile is a first-class outcome.
 */

let dir: string;
let workspace: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'cleo-inbox-'));
  workspace = join(dir, 'workspace');
  mkdirSync(join(workspace, 'inbox'), { recursive: true });
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const drop = (name: string, text: string): void =>
  writeFileSync(join(workspace, 'inbox', name), text, 'utf8');

const sweep = (): ReturnType<typeof sweepInbox> =>
  sweepInbox({ workspace, seeing: null });

describe('sorting the pile', () => {
  it('files a clear document by its own year and type', async () => {
    drop('scan1.csv', 'Acme Utilities Ltd\nINVOICE\nInvoice date: 2025-01-14\nAmount due 40.00');

    const result = await sweep();
    expect(result.sorted).toHaveLength(1);
    expect(result.sorted[0]!.to).toContain(join('documents', '2025', 'invoice'));
    expect(existsSync(join(workspace, result.sorted[0]!.to))).toBe(true);
  });

  it('empties the inbox as it goes', async () => {
    drop('scan1.csv', 'INVOICE\nInvoice date: 2025-01-14\nAmount due 40');
    await sweep();

    expect(readdirSync(join(workspace, 'inbox'))).toEqual([]);
    // …and a second sweep therefore has nothing to do.
    expect((await sweep()).sorted).toEqual([]);
  });

  it('puts what it cannot place in the pile, not in a wrong folder', async () => {
    drop('postcard.csv', 'Lovely weather here. Wish you were etc.');

    const result = await sweep();
    expect(result.sorted[0]!.to).toContain('unsorted');
    expect(result.sorted[0]!.filed.sorted).toBe(false);
  });

  it('leaves a file it could not read at all, rather than filing it blind', async () => {
    // No vision model here, which is a fresh install — an image has to stay
    // put rather than be filed as an empty document.
    writeFileSync(join(workspace, 'inbox', 'photo.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));

    const result = await sweep();
    expect(result.unreadable).toEqual(['photo.png']);
    expect(existsSync(join(workspace, 'inbox', 'photo.png'))).toBe(true);
  });

  it('bounds the one field that is unavoidably document text', async () => {
    /**
     * The correspondent is a line the document chose — the same position
     * `PageExtract`'s title has occupied since Phase 1. What makes it safe is
     * that it is bounded and never read into a prompt, not that it is absent.
     * A "letterhead" longer than a letterhead is refused outright.
     */
    drop('scan1.csv', `${'A'.repeat(300)}\nINVOICE\nInvoice date: 2025-01-14`);

    const { filed } = (await sweep()).sorted[0]!;
    expect((filed.correspondent ?? '').length).toBeLessThan(120);
    expect(filed.correspondent ?? '').not.toContain('A'.repeat(300));
  });

  it('never overwrites one document with another', async () => {
    drop('scan.csv', 'Acme\nINVOICE\nInvoice date: 2025-01-14\nAmount due 40');
    await sweep();
    drop('scan.csv', 'Acme\nINVOICE\nInvoice date: 2025-01-14\nAmount due 90');
    await sweep();

    // Two January invoices are two documents, not one.
    expect(readdirSync(join(workspace, 'documents', '2025', 'invoice'))).toHaveLength(2);
  });

  it('files everything under documents, whatever the name was', async () => {
    drop('weird name (2).csv', 'INVOICE\nInvoice date: 2025-01-14\nAmount due 40');
    const result = await sweep();
    expect(result.sorted[0]!.to.startsWith('documents')).toBe(true);
    expect(result.sorted[0]!.to).not.toMatch(/\.\./);
  });

  it('leaves a dotfile alone', async () => {
    // Sync clients and editors drop partial files in as `.something.tmp`, and
    // filing half a download is worse than waiting for the rest of it.
    drop('.partial.csv', 'INVOICE\nInvoice date: 2025-01-14\nAmount due 40');
    const result = await sweep();
    expect(result.sorted).toEqual([]);
    expect(existsSync(join(workspace, 'inbox', '.partial.csv'))).toBe(true);
  });

  it('has a defined answer with no inbox at all', async () => {
    rmSync(join(workspace, 'inbox'), { recursive: true, force: true });
    expect(await sweep()).toEqual({ sorted: [], unreadable: [] });
  });
});

describe('what it says afterwards', () => {
  it('says nothing when nothing happened', () => {
    expect(sayInbox({ sorted: [], unreadable: [] })).toBeNull();
  });

  it('counts the pile separately from what it filed', () => {
    // "Filed 4" when three went in a pile is a lie of omission, and the pile
    // is the half that needs a person.
    const said = sayInbox({
      sorted: [
        { from: 'a', to: 'x', filed: { sorted: true } as never },
        { from: 'b', to: 'y', filed: { sorted: false } as never },
      ],
      unreadable: ['c.png'],
    })!;
    expect(said).toMatch(/Filed 1 document/);
    expect(said).toMatch(/1 went to unsorted/);
    expect(said).toMatch(/1 I could not read/);
  });
});
