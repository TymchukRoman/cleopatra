import { describe, it, expect } from 'vitest';
import { oneOffState } from '../src/jobs/one-off.js';

/**
 * Work that runs once, at a time (D-60).
 *
 * Automations were recurring only, and `remind_me` merely notifies — so "draft
 * the summary at 5pm today" had nowhere to live. Blueprint §10 names one-off,
 * recurring and monitoring as the three shapes a scheduler needs; this was the
 * missing one.
 *
 * The decision is small and worth isolating, because getting it wrong is
 * expensive in both directions: a one-off that re-arms spends quota forever,
 * and one that is dropped on restart never happens at all.
 */

const NOW = Date.parse('2026-08-25T12:00:00Z');
const at = (iso: string) => iso;

describe('deciding what to do with a one-off', () => {
  it('is recurring when it has no runAt', () => {
    expect(oneOffState({ runAt: null, lastRunAt: null }, NOW)).toBe('recurring');
  });

  it('is due when its time has passed and it has not run', () => {
    expect(oneOffState({ runAt: at('2026-08-25T11:00:00Z'), lastRunAt: null }, NOW)).toBe('due');
  });

  it('is waiting when its time is still ahead', () => {
    expect(oneOffState({ runAt: at('2026-08-25T17:00:00Z'), lastRunAt: null }, NOW)).toBe('waiting');
  });

  it('is finished once it has run, and never re-arms', () => {
    /**
     * The expensive direction. A one-off that re-arms is a timer nobody asked
     * for, spending quota on a task whose moment has passed.
     */
    expect(oneOffState({
      runAt: at('2026-08-25T11:00:00Z'), lastRunAt: at('2026-08-25T11:00:05Z'),
    }, NOW)).toBe('finished');
  });

  it('is still due after a restart that missed its moment', () => {
    // The other expensive direction: dropped on restart means it never happens.
    // Two days late is late, not cancelled — the catch-up sweep's own logic.
    expect(oneOffState({ runAt: at('2026-08-23T09:00:00Z'), lastRunAt: null }, NOW)).toBe('due');
  });

  it('treats an unreadable time as recurring rather than firing at random', () => {
    expect(oneOffState({ runAt: 'not a date', lastRunAt: null }, NOW)).toBe('recurring');
  });
});
