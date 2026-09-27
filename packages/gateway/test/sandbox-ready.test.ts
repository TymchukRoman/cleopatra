import { describe, it, expect } from 'vitest';
import { evaluateChecks, type RawFacts } from '../src/cli/doctor.js';

/**
 * A green Docker check over a sandbox that cannot start anything (D-70).
 *
 * `dockerAvailable` was the whole of it, so a fresh clone read "Docker
 * reachable" while every container failed: the images were built by a script
 * nothing ran, and the networks were declared in a compose file nothing ran
 * either. Reporting green over something that has never worked is the failure
 * `cleo-browser` already taught once.
 */

const facts = (over: Partial<RawFacts> = {}): RawFacts => ({
  nodeMajor: 22, claudeVersion: 'claude 2.1.241', stateDirExists: true,
  hasPassword: true, envFilesFound: [], dockerAvailable: true, sandboxMissing: [],
  sleepDisabled: true, storageConfigured: false, backupKeyPresent: false,
  restoreCheck: null, leakedTools: [], toolLockChecked: true,
  ...over,
} as RawFacts);

const find = (checks: ReturnType<typeof evaluateChecks>, id: string) =>
  checks.find((c) => c.id === id);

describe('the sandbox is checked, not assumed', () => {
  it('is green when the networks and images are all there', () => {
    expect(find(evaluateChecks(facts()), 'sandbox-ready')?.level).toBe('green');
  });

  it('is red when a network is missing, however healthy the daemon is', () => {
    const checks = evaluateChecks(facts({ sandboxMissing: ['cleo-allowlist'] }));
    expect(find(checks, 'docker')?.level).toBe('green');
    expect(find(checks, 'sandbox-ready')?.level).toBe('red');
    expect(find(checks, 'sandbox-ready')?.detail).toContain('cleo-allowlist');
  });

  it('names what to run, rather than only what is wrong', () => {
    const checks = evaluateChecks(facts({ sandboxMissing: ['cleo-fetch'] }));
    expect(find(checks, 'sandbox-ready')?.detail).toContain('build-images.mjs');
  });

  it('says nothing about the sandbox when Docker itself is down', () => {
    // One problem to report, not four.
    const checks = evaluateChecks(facts({ dockerAvailable: false, sandboxMissing: ['cleo-fetch'] }));
    expect(find(checks, 'sandbox-ready')).toBeUndefined();
    expect(find(checks, 'docker')?.level).not.toBe('green');
  });
});
