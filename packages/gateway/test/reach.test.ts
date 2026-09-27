import { describe, it, expect } from 'vitest';
import { reach, sayReach, type Channel } from '../src/channels/reach.js';

/**
 * Where something urgent would actually land (D-102).
 *
 * `OwnerNotifier.notify()` loops the adapters, skips the ones that are not
 * running, and returns what it delivered. With nothing configured it returns an
 * empty array — **successfully**. A watch fires at three in the morning, the
 * notification reaches nobody, and no screen in the product says so.
 *
 * The claim under test: **it names where things land, and it never claims a
 * phone.** Whether the owner has Telegram on their phone is not something this
 * machine can know, and a false assurance about notification delivery is worse
 * than none — it is the one kind of monitoring failure you find out about by
 * missing something.
 */

const channel = (id: string, over: Partial<Channel> = {}): Channel =>
  ({ id, running: true, elsewhere: true, ...over });

describe('where a notification would land', () => {
  it('names the channels that are actually running', () => {
    const found = reach([
      channel('telegram'),
      channel('discord', { running: false }),
    ]);
    expect(found.landing).toEqual(['telegram']);
  });

  it('knows when everything that works is on this machine', () => {
    /**
     * The distinction that matters. A desktop toast is monitoring you find out
     * about when you sit down, which for anything urgent is not monitoring.
     */
    const found = reach([channel('desktop', { elsewhere: false })]);
    expect(found.landing).toEqual(['desktop']);
    expect(found.elsewhere).toBe(false);
  });

  it('says nothing reaches anybody when nothing is running', () => {
    expect(reach([channel('telegram', { running: false })]))
      .toMatchObject({ landing: [], elsewhere: false });
  });

  it('has a defined answer with no channels at all', () => {
    expect(reach([])).toEqual({ landing: [], elsewhere: false });
  });
});

describe('how it reads', () => {
  it('says plainly when nothing would arrive', () => {
    // The sentence that had no home anywhere in the product.
    expect(sayReach(reach([]))).toContain('reach nobody');
  });

  it('warns when everything is on this machine', () => {
    const said = sayReach(reach([channel('desktop', { elsewhere: false })]));
    expect(said).toContain('this machine');
  });

  it('names where it goes without claiming a phone', () => {
    /**
     * Deliberately not "reaches your phone". Cleo cannot know whether the owner
     * has the app installed, and asserting it is a promise about somebody
     * else's device that this machine has no way to keep.
     */
    const said = sayReach(reach([channel('telegram'), channel('discord')]));
    expect(said).toContain('telegram');
    expect(said).toContain('discord');
    expect(said.toLowerCase()).not.toContain('phone');
  });
});
