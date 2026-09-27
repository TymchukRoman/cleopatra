import { describe, it, expect } from 'vitest';
import { evaluateChecks, formatDoctorReport, type RawFacts } from '../src/cli/doctor.js';

const facts = (over: Partial<RawFacts> = {}): RawFacts => ({
  nodeMajor: 22,
  claudeVersion: '2.1.241',
  stateDirExists: true,
  hasPassword: true,
  envFilesFound: [],
  dockerAvailable: true,
  // The sandbox tier the daemon alone does not prove (D-70).
  sandboxMissing: [],
  sleepDisabled: true,
  storageConfigured: false,
  backupKeyPresent: false,
  restoreCheck: null,
  leakedTools: [],
  ...over,
});

describe('the tool lock (D-31)', () => {
  it('is green when the CLI offers nothing', () => {
    const check = evaluateChecks(facts()).find((c) => c.id === 'toolset-lock');
    expect(check?.level).toBe('green');
  });

  it('is red when a CLI upgrade added a tool the deny list has never heard of', () => {
    /**
     * Exactly what happened: 2.1.241 added `Workflow`, it was available to every
     * run, and the first symptom the owner saw was their work being refused.
     * An enumeration rots, and this is the check that says so out loud.
     */
    const check = evaluateChecks(facts({ leakedTools: ['Workflow'] }))
      .find((c) => c.id === 'toolset-lock');
    expect(check?.level).toBe('red');
    expect(check?.detail).toContain('Workflow');
    expect(check?.detail).toMatch(/permissions\.deny/);
  });

  it('is amber, not red, when it could not ask', () => {
    // No local engine running is not evidence of a leak.
    const check = evaluateChecks(facts({ leakedTools: null })).find((c) => c.id === 'toolset-lock');
    expect(check?.level).toBe('amber');
  });
});

describe('doctor checks', () => {
  it('is all green on a healthy configured install', () => {
    expect(evaluateChecks(facts()).every((c) => c.level === 'green')).toBe(true);
  });

  it('reports amber — never red — when no password is set yet', () => {
    // A fresh install is new, not broken (D-36). Red would be a lie.
    const checks = evaluateChecks(facts({ hasPassword: false }));
    const auth = checks.find((c) => c.id === 'ui.password');
    expect(auth?.level).toBe('amber');
    expect(checks.some((c) => c.level === 'red')).toBe(false);
  });

  it('is red if a .env file exists — D-39 forbids one outright', () => {
    const check = evaluateChecks(facts({ envFilesFound: ['.env'] })).find((c) => c.id === 'no-env-file');
    expect(check?.level).toBe('red');
  });

  it('warns on a non-LTS Node line without failing the run', () => {
    const check = evaluateChecks(facts({ nodeMajor: 25 })).find((c) => c.id === 'node-version');
    expect(check?.level).toBe('amber');
    expect(check?.detail).toMatch(/lts/i);
  });

  it('is red when the machine is allowed to sleep', () => {
    // The likeliest way a proactive agent on a personal PC dies quietly.
    const check = evaluateChecks(facts({ sleepDisabled: false })).find((c) => c.id === 'power-plan');
    expect(check?.level).toBe('red');
  });

  it('is red when the claude CLI is missing', () => {
    expect(evaluateChecks(facts({ claudeVersion: null })).find((c) => c.id === 'claude-cli')?.level).toBe('red');
  });

  it('does not complain about backups when none are configured', () => {
    // Local-only is a supported mode, not a broken one (D-40).
    const check = evaluateChecks(facts({ storageConfigured: false })).find((c) => c.id === 'age-key');
    expect(check?.level).toBe('green');
  });

  it('is red when backups are configured but the encryption key is missing', () => {
    const check = evaluateChecks(facts({ storageConfigured: true, backupKeyPresent: false }))
      .find((c) => c.id === 'age-key');
    expect(check?.level).toBe('red');
  });

  it('renders a report a human can act on', () => {
    const out = formatDoctorReport(evaluateChecks(facts({ hasPassword: false })));
    expect(out).toMatch(/amber|⚠/i);
    expect(out).toContain('ui.password');
  });
});
