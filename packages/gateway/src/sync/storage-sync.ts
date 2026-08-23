import type { CapabilityState } from '@cleo/shared';
import type { SecretStore } from '../secrets/secret-store.js';

/**
 * Backups are optional (D-40).
 *
 * One interface, two implementations. `LocalOnly` is the **default and a complete,
 * supported mode** — not a stub, not a degraded state, and never described to the
 * owner as broken. Requiring a GitHub account to run a personal agent on your own
 * machine was an overreach in D-06, and this is the correction.
 *
 * The wording rule is deliberate and tested: "backups are off" is a choice the
 * owner made; "backups failed" would be a lie about a working install.
 */

export interface PushResult {
  pushed: boolean;
  reason: string;
}

export interface StorageSync {
  readonly kind: 'local' | 'git';
  capability(): CapabilityState;
  push(reason: string): Promise<PushResult>;
}

export class LocalOnly implements StorageSync {
  readonly kind = 'local' as const;

  constructor(private readonly note?: string) {}

  capability(): CapabilityState {
    if (this.note) return { status: 'degraded', reason: this.note };
    return {
      status: 'unconfigured',
      needs: ['storage.gitRemote'],
      setupHref: '/connections/backups',
    };
  }

  async push(): Promise<PushResult> {
    return { pushed: false, reason: 'Backups are off — everything is kept locally.' };
  }
}

export class GitMirror implements StorageSync {
  readonly kind = 'git' as const;

  constructor(
    private readonly remote: string,
    private readonly ageKey: string,
  ) {}

  capability(): CapabilityState {
    return { status: 'ready' };
  }

  async push(reason: string): Promise<PushResult> {
    // Phase 0 wires the decision and the interface; the commit-and-push mechanics,
    // age encryption of snapshots, and the back-fill path land in Phase 2 alongside
    // the memory documents that give them something worth versioning.
    void this.remote;
    void this.ageKey;
    return { pushed: false, reason: `Queued: ${reason}` };
  }
}

/**
 * Chooses the backend from what is configured.
 *
 * The case worth noticing: a remote configured **without** an encryption key falls
 * back to local and reports `degraded`. Pushing transcripts to GitHub in the clear
 * is worse than not backing them up at all, so a half-configured backup must not
 * quietly become a plaintext one.
 */
export function resolveSync(secrets: SecretStore): StorageSync {
  const remote = secrets.get('storage.gitRemote');
  if (!remote) return new LocalOnly();

  const ageKey = secrets.get('storage.ageKey');
  if (!ageKey) {
    return new LocalOnly(
      'A backup repository is set but no encryption key is. Staying local — ' +
        'transcripts will not be pushed in the clear.',
    );
  }

  return new GitMirror(remote, ageKey);
}
