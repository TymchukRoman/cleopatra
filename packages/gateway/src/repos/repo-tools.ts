import { z } from 'zod';
import { readFileSync, writeFileSync, existsSync, readdirSync, statSync, mkdirSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import type { ToolRegistry } from '../mcp/tools.js';
import type { RepoBook } from './repos.js';
import type { RevertBook } from '../tiers/revert.js';
import type { ApprovalBook } from '../tiers/approvals.js';
import { HostExec } from '../tiers/host-exec.js';
import type { Store } from '../store/store.js';

/**
 * What an agent can do inside a registered repository (D-44).
 *
 * Claude-Code-like capability — read, search, edit, run commands — with the tier
 * engine unchanged underneath. That last part is the whole design: `repo_exec`
 * goes through the *same* classifier as `host_exec`, so `git push --force`, every
 * package install and everything touching a credential store is still tier 3 and
 * still produces a cartouche. There is deliberately no separate git tool, because
 * a git tool that bypassed the classifier would be a hole shaped exactly like the
 * commands people most want gated.
 *
 * Reads are tier 1. Writes are tier 2 and record a revert receipt, so "undo the
 * last thing" works on a repository file the same way it works in the workspace.
 */

export interface RepoToolDeps {
  registry: ToolRegistry;
  repos: RepoBook;
  reverts: RevertBook;
  approvals: ApprovalBook;
  store: Store;
  onApprovalRaised: (approvalId: string) => void;
}

/** Directories never worth walking, and expensive to walk by accident. */
const SKIP = new Set(['.git', 'node_modules', 'dist', 'build', '.next', '.venv', '__pycache__']);
const MAX_MATCHES = 200;
const MAX_FILE_BYTES = 400_000;

function walk(root: string, dir: string, out: string[], limit: number): void {
  if (out.length >= limit) return;

  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (out.length >= limit) return;
    if (SKIP.has(entry.name)) continue;

    const full = join(dir, entry.name);
    if (entry.isDirectory()) walk(root, full, out, limit);
    else out.push(relative(root, full));
  }
}

export function registerRepoTools(deps: RepoToolDeps): void {
  const { registry, repos, reverts, approvals, store, onApprovalRaised } = deps;
  const hostExec = new HostExec(store);

  registry.define({
    name: 'repo_list',
    description: 'List the files in a registered repository. Skips .git, node_modules and build output.',
    tier: 1,
    input: z.object({
      repoId: z.string().min(1),
      path: z.string().max(400).optional(),
    }),
    run: async ({ repoId, path }) => {
      const repo = repos.get(repoId);
      if (!repo) return { refused: true, reason: 'No such repository.' };

      const dir = repos.resolve(repoId, path ?? '.');
      if (!existsSync(dir)) return { entries: [] };

      const out: string[] = [];
      if (statSync(dir).isDirectory()) walk(repo.root, dir, out, 2000);
      return { entries: out, truncated: out.length >= 2000 };
    },
  });

  registry.define({
    name: 'repo_read',
    description: 'Read a file from a registered repository.',
    tier: 1,
    input: z.object({ repoId: z.string().min(1), path: z.string().min(1).max(400) }),
    run: async ({ repoId, path }) => {
      const file = repos.resolve(repoId, path);
      if (!existsSync(file)) return { exists: false, content: null };

      const bytes = statSync(file).size;
      if (bytes > MAX_FILE_BYTES) {
        return { exists: true, content: null, tooLarge: true, bytes };
      }
      return { exists: true, content: readFileSync(file, 'utf8') };
    },
  });

  registry.define({
    name: 'repo_search',
    description: 'Find files in a repository whose contents match a string. Case-insensitive.',
    tier: 1,
    input: z.object({
      repoId: z.string().min(1),
      query: z.string().min(1).max(200),
    }),
    run: async ({ repoId, query }) => {
      const repo = repos.get(repoId);
      if (!repo) return { refused: true, reason: 'No such repository.' };

      const files: string[] = [];
      walk(repo.root, repo.root, files, 5000);

      const needle = query.toLowerCase();
      const matches: { path: string; line: number; text: string }[] = [];

      for (const rel of files) {
        if (matches.length >= MAX_MATCHES) break;
        const full = join(repo.root, rel);
        try {
          if (statSync(full).size > MAX_FILE_BYTES) continue;
          const lines = readFileSync(full, 'utf8').split('\n');
          lines.forEach((text, i) => {
            if (matches.length >= MAX_MATCHES) return;
            if (text.toLowerCase().includes(needle)) {
              matches.push({ path: rel, line: i + 1, text: text.slice(0, 200) });
            }
          });
        } catch { /* binary, unreadable, or gone since the walk */ }
      }
      return { matches, truncated: matches.length >= MAX_MATCHES };
    },
  });

  registry.define({
    name: 'repo_write',
    description: 'Write a file in a registered repository. Reports what it did and can be undone.',
    tier: 2,
    input: z.object({
      repoId: z.string().min(1),
      path: z.string().min(1).max(400),
      content: z.string().max(1_000_000),
    }),
    run: async ({ repoId, path, content }, ctx) => {
      const file = repos.resolve(repoId, path);
      const existed = existsSync(file);
      const previous = existed ? readFileSync(file, 'utf8') : null;

      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, content, 'utf8');

      store.appendAudit({
        taskId: ctx.taskId,
        action: 'repo.write',
        detail: { repoId, path, bytes: content.length, overwrote: existed },
      });

      // Tier 2 means undoable. A tool that cannot describe its own inverse has
      // no business being tier 2 (D-14).
      const handle = reverts.record<{ file: string; previous: string | null }>({
        receipt: { file, previous },
        describes: existed ? `Restore the previous ${path}` : `Delete ${path}`,
        revert: async (receipt) => {
          if (receipt.previous === null) writeFileSync(receipt.file, '', 'utf8');
          else writeFileSync(receipt.file, receipt.previous, 'utf8');
        },
      });

      return { written: true, overwrote: existed, revertId: handle.id };
    },
  });

  registry.define({
    name: 'repo_exec',
    description:
      'Run a command inside a registered repository — tests, a build, git. Read-only commands ' +
      'run immediately; anything that changes the machine needs the owner’s approval.',
    tier: 2,
    input: z.object({
      repoId: z.string().min(1),
      command: z.string().min(1).max(4000),
      why: z.string().min(1).max(400).describe('Why you want to run this. The owner reads it.'),
    }),
    run: async ({ repoId, command, why }, ctx) => {
      const repo = repos.get(repoId);
      if (!repo) return { ran: false, refused: true, reason: 'No such repository.' };

      /**
       * One payload, built once.
       *
       * The grant is keyed on the byte-exact payload, so the object handed to
       * `consumeGrant` and the object shown on the card have to be identical.
       * Writing them separately meant they drifted — the card gained the repository
       * name, the grant did not, and approving stopped carrying anything out.
       */
      const payload = { repoId, repo: repo.name, command };
      const approvedBy = approvals.consumeGrant('repo_exec', payload);

      // Through the same classifier as host_exec, in the repository's own directory.
      // No separate git tool exists precisely so `git push --force` cannot slip
      // past the tier engine by being called something else.
      const outcome = await hostExec.run({
        command,
        cwd: repo.root,
        taskId: ctx.taskId,
        ...(approvedBy ? { approvedBy } : {}),
      });

      if (outcome.kind === 'needs-approval') {
        const approval = approvals.request({
          taskId: ctx.taskId,
          claudeSessionId: null,
          tool: 'repo_exec',
          // The exact payload, including which repository (D-11). "Run npm install"
          // is not enough to decide on when three repos are registered.
          payload,
          rationale: why,
        });
        onApprovalRaised(approval.id);

        return {
          ran: false,
          needsApproval: true,
          approvalId: approval.id,
          reason: outcome.reason,
          note: 'The owner has been asked. Stop here — you will be resumed with their answer.',
        };
      }
      if (outcome.kind === 'failed') return { ran: false, error: outcome.reason };

      return {
        ran: true,
        exitCode: outcome.exitCode,
        stdout: outcome.stdout.slice(0, 20_000),
        stderr: outcome.stderr.slice(0, 4_000),
      };
    },
  });
}

export const REPO_TOOL_NAMES = [
  'repo_list', 'repo_read', 'repo_search', 'repo_write', 'repo_exec',
] as const;
