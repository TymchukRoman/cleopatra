import { describe, it, expect } from 'vitest';
import { appearanceVerdict, describeWatch, WatchSteps } from '../src/jobs/watch-spec.js';

/**
 * Watching what a page looks like (ledger #140), and getting to a banner
 * first (ledger #144).
 *
 * Every other mode hashes text, so a layout break, a changed image or a banner
 * appearing is invisible — and those are precisely the changes a person
 * notices instantly.
 *
 * What crosses is a **digest and a size, never the image**. A screenshot is
 * attacker-composed pixels; storing one would put it in the owner's dashboard
 * and in the backup, for nothing a change detector can use (Concerns §2).
 */

const shot = (hash: string, width = 1280, height = 720) => ({ hash, width, height });
const A = 'a'.repeat(64);
const B = 'b'.repeat(64);

describe('comparing how a page looks', () => {
  it('says nothing the first time it looks', () => {
    const out = appearanceVerdict(shot(A), null);
    expect(out.fired).toBe(false);
    expect(out.state).toContain(A);
  });

  it('says nothing when it looks the same', () => {
    const first = appearanceVerdict(shot(A), null);
    expect(appearanceVerdict(shot(A), first.state).fired).toBe(false);
  });

  it('fires when the pixels change', () => {
    const first = appearanceVerdict(shot(A), null);
    const out = appearanceVerdict(shot(B), first.state);
    expect(out.fired).toBe(true);
    expect(out.message).toMatch(/looks different/i);
  });

  it('mentions the size when that is what moved', () => {
    const first = appearanceVerdict(shot(A, 1280, 720), null);
    const out = appearanceVerdict(shot(B, 1280, 1400), first.state);
    expect(out.message).toContain('1280x1400');
    expect(out.message).toContain('1280x720');
  });

  it('does not fire when there is no screenshot at all', () => {
    /**
     * The browser tier is optional. Docker being down must not fire every
     * appearance watch on the machine at once.
     */
    const first = appearanceVerdict(shot(A), null);
    const out = appearanceVerdict(null, first.state);
    expect(out.fired).toBe(false);
    expect(out.state).toBe(first.state);
  });

  it('never carries the image, only a digest and a size', () => {
    const out = appearanceVerdict(shot(A, 800, 600), null);
    expect(out.state).toBe(`${A}:800x600`);
    // No base64, no data URI, nothing that could be pixels.
    expect(out.state).not.toMatch(/[/+=]{4,}/);
  });

  it('describes itself in the watch list', () => {
    expect(describeWatch({ mode: 'appearance' })).toMatch(/looks different/i);
  });
});

describe('steps before it reads', () => {
  it('accepts a click and a wait', () => {
    const parsed = WatchSteps.safeParse([{ click: '#accept' }, { waitMs: 500 }]);
    expect(parsed.success).toBe(true);
  });

  it('refuses anything that types', () => {
    /**
     * The control, and the reason there are only two verbs. A step that could
     * fill a field is a step that could fill a password field, and D-24 says
     * the browser is never authenticated.
     */
    expect(WatchSteps.safeParse([{ fill: 'secret' }]).success).toBe(false);
    expect(WatchSteps.safeParse([{ type: 'hunter2' }]).success).toBe(false);
    expect(WatchSteps.safeParse([{ press: 'Enter' }]).success).toBe(false);
  });

  it('refuses more than a handful', () => {
    const many = Array.from({ length: 9 }, () => ({ click: '#x' }));
    expect(WatchSteps.safeParse(many).success).toBe(false);
  });

  it('bounds a wait, so a watch cannot hold the sweep open', () => {
    expect(WatchSteps.safeParse([{ waitMs: 999_999 }]).success).toBe(false);
  });

  it('accepts none at all, which is every ordinary watch', () => {
    expect(WatchSteps.safeParse([]).success).toBe(true);
  });
});
