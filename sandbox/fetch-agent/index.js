#!/usr/bin/env node
/**
 * Runs INSIDE cleo-fetch. Holds no credentials and never touches the host.
 *
 * Two modes, both driven by environment because the container has no inbound
 * anything: CLEO_FETCH_URL reads one page, CLEO_SEARCH_QUERY runs a search.
 *
 * Its only output contract is a JSON object the gateway re-validates. This agent
 * is not trusted to be correct — it is trusted only to be contained.
 */
import { Readability } from '@mozilla/readability';
import { JSDOM } from 'jsdom';

const MAX_BYTES = 5 * 1024 * 1024;
const UA = 'Cleopatra/0.1 (personal agent)';

const fail = (message, code = 1) => {
  process.stdout.write(JSON.stringify({ error: String(message) }));
  process.exit(code);
};

async function readPage(url) {
  const res = await fetch(url, {
    redirect: 'follow',
    signal: AbortSignal.timeout(20_000),
    headers: { 'user-agent': UA },
  });

  const contentTypeHeader = res.headers.get('content-type') ?? '';
  const contentType = contentTypeHeader.includes('pdf') ? 'pdf'
    : contentTypeHeader.includes('html') ? 'html'
    : contentTypeHeader.includes('text') ? 'text'
    : 'unknown';

  const buffer = await res.arrayBuffer();
  if (buffer.byteLength > MAX_BYTES) fail('response too large');

  const html = new TextDecoder().decode(buffer);
  let title = '';
  let text = '';

  if (contentType === 'html') {
    const dom = new JSDOM(html, { url });
    const article = new Readability(dom.window.document).parse();
    title = article?.title ?? dom.window.document.title ?? '';
    text = article?.textContent ?? '';
  } else {
    text = html;
  }

  // Bounded here as well as at the boundary. Belt and braces, because the
  // gateway's refusal is a failed task and truncating at source is not — but
  // the gateway's check is the one that counts.
  process.stdout.write(JSON.stringify({
    url,
    title: title.slice(0, 300),
    wordCount: text.split(/\s+/).filter(Boolean).length,
    fetchedAt: new Date().toISOString(),
    contentType,
    // The article body. This is untrusted content, not an extract field, and the
    // gateway only ever hands it to a profile that cannot act on it.
    text: text.replace(/\n{3,}/g, '\n\n').trim().slice(0, 120_000),
  }));
}

/**
 * Search via DuckDuckGo's no-JavaScript endpoint.
 *
 * Chosen because it needs no API key — D-36 says a fresh clone reaches a working
 * install with zero credentials, and a search tool that first demands a billing
 * account is a search tool that is not there on day one.
 */
async function search(query) {
  const res = await fetch(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`, {
    signal: AbortSignal.timeout(20_000),
    headers: { 'user-agent': UA },
  });
  const html = await res.text();
  const dom = new JSDOM(html);

  const hits = [];
  for (const anchor of dom.window.document.querySelectorAll('a.result__a')) {
    const href = anchor.getAttribute('href') ?? '';
    // DuckDuckGo wraps results in a redirector; unwrap to the real target so the
    // URL the model sees is the URL it would fetch.
    const match = /[?&]uddg=([^&]+)/.exec(href);
    const url = match?.[1] ? decodeURIComponent(match[1]) : href;
    if (!/^https?:\/\//.test(url)) continue;

    hits.push({ title: (anchor.textContent ?? '').trim().slice(0, 300), url: url.slice(0, 2048) });
    if (hits.length === 10) break;
  }

  process.stdout.write(JSON.stringify({ query, hits, fetchedAt: new Date().toISOString() }));
}

try {
  const url = process.env.CLEO_FETCH_URL;
  const query = process.env.CLEO_SEARCH_QUERY;

  if (url) await readPage(url);
  else if (query) await search(query);
  else fail('neither CLEO_FETCH_URL nor CLEO_SEARCH_QUERY was set', 2);
} catch (err) {
  fail(err instanceof Error ? err.message : err);
}
