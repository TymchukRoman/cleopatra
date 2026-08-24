import { describe, it, expect, beforeEach } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { registerProjectTools } from '../src/projects/project-tools.js';
import { ProjectBook } from '../src/projects/projects.js';
import { ToolRegistry, type ToolContext } from '../src/mcp/tools.js';
import { RevertBook } from '../src/tiers/revert.js';
import { ApprovalBook, DEFAULT_APPROVAL_TTL_MS } from '../src/tiers/approvals.js';
import { Store } from '../src/store/store.js';

/**
 * Project tools (D-44).
 *
 * The claim under test is that handing agents a repository does not hand them a
 * way around the tier engine. `project_exec` goes through the same classifier as
 * `host_exec`, and there is deliberately no separate git tool for that reason.
 */

let store: Store;
let registry: ToolRegistry;
let projects: ProjectBook;
let reverts: RevertBook;
let approvals: ApprovalBook;
let raised: string[];
let repo: string;
let projectId: string;

const ctx = (): ToolContext => ({ profile: 'host-work', taskId: 'task-1' });

function makeRepo(prefix: string): string {
  const root = mkdtempSync(join(tmpdir(), prefix));
  mkdirSync(join(root, '.git'), { recursive: true });
  return root;
}

beforeEach(() => {
  store = Store.open(':memory:');
  registry = new ToolRegistry();
  projects = new ProjectBook(store);
  reverts = new RevertBook();
  approvals = new ApprovalBook(store, {
    ttlWakingMs: DEFAULT_APPROVAL_TTL_MS,
    quietHours: { start: '22:00', end: '08:00', timezone: 'Europe/Kyiv' },
  });
  raised = [];

  repo = makeRepo('cleo-ptools-');
  mkdirSync(join(repo, 'src'), { recursive: true });
  writeFileSync(join(repo, 'src', 'export.ts'), 'export function toXlsx() { return 1; }\n');
  writeFileSync(join(repo, 'README.md'), '# demo\n');

  projectId = projects.add({ name: 'demo', root: repo }).id;
  registerProjectTools({
    registry, projects, reverts, approvals, store,
    onApprovalRaised: (id) => raised.push(id),
  });
});

describe('reading', () => {
  it('lists files and skips the noise', async () => {
    mkdirSync(join(repo, 'node_modules', 'junk'), { recursive: true });
    writeFileSync(join(repo, 'node_modules', 'junk', 'x.js'), 'x');

    const out = await registry.invoke('project_list', { projectId }, ctx()) as { entries: string[] };
    expect(out.entries.some((e) => e.includes('export.ts'))).toBe(true);
    // Walking node_modules is useless and slow enough to look like a hang.
    expect(out.entries.some((e) => e.includes('node_modules'))).toBe(false);
  });

  it('reads a file', async () => {
    const out = await registry.invoke('project_read', { projectId, path: 'README.md' }, ctx()) as
      { exists: boolean; content: string };
    expect(out.content).toContain('demo');
  });

  it('searches contents', async () => {
    const out = await registry.invoke('project_search', { projectId, query: 'toXlsx' }, ctx()) as
      { matches: { path: string }[] };
    expect(out.matches[0]?.path).toContain('export.ts');
  });

  it('refuses to read outside the project', async () => {
    await expect(registry.invoke('project_read', { projectId, path: '../../../secrets' }, ctx()))
      .rejects.toThrow(/escapes/i);
  });
});

describe('writing', () => {
  it('writes and records an undo', async () => {
    await registry.invoke('project_write', { projectId, path: 'src/csv.ts', content: 'v1' }, ctx());
    await registry.invoke('project_write', { projectId, path: 'src/csv.ts', content: 'v2' }, ctx());
    expect(readFileSync(join(repo, 'src', 'csv.ts'), 'utf8')).toBe('v2');

    const handle = reverts.available().at(-1)!;
    await reverts.revert(handle.id);
    expect(readFileSync(join(repo, 'src', 'csv.ts'), 'utf8')).toBe('v1');
  });

  it('refuses to write outside the project', async () => {
    await expect(registry.invoke(
      'project_write', { projectId, path: '../escape.txt', content: 'x' }, ctx(),
    )).rejects.toThrow(/escapes/i);
  });
});

describe('running commands goes through the same tier engine', () => {
  it('raises an approval for a force push', async () => {
    /**
     * Why there is no separate git tool. A `git_push` that skipped the
     * classifier would be a hole shaped exactly like the commands people most
     * want gated.
     */
    const out = await registry.invoke('project_exec', {
      projectId, command: 'git push --force origin main', why: 'ship it',
    }, ctx()) as { ran: boolean; needsApproval?: boolean };

    expect(out.ran).toBe(false);
    expect(out.needsApproval).toBe(true);
    expect(raised).toHaveLength(1);
  });

  it('raises an approval for a package install', async () => {
    const out = await registry.invoke('project_exec', {
      projectId, command: 'npm install left-pad', why: 'need it',
    }, ctx()) as { needsApproval?: boolean };
    expect(out.needsApproval).toBe(true);
  });

  it('names which project on the card, not just the command', async () => {
    // "Run npm install" is not enough to decide on when three are registered.
    await registry.invoke('project_exec', {
      projectId, command: 'npm install left-pad', why: 'need it',
    }, ctx());

    expect(approvals.pending()[0]!.payload).toMatchObject({
      command: 'npm install left-pad', project: 'demo',
    });
  });

  it('refuses to raise one without a reason', async () => {
    await expect(registry.invoke('project_exec', { projectId, command: 'git status' }, ctx()))
      .rejects.toThrow(/invalid input/i);
  });

  it('carries out exactly what was approved, once', async () => {
    await registry.invoke('project_exec', {
      projectId, command: 'git push --force origin main', why: 'ship it',
    }, ctx());
    approvals.approve(approvals.pending()[0]!.id);

    // Byte-exact, including the project name — the same object the card shows.
    const payload = { projectId, project: 'demo', command: 'git push --force origin main' };
    expect(approvals.consumeGrant('project_exec', payload)).not.toBeNull();
    // Spent. A retry loop cannot turn one approval into two pushes.
    expect(approvals.consumeGrant('project_exec', payload)).toBeNull();
  });

  it('does not let an approval in one project authorise the same command in another', async () => {
    const other = projects.add({ name: 'other', root: makeRepo('cleo-other-') });

    await registry.invoke('project_exec', {
      projectId, command: 'git push --force origin main', why: 'x',
    }, ctx());
    approvals.approve(approvals.pending()[0]!.id);

    // The grant is keyed on the exact payload, and the project is part of it.
    expect(approvals.consumeGrant('project_exec', {
      projectId: other.id, project: 'other', command: 'git push --force origin main',
    })).toBeNull();
  });
});
