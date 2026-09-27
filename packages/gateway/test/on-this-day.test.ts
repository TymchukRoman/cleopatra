import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { Store } from '../src/store/store.js';

/**
 * The record read sideways (D-80).
 *
 * Every screen in this product is reverse-chronological, so anything older than
 * a scroll is functionally gone — the store has years of the owner's own days in
 * it and no query has ever looked at any of them except the recent end.
 *
 * The two ways this goes wrong are both about what counts as a memory: today's
 * own entries showing up as "a year ago", and the activity log drowning the
 * four things a person actually wrote.
 */

let dir: string;
let store: Store;
let db: Database.Database;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'cleo-otd-'));
  // `Store.open` is what runs the migrations; the raw constructor does not.
  store = Store.open(join(dir, 'cleo.sqlite'));
  db = new Database(join(dir, 'cleo.sqlite'));
});
afterEach(() => {
  db.close();
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

/**
 * Written straight to the file rather than through the link book.
 *
 * The subject here is the query, and every row it reads needs a date years in
 * the past — which no API will accept, and rightly. Backdating in SQL is the
 * only honest way to test a thing whose whole input is elapsed time.
 */
function link(id: string, title: string, at: string): void {
  db.prepare(
    'INSERT INTO links (id, url, title, category, service, icon, added_at)'
    + " VALUES (?, ?, ?, 'other', 'other', 'link', ?)",
  ).run(id, `https://example.com/${id}`, title, at);
}

describe('what was going on a year ago', () => {
  it('finds an entry from the same day in an earlier year', () => {
    link('a', 'The good article', '2025-08-26T10:00:00.000Z');
    const found = store.onThisDay('08-26', '2026');

    expect(found).toHaveLength(1);
    expect(found[0]!.what).toBe('The good article');
    expect(found[0]!.kind).toBe('link');
  });

  it('ignores a different day', () => {
    link('a', 'Not today', '2025-08-25T10:00:00.000Z');
    expect(store.onThisDay('08-26', '2026')).toEqual([]);
  });

  it('never returns this year — that is the activity feed, not a memory', () => {
    link('a', 'Kept this morning', '2026-08-26T08:00:00.000Z');
    expect(store.onThisDay('08-26', '2026')).toEqual([]);
  });

  it('reaches back further than one year', () => {
    link('a', 'Two years ago', '2024-08-26T10:00:00.000Z');
    link('b', 'One year ago', '2025-08-26T10:00:00.000Z');

    const found = store.onThisDay('08-26', '2026');
    // Most recent first: the nearer memory is the one with more hooks in it.
    expect(found.map((f) => f.what)).toEqual(['One year ago', 'Two years ago']);
  });

  it('skips an entry with nothing written in it', () => {
    // An untitled link is a row, not a memory, and showing a blank line is
    // worse than showing one fewer.
    link('a', '', '2025-08-26T10:00:00.000Z');
    link('b', 'Real', '2025-08-26T11:00:00.000Z');
    expect(store.onThisDay('08-26', '2026').map((f) => f.what)).toEqual(['Real']);
  });

  it('is bounded, so one busy day in 2024 is not the whole panel', () => {
    for (let i = 0; i < 30; i += 1) {
      link(`l${i}`, `Kept ${i}`, `2025-08-26T${String(i % 24).padStart(2, '0')}:00:00.000Z`);
    }
    expect(store.onThisDay('08-26', '2026', 5)).toHaveLength(5);
  });

  it('carries a reference, so a memory can be opened', () => {
    link('abc', 'Openable', '2025-08-26T10:00:00.000Z');
    expect(store.onThisDay('08-26', '2026')[0]!.ref).toBe('abc');
  });

  it('has a defined answer for a store with nothing in it', () => {
    expect(store.onThisDay('08-26', '2026')).toEqual([]);
  });

  it('reads a leap day without falling over', () => {
    link('a', 'Leap', '2024-02-29T10:00:00.000Z');
    expect(store.onThisDay('02-29', '2026').map((f) => f.what)).toEqual(['Leap']);
  });
});
