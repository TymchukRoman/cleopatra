import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { chromium, type Browser, type Page, type WebSocketRoute } from 'playwright';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { seedPreview, type Preview } from './support/preview.js';

/**
 * The chat connection comes back by itself (UI audit, round 2).
 *
 * The socket was opened once. After the Restart button in Settings, a laptop
 * lid, or a network blip, chat said "Disconnected - reload to sign in again"
 * until the page was reloaded by hand, and the advice was wrong: nothing was
 * wrong with the sign-in. The fault is injected with WebSocket routing, so the
 * gateway itself stays up.
 */
const PORT = 8829;
let preview: Preview | null = null; let browser: Browser | null = null; let page: Page | null = null; let available = false;

const box = (p: Page) => p.locator('textarea[aria-label="Message"]');
const OFFLINE = /Disconnected|Reconnecting|Connecting|Signed out/;

beforeAll(async () => {
  if (!existsSync(join(process.cwd(), 'packages', 'gateway', 'dist', 'public', 'index.html'))) {
    console.warn('  ⚠ UI is not built — chat reconnect suite skipped (npm run build)'); return;
  }
  try { browser = await chromium.launch(); } catch { console.warn('  ⚠ Playwright browser not installed — chat reconnect suite skipped'); return; }
  preview = await seedPreview(PORT);
  available = true;
}, 180_000);

afterAll(async () => {
  await browser?.close().catch(() => {});
  await preview?.stop().catch(() => {});
});

async function openChat(): Promise<{ page: Page; connections: () => number; latest: () => WebSocketRoute; refuseFromNowOn: () => void }> {
  const context = await browser!.newContext({ viewport: { width: 1440, height: 900 } });
  const p = await context.newPage();
  let count = 0; let refuse = false; let last: WebSocketRoute | null = null;
  await p.routeWebSocket(/\/api\/chat$/, (ws) => {
    count += 1; last = ws;
    if (refuse) { ws.close({ code: 1008, reason: 'Session expired' }); return; }
    ws.connectToServer();
  });
  await p.goto(`${preview!.url}/#/chat`);
  await p.locator('input[type="password"]').fill(preview!.password);
  await p.locator('input[type="password"]').press('Enter');
  await p.waitForSelector('.clp-topbar', { timeout: 15_000 });
  // Landing on the chat mounts it more than once; let that settle first.
  await expect.poll(async () => (await box(p).getAttribute('placeholder')) ?? '', { timeout: 20_000 }).not.toMatch(OFFLINE);
  await p.waitForTimeout(1_500);
  page = p;
  return { page: p, connections: () => count, latest: () => last!, refuseFromNowOn: () => { refuse = true; } };
}

describe('the chat connection', () => {
  it('comes back on its own after it drops', async () => {
    if (!available) return;
    const { page: p, connections, latest } = await openChat();
    const before = connections();
    await latest().close({ code: 1011, reason: 'dropped for the test' });
    await expect.poll(connections, { timeout: 20_000 }).toBeGreaterThan(before);
    await expect.poll(async () => (await box(p).getAttribute('placeholder')) ?? '', { timeout: 20_000 }).not.toMatch(OFFLINE);
    await p.context().close();
  }, 90_000);

  it('a session the gateway ends says sign in again, and is not retried', async () => {
    if (!available) return;
    const { page: p, connections, latest, refuseFromNowOn } = await openChat();
    refuseFromNowOn();
    const before = connections();
    await latest().close({ code: 1008, reason: 'Session expired' });
    await expect.poll(async () => (await p.locator('.chat').textContent()) ?? '', { timeout: 15_000 }).toContain('sign in again');
    await p.waitForTimeout(4_000);
    expect(connections()).toBe(before);
    expect(await box(p).getAttribute('placeholder')).toMatch(/Signed out/);
    await p.context().close();
  }, 90_000);
});
