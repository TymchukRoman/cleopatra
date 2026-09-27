/**
 * Handing back a finished thing (ledger #124, #125, #126).
 *
 * She answered, acted, and wrote plain files. What she could not produce is the
 * *shape* the task actually wanted: a comparison is a table, a summary for
 * Thursday is a deck, and a trend is a picture. All three came back as prose
 * with the numbers inside them.
 *
 * ## No new dependency, deliberately
 *
 * A real `.xlsx` writer is a large pinned dependency bought for one feature,
 * and every dependency is a supply-chain decision (Concerns §14). HTML does the
 * job: a table saved as `.xls` opens in Excel and Sheets, a deck is one
 * self-contained file any browser opens, and a chart is inline SVG needing no
 * runtime. She does not try to *be* a document viewer (D-58) — she hands you
 * something the tools you already have will open.
 *
 * ## Escaping is the whole risk
 *
 * Everything here may be given data that came out of a page she read. Two
 * separate hazards, and they need different defences: markup in a cell must not
 * become markup, and a cell starting `=` must not become a formula that Excel
 * runs the moment the file is opened.
 */

function esc(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * CSV injection: `=`, `+`, `-` and `@` at the start of a field are executed by
 * Excel and Sheets on open. A leading apostrophe is the standard defusal and is
 * invisible in the cell.
 */
function defuse(value: string): string {
  return /^[=+\-@]/.test(value) ? `'${value}` : value;
}

function csvField(value: string): string {
  const safe = defuse(value);
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** CRLF, which is what the format specifies and what Excel expects. */
export function toCsv(headers: string[], rows: string[][]): string {
  return [headers, ...rows]
    .map((row) => row.map((cell) => csvField(String(cell ?? ''))).join(','))
    .join('\r\n');
}

/** A page shell shared by the table and the deck, so both look like the product. */
function page(title: string, style: string, body: string): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<style>${style}</style>
</head><body>${body}</body></html>`;
}

const TABLE_STYLE = `
:root{color-scheme:light dark}
body{font:16px/1.5 system-ui,sans-serif;margin:2rem;background:#fff;color:#141310}
@media (prefers-color-scheme:dark){body{background:#11100D;color:#F5EFDF}}
h1{font-size:1.4rem;margin:0 0 1rem}
table{border-collapse:collapse;width:100%}
th,td{border:1px solid rgba(128,120,100,.35);padding:.45rem .7rem;text-align:left}
th{font-weight:600;background:rgba(128,120,100,.12)}
td{font-variant-numeric:tabular-nums}
`;

/**
 * A table as HTML, which Excel and Sheets both import.
 *
 * Ragged rows are padded rather than left short: a missing cell that shifts
 * every column after it turns a price into a date and is not obvious from
 * looking at the file.
 */
export function toTableHtml(title: string, headers: string[], rows: string[][]): string {
  const head = `<tr>${headers.map((h) => `<th>${esc(String(h))}</th>`).join('')}</tr>`;
  const body = rows.map((row) => {
    const cells = headers.map((_, i) => `<td>${esc(String(row[i] ?? ''))}</td>`);
    return `<tr>${cells.join('')}</tr>`;
  }).join('');

  return page(title, TABLE_STYLE,
    `<h1>${esc(title)}</h1><table><thead>${head}</thead><tbody>${body}</tbody></table>`);
}

export interface Slide {
  title: string;
  bullets: string[];
}

const DECK_STYLE = `
:root{color-scheme:light dark}
body{font:18px/1.6 system-ui,sans-serif;margin:0;background:#faf7ef;color:#141310}
@media (prefers-color-scheme:dark){body{background:#11100D;color:#F5EFDF}}
.slide{min-height:100vh;padding:8vh 8vw;display:flex;flex-direction:column;justify-content:center;
  border-bottom:1px solid rgba(128,120,100,.3);page-break-after:always}
.slide h2{font-size:clamp(1.8rem,4vw,3rem);margin:0 0 1.5rem;line-height:1.15}
.slide ul{margin:0;padding-left:1.2em;display:flex;flex-direction:column;gap:.6rem}
.slide--title h2{font-size:clamp(2.4rem,6vw,4rem)}
@media print{.slide{min-height:auto;height:100vh}}
`;

/**
 * A deck as one self-contained file.
 *
 * One section per slide, sized to the viewport, with a page break so printing
 * to PDF gives one slide per page. Nothing is fetched, so it opens with no
 * network and keeps working years from now.
 */
export function toDeck(title: string, slides: Slide[]): string {
  const cover = `<section class="slide slide--title"><h2>${esc(title)}</h2></section>`;
  const body = slides.map((s) => {
    const bullets = s.bullets.length > 0
      ? `<ul>${s.bullets.map((b) => `<li>${esc(String(b))}</li>`).join('')}</ul>`
      : '';
    return `<section class="slide"><h2>${esc(String(s.title))}</h2>${bullets}</section>`;
  }).join('');

  return page(title, DECK_STYLE, cover + body);
}

export interface Point {
  label: string;
  value: number;
}

/**
 * A bar chart as inline SVG.
 *
 * Bars rather than a line, because almost everything she holds is a count per
 * day and a line implies a continuity that a count does not have.
 *
 * The all-zero case is the commonest chart this will ever draw — a week with no
 * runs — and a naive scale turns it into NaN co-ordinates and an SVG that
 * renders as nothing at all.
 */
export function toChart(title: string, series: Point[]): string {
  const W = 640, H = 260, PAD = 40;
  if (series.length === 0) {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" role="img" `
      + `aria-label="${esc(title)}: no data"><text x="${W / 2}" y="${H / 2}" `
      + `text-anchor="middle" font-family="system-ui" font-size="14" fill="#948B76">`
      + `No data yet</text></svg>`;
  }

  const values = series.map((p) => (Number.isFinite(p.value) ? p.value : 0));
  // Never zero: it is the divisor, and every value being zero is the ordinary
  // quiet week rather than an error.
  const max = Math.max(1, ...values);
  const usable = W - PAD * 2;
  const slot = usable / series.length;
  const barW = Math.max(2, slot * 0.6);

  const bars = series.map((p, i) => {
    const value = values[i]!;
    const h = Math.round((value / max) * (H - PAD * 2));
    const x = PAD + i * slot + (slot - barW) / 2;
    const y = H - PAD - h;
    return `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" `
      + `height="${h}" fill="#C2A05A" rx="2"><title>${esc(p.label)}: ${value}</title></rect>`
      + `<text x="${(x + barW / 2).toFixed(1)}" y="${H - PAD + 14}" text-anchor="middle" `
      + `font-family="system-ui" font-size="11" fill="#948B76">${esc(p.label)}</text>`;
  }).join('');

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" role="img" `
    + `aria-label="${esc(title)}">`
    + `<text x="${PAD}" y="24" font-family="system-ui" font-size="14" fill="#948B76">${esc(title)}</text>`
    + `<line x1="${PAD}" y1="${H - PAD}" x2="${W - PAD}" y2="${H - PAD}" stroke="#948B76" stroke-opacity=".4"/>`
    + bars
    + '</svg>';
}
