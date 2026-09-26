import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

/**
 * The shell does not listen to the activity feed (performance audit, round 3).
 *
 * ShellBody read the whole feed to count what is running, so every activity
 * event — about one a second while a run narrates — re-rendered the shell and
 * whatever screen was open with it: Library's five hundred rows, Links, a long
 * chat. The count lives in the top bar's orb now, which is all that shows it.
 */
describe('the shell and the activity feed', () => {
  it('ShellBody does not subscribe to the feed; the orb in the top bar does', () => {
    const source = readFileSync(new URL('../src/Shell.tsx', import.meta.url), 'utf8');
    const body = source.slice(source.indexOf('function ShellBody('), source.indexOf('export function Shell('));
    expect(body).not.toContain('useActivities(');
    const orb = source.slice(source.indexOf('function TopbarOrb('), source.indexOf('function ShellBody('));
    expect(orb).toContain('useActivities(');
  });
});
