#!/usr/bin/env node
/**
 * Runs INSIDE cleo-browser. Never authenticated to anything (D-24).
 *
 * Output contract is a PageExtract, re-validated by the gateway — the container is
 * contained, not trusted.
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

  const title = (await page.title()).slice(0, 300);
  const wordCount = (await page.evaluate(() => document.body?.innerText ?? ''))
    .split(/\s+/).filter(Boolean).length;

  process.stdout.write(JSON.stringify({
    url, title, wordCount,
    fetchedAt: new Date().toISOString(),
    contentType: 'html',
  }));
} catch (err) {
  process.stdout.write(JSON.stringify({ error: String(err instanceof Error ? err.message : err) }));
  process.exitCode = 1;
} finally {
  await browser.close();
}
