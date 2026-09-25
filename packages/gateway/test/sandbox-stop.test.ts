import { describe, it, expect } from 'vitest';
import { PassThrough } from 'node:stream';
import type Docker from 'dockerode';
import { SandboxRuntime } from '../src/sandbox/runtime.js';

/**
 * Stop on a workflow run must kill the container a script or tool node is
 * running in (final review, Important 2). Docker is faked: the container
 * waits until it is killed, the way a long program would.
 */
function fakeDocker(): { docker: Docker; killed: () => number } {
  let killed = 0;
  let finish: (v: { StatusCode: number }) => void = () => {};
  const container = {
    putArchive: async () => {}, attach: async () => new PassThrough(), start: async () => {},
    wait: () => new Promise<{ StatusCode: number }>((r) => { finish = r; }),
    kill: async () => { killed += 1; finish({ StatusCode: 137 }); },
    remove: async () => {},
  };
  const docker = {
    ping: async () => {}, createVolume: async () => {}, createContainer: async () => container,
    getVolume: () => ({ remove: async () => {} }), modem: { demuxStream: () => {} },
  };
  return { docker: docker as unknown as Docker, killed: () => killed };
}

describe('stopping a container', () => {
  it('an aborted signal kills the container and the result says stopped, not timeout', async () => {
    const { docker, killed } = fakeDocker();
    const ac = new AbortController();
    const pending = new SandboxRuntime(docker).run({ image: 'cleo-exec', taskId: 't', argv: ['x'], signal: ac.signal, timeoutMs: 60_000 });
    await new Promise((r) => setTimeout(r, 20));
    ac.abort();
    const result = await pending;
    expect(killed()).toBe(1);
    expect(result.killedBecause).toBe('stopped');
  });
});
