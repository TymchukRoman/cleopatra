import { Bot } from 'grammy';
import type { CapabilityState } from '@cleo/shared';
import type { ChannelAdapter, InboundMessage } from './adapter.js';
import type { SecretStore } from '../secrets/secret-store.js';

/**
 * Telegram via long-polling — never webhook mode, which would need a public
 * endpoint that Concerns §6 forbids outright (D-13).
 */
export class TelegramAdapter implements ChannelAdapter {
  readonly id = 'telegram' as const;
  readonly label = 'Telegram';
  private bot: Bot | null = null;

  constructor(private readonly secrets: SecretStore) {}

  capability(): CapabilityState {
    if (!this.secrets.has('telegram.botToken')) {
      return {
        status: 'unconfigured',
        needs: ['telegram.botToken'],
        setupHref: '/connections/telegram',
      };
    }
    return this.bot ? { status: 'ready' } : { status: 'degraded', reason: 'configured but not started' };
  }

  isRunning(): boolean {
    return this.bot !== null;
  }

  async start(onMessage: (msg: InboundMessage) => Promise<void>): Promise<void> {
    const token = this.secrets.get('telegram.botToken');
    if (!token) return; // Unconfigured is not an error. Nothing to start.

    const bot = new Bot(token);
    bot.on('message:text', async (ctx) => {
      const from = ctx.from?.id;
      if (from === undefined) return;
      await onMessage({
        channel: 'telegram',
        senderId: String(from),
        ...(ctx.from?.username ? { username: ctx.from.username } : {}),
        isGroup: ctx.chat.type !== 'private',
        text: ctx.message.text,
        messageId: `telegram:${ctx.chat.id}:${ctx.message.message_id}`,
        replyTo: async (text: string) => { await ctx.reply(text); },
        typing: async () => { await ctx.replyWithChatAction('typing'); },
      });
    });
    bot.catch((err) => {
      console.error(JSON.stringify({ event: 'telegram_error', error: String(err) }));
    });

    this.bot = bot;
    // start() resolves only when the bot stops, so it is deliberately not awaited.
    void bot.start();
  }

  async stop(): Promise<void> {
    await this.bot?.stop();
    this.bot = null;
  }
}
