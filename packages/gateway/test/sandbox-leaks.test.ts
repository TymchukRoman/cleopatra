import { describe, it, expect } from 'vitest';
import type Docker from 'dockerode';
import { SandboxRuntime } from '../src/sandbox/runtime.js';

/**
 * Nothing a run makes outlives it (gateway audit B9): the scratch volume was
 * created before the try, so a container that could not be created left its
 * volume behind, and nothing ever swept what a crashed gateway left running.
 */
describe('sandbox leftovers', () => {
  it('a container that cannot be created takes its volume with it', async () => {
    const removed: string[] = [];
    const docker = {
      ping: async () => {},
      createVolume: async () => {},
      createContainer: async () => { throw new Error('image not found'); },
      getVolume: (name: string) => ({ remove: async () => { removed.push(name); } }),
    } as unknown as Docker;
    await expect(new SandboxRuntime(docker).run({ image: 'cleo-exec', taskId: 't', argv: ['x'] })).rejects.toThrow('image not found');
    expect(removed).toHaveLength(1);
    expect(removed[0]).toMatch(/^cleo-scratch-t-/);
  });

  it('sweeps containers and volumes a previous run left behind, by their label', async () => {
    const removedContainers: string[] = []; const removedVolumes: string[] = [];
    const filters: unknown[] = [];
    const docker = {
      ping: async () => {},
      listContainers: async (opts: { filters?: unknown }) => { filters.push(opts.filters); return [{ Id: 'c1' }, { Id: 'c2' }]; },
      getContainer: (id: string) => ({ remove: async () => { removedContainers.push(id); } }),
      listVolumes: async (opts: { filters?: unknown }) => { filters.push(opts.filters); return { Volumes: [{ Name: 'cleo-scratch-a' }] }; },
      getVolume: (name: string) => ({ remove: async () => { removedVolumes.push(name); } }),
    } as unknown as Docker;
    expect(await new SandboxRuntime(docker).sweepLeftovers()).toEqual({ containers: 2, volumes: 1 });
    expect(removedContainers).toEqual(['c1', 'c2']);
    expect(removedVolumes).toEqual(['cleo-scratch-a']);
    expect(JSON.stringify(filters)).toContain('cleo.ephemeral=true');
  });

  it('with Docker down the sweep is a no-op, never an error', async () => {
    const docker = { ping: async () => { throw new Error('ECONNREFUSED'); } } as unknown as Docker;
    expect(await new SandboxRuntime(docker).sweepLeftovers()).toEqual({ containers: 0, volumes: 0 });
  });
});
