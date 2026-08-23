import Docker from 'dockerode';
import { randomUUID } from 'node:crypto';
import type { CapabilityState } from '@cleo/shared';
import { buildContainerSpec, type ImageName } from './spec.js';

/**
 * Ephemeral container lifecycle (Concerns §5).
 *
 * One container per task, destroyed after. Docker being unavailable is reported as
 * a capability state, never thrown — D-36 means a machine without Docker Desktop
 * running still starts, it just cannot use the sandbox tier yet.
 */

export interface RunInSandboxOptions {
  image: ImageName;
  taskId: string;
  cmd?: string[];
  /** Wall-clock ceiling. A container that outlives this is killed. */
  timeoutMs?: number;
}

export interface SandboxResult {
  exitCode: number;
  stdout: string;
  /** Non-empty when the container was killed rather than exiting on its own. */
  killedBecause?: 'timeout';
}

export class SandboxUnavailable extends Error {
  constructor(reason: string) {
    super(`Sandbox unavailable: ${reason}`);
    this.name = 'SandboxUnavailable';
  }
}

export class SandboxRuntime {
  private readonly docker: Docker;

  constructor(docker?: Docker) {
    this.docker = docker ?? new Docker();
  }

  async available(): Promise<boolean> {
    try {
      await this.docker.ping();
      return true;
    } catch {
      return false;
    }
  }

  async capability(): Promise<CapabilityState> {
    if (await this.available()) return { status: 'ready' };
    return {
      status: 'unconfigured',
      needs: ['docker'],
      setupHref: '/connections/sandbox',
    };
  }

  async run(options: RunInSandboxOptions): Promise<SandboxResult> {
    if (!(await this.available())) {
      throw new SandboxUnavailable('Docker is not reachable. Start Docker Desktop.');
    }

    // A fresh named volume per task: the container's only writable path, and it
    // goes away with the task, so nothing leaks between runs.
    const volumeName = `cleo-scratch-${options.taskId}-${randomUUID().slice(0, 8)}`;
    await this.docker.createVolume({ Name: volumeName, Labels: { 'cleo.ephemeral': 'true' } });

    const spec = buildContainerSpec(options.image, {
      taskId: options.taskId,
      scratchVolume: volumeName,
      ...(options.cmd ? { cmd: options.cmd } : {}),
    });

    const container = await this.docker.createContainer(spec);
    let stdout = '';
    let killedBecause: 'timeout' | undefined;

    const timer = setTimeout(() => {
      killedBecause = 'timeout';
      void container.kill().catch(() => { /* already gone */ });
    }, options.timeoutMs ?? 60_000);

    try {
      const stream = await container.attach({ stream: true, stdout: true, stderr: false });
      stream.on('data', (chunk: Buffer) => { stdout += chunk.toString('utf8'); });

      await container.start();
      const result = await container.wait();

      return {
        exitCode: Number(result.StatusCode ?? 0),
        stdout,
        ...(killedBecause ? { killedBecause } : {}),
      };
    } finally {
      clearTimeout(timer);
      // AutoRemove handles the container; the volume is ours to clean up.
      // Best effort: a leaked scratch volume is untidy, not dangerous, and
      // throwing here would mask whatever the run actually returned.
      await this.docker.getVolume(volumeName).remove({ force: true })
        .catch(() => { /* already gone, or Docker went away mid-run */ });
    }
  }
}
