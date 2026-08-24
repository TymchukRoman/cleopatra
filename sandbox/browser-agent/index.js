#!/usr/bin/env node
/**
 * Runs INSIDE cleo-browser. Never authenticated to anything (D-24).
 *
 * The difference from `cleo-fetch` is one thing only: this one runs the page's
 * JavaScript. That is the entire reason it exists — a fetch of a single-page
 * application returns a loading shell, and readability on a loading shell
 * returns nothing, so `fetch_page` reports a real page as forty words of
 * boilerplate and there is no way to tell that from a genuinely thin page.
 *
 * It is the heavier tool and deliberately the second choice: a whole Chromium
 * against an attacker-authored page is a much larger surface than an HTTP GET,
 * so the caller reaches for it when the cheap one came back empty.
 *
 * Output contract is the same as the fetch agent's — a PageExtract plus the
 * untrusted body, split apart by the gateway. The container is contained, not
 * trusted: everything here is re-validated on the way out.
 */
import { chromium } from 'playwright';

const url = process.env.CLEO_FETCH_URL;
if (!url) {
  process.stdout.write(JSON.stringify({ error: 'CLEO_FETCH_URL not set' }));
  process.exit(2);
}

const browser = await chromium.launch({ args: ['--no-sandbox'] });
try {
  // A fresh ephemeral context per run: no storage state in, none persisted out.
  const context = await browser.newContext({
    storageState: undefined,
    userAgent: 'Cleopatra/0.1 (personal agent)',
  });
  const page = await context.newPage();

  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 20_000 });
  // Settling, not loading. `networkidle` never fires on a page holding a socket
  // open, and waiting for `load` misses everything rendered after it.
  await page.waitForTimeout(1_500);

  const title = (await page.title()).slice(0, 300);

  /**
   * The readable body.
   *
   * `innerText` rather than a readability pass: readability wants an article
   * shape, and the pages worth using a browser on are the ones that do not have
   * one. Script and style subtrees are excluded by `innerText` itself, which is
   * most of what a readability pass was doing here anyway.
   */
  const text = await page.evaluate(() => {
    for (const noise of document.querySelectorAll('nav, footer, script, style, noscript')) {
      noise.remove();
    }
    return document.body?.innerText ?? '';
  });

  const cleaned = text.replace(/\n{3,}/g, '\n\n').trim().slice(0, 120_000);

  process.stdout.write(JSON.stringify({
    url,
    title,
    wordCount: cleaned.split(/\s+/).filter(Boolean).length,
    fetchedAt: new Date().toISOString(),
    contentType: 'html',
    // Untrusted content, not an extract field. The gateway only ever hands this
    // to a profile that cannot act on it (Concerns §2).
    text: cleaned,
  }));
} catch (err) {
  process.stdout.write(JSON.stringify({ error: String(err instanceof Error ? err.message : err) }));
  process.exitCode = 1;
} finally {
  await browser.close();
}
