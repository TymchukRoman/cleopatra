import { describe, it, expect, vi } from 'vitest';
import { OllamaStarter } from '../src/engines/ollama-start.js';

/**
 * Starting ollama, and never stopping it (D-51).
 *
 * The local engine is the dependable non-Claude path, and it was reachable only
 * when the owner had remembered to start it from a terminal. Cleopatra probes
 * for it every sixty seconds already; the probe finding nothing is the exact
 * moment something should be done about it.
 *
 * The rule the owner chose is "start it, never kill it" — because an ollama
 * Cleopatra started is indistinguishable from one the owner started for their
 * own work, and `cleo stop` taking it down with her is a surprise the first
 * time it happens. So the child is detached and never signalled.
 */

const starter = (over: Partial<ConstructorParameters<typeof OllamaStarter>[0]> = {}) => {
  const spawned: { command: string; options: Record<string, unknown> }[] = [];
  const s = new OllamaStarter({
    url: 'http://127.0.0.1:11434',
    // Present unless a test says otherwise.
    locate: () => 'C:\ollama\ollama.exe',
    spawn: (command, _args, options) => {
      spawned.push({ command, options: options as Record<string, unknown> });
      return { unref: () => {}, on: () => {}, pid: 4242 } as never;
    },
    log: { info: vi.fn(), warn: vi.fn() } as never,
    ...over,
  });
  return { s, spawned };
};

describe('ollama is started when nothing answers', () => {
  it('does nothing while ollama is already reachable', async () => {
    const { s, spawned } = starter();
    expect(await s.ensure(true)).toBe('already-running');
    expect(spawned).toEqual([]);
  });

  it('starts it when the probe found nothing', async () => {
    const { s, spawned } = starter();
    expect(await s.ensure(false)).toBe('started');
    expect(spawned).toHaveLength(1);
    expect(spawned[0]?.command).toBe('C:\ollama\ollama.exe');
  });

  it('detaches the child, so stopping Cleopatra does not stop ollama', async () => {
    const { s, spawned } = starter();
    await s.ensure(false);
    expect(spawned[0]?.options['detached']).toBe(true);
    // Nothing may be inherited either: a daemon holding her stdio keeps the
    // console handle open and `cleo stop` appears to hang.
    expect(spawned[0]?.options['stdio']).toBe('ignore');
  });

  it('refuses to start a daemon on a machine that is not this one', async () => {
    const { s, spawned } = starter({ url: 'http://192.168.1.40:11434' });
    expect(await s.ensure(false)).toBe('not-local');
    expect(spawned).toEqual([]);
  });

  it('says so, once, when ollama is not installed', async () => {
    const { s, spawned } = starter({ locate: () => null });
    expect(await s.ensure(false)).toBe('not-installed');
    expect(await s.ensure(false)).toBe('not-installed');
    expect(spawned).toEqual([]);
  });

  it('does not spawn a second one while the first is still coming up', async () => {
    const { s, spawned } = starter();
    expect(await s.ensure(false)).toBe('started');
    // The 60s probe fires again before ollama has finished binding its port.
    expect(await s.ensure(false)).toBe('waiting');
    expect(spawned).toHaveLength(1);
  });

  it('tries again once the grace period has passed and it still is not up', async () => {
    vi.useFakeTimers();
    try {
      const { s, spawned } = starter();
      await s.ensure(false);
      await vi.advanceTimersByTimeAsync(10 * 60_000);
      expect(await s.ensure(false)).toBe('started');
      expect(spawned).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('gives up after enough failed attempts rather than spawning forever', async () => {
    vi.useFakeTimers();
    try {
      const { s, spawned } = starter();
      for (let i = 0; i < 6; i++) {
        await s.ensure(false);
        await vi.advanceTimersByTimeAsync(10 * 60_000);
      }
      expect(await s.ensure(false)).toBe('given-up');
      expect(spawned.length).toBeLessThanOrEqual(5);
    } finally {
      vi.useRealTimers();
    }
  });

  it('forgets the failures once ollama comes up, so a later crash is retried', async () => {
    vi.useFakeTimers();
    try {
      const { s, spawned } = starter();
      for (let i = 0; i < 6; i++) {
        await s.ensure(false);
        await vi.advanceTimersByTimeAsync(10 * 60_000);
      }
      expect(await s.ensure(false)).toBe('given-up');

      // It came up — by the owner's hand, or late.
      expect(await s.ensure(true)).toBe('already-running');

      // And died again an hour later. That is a fresh problem, not the old one.
      await vi.advanceTimersByTimeAsync(60 * 60_000);
      expect(await s.ensure(false)).toBe('started');
      expect(spawned.length).toBeGreaterThan(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('a launch that fails after spawn returns (gateway audit A10)', () => {
  it('an error event from the child is logged, not thrown into the process', async () => {
    const { EventEmitter } = await import('node:events');
    const child = Object.assign(new EventEmitter(), { unref: () => {}, pid: 4242 });
    const warn = vi.fn();
    const s = new OllamaStarter({
      url: 'http://127.0.0.1:11434', locate: () => 'ollama.exe',
      spawn: () => child as never, log: { info: vi.fn(), warn } as never,
    });
    expect(await s.ensure(false)).toBe('started');
    expect(() => child.emit('error', Object.assign(new Error('spawn EACCES'), { code: 'EACCES' }))).not.toThrow();
    expect(warn).toHaveBeenCalled();
  });
});
