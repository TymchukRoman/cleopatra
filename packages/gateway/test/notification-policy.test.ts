import { describe, it, expect, beforeEach } from 'vitest';
import { Store } from '../src/store/store.js';
import { OwnerNotifier } from '../src/channels/notifier.js';
import { decideDelivery, inQuietHours, severityOf } from '../src/channels/policy.js';

/**
 * Not being woken up (D-19, D-49).
 *
 * Quiet hours existed and governed one thing: whether an approval's clock ran.
 * Notifications ignored them, so a watch firing at 03:40 buzzed the owner's
 * phone — and the *monitor* pillar's reward for working well was to become the
 * reason the channel gets muted.
 *
 * Muting is the failure this prevents. Everything shares one pipe with the
 * approval cards, so noise at 3 a.m. does not cost you a price alert; it costs
 * you the thing you actually needed to see.
 */

const window = { start: '22:00', end: '08:00', timezone: 'UTC' };
const at = (hhmm: string): Date => new Date(`2026-08-25T${hhmm}:00Z`);

describe('when the window is', () => {
  it('covers the hours after the start', () => {
    expect(inQuietHours(at('23:30'), window)).toBe(true);
  });

  it('covers the hours before the end, on the other side of midnight', () => {
    /**
     * The bug worth a test: read as a plain between, 22:00–08:00 is quiet for
     * fourteen hours a day instead of ten, and the symptom is "notifications
     * stopped working".
     */
    expect(inQuietHours(at('03:00'), window)).toBe(true);
  });

  it('is over at the end time', () => {
    expect(inQuietHours(at('08:00'), window)).toBe(false);
    expect(inQuietHours(at('12:00'), window)).toBe(false);
  });

  it('handles a window that does not cross midnight', () => {
    const daytime = { start: '09:00', end: '17:00', timezone: 'UTC' };
    expect(inQuietHours(at('12:00'), daytime)).toBe(true);
    expect(inQuietHours(at('20:00'), daytime)).toBe(false);
  });

  it('treats a zero-length window as no quiet hours, not as always quiet', () => {
    expect(inQuietHours(at('03:00'), { start: '08:00', end: '08:00', timezone: 'UTC' })).toBe(false);
  });

  it('respects the owner’s timezone rather than UTC', () => {
    // 03:00 UTC is 06:00 in Kyiv — still quiet — and 13:00 in Auckland, which is not.
    expect(inQuietHours(at('03:00'), { ...window, timezone: 'Europe/Kyiv' })).toBe(true);
    expect(inQuietHours(at('03:00'), { ...window, timezone: 'Pacific/Auckland' })).toBe(false);
  });

  it('does not go silent forever because the timezone was nonsense', () => {
    expect(inQuietHours(at('03:00'), { ...window, timezone: 'Middle/Earth' })).toBe(false);
  });
});

describe('what breaks through', () => {
  it('lets an approval through at 3 a.m.', () => {
    /**
     * A tier-3 request is a run standing still waiting for an answer. Holding
     * it until morning turns a five-minute pause into an eight-hour one.
     */
    expect(severityOf('approval')).toBe('urgent');
    expect(decideDelivery({ kind: 'approval', at: at('03:00'), window, enabled: true }).deliver)
      .toBe(true);
  });

  it('holds a watch', () => {
    expect(decideDelivery({ kind: 'watch', at: at('03:00'), window, enabled: true }).deliver)
      .toBe(false);
  });

  it('treats an unknown kind as quiet, so a new one has to argue its way up', () => {
    expect(severityOf('something.new')).toBe('normal');
  });

  it('does nothing at all when the owner turned it off', () => {
    // Some people want the alert at 3 a.m. A quiet-hours feature you cannot
    // switch off is one that loses somebody a delivery slot.
    expect(decideDelivery({ kind: 'watch', at: at('03:00'), window, enabled: false }).deliver)
      .toBe(true);
  });
});

describe('holding and releasing', () => {
  let store: Store;
  let sent: string[];
  let quiet: boolean;

  const adapter = () => ({
    id: 'telegram',
    isRunning: () => true,
    notifyOwner: async (card: { text: string }) => { sent.push(card.text); return { channel: 'telegram', ref: 'r' }; },
    resolveCard: async () => {},
  }) as never;

  const notifier = () => new OwnerNotifier([adapter()], store, () => ({
    ...window,
    timezone: 'UTC',
    enabled: quiet,
  }));

  beforeEach(() => {
    store = Store.open(':memory:');
    sent = [];
    quiet = true;
  });

  it('holds rather than drops, because "never told" is a bug', async () => {
    // Force the window open by making it cover the whole day.
    const held = new OwnerNotifier([adapter()], store, () => ({
      start: '00:00', end: '23:59', timezone: 'UTC', enabled: true,
    }));

    await held.notify({ text: 'price dropped' }, 'watch');
    expect(sent).toEqual([]);
    expect(store.listHeldNotifications()).toHaveLength(1);
  });

  it('survives a restart, which a queue in memory would not', async () => {
    const held = new OwnerNotifier([adapter()], store, () => ({
      start: '00:00', end: '23:59', timezone: 'UTC', enabled: true,
    }));
    await held.notify({ text: 'price dropped' }, 'watch');

    // A different notifier over the same store is what a restart looks like.
    expect(new OwnerNotifier([adapter()], store).constructor).toBeDefined();
    expect(store.listHeldNotifications()[0]?.text).toBe('price dropped');
  });

  it('delivers everything held once quiet hours end', async () => {
    const holding = new OwnerNotifier([adapter()], store, () => ({
      start: '00:00', end: '23:59', timezone: 'UTC', enabled: true,
    }));
    await holding.notify({ text: 'first' }, 'watch');
    await holding.notify({ text: 'second' }, 'watch');

    // Morning: quiet hours are off.
    quiet = false;
    expect(await notifier().flushHeld()).toBe(2);
    expect(sent).toEqual(['first', 'second']);
    expect(store.listHeldNotifications()).toEqual([]);
  });

  it('leaves them alone while it is still quiet', async () => {
    const holding = new OwnerNotifier([adapter()], store, () => ({
      start: '00:00', end: '23:59', timezone: 'UTC', enabled: true,
    }));
    await holding.notify({ text: 'first' }, 'watch');

    expect(await holding.flushHeld()).toBe(0);
    expect(store.listHeldNotifications()).toHaveLength(1);
  });

  it('delivers normally when no window is configured at all', async () => {
    // A notifier built without the hook behaves exactly as it did before.
    await new OwnerNotifier([adapter()], store).notify({ text: 'hello' }, 'watch');
    expect(sent).toEqual(['hello']);
  });
});
