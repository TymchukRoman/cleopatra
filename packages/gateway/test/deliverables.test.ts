import { describe, it, expect } from 'vitest';
import { toCsv, toTableHtml, toDeck, toChart } from '../src/library/deliverables.js';

/**
 * Handing back a finished thing (ledger #124, #125, #126).
 *
 * She answered, acted, and wrote plain files. What she could not do is produce
 * the *shape* the task wanted: a comparison is a table, a summary for Thursday
 * is a deck, and a trend is a picture. Everything came back as prose with the
 * numbers inside it.
 *
 * ## No new dependency, deliberately
 *
 * A real `.xlsx` writer is a large pinned dependency for one feature, and every
 * dependency here is a supply-chain decision (Concerns §14). HTML does the job:
 * a table saved as `.xls` opens in Excel and Sheets, a deck is one
 * self-contained file that opens in any browser, and a chart is inline SVG that
 * needs no runtime at all. She does not try to be a document viewer (D-58) —
 * she hands you something your own tools already open.
 *
 * ## Escaping is the whole risk
 *
 * These take data that may have come from a page she read. A cell containing
 * `</td><script>` must not become markup, and a CSV field starting with `=`
 * must not become a formula when Excel opens it.
 */

describe('a table', () => {
  const headers = ['Flight', 'Price'];
  const rows = [['FR1234', '£184'], ['BA0871', '£212']];

  it('writes a csv with a header row', () => {
    expect(toCsv(headers, rows)).toBe('Flight,Price\r\nFR1234,£184\r\nBA0871,£212');
  });

  it('quotes a field containing a comma, a quote or a newline', () => {
    const csv = toCsv(['A'], [['x,y'], ['say "hi"'], ['one\ntwo']]);
    expect(csv).toContain('"x,y"');
    expect(csv).toContain('"say ""hi"""');
    expect(csv).toContain('"one\ntwo"');
  });

  it('defuses a field that would become a formula in Excel', () => {
    /**
     * CSV injection: a cell starting `=`, `+`, `-` or `@` is executed by
     * Excel and Sheets on open. The data may have come from a page she read,
     * so this is the one place a spreadsheet can attack the person opening it.
     */
    for (const dangerous of ['=1+1', '+1', '-1', '@SUM(A1)']) {
      // The apostrophe is the defusal; quoting is a separate concern and none
      // of these needs it. Excel reads a leading `'` as "this is text".
      expect(toCsv(['A'], [[dangerous]])).toContain(`'${dangerous}`);
    }

    // And it still quotes when the value independently needs quoting.
    expect(toCsv(['A'], [['=1,2']])).toBe('A\r\n"\'=1,2"');
  });

  it('renders html that Excel and a browser both open', () => {
    const html = toTableHtml('Flights', headers, rows);
    expect(html).toContain('<table');
    expect(html).toContain('<th>Flight</th>');
    expect(html).toContain('<td>FR1234</td>');
    expect(html).toContain('Flights');
  });

  it('escapes a cell that would otherwise be markup', () => {
    const html = toTableHtml('T', ['A'], [['</td><script>alert(1)</script>']]);
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
  });

  it('handles a ragged row rather than shifting every column after it', () => {
    // A short row must pad, not slide the remaining cells left.
    const html = toTableHtml('T', ['A', 'B', 'C'], [['1']]);
    expect(html.match(/<td>/g)).toHaveLength(3);
  });
});

describe('a deck', () => {
  const slides = [
    { title: 'What we found', bullets: ['Three tiers', 'The middle one sells'] },
    { title: 'What to do', bullets: ['Raise the floor'] },
  ];

  it('is one self-contained file with a section per slide', () => {
    const html = toDeck('Pricing', slides);
    expect(html.match(/<section class="slide"/g)).toHaveLength(2);
    expect(html).toContain('What we found');
    expect(html).toContain('Three tiers');
    // Self-contained: nothing to fetch, so it opens with no network.
    expect(html).not.toMatch(/<script src=|<link[^>]+href="http/);
  });

  it('carries a title slide so the deck names itself', () => {
    expect(toDeck('Pricing', slides)).toContain('<title>Pricing</title>');
  });

  it('escapes slide text', () => {
    expect(toDeck('T', [{ title: '<script>', bullets: ['<img onerror=x>'] }]))
      .not.toContain('<script>');
  });

  it('accepts a slide with no bullets', () => {
    expect(toDeck('T', [{ title: 'Just a statement', bullets: [] }])).toContain('Just a statement');
  });
});

describe('a chart', () => {
  const series = [
    { label: 'Mon', value: 3 }, { label: 'Tue', value: 8 }, { label: 'Wed', value: 5 },
  ];

  it('draws a bar per point, scaled to the largest', () => {
    const svg = toChart('Runs', series);
    expect(svg).toContain('<svg');
    expect(svg.match(/<rect/g)?.length).toBeGreaterThanOrEqual(3);
    expect(svg).toContain('Runs');
  });

  it('labels each point', () => {
    const svg = toChart('Runs', series);
    for (const s of series) expect(svg).toContain(s.label);
  });

  it('survives every value being zero without dividing by nothing', () => {
    /**
     * A week with no runs is the commonest chart this will draw, and a naive
     * scale turns it into NaN co-ordinates and an invisible SVG.
     */
    const svg = toChart('Runs', [{ label: 'Mon', value: 0 }, { label: 'Tue', value: 0 }]);
    expect(svg).not.toContain('NaN');
  });

  it('handles a single point', () => {
    expect(toChart('One', [{ label: 'Mon', value: 5 }])).not.toContain('NaN');
  });

  it('says so rather than drawing an empty box with no data', () => {
    expect(toChart('Nothing', [])).toContain('No data');
  });

  it('escapes a label', () => {
    expect(toChart('T', [{ label: '<script>', value: 1 }])).not.toContain('<script>');
  });
});
