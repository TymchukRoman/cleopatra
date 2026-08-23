import { describe, it, expect, beforeAll } from 'vitest';
import { SandboxRuntime } from '../../packages/gateway/src/sandbox/runtime.js';

/**
 * LIVE SANDBOX SUITE — runs only when Docker is reachable.
 *
 * `sandbox.test.ts` asserts the container *spec*; this asserts that the spec
 * actually produces the behaviour it promises. That distinction earned its keep
 * immediately: the spec test happily confirmed "one explicit writable volume"
 * while the volume was, in practice, owned by root and unwritable by the container.
 * A promise about a container is not a property of a container.
 *
 * Skips rather than fails when the daemon is down, so the suite stays green on a
 * machine without Docker — but the skip is visible in the output, never silent.
 */

const run = (rt: SandboxRuntime, taskId: string, cmd: string) =>
  rt.run({ image: 'cleo-exec', taskId, cmd: [cmd], timeoutMs: 40_000 });

let available = false;
let runtime: SandboxRuntime;

beforeAll(async () => {
  runtime = new SandboxRuntime();
  available = await runtime.available();
  if (!available) console.warn('  ⚠ Docker not reachable — live sandbox suite skipped');
}, 30_000);

describe.runIf(!process.env['CLEO_SKIP_DOCKER'])('sandbox against a live daemon (Concerns §5)', () => {
  it('reports ready when the daemon is up', async () => {
    if (!available) return;
    expect((await runtime.capability()).status).toBe('ready');
  }, 30_000);

  it('runs a command and returns clean output', async () => {
    if (!available) return;
    // Docker frames multiplexed output with an 8-byte header per chunk. Reading
    // the socket raw leaked those bytes; this asserts they are demultiplexed away.
    const r = await run(runtime, 'live-1', 'echo sandboxed');
    expect(r.exitCode).toBe(0);
    expect(r.stdout.trim()).toBe('sandboxed');
  }, 60_000);

  it('enforces a read-only root filesystem', async () => {
    if (!available) return;
    const r = await run(runtime, 'live-2', 'touch /etc/pwned 2>&1 || echo BLOCKED');
    expect(r.stdout).toMatch(/read-only file system|BLOCKED/i);
  }, 60_000);

  it('gives the container a writable scratch volume it can actually write to', async () => {
    if (!available) return;
    // The bug this catches: a fresh named volume is seeded from the image and
    // arrives owned by root, so a container running as 10001 cannot write to it.
    const r = await run(runtime, 'live-3', 'echo hi > /scratch/f && cat /scratch/f');
    expect(r.stdout.trim()).toBe('hi');
  }, 60_000);

  it('runs as a non-root user', async () => {
    if (!available) return;
    expect((await run(runtime, 'live-4', 'id -u')).stdout.trim()).toBe('10001');
  }, 60_000);

  it('gives cleo-exec no route off the host', async () => {
    if (!available) return;
    // The allowlist network is Docker-internal: code running over untrusted data
    // cannot phone home even if it wants to.
    const r = await run(runtime, 'live-5', 'wget -q -T 4 -O- https://example.com 2>&1 || echo BLOCKED');
    expect(r.stdout).toMatch(/bad address|BLOCKED|unreachable/i);
  }, 60_000);

  it('cannot see the Docker socket', async () => {
    if (!available) return;
    const r = await run(runtime, 'live-6', 'ls /var/run/docker.sock 2>&1 || echo ABSENT');
    expect(r.stdout).toMatch(/No such file|ABSENT/i);
  }, 60_000);
});
