#!/usr/bin/env node
/**
 * Runs INSIDE cleo-fetch. Holds no credentials and never touches the host.
 *
 * Its only output contract is a JSON object matching PageExtract. The gateway
 * re-validates whatever comes back (crossBoundary), so this agent is not trusted
 * to be correct — it is trusted only to be contained.
 */
import { Readability } from '@mozilla/readability';
import { JSDOM } from 'jsdom';

const url = process.env.CLEO_FETCH_URL;
if (!url) {
  process.stdout.write(JSON.stringify({ error: 'CLEO_FETCH_URL not set' }));
  process.exit(2);
}

const MAX_BYTES = 5 * 1024 * 1024;

try {
  const res = await fetch(url, {
    redirect: 'follow',
    signal: AbortSignal.timeout(20_000),
    headers: { 'user-agent': 'Cleopatra/0.1 (personal agent)' },
  });

  const contentTypeHeader = res.headers.get('content-type') ?? '';
  const contentType = contentTypeHeader.includes('pdf') ? 'pdf'
    : contentTypeHeader.includes('html') ? 'html'
    : contentTypeHeader.includes('text') ? 'text'
    : 'unknown';

  const buffer = await res.arrayBuffer();
  if (buffer.byteLength > MAX_BYTES) {
    process.stdout.write(JSON.stringify({ error: 'response too large' }));
    process.exit(1);
  }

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
  }));
} catch (err) {
  process.stdout.write(JSON.stringify({ error: String(err instanceof Error ? err.message : err) }));
  process.exit(1);
}
