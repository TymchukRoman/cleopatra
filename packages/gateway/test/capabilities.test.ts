import { describe, it, expect, beforeEach } from 'vitest';
import { CapabilityRegistry } from '../src/capabilities/registry.js';

let reg: CapabilityRegistry;
beforeEach(() => { reg = new CapabilityRegistry(); });

describe('CapabilityRegistry', () => {
  it('reports unconfigured for a capability with no credentials — not an error', () => {
    reg.register('channel.telegram', 'Telegram', () => ({
      status: 'unconfigured', needs: ['telegram.botToken'], setupHref: '/connections/telegram',
    }));
    const r = reg.get('channel.telegram');
    expect(r.state.status).toBe('unconfigured');
    expect(r.label).toBe('Telegram');
  });

  it('surfaces a probe that throws as failed rather than crashing the gateway', () => {
    // D-36: nothing may take the process down because a capability is broken.
    reg.register('storage.sync', 'Backups', () => { throw new Error('disk on fire'); });
    const r = reg.get('storage.sync');
    expect(r.state.status).toBe('failed');
    if (r.state.status === 'failed') expect(r.state.reason).toContain('disk on fire');
  });

  it('re-probes on each read, so fixing a credential does not need a restart', () => {
    let ready = false;
    reg.register('engine.claude', 'Claude', () =>
      ready ? { status: 'ready' } : { status: 'unconfigured', needs: ['claude.token'], setupHref: '/c' });
    expect(reg.get('engine.claude').state.status).toBe('unconfigured');
    ready = true;
    expect(reg.get('engine.claude').state.status).toBe('ready');
  });

  it('lists every registered capability for the UI and `cleo status`', () => {
    reg.register('engine.claude', 'Claude', () => ({ status: 'ready' }));
    reg.register('channel.discord', 'Discord', () => ({ status: 'unconfigured', needs: [], setupHref: '/d' }));
    expect(reg.all().map((c) => c.id).sort()).toEqual(['channel.discord', 'engine.claude']);
  });

  it('throws for an unregistered id — a typo must not read as unconfigured', () => {
    expect(() => reg.get('calendar')).toThrow(/not registered/i);
  });

  it('summarises overall readiness without calling anything a failure that is not', () => {
    reg.register('engine.claude', 'Claude', () => ({ status: 'ready' }));
    reg.register('channel.discord', 'Discord', () => ({ status: 'unconfigured', needs: [], setupHref: '/d' }));
    const s = reg.summary();
    expect(s.ready).toBe(1);
    expect(s.unconfigured).toBe(1);
    expect(s.failed).toBe(0);
    expect(s.healthy).toBe(true);   // unconfigured is not unhealthy
  });

  it('is unhealthy only when something configured is actually broken', () => {
    reg.register('storage.sync', 'Backups', () => ({ status: 'failed', reason: 'auth rejected' }));
    expect(reg.summary().healthy).toBe(false);
  });
});
