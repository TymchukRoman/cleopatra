import type Docker from 'dockerode';

/**
 * Container specifications for the sandbox tier (Concerns §5).
 *
 * Kept as a pure function so the security properties are unit-testable without a
 * Docker daemon. Those properties are the point of the whole tier, and they are
 * exactly the sort of thing that gets quietly relaxed during debugging — a bind
 * mount added "just to see the output", `Privileged` flipped to make something
 * work. A test asserting each one makes that relaxation fail loudly.
 *
 * Egress differs per image *on purpose*, and that difference is the control:
 * `cleo-fetch` must reach arbitrary hosts, so it holds no credentials and there is
 * nothing worth stealing; `cleo-exec` may hold task data, so its network is
 * default-deny. A container with both broad egress and credentials must not exist.
 */

export type ImageName = 'cleo-fetch' | 'cleo-exec' | 'cleo-browser';

export interface ImageProfile {
  network: 'broad' | 'allowlist';
  memoryMb: number;
  cpus: number;
  pidsLimit: number;
  /** Container-side path of the single writable volume. */
  scratchPath: string;
  /**
   * Size in MB of an in-memory `/tmp`, when the image needs one.
   *
   * Only `cleo-browser` does, and it needs it absolutely: Chromium cannot start
   * without a writable temp directory and dies with `EROFS ... mkdtemp` before
   * rendering anything. The tempting fix is turning off `ReadonlyRootfs`, which
   * would hand a writable filesystem to the largest untrusted surface in the
   * product. A tmpfs is writable, in memory, gone when the container is, mounted
   * `noexec` so nothing a hostile page drops there can be run, and bounded so it
   * cannot be used to eat the host's RAM.
   */
  tmpfsMb?: number;
}

export const IMAGES: Record<ImageName, ImageProfile> = {
  'cleo-fetch': { network: 'broad', memoryMb: 512, cpus: 1, pidsLimit: 128, scratchPath: '/scratch' },
  'cleo-exec': { network: 'allowlist', memoryMb: 1024, cpus: 2, pidsLimit: 256, scratchPath: '/scratch' },
  'cleo-browser': { network: 'broad', memoryMb: 2048, cpus: 2, pidsLimit: 512, scratchPath: '/scratch', tmpfsMb: 256 },
};

export interface SpecOptions {
  taskId: string;
  scratchVolume: string;
  cmd?: string[];
  /**
   * Run this argv directly, with no shell.
   *
   * The images use `ENTRYPOINT ["/bin/sh", "-c"]`, so `cmd` entries are *shell
   * strings*. That is convenient for a one-liner and wrong for anything carrying
   * a program: `['python3', '-c', code]` becomes `sh -c "python3" "-c" "code"`,
   * which runs python with no script, prints nothing, and exits 0 — a silent
   * success that looks exactly like a program producing no output.
   *
   * Passing argv clears the entrypoint so the interpreter is executed directly.
   * There is then no shell in the path at all, which is what makes interpolating
   * a generated program into an argument safe.
   */
  argv?: string[];
  /**
   * Extra environment for the agent inside. Values go IN, never out — this is how
   * a URL to fetch reaches the fetch agent without the gateway having to bind a
   * port or mount a path. Nothing secret belongs here: `cleo-fetch` talks to the
   * open web and is assumed hostile once it has (Concerns §5).
   */
  env?: Record<string, string>;
}

export function buildContainerSpec(image: ImageName, options: SpecOptions): Docker.ContainerCreateOptions {
  const profile = IMAGES[image];

  return {
    Image: image,
    // Never root. `--cap-drop=ALL` already removes most of the value of being
    // root, but the two together are what make an escape uninteresting.
    User: '10001:10001',
    ...(options.argv ? { Entrypoint: [] as string[], Cmd: options.argv } : { Cmd: options.cmd ?? [] }),
    Env: [
      `CLEO_TASK_ID=${options.taskId}`,
      ...Object.entries(options.env ?? {}).map(([k, v]) => `${k}=${v}`),
    ],
    Labels: { 'cleo.task': options.taskId, 'cleo.ephemeral': 'true' },

    // No ports. Docker Desktop publishes to 0.0.0.0 by default, which is the
    // specific way a sandbox on Windows ends up on the LAN (Concerns §6).
    ExposedPorts: {},

    HostConfig: {
      /**
       * Removed explicitly rather than by the daemon's reaper.
       *
       * `AutoRemove: true` races `wait()`: a container that exits quickly can be
       * reaped before the exit code is read, and the call comes back
       * "no such container". It showed up as a flaky sandbox test under load —
       * and a flaky test in a security suite is one people learn to re-run.
       * `runtime.ts` removes it in a finally block, so it is still ephemeral per
       * task, just deterministically so.
       */
      AutoRemove: false,
      ReadonlyRootfs: true,
      // Empty for every image that does not ask for one: each writable path is
      // a decision, not a default.
      Tmpfs: profile.tmpfsMb
        ? { '/tmp': `rw,noexec,nosuid,size=${profile.tmpfsMb}m` }
        : {},
      // Exactly one writable path, and it is a named volume rather than a bind:
      // no host directory is reachable from inside at all.
      Binds: [`${options.scratchVolume}:${profile.scratchPath}`],
      CapDrop: ['ALL'],
      SecurityOpt: ['no-new-privileges'],
      Privileged: false,
      Memory: profile.memoryMb * 1024 * 1024,
      NanoCpus: profile.cpus * 1_000_000_000,
      PidsLimit: profile.pidsLimit,
      PortBindings: {},
      NetworkMode: profile.network === 'broad' ? 'cleo-broad' : 'cleo-allowlist',
    },
  };
}
