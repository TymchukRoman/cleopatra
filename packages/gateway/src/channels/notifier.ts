import type { ChannelAdapter, OutboundCard, DeliveredCard } from './adapter.js';
import type { Store } from '../store/store.js';
import { decideDelivery } from './policy.js';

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
export interface QuietHours {
  start: string;
  end: string;
  timezone: string;
  enabled: boolean;
}

export class OwnerNotifier {
  /**
   * Read through a function, not captured once.
   *
   * The owner changes quiet hours in Settings while the process is running, and
   * a window snapshotted at construction would keep the old one until the next
   * restart — which on this machine is up to a week.
   */
  constructor(
    private readonly adapters: ChannelAdapter[],
    private readonly store: Store,
    private readonly quietHours?: () => QuietHours,
  ) {}

  /** True when at least one channel could carry a message right now. */
  canReach(): boolean {
    return this.adapters.some((a) => a.isRunning());
  }

  async notify(card: OutboundCard, kind = 'notify'): Promise<DeliveredCard[]> {
    /**
     * Quiet hours, applied here rather than at each call site.
     *
     * Every notification shares one pipe with the approval cards, so a watch
     * firing at 03:40 does not cost the owner sleep — it costs them the habit of
     * looking at the channel that also carries the thing they needed to see.
     * See `policy.ts` for what breaks through and why.
     */
    const window = this.quietHours?.();
    if (window) {
      const decision = decideDelivery({ kind, at: new Date(), window, enabled: window.enabled });
      if (!decision.deliver) {
        this.store.holdNotification({ kind, text: card.text, reason: decision.reason });
        this.store.appendAudit({
          taskId: null,
          action: `${kind}.held`,
          detail: { reason: decision.reason, length: card.text.length },
        });
        return [];
      }
    }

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

  /**
   * Sends everything that was held, once quiet hours are over.
   *
   * Called from the heartbeat, so nothing needs its own timer. Delivered oldest
   * first: a night's worth of watch alerts read as a story in the order they
   * happened and as noise in any other.
   */
  async flushHeld(): Promise<number> {
    const window = this.quietHours?.();
    // Still quiet: leave them. Called on every heartbeat, so this is the
    // common case rather than the exception.
    if (window
      && !decideDelivery({ kind: 'notify', at: new Date(), window, enabled: window.enabled }).deliver) {
      return 0;
    }

    let sent = 0;
    for (const held of this.store.listHeldNotifications()) {
      /**
       * Released before delivery, not after.
       *
       * If a channel throws mid-flush the message is lost, which is bad once;
       * releasing afterwards would replay the whole backlog on every heartbeat
       * until the channel recovered, which is bad every fifteen minutes.
       */
      this.store.releaseHeldNotification(held.id);
      for (const adapter of this.adapters) {
        if (!adapter.isRunning()) continue;
        await adapter.notifyOwner({ text: held.text }).catch(() => null);
      }
      sent += 1;
    }

    if (sent > 0) {
      this.store.appendAudit({ taskId: null, action: 'notify.flushed', detail: { count: sent } });
    }
    return sent;
  }

  /** Rewrites a delivered card everywhere it landed. */
  async resolve(cards: DeliveredCard[], text: string): Promise<void> {
    for (const card of cards) {
      const adapter = this.adapters.find((a) => a.id === card.channel);
      if (adapter) await adapter.resolveCard(card.ref, text).catch(() => { /* gone */ });
    }
  }
}
