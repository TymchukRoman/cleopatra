import { type ReactElement, type ReactNode } from 'react';

/**
 * Markdown, as React elements (issue 2).
 *
 * Answers come back in markdown and were rendered as plain text, so every reply
 * with a list or a code block arrived full of asterisks and backticks. That is
 * not a cosmetic problem: a fenced block of code is unreadable without the fence
 * being interpreted, and a numbered plan reads as one paragraph.
 *
 * ## Why hand-rolled, and why elements rather than HTML
 *
 * Hand-rolled for the reason `google-calendar.ts` gives about `googleapis` and
 * `watch-spec.ts` gives about an XML parser: Concerns §14 asks every dependency
 * to be pinned and audited, and this needs the eight constructs a chat reply
 * actually uses. A markdown library is a large parser, and the large parsers all
 * have an HTML passthrough.
 *
 * **Elements, never `dangerouslySetInnerHTML`.** `design/icons.tsx` states the
 * rule and the reason: this codebase's whole argument about generated tools is
 * that model-authored markup must not execute in a page holding a live session.
 * Chat text is model output. Building elements means there is no path from a
 * reply to the DOM as markup — not "we escape it carefully", but no path.
 *
 * Link `href`s are the one place a string reaches an attribute, so they are
 * parsed and refused unless they are http(s) — `javascript:` in a model's answer
 * is exactly the thing that rule exists for.
 */

/**
 * A link Cleopatra may render. Anything else is drawn as plain text.
 *
 * Absolute only, with no base URL. A relative link in a model's answer is not
 * meaningful — there is nothing for it to be relative *to* that the model knows
 * about — and resolving one against the dashboard's own origin would turn a
 * hallucinated path into a link that looks like part of the app.
 */
function safeHref(raw: string): string | null {
  try {
    const url = new URL(raw);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.toString() : null;
  } catch {
    return null;
  }
}

/**
 * Inline spans: code, bold, italic, links.
 *
 * One pass with an alternation rather than four sequential replaces, so a
 * pattern inside a code span cannot be reinterpreted — `` `**not bold**` ``
 * stays literal, which is the whole point of a code span.
 */
const INLINE = /(`[^`\n]+`)|(\*\*[^*\n]+\*\*)|(\*[^*\n]+\*)|(\[[^\]\n]+\]\([^)\s]+\))/g;

function inline(text: string, keyPrefix: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  let n = 0;

  for (const match of text.matchAll(INLINE)) {
    const at = match.index;
    if (at > last) out.push(text.slice(last, at));
    const token = match[0];
    const key = `${keyPrefix}-${n++}`;

    if (token.startsWith('`')) {
      out.push(<code className="md__code" key={key}>{token.slice(1, -1)}</code>);
    } else if (token.startsWith('**')) {
      out.push(<strong key={key}>{token.slice(2, -2)}</strong>);
    } else if (token.startsWith('*')) {
      out.push(<em key={key}>{token.slice(1, -1)}</em>);
    } else {
      const split = token.indexOf('](');
      const label = token.slice(1, split);
      const href = safeHref(token.slice(split + 2, -1));
      // A refused scheme renders as its own text rather than vanishing: hiding
      // it would be the one outcome that tells the reader nothing.
      out.push(href
        ? <a href={href} target="_blank" rel="noreferrer noopener" key={key}>{label}</a>
        : <span key={key}>{token}</span>);
    }
    last = at + token.length;
  }

  if (last < text.length) out.push(text.slice(last));
  return out;
}

interface Block {
  kind: 'p' | 'h' | 'ul' | 'ol' | 'code' | 'quote' | 'table';
  level?: number;
  lang?: string;
  lines: string[];
}

/**
 * Splits into blocks, fenced code first.
 *
 * Fences win over everything: a `#` or a `-` inside a code block is code, and
 * treating it as a heading is how a shell snippet becomes a section title.
 */
function blocks(source: string): Block[] {
  const out: Block[] = [];
  const lines = source.replace(/\r\n/g, '\n').split('\n');
  let i = 0;

  while (i < lines.length) {
    const line = lines[i] ?? '';

    const fence = /^```(\w*)/.exec(line);
    if (fence) {
      const body: string[] = [];
      i += 1;
      while (i < lines.length && !/^```/.test(lines[i] ?? '')) {
        body.push(lines[i] ?? '');
        i += 1;
      }
      i += 1;   // past the closing fence, or off the end for an unclosed one
      out.push({ kind: 'code', lang: fence[1] || '', lines: body });
      continue;
    }

    if (!line.trim()) { i += 1; continue; }

    const heading = /^(#{1,4})\s+(.*)$/.exec(line);
    if (heading) {
      out.push({ kind: 'h', level: heading[1]!.length, lines: [heading[2] ?? ''] });
      i += 1;
      continue;
    }

    if (/^>\s?/.test(line)) {
      const body: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i] ?? '')) {
        body.push((lines[i] ?? '').replace(/^>\s?/, ''));
        i += 1;
      }
      out.push({ kind: 'quote', lines: body });
      continue;
    }

    /**
     * A table (ledger #127).
     *
     * Before lists, because a separator row (`|---|---|`) begins with a
     * character the unordered-list rule would otherwise claim.
     *
     * Recognised only with its separator underneath, which is what tells a
     * real table from a line that happens to contain pipes — a code path, a
     * shell pipeline, or prose with a vertical bar in it.
     */
    if (line.includes('|') && /^\s*\|?[\s:|-]+\|[\s:|-]*$/.test(lines[i + 1] ?? '')) {
      const rows: string[] = [line];
      i += 2;   // past the header and its separator
      while (i < lines.length && (lines[i] ?? '').includes('|') && (lines[i] ?? '').trim()) {
        rows.push(lines[i] ?? '');
        i += 1;
      }
      out.push({ kind: 'table', lines: rows });
      continue;
    }

    if (/^\s*[-*+]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i] ?? '')) {
        items.push((lines[i] ?? '').replace(/^\s*[-*+]\s+/, ''));
        i += 1;
      }
      out.push({ kind: 'ul', lines: items });
      continue;
    }

    if (/^\s*\d+[.)]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i] ?? '')) {
        items.push((lines[i] ?? '').replace(/^\s*\d+[.)]\s+/, ''));
        i += 1;
      }
      out.push({ kind: 'ol', lines: items });
      continue;
    }

    // A paragraph runs until a blank line or the start of another block.
    const body: string[] = [];
    while (i < lines.length) {
      const next = lines[i] ?? '';
      if (!next.trim() || /^(#{1,4}\s|>|```|\s*[-*+]\s|\s*\d+[.)]\s)/.test(next)) break;
      body.push(next);
      i += 1;
    }
    out.push({ kind: 'p', lines: body });
  }

  return out;
}

export function Markdown({ text }: { text: string }): ReactElement {
  return (
    <div className="md">
      {blocks(text).map((block, i) => {
        const key = `b${i}`;
        switch (block.kind) {
          case 'code':
            return (
              <pre className="md__pre" key={key}>
                <code>{block.lines.join('\n')}</code>
              </pre>
            );
          case 'h': {
            // Capped at h4 and rendered below the view's own h2, so a reply
            // cannot outrank the page it is on in the heading outline.
            const Tag = (`h${Math.min((block.level ?? 1) + 2, 6)}`) as 'h3';
            return <Tag className="md__h" key={key}>{inline(block.lines[0] ?? '', key)}</Tag>;
          }
          case 'ul':
            return (
              <ul className="md__ul" key={key}>
                {block.lines.map((item, j) => <li key={j}>{inline(item, `${key}-${j}`)}</li>)}
              </ul>
            );
          case 'ol':
            return (
              <ol className="md__ol" key={key}>
                {block.lines.map((item, j) => <li key={j}>{inline(item, `${key}-${j}`)}</li>)}
              </ol>
            );
          case 'quote':
            return (
              <blockquote className="md__quote" key={key}>
                {inline(block.lines.join(' '), key)}
              </blockquote>
            );
          case 'table': {
            /**
             * A comparison rendered as one (ledger #127).
             *
             * Chat rendered markdown without tables, so the commonest shape an
             * answer takes — several things with the same fields — arrived as a
             * row of pipes and had to become a file to be readable.
             *
             * Ragged rows are padded to the header rather than left short: a
             * missing cell that shifts every column after it turns a price into
             * a date, and nothing about the rendering would say so.
             */
            const cells = (row: string): string[] =>
              row.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());

            const [head, ...body] = block.lines;
            const headers = cells(head ?? '');

            return (
              // Its own scroller: a wide table must never make the page scroll
              // sideways.
              <div className="md__table-wrap" key={key}>
                <table className="md__table">
                  <thead>
                    <tr>
                      {headers.map((h, c) => (
                        <th key={`${key}-h${c}`}>{inline(h, `${key}-h${c}`)}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {body.map((row, r) => {
                      const got = cells(row);
                      return (
                        <tr key={`${key}-r${r}`}>
                          {headers.map((_, c) => (
                            <td key={`${key}-r${r}c${c}`}>
                              {inline(got[c] ?? '', `${key}-r${r}c${c}`)}
                            </td>
                          ))}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            );
          }
          default:
            return <p className="md__p" key={key}>{inline(block.lines.join('\n'), key)}</p>;
        }
      })}
    </div>
  );
}
