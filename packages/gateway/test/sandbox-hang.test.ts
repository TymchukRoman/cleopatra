import { describe, it, expect } from 'vitest';
import { PassThrough } from 'node:stream';
import type Docker from 'dockerode';
import { SandboxRuntime, SandboxUnavailable } from '../src/sandbox/runtime.js';

/**
 * A Docker that stops answering must not hold a job forever (round 3 audit).
 * No Docker call had a timeout: a stalled Docker Desktop left `run` waiting,
 * the scheduler's in-flight guard then skipped every later firing of that job
 * ("still running from its last firing"), and every capability read started
 * one more ping that never ended.
 */
const never = <T>(): Promise<T> => new Promise<T>(() => {});
const limits = { pingMs: 50, callMs: 80, graceMs: 80 };

function fakeDocker(hang: Partial<Record<'ping' | 'createContainer' | 'start' | 'wait' | 'remove', boolean>> = {}) {
  let pings = 0; let volumesRemoved = 0;
  const container = {
    putArchive: async () => {}, attach: async () => new PassThrough(),
    start: () => (hang.start ? never<void>() : Promise.resolve()),
    wait: () => (hang.wait ? never<{ StatusCode: number }>() : Promise.resolve({ StatusCode: 0 })),
    kill: () => never<void>(),
    remove: () => (hang.remove ? never<void>() : Promise.resolve()),
  };
  const docker = {
    ping: () => { pings += 1; return hang.ping ? never<void>() : Promise.resolve(); },
    createVolume: async () => {},
    createContainer: () => (hang.createContainer ? never<typeof container>() : Promise.resolve(container)),
    getVolume: () => ({ remove: () => { volumesRemoved += 1; return hang.remove ? never<void>() : Promise.resolve(); } }),
    modem: { demuxStream: () => {} },
  };
  return { docker: docker as unknown as Docker, pings: () => pings, volumesRemoved: () => volumesRemoved };
}

const within = async <T>(ms: number, p: Promise<T>): Promise<T> => {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([p, new Promise<T>((_, reject) => { timer = setTimeout(() => reject(new Error(`still waiting after ${ms} ms`)), ms); })]);
  } finally { clearTimeout(timer); }
};

describe('a Docker that stops answering', () => {
  it('reads as unavailable once the ping has had its time', async () => {
    const { docker } = fakeDocker({ ping: true });
    expect(await within(1_000, new SandboxRuntime(docker, limits).available())).toBe(false);
  });

  it('is asked by one ping at a time, however often the capability is read', async () => {
    const { docker, pings } = fakeDocker({ ping: true });
    const sandbox = new SandboxRuntime(docker, limits);
    for (let i = 0; i < 50; i++) sandbox.lastKnown();
    expect(pings()).toBe(1);
  });

  it('a container that is never created ends the run, and its volume goes', async () => {
    const { docker, volumesRemoved } = fakeDocker({ createContainer: true });
    await expect(within(1_000, new SandboxRuntime(docker, limits).run({ image: 'cleo-exec', taskId: 't', argv: ['x'], timeoutMs: 1_000 })))
      .rejects.toBeInstanceOf(SandboxUnavailable);
    expect(volumesRemoved()).toBe(1);
  });

  it('a run whose container never reports ending ends after its time and the grace', async () => {
    const { docker } = fakeDocker({ wait: true });
    await expect(within(2_000, new SandboxRuntime(docker, limits).run({ image: 'cleo-exec', taskId: 't', argv: ['x'], timeoutMs: 100 })))
      .rejects.toBeInstanceOf(SandboxUnavailable);
  });

  it('a start that never answers ends the run too', async () => {
    const { docker } = fakeDocker({ start: true });
    await expect(within(1_000, new SandboxRuntime(docker, limits).run({ image: 'cleo-exec', taskId: 't', argv: ['x'], timeoutMs: 1_000 })))
      .rejects.toBeInstanceOf(SandboxUnavailable);
  });

  it('a clean-up that never answers does not keep the result from the caller', async () => {
    const { docker } = fakeDocker({ remove: true });
    const result = await within(1_500, new SandboxRuntime(docker, limits).run({ image: 'cleo-exec', taskId: 't', argv: ['x'], timeoutMs: 1_000 }));
    expect(result.exitCode).toBe(0);
  });
});
