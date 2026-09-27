import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { Clip, IconAction, InfoTip, Meta, PageHead, RowMenu, Tip } from '../src/ui/controls.js';
import { Icon } from '../src/design/icons.js';

/**
 * AN ICON WITH NO NAME IS NOT A CONTROL. IT IS A REBUS.
 *
 * These controls exist because every list row in this product used to spell its
 * actions out as text buttons — five of them, in a 260px column. Replacing text
 * with glyphs fixes the width and introduces the failure that always comes with
 * it: a button nobody can identify, and that a screen reader announces as
 * "button".
 *
 * The design of `IconAction` is meant to make that impossible: one `label`
 * becomes the accessible name *and* the tooltip, so they cannot drift apart —
 * which is how a tooltip ends up describing a button that does something else.
 * `RowMenu` splits them on purpose, and that split is asserted here too, so it
 * stays a decision rather than becoming a drift.
 *
 * Static markup, because that is the environment this package's tests run in.
 * The interactive half — opening, arrowing, Escape — is in
 * `tests/e2e/rows.test.ts`, in a real browser, where it is a real question.
 */

const html = (node: React.ReactElement): string => renderToStaticMarkup(node);

describe('an icon action carries its own name', () => {
  it('puts the label in the accessible name and the tooltip, once each', () => {
    const out = html(
      <IconAction label="Check it now" icon={Icon.refresh({ size: 15 })} onSelect={() => {}} />,
    );
    expect(out).toContain('aria-label="Check it now"');
    expect(out).toContain('Check it now</span>');
  });

  it('says nothing about pressed state unless it has one', () => {
    // `aria-pressed="false"` on a button that is not a toggle tells a screen
    // reader it is one. Absent is the correct value for "not a toggle".
    const plain = html(
      <IconAction label="Delete" icon={Icon.trash({ size: 15 })} onSelect={() => {}} />,
    );
    expect(plain).not.toContain('aria-pressed');

    const toggle = html(
      <IconAction label="Pin" icon={Icon.pin({ size: 15 })} on={false} onSelect={() => {}} />,
    );
    expect(toggle).toContain('aria-pressed="false"');
  });

  it('marks the destructive one so it is not just red', () => {
    const out = html(
      <IconAction label="Delete" danger icon={Icon.trash({ size: 15 })} onSelect={() => {}} />,
    );
    expect(out).toContain('is-danger');
  });
});

describe('the overflow menu announces itself as one', () => {
  const items = [
    { label: 'Rename', onSelect: () => {} },
    { label: 'Delete', danger: true, separated: true, onSelect: () => {} },
  ];

  it('is a menu button with a name of its own', () => {
    const out = html(<RowMenu items={items} label="Actions for the boiler quote" />);
    expect(out).toContain('aria-haspopup="menu"');
    expect(out).toContain('aria-expanded="false"');
    expect(out).toContain('aria-label="Actions for the boiler quote"');
  });

  it('says what it does in the bubble and which row in the name', () => {
    // They answer different questions, so both are true and neither drifts.
    // Putting the row name in the bubble produced “Actions for Book the boiler
    // service by 4 March” hanging off the right edge — the bubble is nowrap and
    // this button is always the last thing on the row.
    const out = html(<RowMenu items={items} label="Actions for the boiler quote" />);
    expect(out).toContain('>More actions</span>');
  });

  it('renders nothing of the panel until it is opened', () => {
    // Nine closed menus on a list of nine rows should be nine buttons, not nine
    // hidden panels — a `role="menu"` in the tree of every row is noise in the
    // accessibility tree whether or not it is visible.
    const out = html(<RowMenu items={items} />);
    expect(out).not.toContain('role="menu"');
    expect(out).not.toContain('Rename');
  });
});

describe('the explanation that used to be a paragraph', () => {
  it('is reachable rather than decorative', () => {
    const out = html(<InfoTip label="What Links is for">Everything worth keeping.</InfoTip>);
    // A real button — reachable by tab, and by tap where there is no hover at
    // all. A `title` attribute would be none of those things.
    expect(out).toContain('<button');
    expect(out).toContain('aria-label="What Links is for"');
    expect(out).toContain('role="tooltip"');
    expect(out).toContain('Everything worth keeping.');
  });

  it('describes the button rather than naming it', () => {
    // The distinction the whole component rests on: the button already has a
    // name, so the bubble is a description. Naming it twice makes a screen
    // reader read the whole paragraph as the button's name.
    const out = html(<InfoTip>Some explanation.</InfoTip>);
    expect(out).toContain('aria-describedby');
    expect(out).not.toContain('aria-labelledby');
  });
});

describe('row furniture', () => {
  it('gives truncated text a way to be read in full', () => {
    const long = 'A label long enough that the row will certainly cut the end off it';
    expect(html(<Clip>{long}</Clip>)).toContain(`title="${long}"`);
  });

  it('leaves the title off text that is already whole', () => {
    // A tooltip repeating what is already on screen is a tooltip people learn
    // to ignore, including on the rows where it matters.
    expect(html(<Clip full>Short</Clip>)).not.toContain('title=');
  });

  it('marks a number as one, so a column of them lines up', () => {
    expect(html(<Meta num>3 days</Meta>)).toContain('clp-num');
  });
});

describe('the page header', () => {
  it('shows the info button only when there is something to say', () => {
    expect(html(<PageHead title="Logs" />)).not.toContain('role="tooltip"');
    expect(html(<PageHead title="Logs" info="What this is." />)).toContain('role="tooltip"');
  });

  it('names the info button after the page it is on', () => {
    // "More information" nine times over is nine identical announcements.
    expect(html(<PageHead title="Watches" info="x" />)).toContain('aria-label="What Watches is for"');
  });
});

describe('a tooltip is a description, never a label', () => {
  it('keeps the bubble out of the accessible name', () => {
    const out = html(<Tip label="Delete"><button type="button" aria-label="Delete">x</button></Tip>);
    expect(out).toContain('role="tooltip"');
    expect(out).not.toContain('aria-labelledby');
  });
});
