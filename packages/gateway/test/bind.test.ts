import { describe, it, expect } from 'vitest';
import { resolveBindAddresses, LOOPBACK } from '../src/http/bind.js';

describe('bind selection (D-41)', () => {
  it('binds loopback only when no UI password is set', () => {
    // The dangerous reading of "no credentials required" is an unauthenticated
    // dashboard on the tailnet. Scoping the bind is what forbids it.
    const r = resolveBindAddresses({ hasPassword: false, tailscaleEnabled: true, tailscaleIp: '100.64.0.1' });
    expect(r.addresses).toEqual([LOOPBACK]);
    expect(r.tailscaleRefused).toBe(true);
    expect(r.reason).toMatch(/password/i);
  });

  it('still refuses the tailnet when Tailscale is up but no password exists', () => {
    const r = resolveBindAddresses({ hasPassword: false, tailscaleEnabled: false, tailscaleIp: '100.64.0.1' });
    expect(r.addresses).toEqual([LOOPBACK]);
  });

  it('adds the Tailscale address once a password exists and it is enabled', () => {
    const r = resolveBindAddresses({ hasPassword: true, tailscaleEnabled: true, tailscaleIp: '100.64.0.1' });
    expect(r.addresses).toEqual([LOOPBACK, '100.64.0.1']);
    expect(r.tailscaleRefused).toBe(false);
  });

  it('stays on loopback when Tailscale is enabled but no interface was found', () => {
    const r = resolveBindAddresses({ hasPassword: true, tailscaleEnabled: true, tailscaleIp: null });
    expect(r.addresses).toEqual([LOOPBACK]);
    expect(r.reason).toMatch(/interface/i);
  });

  it('never binds 0.0.0.0 under any combination', () => {
    for (const hasPassword of [true, false]) {
      for (const tailscaleEnabled of [true, false]) {
        for (const tailscaleIp of ['100.64.0.1', null]) {
          const r = resolveBindAddresses({ hasPassword, tailscaleEnabled, tailscaleIp });
          expect(r.addresses).not.toContain('0.0.0.0');
          expect(r.addresses).not.toContain('::');
        }
      }
    }
  });

  it('reports amber, not green, while running unauthenticated', () => {
    expect(resolveBindAddresses({ hasPassword: false, tailscaleEnabled: false, tailscaleIp: null }).health)
      .toBe('amber');
    expect(resolveBindAddresses({ hasPassword: true, tailscaleEnabled: false, tailscaleIp: null }).health)
      .toBe('green');
  });
});
