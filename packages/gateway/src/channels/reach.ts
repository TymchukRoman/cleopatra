/**
 * Where something urgent would actually land (D-102, ledger #261).
 *
 * `OwnerNotifier.notify()` loops the adapters, skips the ones that are not
 * running, and returns what it delivered. With nothing configured it returns an
 * empty array — **successfully**. A watch fires at three in the morning, the
 * notification reaches nobody, and no screen in the product says so. Every
 * monitoring feature Cleo has is worth exactly as much as this answer, and the
 * answer was nowhere.
 *
 * ## It never claims a phone
 *
 * The obvious version of this says "reaches your phone". Cleo cannot know
 * whether the owner has Telegram installed on a phone, has notifications
 * enabled for it, or carries that phone — and a false assurance about
 * notification delivery is worse than none, because it is the one kind of
 * failure the owner discovers by having missed something.
 *
 * So the honest distinction is **this machine or somewhere else**. A desktop
 * toast is monitoring you find out about when you next sit down, which for
 * anything urgent is not monitoring. Telegram, Discord and a webhook go
 * somewhere else; where that somewhere is remains the owner's business, and
 * they are the one person who knows.
 */

export interface Channel {
  id: string;
  running: boolean;
  /** True when it leaves this machine. A desktop toast does not. */
  elsewhere: boolean;
}

export interface Reach {
  /** The channels a notification would actually arrive on, right now. */
  landing: string[];
  /** True when at least one of those leaves this machine. */
  elsewhere: boolean;
}

export function reach(channels: Channel[]): Reach {
  const live = channels.filter((c) => c.running);
  return {
    landing: live.map((c) => c.id),
    elsewhere: live.some((c) => c.elsewhere),
  };
}

/**
 * The sentence that had no home anywhere in the product.
 *
 * Three states, and the first two are the ones worth a screen: nothing arrives
 * at all, and everything that arrives arrives here.
 */
export function sayReach(found: Reach): string {
  if (found.landing.length === 0) {
    return 'Anything urgent would reach nobody — no channel is running.';
  }
  if (!found.elsewhere) {
    return `Anything urgent lands on this machine only (${found.landing.join(', ')}),`
      + ' so you would see it when you next sit down.';
  }
  return `Anything urgent goes to ${found.landing.join(', ')}.`;
}
