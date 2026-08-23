import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Layered memory (Concerns §9, Blueprint §4).
 *
 * The layering is about **who may write**, not about tidiness:
 *
 *   profile      the owner writes, Cleopatra only reads. Standing instructions
 *                she cannot edit are standing instructions she cannot be talked
 *                into editing.
 *   preferences  Cleopatra proposes, the owner approves. The single gate that
 *                prevents both junk-memory drift and memory poisoning (D-35 era
 *                thinking; Concerns §2).
 *   quarantine   derived from untrusted content. Cleopatra writes freely, and it
 *                may NEVER be read into a trusted context — that is the taint path
 *                where an injected instruction persists and fires days later.
 *   episodic     machine-managed archive of what happened.
 *
 * Files are plaintext markdown on purpose: they are the tier that goes to git in
 * the clear (D-06/D-40), so their history is reviewable as diffs and the weekly
 * consolidation is a literal git diff the owner approves.
 */

export type Writer = 'owner' | 'agent' | 'agent-reviewed';

export interface Namespace {
  writableBy: Writer;
  /** False means the contents are untrusted-derived and may not be read plainly. */
  trusted: boolean;
}

export const NAMESPACES = {
  profile: { writableBy: 'owner', trusted: true },
  preferences: { writableBy: 'agent-reviewed', trusted: true },
  quarantine: { writableBy: 'agent', trusted: false },
  episodic: { writableBy: 'agent', trusted: true },
} as const satisfies Record<string, Namespace>;

export type NamespaceName = keyof typeof NAMESPACES;

export class QuarantinedWrite extends Error {
  constructor(name: string) {
    super(
      `"${name}" lives in the quarantine namespace and cannot be read into a ` +
        `trusted context. It was derived from content Cleopatra did not author ` +
        `(Concerns §2).`,
    );
    this.name = 'QuarantinedWrite';
  }
}

export type SafeRead = { ok: true; content: string | null } | { ok: false; reason: string };

const SAFE_NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;

export class MemoryStore {
  constructor(private readonly root: string) {}

  private pathFor(namespace: NamespaceName, name: string): string {
    // Names are validated rather than sanitised: silently rewriting a traversal
    // attempt into something harmless hides that it happened.
    if (!SAFE_NAME.test(name)) {
      throw new Error(`Invalid document name "${name}" — lowercase letters, digits and hyphens only.`);
    }
    return join(this.root, namespace, `${name}.md`);
  }

  write(namespace: NamespaceName, name: string, content: string, writer: Writer): void {
    const required = NAMESPACES[namespace].writableBy;

    if (required === 'owner' && writer !== 'owner') {
      throw new Error(
        `The "${namespace}" namespace is written by the owner only. Cleopatra reads it and cannot edit it.`,
      );
    }
    if (required === 'agent-reviewed' && writer === 'agent') {
      throw new Error(
        `Writes to "${namespace}" must be reviewed. Propose the change instead of writing it directly.`,
      );
    }

    const path = this.pathFor(namespace, name);
    mkdirSync(join(this.root, namespace), { recursive: true });
    writeFileSync(path, content, 'utf8');
  }

  read(namespace: NamespaceName, name: string): string | null {
    const path = this.pathFor(namespace, name);
    if (!existsSync(path)) return null;
    return readFileSync(path, 'utf8');
  }

  /** Read for use in a trusted context. Refuses anything untrusted-derived. */
  readTrusted(namespace: NamespaceName, name: string): string | null {
    if (!NAMESPACES[namespace].trusted) throw new QuarantinedWrite(name);
    return this.read(namespace, name);
  }

  /**
   * Corrupt state degrades the agent to a safe "amnesiac" mode with an alert,
   * rather than crash-looping or hallucinating its own config (Concerns §9).
   */
  readSafe(namespace: NamespaceName, name: string): SafeRead {
    try {
      const content = this.read(namespace, name);
      if (content !== null && content.includes('\u0000')) {
        return { ok: false, reason: `"${name}" appears corrupt (contains null bytes).` };
      }
      return { ok: true, content };
    } catch (err) {
      return { ok: false, reason: err instanceof Error ? err.message : String(err) };
    }
  }

  list(namespace: NamespaceName): string[] {
    const dir = join(this.root, namespace);
    if (!existsSync(dir)) return [];
    return readdirSync(dir).filter((f) => f.endsWith('.md')).map((f) => f.replace(/\.md$/, ''));
  }
}
