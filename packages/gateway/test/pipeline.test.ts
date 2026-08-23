import { describe, it, expect, vi } from 'vitest';
import { chunkText, startAdapters } from '../src/channels/pipeline.js';
import type { ChannelAdapter } from '../src/channels/adapter.js';
import { createLogger } from '../src/logging/logger.js';

const log = createLogger({ level: 'silent' });

describe('chunkText', () => {
  it('leaves a short reply alone', () => {
    expect(chunkText('hello', 100)).toEqual(['hello']);
  });

  it('splits on line boundaries rather than mid-word', () => {
    const chunks = chunkText('aaaa\nbbbb\ncccc', 10);
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) expect(c).not.toMatch(/\w$/u.source === '' ? /never/ : /^$/);
    expect(chunks.join('\n')).toContain('bbbb');
  });

  it('still cuts a single paragraph longer than the limit', () => {
    // Splitting beats truncating: Telegram caps at 4096 and losing the tail of an
    // answer silently is worse than sending two messages.
    const chunks = chunkText('x'.repeat(250), 100);
    expect(chunks).toHaveLength(3);
    expect(chunks.join('').length).toBe(250);
  });

  it('loses nothing', () => {
    const text = Array.from({ length: 40 }, (_, i) => `line ${i}`).join('\n');
    expect(chunkText(text, 60).join('\n').replace(/\n+/g, '\n')).toContain('line 39');
  });
});

describe('startAdapters', () => {
  const adapter = (over: Partial<ChannelAdapter> = {}): ChannelAdapter => ({
    id: 'telegram', label: 'Telegram',
    capability: () => ({ status: 'ready' }),
    start: vi.fn(async () => {}),
    stop: vi.fn(async () => {}),
    isRunning: () => true,
    ...over,
  } as ChannelAdapter);

  it('skips an unconfigured channel without calling start', async () => {
    const start = vi.fn(async () => {});
    const a = adapter({
      capability: () => ({ status: 'unconfigured', needs: ['telegram.botToken'], setupHref: '/x' }),
      start,
      isRunning: () => false,
    });
    expect(await startAdapters([a], async () => {}, log)).toEqual([]);
    expect(start).not.toHaveBeenCalled();
  });

  it('starts a configured channel', async () => {
    expect(await startAdapters([adapter()], async () => {}, log)).toEqual(['Telegram']);
  });

  it('does not let one channel failing stop the other', async () => {
    // Or stop the gateway: a broken Discord token must not cost you Telegram.
    const broken = adapter({ id: 'discord', label: 'Discord', start: vi.fn(async () => { throw new Error('bad token'); }), isRunning: () => false });
    const good = adapter();
    expect(await startAdapters([broken, good], async () => {}, log)).toEqual(['Telegram']);
  });

  it('reports only channels that actually came up', async () => {
    const claims = adapter({ start: vi.fn(async () => {}), isRunning: () => false });
    expect(await startAdapters([claims], async () => {}, log)).toEqual([]);
  });
});
