import { describe, it, expect, vi, afterEach } from 'vitest';
import { OllamaStarter, spawnShapeFor } from '../src/engines/ollama-start.js';

/**
 * "SETTINGS SAYS READY. CHAT SAYS NO MODEL." — THE OTHER HALF.
 *
 * The provider gate was one half (see `provider-gate.test.ts`). This is what the
 * owner asked for next: **up-to-date service status, and a button to start
 * ollama when Cleo can see it on the machine.**
 *
 * Two things had to exist for that button to be honest:
 *
 * 1. **A distinction between "not installed" and "installed but down".** The
 *    starter collapsed both into `not-installed`, so a screen could not tell
 *    the difference between "you need to install ollama" and "press this".
 *
 * 2. **A start that ignores the back-off.** `ensure` is the background loop and
 *    deliberately gives up after five attempts ten minutes apart. A person
 *    pressing a button is new information — they have just fixed whatever was
 *    wrong — and making them wait out a timer nobody can see is the kind of
 *    thing that gets a product described as ignoring you.
 *
 * And one latent bug found on the way: `findOllama` accepted `ollama.cmd`, and
 * Node has refused to spawn a `.cmd` without a shell since the fix for
 * CVE-2024-27980. So on a machine where ollama arrived as a shim, Cleo reported
 * it as not installed while the owner could run it perfectly from a terminal.
 */

const starter = (over: Partial<ConstructorParameters<typeof OllamaStarter>[0]> = {}) => {
  const spawned: { command: string; options: Record<string, unknown> }[] = [];
  const s = new OllamaStarter({
    url: 'http://127.0.0.1:11434',
    locate: () => 'C:\\ollama\\ollama.exe',
    spawn: (command, _args, options) => {
      spawned.push({ command, options: options as Record<string, unknown> });
      return { unref: () => {}, on: () => {}, pid: 4242 } as never;
    },
    log: { info: vi.fn(), warn: vi.fn() } as never,
    ...over,
  });
  return { s, spawned };
};

describe('what the screen is allowed to say', () => {
  it('reports ollama as present when it is on the machine', () => {
    expect(starter().s.installed()).toBe(true);
  });

  it('reports it absent when it is not', () => {
    expect(starter({ locate: () => null }).s.installed()).toBe(false);
  });

  it('will not offer to start one that is not local', () => {
    // Pointed at another machine, the right answer is "that host is down",
    // never "let me start a daemon here" — which would bind a port nobody is
    // looking at and report success.
    const { s } = starter({ url: 'http://192.168.1.9:11434' });
    expect(s.canStart()).toBe(false);
  });

  it('offers to start a local one that is installed', () => {
    expect(starter().s.canStart()).toBe(true);
  });
});

describe('the owner pressing the button', () => {
  it('starts it', async () => {
    const { s, spawned } = starter();
    expect(await s.startNow()).toBe('started');
    expect(spawned).toHaveLength(1);
    expect(spawned[0]!.options['detached']).toBe(true);
    expect(spawned[0]!.options['windowsHide']).toBe(true);
  });

  it('starts it even after the background loop has given up', async () => {
    /**
     * The loop stops after five attempts, which is right for a timer and wrong
     * for a person: they have just done something about it.
     *
     * Driven by moving the clock rather than by calling in a tight loop — the
     * grace period means six calls in the same millisecond are one attempt and
     * five “waiting”, which is the starter behaving correctly and this test
     * getting it wrong the first time it was written.
     */
    vi.useFakeTimers();
    const { s, spawned } = starter();
    for (let i = 0; i < 5; i += 1) {
      await s.ensure(false);
      vi.advanceTimersByTime(6 * 60_000);
    }
    expect(await s.ensure(false)).toBe('given-up');

    expect(await s.startNow()).toBe('started');
    expect(spawned.length).toBeGreaterThan(1);
  });

  it('says so rather than pretending, when there is nothing to start', async () => {
    const { s, spawned } = starter({ locate: () => null });
    expect(await s.startNow()).toBe('not-installed');
    expect(spawned).toEqual([]);
  });

  it('lets the loop try again after a hand start', async () => {
    // Pressing the button is a fresh beginning, not one more attempt against
    // the old budget.
    vi.useFakeTimers();
    const { s } = starter();
    for (let i = 0; i < 5; i += 1) {
      await s.ensure(false);
      vi.advanceTimersByTime(6 * 60_000);
    }
    expect(await s.ensure(false)).toBe('given-up');

    await s.startNow();
    vi.advanceTimersByTime(6 * 60_000);
    expect(await s.ensure(false)).not.toBe('given-up');
  });

  afterEach(() => { vi.useRealTimers(); });
});

describe('a shim is not an executable', () => {
  it('runs a .exe directly', () => {
    expect(spawnShapeFor('C:\\ollama\\ollama.exe')).toEqual({ shell: false });
  });

  it('runs a .cmd through a shell, because Node refuses to otherwise', () => {
    // Since the fix for CVE-2024-27980, `spawn` on a `.cmd` without a shell
    // throws EINVAL. Cleo caught that and reported "not installed", which was
    // the one thing it certainly was not.
    expect(spawnShapeFor('C:\\ollama\\ollama.cmd')).toEqual({ shell: true });
    expect(spawnShapeFor('C:\\ollama\\ollama.bat')).toEqual({ shell: true });
  });
});
