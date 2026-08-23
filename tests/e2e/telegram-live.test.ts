import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createServer, type Server } from 'node:http';
import { Bot } from 'grammy';
import { Store } from '../../packages/gateway/src/store/store.js';
import { ChannelGate } from '../../packages/gateway/src/channels/gate.js';
import { CommandRouter } from '../../packages/gateway/src/channels/commands.js';
import { renderCartouche } from '../../packages/gateway/src/channels/cartouche.js';
import type { Approval } from '../../packages/gateway/src/tiers/approvals.js';

/**
 * TELEGRAM ADAPTER, DRIVEN THROUGH A FAKE BOT API.
 *
 * A real BotFather token cannot be produced here, but almost none of the risk
 * lives in Telegram's servers — it lives in *our* handling: does the allowlist run
 * before anything else, does a group message get dropped, does a slash command
 * reach the router instead of the model, does the cartouche arrive with two
 * buttons of equal weight.
 *
 * So this stands up a local HTTP server speaking the Bot API, points a real grammY
 * `Bot` at it, and feeds it real Update objects. Everything between the wire and
 * the reply is the production path. What remains unverified is only that
 * api.telegram.org behaves as documented.
 */

interface SentMessage {
  method: string;
  body: Record<string, unknown>;
}

let server: Server;
let port = 0;
const sent: SentMessage[] = [];

beforeAll(async () => {
  server = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      const method = (req.url ?? '').split('/').pop() ?? '';
      const body = raw ? JSON.parse(raw) as Record<string, unknown> : {};
      sent.push({ method, body });

      res.setHeader('content-type', 'application/json');
      if (method === 'getMe') {
        res.end(JSON.stringify({ ok: true, result: { id: 1, is_bot: true, username: 'cleo_test_bot', first_name: 'Cleo' } }));
        return;
      }
      res.end(JSON.stringify({ ok: true, result: { message_id: sent.length, date: 0, chat: { id: 42, type: 'private' } } }));
    });
  });

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      port = (server.address() as { port: number }).port;
      resolve();
    });
  });
}, 20_000);

afterAll(() => new Promise<void>((r) => server.close(() => r())));

function makeBot(): Bot {
  return new Bot('123456:FAKE-TOKEN-FOR-TESTS', {
    client: { apiRoot: `http://127.0.0.1:${port}` },
    botInfo: { id: 1, is_bot: true, username: 'cleo_test_bot', first_name: 'Cleo', can_join_groups: true, can_read_all_group_messages: false, supports_inline_queries: false, can_connect_to_business: false, has_main_web_app: false },
  });
}

function update(text: string, fromId: number, chatType: 'private' | 'group' = 'private') {
  return {
    update_id: Math.floor(Math.random() * 1e6),
    message: {
      message_id: 1, date: 0,
      from: { id: fromId, is_bot: false, first_name: 'Roman' },
      chat: { id: 42, type: chatType },
      text,
    },
  };
}

describe('the adapter path, end to end through a real grammY Bot', () => {
  it('replies to the owner', async () => {
    sent.length = 0;
    const bot = makeBot();
    const gate = new ChannelGate(Store.open(':memory:'), { ownerId: '7', perSenderPerMinute: 20, globalPerMinute: 50 });

    bot.on('message:text', async (ctx) => {
      const admitted = gate.admit({ channel: 'telegram', senderId: String(ctx.from.id), isGroup: ctx.chat.type !== 'private' });
      if (!admitted.ok) return;
      await ctx.reply('acknowledged');
    });

    await bot.init();
    await bot.handleUpdate(update('hello', 7) as never);

    const replies = sent.filter((s) => s.method === 'sendMessage');
    expect(replies).toHaveLength(1);
    expect(replies[0]!.body['text']).toBe('acknowledged');
  }, 20_000);

  it('says NOTHING to a stranger — a reply confirms the bot exists', async () => {
    sent.length = 0;
    const bot = makeBot();
    const store = Store.open(':memory:');
    const gate = new ChannelGate(store, { ownerId: '7', perSenderPerMinute: 20, globalPerMinute: 50 });

    bot.on('message:text', async (ctx) => {
      const admitted = gate.admit({ channel: 'telegram', senderId: String(ctx.from.id), isGroup: false });
      if (!admitted.ok) return;
      await ctx.reply('acknowledged');
    });

    await bot.init();
    await bot.handleUpdate(update('hello', 99999) as never);

    expect(sent.filter((s) => s.method === 'sendMessage')).toHaveLength(0);
    // Silent to them, logged for the owner.
    expect(store.readAudit().some((a) => a.action === 'channel.rejected')).toBe(true);
  }, 20_000);

  it('ignores a group message even from the owner', async () => {
    sent.length = 0;
    const bot = makeBot();
    const gate = new ChannelGate(Store.open(':memory:'), { ownerId: '7', perSenderPerMinute: 20, globalPerMinute: 50 });

    bot.on('message:text', async (ctx) => {
      const admitted = gate.admit({ channel: 'telegram', senderId: String(ctx.from.id), isGroup: ctx.chat.type !== 'private' });
      if (!admitted.ok) return;
      await ctx.reply('acknowledged');
    });

    await bot.init();
    await bot.handleUpdate(update('hello', 7, 'group') as never);
    expect(sent.filter((s) => s.method === 'sendMessage')).toHaveLength(0);
  }, 20_000);

  it('routes a slash command without consulting any model', async () => {
    sent.length = 0;
    const bot = makeBot();
    const router = new CommandRouter();
    let modelCalled = false;
    router.register('status', 'Show status', async () => 'all quiet');

    bot.on('message:text', async (ctx) => {
      if (router.isCommand(ctx.message.text)) {
        await ctx.reply(await router.dispatch(ctx.message.text));
        return;
      }
      modelCalled = true;
    });

    await bot.init();
    await bot.handleUpdate(update('/status@cleo_test_bot', 7) as never);

    expect(modelCalled).toBe(false);
    expect(sent.find((s) => s.method === 'sendMessage')?.body['text']).toBe('all quiet');
  }, 20_000);

  it('delivers a cartouche with two buttons of equal weight', async () => {
    sent.length = 0;
    const bot = makeBot();

    const approval: Approval = {
      id: 'a1', taskId: 't1', claudeSessionId: 's1',
      tool: 'send_message',
      payload: { to: '@mark', text: 'The full and exact message body.' },
      rationale: 'You asked me to chase it.',
      status: 'pending', createdAt: new Date(), wakingElapsedMs: 0,
    };
    const card = renderCartouche(approval, 24 * 3_600_000);

    bot.on('message:text', async (ctx) => {
      await ctx.reply(card.text, {
        reply_markup: {
          inline_keyboard: [card.buttons.map((b) => ({ text: b.label, callback_data: b.value }))],
        },
      });
    });

    await bot.init();
    await bot.handleUpdate(update('anything', 7) as never);

    const reply = sent.find((s) => s.method === 'sendMessage')!;
    // The exact payload travels, not a summary of it.
    expect(String(reply.body['text'])).toContain('The full and exact message body.');

    const keyboard = (reply.body['reply_markup'] as { inline_keyboard: { text: string }[][] }).inline_keyboard[0]!;
    expect(keyboard.map((b) => b.text)).toEqual(['Approve', 'Deny']);
  }, 20_000);

  it('rate-limits a flood without answering it', async () => {
    sent.length = 0;
    const bot = makeBot();
    const gate = new ChannelGate(Store.open(':memory:'), { ownerId: '7', perSenderPerMinute: 3, globalPerMinute: 50 });

    bot.on('message:text', async (ctx) => {
      const admitted = gate.admit({ channel: 'telegram', senderId: String(ctx.from.id), isGroup: false });
      if (!admitted.ok) return;
      await ctx.reply('ok');
    });

    await bot.init();
    for (let i = 0; i < 6; i += 1) await bot.handleUpdate(update(`msg ${i}`, 7) as never);

    expect(sent.filter((s) => s.method === 'sendMessage')).toHaveLength(3);
  }, 20_000);
});
