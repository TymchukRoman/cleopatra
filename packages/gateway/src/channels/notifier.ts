import type { ChannelAdapter, ChannelId, OutboundCard, DeliveredCard } from './adapter.js';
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
import { reach, type Reach } from './reach.js';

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
    /**
     * Places a message can go that are not conversations (ledger #156, #159).
     *
     * A desktop toast and a Slack webhook cannot listen, so they are not
     * `ChannelAdapter`s — see `sinks.ts`. They receive the text of a card and
     * nothing else: no buttons, because a sink has nowhere to put them, and an
     * approval that looked answerable and was not would be worse than one that
     * never arrived.
     */
    private readonly sinks: import('./sinks.js').Sink[] = [],
  ) {}

  /** True when at least one channel could carry a message right now. */
  canReach(): boolean {
    return this.adapters.some((a) => a.isRunning())
      || this.sinks.some((s) => s.capability().status === 'ready');
  }

  /**
   * *Where* it would land, not merely whether (D-102).
   *
   * `canReach()` answers a boolean, and a boolean cannot tell the owner the one
   * thing that matters about an alert at three in the morning: whether it goes
   * anywhere other than the machine they are asleep next to. A desktop toast is
   * monitoring you find out about when you next sit down.
   *
   * `desktop` is the only sink that does not leave this machine. Chat adapters
   * always do; where they go from there is the owner's business, and this
   * deliberately never claims a phone (see `reach.ts`).
   */
  where(): Reach {
    return reach([
      ...this.adapters.map((a) => ({
        id: a.id, running: a.isRunning(), elsewhere: true,
      })),
      ...this.sinks.map((s) => ({
        id: s.id,
        running: s.capability().status === 'ready',
        elsewhere: s.id !== 'desktop',
      })),
    ]);
  }

  /**
   * `only` sends to one channel rather than all of them (D-62).
   *
   * Every notification went to every running adapter, so an automation whose
   * answer belongs in one place — the noisy hourly one you want on Discord and
   * not on your phone — had two settings: everywhere, or off.
   *
   * Absent means all, which is what every existing caller gets.
   */
  async notify(
    card: OutboundCard,
    kind = 'notify',
    only?: ChannelId | null,
  ): Promise<DeliveredCard[]> {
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
      if (only && adapter.id !== only) continue;
      // One channel being broken must not stop the others. A blocked Telegram bot
      // is not a reason for the Discord copy to go missing too.
      const handle = await adapter.notifyOwner(card).catch(() => null);
      if (handle) delivered.push(handle);
    }

    /**
     * And the one-way places (ledger #156, #159).
     *
     * Skipped entirely when `only` names a channel: "send this to Discord" is
     * an instruction about where it goes, and a copy appearing on the desktop
     * as well would make that setting a lie.
     *
     * A card with buttons still goes — as text. The buttons are answered on
     * the dashboard or in a chat channel; a sink is where you find out there
     * is something to answer.
     */
    let sank = 0;
    if (!only) {
      for (const sink of this.sinks) {
        if (sink.capability().status !== 'ready') continue;
        // One failing sink must not stop the others, for the same reason a
        // blocked Telegram bot must not lose the Discord copy.
        if (await sink.send(card.text).catch(() => false)) sank += 1;
      }
    }

    /**
     * A notification that reached nobody, written down (D-102).
     *
     * This path returned an empty array *successfully*: a watch fires at three
     * in the morning with nothing configured, the alert goes nowhere, and no
     * screen in the product ever says so. Every monitoring feature Cleo has is
     * worth exactly what this line is worth.
     *
     * Length, never content — the same rule as the delivery entry below.
     */
    if (delivered.length === 0 && sank === 0) {
      this.store.appendAudit({
        taskId: null,
        action: `${kind}.nowhere`,
        detail: { length: card.text.length, ...(only ? { only } : {}) },
      });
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
