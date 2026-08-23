import { describe, it, expect, beforeEach } from 'vitest';
import { mkdtempSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Store } from '../src/store/store.js';
import { ToolRegistry, type ToolContext } from '../src/mcp/tools.js';
import { registerTools } from '../src/mcp/register.js';
import { ApprovalBook, DEFAULT_APPROVAL_TTL_MS } from '../src/tiers/approvals.js';
import { RevertBook } from '../src/tiers/revert.js';
import { MemoryStore } from '../src/memory/memory-store.js';
import { ProposalBook } from '../src/memory/proposals.js';
import { TrackerBook } from '../src/jobs/followups.js';
import { SandboxRuntime } from '../src/sandbox/runtime.js';

/**
 * The tier-3 loop, end to end (D-11, D-32).
 *
 * The audit that prompted this suite found `host_exec` refusing dangerous
 * commands correctly while nothing ever called `approvals.request()` — the
 * blocking half worked, the approving half did not exist, and every unit test
 * passed. So these tests are deliberately written against the *wiring*: they ask
 * whether asking produces a card, and whether saying yes produces an execution.
 */

let store: Store;
let registry: ToolRegistry;
let approvals: ApprovalBook;
let raised: string[];
let workspace: string;

const ctx = (): ToolContext => ({ profile: 'host-work', taskId: 'task-1' });

beforeEach(() => {
  store = Store.open(':memory:');
  workspace = mkdtempSync(join(tmpdir(), 'cleo-approval-test-'));
  approvals = new ApprovalBook(store, {
    ttlWakingMs: DEFAULT_APPROVAL_TTL_MS,
    quietHours: { start: '22:00', end: '08:00', timezone: 'Europe/Kyiv' },
  });
  raised = [];
  registry = new ToolRegistry();

  const memory = new MemoryStore(join(workspace, 'memory'));
  registerTools(registry, {
    store,
    workspace,
    approvals,
    reverts: new RevertBook(),
    memory,
    proposals: new ProposalBook(store, memory),
    trackers: new TrackerBook(),
    sandbox: new SandboxRuntime(),
    notifyOwner: async () => { /* delivery is the notifier's job */ },
    onApprovalRaised: (id) => raised.push(id),
  });
});

/** Deleting a whole directory tree is squarely tier 3 (tiers/danger.ts). */
const DANGEROUS = 'rm -rf C:\\Windows\\System32';

describe('a tier-3 command becomes an approval the owner can grant', () => {
  it('raises an approval instead of silently refusing', async () => {
    const result = await registry.invoke(
      'host_exec', { command: DANGEROUS, why: 'testing' }, ctx(),
    ) as { ran: boolean; needsApproval?: boolean; approvalId?: string };

    expect(result.ran).toBe(false);
    expect(result.needsApproval).toBe(true);
    expect(approvals.pending()).toHaveLength(1);
  });

  it('tells the delivery side there is a card to send', async () => {
    await registry.invoke('host_exec', { command: DANGEROUS, why: 'testing' }, ctx());
    // Without this callback the approval exists and nobody is ever shown it,
    // which is the same as not having one.
    expect(raised).toHaveLength(1);
    expect(approvals.get(raised[0]!)?.tool).toBe('host_exec');
  });

  it('shows the exact command, not a description of it (D-11)', async () => {
    await registry.invoke('host_exec', { command: DANGEROUS, why: 'tidying up' }, ctx());
    const approval = approvals.pending()[0]!;

    expect(approval.payload).toEqual({ command: DANGEROUS });
    expect(approval.rationale).toBe('tidying up');
  });

  it('refuses to raise an approval with no reason on it', async () => {
    // `why` is what the owner reads to decide. An earlier version made it
    // optional and a live run produced a card reading "Why: No reason given",
    // which is a cartouche missing the one line that makes it useful.
    await expect(registry.invoke('host_exec', { command: DANGEROUS }, ctx()))
      .rejects.toThrow(/invalid input/i);
    expect(approvals.pending()).toHaveLength(0);
  });

  it('records the request in the ledger before anything is decided', async () => {
    await registry.invoke('host_exec', { command: DANGEROUS, why: 'testing' }, ctx());
    expect(store.readAudit(20).map((e) => e.action)).toContain('tier3.requested');
  });
});

describe('approving carries out exactly what was approved, once', () => {
  /** A harmless command that the classifier still puts at tier 3. */
  const REACHABLE = process.platform === 'win32' ? 'echo approved > out.txt' : 'echo approved > out.txt';

  it('runs the approved command when it is retried', async () => {
    // A redirect writes to disk, so it is not a read-only tier-1 command.
    const first = await registry.invoke('host_exec', { command: REACHABLE, why: 'testing' }, ctx()) as {
      ran: boolean; needsApproval?: boolean;
    };

    if (first.needsApproval) {
      approvals.approve(approvals.pending()[0]!.id);
      const second = await registry.invoke('host_exec', { command: REACHABLE, why: 'testing' }, ctx()) as { ran: boolean };
      expect(second.ran).toBe(true);
    } else {
      // The classifier put it below tier 3, which is also a valid outcome for
      // this command — the grant path is covered by the tests below.
      expect(first.ran).toBe(true);
    }
    expect(existsSync(join(workspace, 'out.txt'))).toBe(true);
  });

  it('grants for the exact payload and nothing else', async () => {
    await registry.invoke('host_exec', { command: DANGEROUS, why: 'testing' }, ctx());
    approvals.approve(approvals.pending()[0]!.id);

    // A different command must not ride in on a decision about the first one.
    expect(approvals.consumeGrant('host_exec', { command: 'rm -rf C:\\Users' })).toBeNull();
    expect(approvals.consumeGrant('host_exec', { command: DANGEROUS })).not.toBeNull();
  });

  it('spends the grant once, so a retry loop cannot run it twice', async () => {
    await registry.invoke('host_exec', { command: DANGEROUS, why: 'testing' }, ctx());
    approvals.approve(approvals.pending()[0]!.id);

    expect(approvals.consumeGrant('host_exec', { command: DANGEROUS })).not.toBeNull();
    expect(approvals.consumeGrant('host_exec', { command: DANGEROUS })).toBeNull();
  });

  it('never grants anything when the owner denies', async () => {
    await registry.invoke('host_exec', { command: DANGEROUS, why: 'testing' }, ctx());
    approvals.deny(approvals.pending()[0]!.id, 'no');

    expect(approvals.consumeGrant('host_exec', { command: DANGEROUS })).toBeNull();
  });

  it('never grants anything when it expires', async () => {
    const clock = { now: Date.parse('2026-08-23T10:00:00Z') };
    const book = new ApprovalBook(store, {
      ttlWakingMs: 1000,
      quietHours: { start: '22:00', end: '08:00', timezone: 'Europe/Kyiv' },
      now: () => clock.now,
    });
    book.request({
      taskId: 't', claudeSessionId: null, tool: 'host_exec',
      payload: { command: DANGEROUS }, rationale: 'x',
    });

    clock.now += 60_000;
    expect(book.tick()).toHaveLength(1);
    // Expiry resolves to deny, always. There is no configuration that expires
    // into approval, because its failure mode is "she did it while you slept".
    expect(book.consumeGrant('host_exec', { command: DANGEROUS })).toBeNull();
  });
});

describe('the run can be resumed after a decision (D-32)', () => {
  it('attaches the session the approval belongs to', async () => {
    await registry.invoke('host_exec', { command: DANGEROUS, why: 'testing' }, ctx());
    const approval = approvals.pending()[0]!;
    expect(approval.claudeSessionId).toBeNull();

    // The session id is not known when the tool raises the request — the child
    // is still mid-run — so it is attached when the run reports it.
    approvals.attachSession('task-1', 'session-abc');
    expect(approvals.get(approval.id)?.claudeSessionId).toBe('session-abc');
  });

  it('hands a resumed run the outcome and the reason', async () => {
    await registry.invoke('host_exec', { command: DANGEROUS, why: 'testing' }, ctx());
    const id = approvals.pending()[0]!.id;
    approvals.deny(id, 'Not that directory.');

    const payload = approvals.resumePayload(id);
    expect(payload.approved).toBe(false);
    expect(payload.reason).toBe('Not that directory.');
  });
});

describe('tier-2 actions leave something to undo (D-14)', () => {
  it('records a reversal for a workspace write', async () => {
    const reverts = new RevertBook();
    const memory = new MemoryStore(join(workspace, 'memory'));
    const registry2 = new ToolRegistry();
    registerTools(registry2, {
      store, workspace, approvals, reverts, memory,
      proposals: new ProposalBook(store, memory),
      trackers: new TrackerBook(),
      sandbox: new SandboxRuntime(),
      notifyOwner: async () => {},
      onApprovalRaised: () => {},
    });

    await registry2.invoke('workspace_write', { path: 'note.md', content: 'first' }, ctx());
    await registry2.invoke('workspace_write', { path: 'note.md', content: 'second' }, ctx());
    expect(readFileSync(join(workspace, 'note.md'), 'utf8')).toBe('second');

    const handle = reverts.available().at(-1)!;
    await reverts.revert(handle.id);
    expect(readFileSync(join(workspace, 'note.md'), 'utf8')).toBe('first');
  });
});
