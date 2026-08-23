import type { ChannelAdapter, OutboundCard, DeliveredCard } from './adapter.js';
import type { Store } from '../store/store.js';

/**
 * Delivery for everything Cleopatra says first (Blueprint §6).
 *
 * Fan-out across every running channel, because "which one is he on right now"
 * is not knowable and a missed approval is worse than a duplicate one. The card
 * is edited in place on *all* of them when it is decided, so a stale Approve
 * button cannot survive on Discord after the Telegram one was pressed.
 *
 * The case that shapes this file is **no channel at all**. On a fresh clone that
 * is the normal state (D-36), and a notifier that throws there would take the
 * scheduler down with it on first tick. So an undeliverable notification is
 * recorded in the ledger and reported as undelivered — the dashboard still shows
 * it, and nothing upstream has to care.
 */
export class OwnerNotifier {
  constructor(
    private readonly adapters: ChannelAdapter[],
    private readonly store: Store,
  ) {}

  /** True when at least one channel could carry a message right now. */
  canReach(): boolean {
    return this.adapters.some((a) => a.isRunning());
  }

  async notify(card: OutboundCard, kind = 'notify'): Promise<DeliveredCard[]> {
    const delivered: DeliveredCard[] = [];

    for (const adapter of this.adapters) {
      if (!adapter.isRunning()) continue;
      // One channel being broken must not stop the others. A blocked Telegram bot
      // is not a reason for the Discord copy to go missing too.
      const handle = await adapter.notifyOwner(card).catch(() => null);
      if (handle) delivered.push(handle);
    }

    this.store.appendAudit({
      taskId: null,
      action: `${kind}.delivered`,
      // Length, never content: notifications carry model output and owner data,
      // and the ledger is the one place both are readable together (Concerns §10).
      detail: { channels: delivered.map((d) => d.channel), length: card.text.length },
    });

    return delivered;
  }

  /** Rewrites a delivered card everywhere it landed. */
  async resolve(cards: DeliveredCard[], text: string): Promise<void> {
    for (const card of cards) {
      const adapter = this.adapters.find((a) => a.id === card.channel);
      if (adapter) await adapter.resolveCard(card.ref, text).catch(() => { /* gone */ });
    }
  }
}
