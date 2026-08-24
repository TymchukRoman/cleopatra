import { describe, it, expect } from 'vitest';
import { GitMirror } from '../src/sync/storage-sync.js';

/**
 * Backups that say whether they worked (issue 1).
 *
 * The report was "github store is not working", and the reason it was
 * indistinguishable from working is that nothing ever said either way: the
 * only trigger was a 3 a.m. cron, and `GitMirror.capability()` returned
 * `ready` unconditionally — including when the last four pushes had failed
 * because there was no token for an https remote.
 *
 * "Configured" and "working" are different claims, and a capability that
 * cannot tell them apart is worse than one that says nothing.
 */

const mirror = (last: string | null): GitMirror => new GitMirror({
  remote: 'https://github.com/someone/state.git',
  passphrase: 'x',
  stateDir: 'C:\nowhere',
  lastResult: () => last,
});

describe('the backup capability tells the truth', () => {
  it('is degraded before anything has been pushed, not ready', () => {
    // A remote nobody has ever reached is a hope, not a capability.
    const state = mirror(null).capability();
    expect(state.status).toBe('degraded');
    if (state.status === 'degraded') expect(state.reason).toMatch(/not run yet|never/i);
  });

  it('is ready once a push has gone through', () => {
    const state = mirror(JSON.stringify({
      at: new Date().toISOString(), pushed: true, reason: 'Pushed 2 document folders.',
    })).capability();
    expect(state.status).toBe('ready');
  });

  it('is ready when the last run had simply nothing to do', () => {
    // A quiet night is a success. Reporting it as degraded would train the
    // owner to ignore the one time it means something.
    const state = mirror(JSON.stringify({
      at: new Date().toISOString(), pushed: false, reason: 'Nothing changed since the last backup.',
    })).capability();
    expect(state.status).toBe('ready');
  });

  it('is failed when the last push did not go through, and says why', () => {
    const state = mirror(JSON.stringify({
      at: new Date().toISOString(), pushed: false,
      reason: 'Backup did not go through: could not read Username for https://github.com',
    })).capability();

    expect(state.status).toBe('failed');
    if (state.status === 'failed') expect(state.reason).toMatch(/Username/);
  });

  it('survives a settings row that is not JSON', () => {
    // Absence, and nonsense, are states rather than exceptions (D-36).
    expect(() => mirror('{not json').capability()).not.toThrow();
    expect(mirror('{not json').capability().status).toBe('degraded');
  });
});
