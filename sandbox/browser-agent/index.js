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
 *
 * ## Three modes (ledger #139, #140, #144)
 *
 *   `text`  the original, and the default.
 *   `pick`  candidate elements and their selectors, so a watch can be made by
 *           choosing from a list instead of typing a CSS selector.
 *   `shot`  a hash of the rendered pixels, so a watch can notice a layout or
 *           image change that hashing the text cannot see.
 *
 * `shot` returns a **hash and dimensions, never the image**. A screenshot is
 * attacker-composed pixels; storing one would put it in the owner's dashboard
 * and in the backup, and a number is all a change detector actually needs.
 */
import { createHash } from 'node:crypto';
import { chromium } from 'playwright';

const url = process.env.CLEO_FETCH_URL;
if (!url) {
  process.stdout.write(JSON.stringify({ error: 'CLEO_FETCH_URL not set' }));
  process.exit(2);
}

const mode = process.env.CLEO_BROWSER_MODE || 'text';

/**
 * Steps to take before reading, and never a login (D-24).
 *
 * A page behind a cookie banner or a collapsed section could not be watched at
 * all. Only two verbs exist here — click something, wait a moment — and there
 * is deliberately no way to type into a field, because that is the shape a
 * password takes.
 */
let steps = [];
try {
  const raw = process.env.CLEO_BROWSER_STEPS;
  if (raw) steps = JSON.parse(raw).slice(0, 5);
} catch {
  steps = [];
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

  /**
   * The steps, each one allowed to fail.
   *
   * A cookie banner that is not there this time is the normal case, not an
   * error: the page still needs reading. A step that throws is skipped and the
   * run carries on.
   */
  for (const step of steps) {
    try {
      if (step && step.click && typeof step.click === 'string') {
        await page.click(step.click, { timeout: 4_000 });
        await page.waitForTimeout(500);
      } else if (step && typeof step.waitMs === 'number') {
        await page.waitForTimeout(Math.min(Math.max(step.waitMs, 0), 10_000));
      }
    } catch {
      // Deliberately swallowed. See above.
    }
  }

  const title = (await page.title()).slice(0, 300);
  const base = { url, title, fetchedAt: new Date().toISOString(), contentType: 'html' };

  if (mode === 'shot') {
    /**
     * The pixels, as a number (ledger #140).
     *
     * Watches hash text, so a layout break, a changed image or a banner
     * appearing is invisible. This hashes what the page actually *looks* like
     * — and returns only the digest and the size, so nothing attacker-composed
     * is ever stored or shown.
     */
    const shot = await page.screenshot({ fullPage: false, type: 'png' });
    const size = page.viewportSize() ?? { width: 0, height: 0 };

    process.stdout.write(JSON.stringify({
      ...base,
      wordCount: 0,
      text: '',
      shotHash: createHash('sha256').update(shot).digest('hex'),
      shotBytes: shot.length,
      width: size.width,
      height: size.height,
    }));
  } else if (mode === 'pick') {
    /**
     * What could be watched, as a list (ledger #139).
     *
     * A watch spec was typed, so making one needed the owner to open dev tools
     * and write a selector — which is the difference between a watch anyone can
     * make and one only its author can.
     *
     * Candidates are chosen for being the kind of thing people watch: a price,
     * a status, a heading, a count. Each carries a selector *we* construct, so
     * nothing the page wrote becomes a selector we later run.
     */
    const candidates = await page.evaluate(() => {
      const cssPath = (el) => {
        // Built from structure, never from page-authored text.
        const parts = [];
        let node = el;
        while (node && node.nodeType === 1 && parts.length < 4) {
          let part = node.tagName.toLowerCase();
          if (node.id && /^[A-Za-z][\w-]*$/.test(node.id)) {
            parts.unshift(`#${node.id}`);
            break;
          }
          const parent = node.parentElement;
          if (parent) {
            const sameTag = [...parent.children].filter((c) => c.tagName === node.tagName);
            if (sameTag.length > 1) part += `:nth-of-type(${sameTag.indexOf(node) + 1})`;
          }
          parts.unshift(part);
          node = node.parentElement;
        }
        return parts.join(' > ');
      };

      const out = [];
      const seen = new Set();
      const wanted = 'h1, h2, h3, [class*=price], [class*=Price], [id*=price], '
        + '[class*=status], [class*=stock], [class*=count], [data-testid], strong, td';

      for (const el of document.querySelectorAll(wanted)) {
        const text = (el.textContent || '').replace(/\s+/g, ' ').trim();
        if (!text || text.length > 120) continue;
        if (seen.has(text)) continue;
        seen.add(text);

        out.push({ selector: cssPath(el), text, tag: el.tagName.toLowerCase() });
        if (out.length >= 40) break;
      }
      return out;
    });

    process.stdout.write(JSON.stringify({
      ...base,
      wordCount: 0,
      text: '',
      candidates,
    }));
  } else {
    /**
     * The readable body.
     *
     * `innerText` rather than a readability pass: readability wants an article
     * shape, and the pages worth using a browser on are the ones that do not
     * have one. Script and style subtrees are excluded by `innerText` itself.
     */
    const text = await page.evaluate(() => {
      for (const noise of document.querySelectorAll('nav, footer, script, style, noscript')) {
        noise.remove();
      }
      return document.body?.innerText ?? '';
    });

    const cleaned = text.replace(/\n{3,}/g, '\n\n').trim().slice(0, 120_000);

    process.stdout.write(JSON.stringify({
      ...base,
      wordCount: cleaned.split(/\s+/).filter(Boolean).length,
      // Untrusted content, not an extract field. The gateway only ever hands
      // this to a profile that cannot act on it (Concerns §2).
      text: cleaned,
    }));
  }
} catch (err) {
  process.stdout.write(JSON.stringify({ error: String(err instanceof Error ? err.message : err) }));
  process.exitCode = 1;
} finally {
  await browser.close();
}
