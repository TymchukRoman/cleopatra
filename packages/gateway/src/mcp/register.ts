import { z } from 'zod';
import { readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync } from 'node:fs';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { ToolRegistry } from './tools.js';
import { HostExec } from '../tiers/host-exec.js';
import type { Store } from '../store/store.js';

/**
 * Registers Cleopatra's actual capabilities as MCP tools (D-31).
 *
 * Every one of these is reachable only through the gateway, only from a profile
 * that declares it, and only after the tier engine has looked at it. The registry
 * checks profile membership; the tools themselves add whatever the specific
 * capability needs on top.
 */

export interface RegisterOptions {
  store: Store;
  workspace: string;
  /** Delivers a message to the owner. The one external channel a run may use. */
  notifyOwner: (text: string) => Promise<void>;
}

/**
 * Confines a path to the workspace.
 *
 * Validates rather than clamps: silently rewriting `../../Windows` into something
 * harmless hides that it was attempted, and the attempt is the interesting part.
 */
function insideWorkspace(workspace: string, path: string): string {
  const target = resolve(isAbsolute(path) ? path : join(workspace, path));
  const rel = relative(resolve(workspace), target);
  if (rel.startsWith('..') || isAbsolute(rel)) {
    throw new Error(`Path escapes the workspace: ${path}`);
  }
  return target;
}

export function registerTools(registry: ToolRegistry, options: RegisterOptions): void {
  const { store, workspace, notifyOwner } = options;
  const hostExec = new HostExec(store);

  registry.define({
    name: 'notify_owner',
    description:
      'Send a short message to the owner. This is the only channel a run may use; ' +
      'messaging anyone else is a tier-3 action and is not available here.',
    tier: 1,
    input: z.object({ text: z.string().min(1).max(4000) }),
    run: async ({ text }) => {
      await notifyOwner(text);
      return { delivered: true };
    },
  });

  registry.define({
    name: 'workspace_read',
    description: 'Read a UTF-8 file from Cleopatra’s workspace.',
    tier: 1,
    input: z.object({ path: z.string().min(1).max(400) }),
    run: async ({ path }) => {
      const target = insideWorkspace(workspace, path);
      if (!existsSync(target)) return { exists: false, content: null };
      return { exists: true, content: readFileSync(target, 'utf8').slice(0, 200_000) };
    },
  });

  registry.define({
    name: 'workspace_list',
    description: 'List files in Cleopatra’s workspace.',
    tier: 1,
    input: z.object({ path: z.string().max(400).optional() }),
    run: async ({ path }) => {
      const target = insideWorkspace(workspace, path ?? '.');
      if (!existsSync(target)) return { entries: [] };
      return { entries: readdirSync(target).slice(0, 500) };
    },
  });

  registry.define({
    name: 'workspace_write',
    description: 'Write a UTF-8 file inside Cleopatra’s workspace. Reports what it did.',
    tier: 2,
    input: z.object({ path: z.string().min(1).max(400), content: z.string().max(500_000) }),
    run: async ({ path, content }, ctx) => {
      const target = insideWorkspace(workspace, path);
      mkdirSync(join(target, '..'), { recursive: true });
      const existed = existsSync(target);
      const previous = existed ? readFileSync(target, 'utf8') : null;
      writeFileSync(target, content, 'utf8');

      store.appendAudit({
        taskId: ctx.taskId,
        action: 'workspace.write',
        detail: { path, bytes: content.length, overwrote: existed },
      });

      // The receipt a Revert needs (D-14). A tier-2 tool that cannot describe its
      // own inverse has no business being tier 2.
      return { written: true, overwrote: existed, previousLength: previous?.length ?? null };
    },
  });

  registry.define({
    name: 'host_exec',
    description:
      'Run a command on the owner’s machine. Read-only commands run immediately; ' +
      'anything that changes the machine is reported or blocked pending approval.',
    tier: 2,
    input: z.object({ command: z.string().min(1).max(4000) }),
    run: async ({ command }, ctx) => {
      const outcome = await hostExec.run({ command, cwd: workspace, taskId: ctx.taskId });

      if (outcome.kind === 'needs-approval') {
        // The tool does not perform tier-3 work; it says so and stops. Producing
        // the approval request IS the result.
        return { ran: false, needsApproval: true, reason: outcome.reason };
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
