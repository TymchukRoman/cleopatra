import { describe, it, expect } from 'vitest';
import { buildContainerSpec, IMAGES } from '../src/sandbox/spec.js';

describe('container spec — the security properties (Concerns §5)', () => {
  const spec = () => buildContainerSpec('cleo-fetch', { taskId: 't1', scratchVolume: 'vol-t1' });

  it('never mounts the Docker socket', () => {
    // Mounting it hands the container the host. There is no use case.
    const binds = spec().HostConfig?.Binds ?? [];
    expect(binds.join(' ')).not.toContain('docker.sock');
    expect(binds.join(' ')).not.toContain('dockerDesktopLinuxEngine');
  });

  it('runs read-only with one explicit writable volume', () => {
    const s = spec();
    expect(s.HostConfig?.ReadonlyRootfs).toBe(true);
    expect((s.HostConfig?.Binds ?? []).length).toBe(1);
  });

  it('drops every capability', () => {
    expect(spec().HostConfig?.CapDrop).toEqual(['ALL']);
  });

  it('forbids privilege escalation', () => {
    expect(spec().HostConfig?.SecurityOpt).toContain('no-new-privileges');
  });

  it('runs as a non-root user', () => {
    expect(spec().User).toBeTruthy();
    expect(spec().User).not.toBe('root');
    expect(spec().User).not.toBe('0');
  });

  it('sets memory, cpu and pid limits', () => {
    const h = spec().HostConfig!;
    expect(h.Memory).toBeGreaterThan(0);
    expect(h.PidsLimit).toBeGreaterThan(0);
    expect(h.NanoCpus).toBeGreaterThan(0);
  });

  it('publishes no ports — Docker Desktop would bind 0.0.0.0 (Concerns §6)', () => {
    const s = spec();
    expect(s.HostConfig?.PortBindings ?? {}).toEqual({});
    expect(s.ExposedPorts ?? {}).toEqual({});
  });

  it('is never privileged', () => {
    expect(spec().HostConfig?.Privileged).toBe(false);
  });

  it('passes no credentials to a fetch container', () => {
    // A container that reads the open web must have nothing worth stealing.
    const env = spec().Env ?? [];
    for (const entry of env) {
      expect(entry.toLowerCase()).not.toMatch(/token|secret|key|password|credential/);
    }
  });

  it('gives cleo-exec a tighter network than cleo-fetch', () => {
    // fetch must reach arbitrary hosts and holds nothing; exec holds task data
    // and is default-deny. The difference IS the control.
    expect(IMAGES['cleo-fetch'].network).toBe('broad');
    expect(IMAGES['cleo-exec'].network).toBe('allowlist');
  });

  it('does not leave removal to the daemon, which races the exit code', () => {
    /**
     * This asserted `AutoRemove: true` and read as an obviously good thing —
     * nothing accumulates. In practice the reaper races `wait()`: a container
     * that exits quickly is removed before its exit code is read, and the call
     * comes back "no such container". It surfaced as a flaky sandbox test under
     * load, which in a security suite is a test people learn to re-run.
     *
     * Still ephemeral per task; `runtime.ts` removes it in a finally block, so
     * the cleanup happens after the result is in hand rather than beside it.
     */
    expect(spec().HostConfig?.AutoRemove).toBe(false);
  });
});
