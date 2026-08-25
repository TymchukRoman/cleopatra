import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { Markdown } from '../src/Markdown.js';

/**
 * Rendering an answer (issue 2).
 *
 * Replies come back in markdown and were shown as plain text, so anything with
 * a list or a fenced block arrived full of asterisks and backticks.
 *
 * The tests that matter most here are the ones about what CANNOT happen. Chat
 * text is model output, and this codebase's whole argument about generated tools
 * is that model-authored markup must not execute in a page holding a live
 * session. The renderer builds React elements, so there is no path from a reply
 * to the DOM as markup — these assert that, rather than asserting that some
 * escaping function was remembered.
 */

const html = (text: string): string => renderToStaticMarkup(<Markdown text={text} />);

describe('what a reply cannot do', () => {
  it('renders a script tag as text', () => {
    const out = html('Hello <script>alert(1)</script>');
    expect(out).not.toContain('<script>');
    expect(out).toContain('&lt;script&gt;');
  });

  it('renders an img onerror as text', () => {
    /**
     * Asserted as "no real element", not as "the string onerror is absent" —
     * the characters do appear, escaped, and that is the correct outcome. A
     * test that forbade the substring would be testing the wrong property and
     * would pass just as happily if the tag were rendered with a different
     * handler attribute.
     */
    const out = html('<img src=x onerror="alert(1)">');
    expect(out).not.toMatch(/<img[\s>]/);
    expect(out).toContain('&lt;img');
  });

  it('refuses a javascript: link and shows it as what it was', () => {
    /**
     * Rendered as its own text rather than dropped: hiding it is the one
     * outcome that tells the reader nothing about what the model wrote.
     */
    const out = html('[click me](javascript:alert(1))');
    expect(out).not.toContain('href="javascript');
    expect(out).toContain('click me');
  });

  it('allows an ordinary http link, and opens it safely', () => {
    const out = html('[docs](https://example.com/a)');
    expect(out).toContain('href="https://example.com/a"');
    expect(out).toContain('rel="noreferrer noopener"');
  });
});

describe('blocks', () => {
  it('renders a fenced code block without interpreting what is inside', () => {
    const out = html('```js\nconst a = **b**;\n# not a heading\n```');
    expect(out).toContain('<pre');
    expect(out).toContain('const a = **b**;');
    expect(out).not.toContain('<strong>');
    expect(out).not.toContain('<h3');
  });

  it('survives an unclosed fence rather than swallowing the rest', () => {
    // Streamed text is routinely mid-block; the last chunk often has no closer.
    const out = html('```\nhalf a block');
    expect(out).toContain('half a block');
  });

  it('renders a bullet list', () => {
    const out = html('- one\n- two');
    expect(out).toContain('<ul');
    expect(out.match(/<li>/g)).toHaveLength(2);
  });

  it('renders a numbered list as one', () => {
    const out = html('1. first\n2. second');
    expect(out).toContain('<ol');
    expect(out).toContain('second');
  });

  it('renders headings below the page’s own', () => {
    // A reply must not outrank the view it is inside in the heading outline.
    expect(html('# Title')).toContain('<h3');
    expect(html('## Sub')).toContain('<h4');
  });

  it('keeps paragraphs apart', () => {
    const out = html('first para\n\nsecond para');
    expect(out.match(/<p /g)).toHaveLength(2);
  });

  it('renders a blockquote', () => {
    expect(html('> quoted')).toContain('<blockquote');
  });
});

describe('inline', () => {
  it('renders bold and italic', () => {
    expect(html('**bold** and *soft*')).toContain('<strong>bold</strong>');
    expect(html('**bold** and *soft*')).toContain('<em>soft</em>');
  });

  it('renders inline code and does not read markup inside it', () => {
    const out = html('use `**literally**` here');
    expect(out).toContain('<code');
    expect(out).toContain('**literally**');
    expect(out).not.toContain('<strong>');
  });

  it('leaves ordinary prose alone', () => {
    expect(html('just a sentence.')).toContain('just a sentence.');
  });

  it('does not mangle an asterisk used as multiplication', () => {
    // "2 * 3 * 4" has two asterisks and is not italic.
    expect(html('2 * 3 * 4 = 24')).toContain('24');
  });
});
