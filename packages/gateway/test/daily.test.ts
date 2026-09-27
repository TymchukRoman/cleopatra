import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { dailyPath, appendToDaily, readDaily, recentDays } from '../src/library/daily.js';

/**
 * A page for today (ledger #115).
 *
 * Capture filed each thought as its own slug-named file, which works and does
 * not accumulate into anything: forty notes is forty files, none of which is
 * "what I was thinking about on Tuesday". The capture-first habit needs one
 * page per day that later gets linked up — that is the whole shape Logseq and
 * Obsidian built their workflow on.
 *
 * This supersedes D-72's one-file-per-thought, which is recorded there rather
 * than silently diverged from.
 */

let dir: string;

beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'cleo-daily-')); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const day = '2026-08-26';

describe('the page for a day', () => {
  it('is named by the date, so the folder sorts into a diary', () => {
    expect(dailyPath(dir, day)).toBe(join(dir, 'daily', '2026-08-26.md'));
  });

  it('creates it with the date as its heading on the first thought of the day', () => {
    appendToDaily(dir, day, 'the blue chair in the hallway shop', '09:12');
    const text = readFileSync(dailyPath(dir, day), 'utf8');
    expect(text).toContain('# 2026-08-26');
    expect(text).toContain('the blue chair in the hallway shop');
  });

  it('appends rather than replacing, so the day accumulates', () => {
    appendToDaily(dir, day, 'first thought', '09:12');
    appendToDaily(dir, day, 'second thought', '14:30');
    const text = readFileSync(dailyPath(dir, day), 'utf8');
    expect(text).toContain('first thought');
    expect(text).toContain('second thought');
    // One heading, not one per entry.
    expect(text.match(/^# /gm)).toHaveLength(1);
  });

  it('stamps each entry with the time it was captured', () => {
    /**
     * The time is the only ordering information a page of thoughts has, and
     * it is the thing that makes a day readable back — "before lunch" is
     * recoverable, "somewhere in this file" is not.
     */
    appendToDaily(dir, day, 'a thought', '09:12');
    expect(readFileSync(dailyPath(dir, day), 'utf8')).toContain('09:12');
  });

  it('keeps the thought verbatim, including its own line breaks', () => {
    appendToDaily(dir, day, 'one line\nand another', '09:12');
    const text = readFileSync(dailyPath(dir, day), 'utf8');
    expect(text).toContain('one line');
    expect(text).toContain('and another');
  });

  it('refuses to write nothing rather than leaving an empty bullet', () => {
    expect(appendToDaily(dir, day, '   ', '09:12')).toBe(false);
    expect(existsSync(dailyPath(dir, day))).toBe(false);
  });

  it('reads a day back, and says so plainly when there is not one', () => {
    expect(readDaily(dir, day)).toBeNull();
    appendToDaily(dir, day, 'a thought', '09:12');
    expect(readDaily(dir, day)).toContain('a thought');
  });

  it('lists the days that exist, newest first', () => {
    appendToDaily(dir, '2026-08-24', 'monday', '09:00');
    appendToDaily(dir, '2026-08-26', 'wednesday', '09:00');
    appendToDaily(dir, '2026-08-25', 'tuesday', '09:00');
    expect(recentDays(dir)).toEqual(['2026-08-26', '2026-08-25', '2026-08-24']);
  });

  it('ignores anything in the folder that is not a day', () => {
    // The folder is inside the workspace, which the owner can put things in.
    appendToDaily(dir, day, 'a thought', '09:12');
    require('node:fs').writeFileSync(join(dir, 'daily', 'notes.md'), 'not a day');
    expect(recentDays(dir)).toEqual([day]);
  });
});
