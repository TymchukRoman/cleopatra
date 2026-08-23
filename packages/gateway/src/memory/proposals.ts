import { randomUUID } from 'node:crypto';
import { MemoryStore, NAMESPACES, type NamespaceName } from './memory-store.js';
import type { Store } from '../store/store.js';

/**
 * The review gate on memory writes (Blueprint §4, Concerns §2).
 *
 * Cleopatra may *propose* a memory change; it lands only after the owner approves
 * it. That single gate prevents two different failures at once — junk-memory
 * drift, where the store slowly fills with noise nobody chose, and memory
 * poisoning, where an injected instruction persists and fires days later.
 *
 * The weekly "dreaming" consolidation goes through exactly this path. It is not a
 * special case with its own rules; it is a proposal like any other, which is what
 * stops "unreviewed self-writes" creeping back in as a convenience.
 */

/** Minimal line diff — enough for a human to see what would change. */
export function diffLines(before: string, after: string): string {
  const a = before.split('\n');
  const b = after.split('\n');
  const out: string[] = [];

  const max = Math.max(a.length, b.length);
  for (let i = 0; i < max; i += 1) {
    const left = a[i];
    const right = b[i];
    if (left === right) continue;
    if (left !== undefined && left !== '') out.push(`- ${left}`);
    if (right !== undefined && right !== '') out.push(`+ ${right}`);
  }
  return out.join('\n');
}

export interface ProposalInput {
  namespace: NamespaceName;
  name: string;
  content: string;
  /** Why Cleopatra thinks this belongs. Shown behind a disclosure. */
  rationale: string;
}

export interface Proposal extends ProposalInput {
  id: string;
  diff: string;
  status: 'pending' | 'approved' | 'rejected';
}

export class ProposalBook {
  private readonly proposals = new Map<string, Proposal>();

  constructor(
    private readonly store: Store,
    private readonly memory: MemoryStore,
  ) {}

  propose(input: ProposalInput): Proposal {
    if (NAMESPACES[input.namespace].writableBy === 'owner') {
      throw new Error(
        `Cleopatra cannot propose changes to "${input.namespace}" — it is written by the owner only.`,
      );
    }

    const before = this.memory.read(input.namespace, input.name) ?? '';
    const proposal: Proposal = {
      ...input,
      id: randomUUID(),
      diff: diffLines(before, input.content),
      status: 'pending',
    };
    this.proposals.set(proposal.id, proposal);

    this.store.appendAudit({
      taskId: null,
      action: 'memory.proposed',
      detail: { id: proposal.id, namespace: input.namespace, name: input.name },
    });
    return proposal;
  }

  private settle(id: string): Proposal {
    const proposal = this.proposals.get(id);
    if (!proposal) throw new Error(`No such proposal: ${id}`);
    if (proposal.status !== 'pending') {
      throw new Error(`Proposal ${id} was already ${proposal.status}.`);
    }
    return proposal;
  }

  approve(id: string): void {
    const proposal = this.settle(id);
    // "agent-reviewed" is the whole point: the write is permitted because a human
    // read the diff, not because the agent asked nicely.
    this.memory.write(proposal.namespace, proposal.name, proposal.content, 'agent-reviewed');
    proposal.status = 'approved';
    this.store.appendAudit({
      taskId: null,
      action: 'memory.approved',
      detail: { id, namespace: proposal.namespace, name: proposal.name },
    });
  }

  reject(id: string, reason: string): void {
    const proposal = this.settle(id);
    proposal.status = 'rejected';
    this.store.appendAudit({ taskId: null, action: 'memory.rejected', detail: { id, reason } });
  }

  pending(): Proposal[] {
    return [...this.proposals.values()].filter((p) => p.status === 'pending');
  }
}
