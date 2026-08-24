import { z } from 'zod';
import { readFileSync, writeFileSync, existsSync, readdirSync, statSync, mkdirSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import type { ToolRegistry } from '../mcp/tools.js';
import type { ProjectBook } from './projects.js';
import type { RevertBook } from '../tiers/revert.js';
import type { ApprovalBook } from '../tiers/approvals.js';
import { HostExec } from '../tiers/host-exec.js';
import type { Store } from '../store/store.js';

/**
 * What an agent can do inside a project (D-44).
 *
 * Claude-Code-like capability — read, search, edit, run commands — with the tier
 * engine unchanged underneath. That last part is the whole design: `project_exec`
 * goes through the *same* classifier as `host_exec`, so `git push --force`, every
 * package install and everything touching a credential store is still tier 3 and
 * still produces a cartouche. There is deliberately no separate git tool, because
 * a git tool that bypassed the classifier would be a hole shaped exactly like the
 * commands people most want gated.
 *
 * Reads are tier 1. Writes are tier 2 and record a revert receipt, so "undo the
 * last thing" works on a project file the same way it works in the workspace.
 */

export interface ProjectToolDeps {
  registry: ToolRegistry;
  projects: ProjectBook;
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

export function registerProjectTools(deps: ProjectToolDeps): void {
  const { registry, projects, reverts, approvals, store, onApprovalRaised } = deps;
  const hostExec = new HostExec(store);

  registry.define({
    name: 'project_list',
    description: 'List the files in a registered project. Skips .git, node_modules and build output.',
    tier: 1,
    input: z.object({
      projectId: z.string().min(1),
      path: z.string().max(400).optional(),
    }),
    run: async ({ projectId, path }) => {
      const project = projects.get(projectId);
      if (!project) return { refused: true, reason: 'No such project.' };

      const dir = projects.resolve(projectId, path ?? '.');
      if (!existsSync(dir)) return { entries: [] };

      const out: string[] = [];
      if (statSync(dir).isDirectory()) walk(project.root, dir, out, 2000);
      return { entries: out, truncated: out.length >= 2000 };
    },
  });

  registry.define({
    name: 'project_read',
    description: 'Read a file from a registered project.',
    tier: 1,
    input: z.object({ projectId: z.string().min(1), path: z.string().min(1).max(400) }),
    run: async ({ projectId, path }) => {
      const file = projects.resolve(projectId, path);
      if (!existsSync(file)) return { exists: false, content: null };

      const bytes = statSync(file).size;
      if (bytes > MAX_FILE_BYTES) {
        return { exists: true, content: null, tooLarge: true, bytes };
      }
      return { exists: true, content: readFileSync(file, 'utf8') };
    },
  });

  registry.define({
    name: 'project_search',
    description: 'Find files in a project whose contents match a string. Case-insensitive.',
    tier: 1,
    input: z.object({
      projectId: z.string().min(1),
      query: z.string().min(1).max(200),
    }),
    run: async ({ projectId, query }) => {
      const project = projects.get(projectId);
      if (!project) return { refused: true, reason: 'No such project.' };

      const files: string[] = [];
      walk(project.root, project.root, files, 5000);

      const needle = query.toLowerCase();
      const matches: { path: string; line: number; text: string }[] = [];

      for (const rel of files) {
        if (matches.length >= MAX_MATCHES) break;
        const full = join(project.root, rel);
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
    name: 'project_write',
    description: 'Write a file in a registered project. Reports what it did and can be undone.',
    tier: 2,
    input: z.object({
      projectId: z.string().min(1),
      path: z.string().min(1).max(400),
      content: z.string().max(1_000_000),
    }),
    run: async ({ projectId, path, content }, ctx) => {
      const file = projects.resolve(projectId, path);
      const existed = existsSync(file);
      const previous = existed ? readFileSync(file, 'utf8') : null;

      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, content, 'utf8');

      store.appendAudit({
        taskId: ctx.taskId,
        action: 'project.write',
        detail: { projectId, path, bytes: content.length, overwrote: existed },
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
    name: 'project_exec',
    description:
      'Run a command inside a registered project — tests, a build, git. Read-only commands ' +
      'run immediately; anything that changes the machine needs the owner’s approval.',
    tier: 2,
    input: z.object({
      projectId: z.string().min(1),
      command: z.string().min(1).max(4000),
      why: z.string().min(1).max(400).describe('Why you want to run this. The owner reads it.'),
    }),
    run: async ({ projectId, command, why }, ctx) => {
      const project = projects.get(projectId);
      if (!project) return { ran: false, refused: true, reason: 'No such project.' };

      /**
       * One payload, built once.
       *
       * The grant is keyed on the byte-exact payload, so the object handed to
       * `consumeGrant` and the object shown on the card have to be identical.
       * Writing them separately meant they drifted — the card gained the project
       * name, the grant did not, and approving stopped carrying anything out.
       */
      const payload = { projectId, project: project.name, command };
      const approvedBy = approvals.consumeGrant('project_exec', payload);

      // Through the same classifier as host_exec, in the project's own directory.
      // No separate git tool exists precisely so `git push --force` cannot slip
      // past the tier engine by being called something else.
      const outcome = await hostExec.run({
        command,
        cwd: project.root,
        taskId: ctx.taskId,
        ...(approvedBy ? { approvedBy } : {}),
      });

      if (outcome.kind === 'needs-approval') {
        const approval = approvals.request({
          taskId: ctx.taskId,
          claudeSessionId: null,
          tool: 'project_exec',
          // The exact payload, including which project (D-11). "Run npm install"
          // is not enough to decide on when three projects are registered.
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

export const PROJECT_TOOL_NAMES = [
  'project_list', 'project_read', 'project_search', 'project_write', 'project_exec',
] as const;
