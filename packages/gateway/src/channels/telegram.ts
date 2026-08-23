import { Bot, InlineKeyboard, GrammyError } from 'grammy';
import type { CapabilityState } from '@cleo/shared';
import type {
  ChannelAdapter, InboundMessage, OutboundCard, DeliveredCard, DecisionHandler,
} from './adapter.js';
import type { SecretStore } from '../secrets/secret-store.js';

/**
 * Telegram via long-polling — never webhook mode, which would need a public
 * endpoint that Concerns §6 forbids outright (D-13).
 */
export class TelegramAdapter implements ChannelAdapter {
  readonly id = 'telegram' as const;
  readonly label = 'Telegram';
  private bot: Bot | null = null;
  private decide: DecisionHandler | null = null;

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

  onDecision(handler: DecisionHandler): void {
    this.decide = handler;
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

    /**
     * Approve / Deny.
     *
     * The allowlist is re-checked here rather than assumed. A callback query is a
     * separate update type from a message, so a gate that only guards `message`
     * leaves the buttons open to anyone who can see the card — and on a tier-3
     * cartouche that is the entire control (Concerns §3).
     */
    bot.on('callback_query:data', async (ctx) => {
      const owner = this.secrets.get('channel.ownerId');
      if (!owner || String(ctx.from?.id) !== owner) {
        await ctx.answerCallbackQuery({ text: 'Not for you.' }).catch(() => { /* stale */ });
        return;
      }

      const replacement = this.decide ? await this.decide(ctx.callbackQuery.data) : null;
      await ctx.answerCallbackQuery().catch(() => { /* the card may be old */ });
      if (replacement === null) return;

      // Edited in place, buttons removed, so scrolling back months later shows
      // what was actually decided rather than a card that still looks pending.
      // An empty keyboard, not `undefined`: clearing the markup is what removes
      // the buttons, and grammy's types refuse an explicit undefined here.
      await ctx.editMessageText(replacement, { reply_markup: { inline_keyboard: [] } })
        .catch(() => { /* gone */ });
    });

    bot.catch((err) => {
      console.error(JSON.stringify({ event: 'telegram_error', error: String(err) }));
    });

    this.bot = bot;
    // start() resolves only when the bot stops, so it is deliberately not awaited.
    void bot.start();
  }

  async notifyOwner(card: OutboundCard): Promise<DeliveredCard | null> {
    const owner = this.secrets.get('channel.ownerId');
    // Both of these are ordinary states: no channel configured, or no owner to
    // send to. Neither is an error, and neither may take a scheduled job down.
    if (!this.bot || !owner) return null;

    const keyboard = card.buttons?.length
      ? card.buttons.reduce((kb, b) => kb.text(b.label, b.value), new InlineKeyboard())
      : undefined;

    try {
      const sent = await this.bot.api.sendMessage(Number(owner), card.text, {
        ...(keyboard ? { reply_markup: keyboard } : {}),
      });
      return { channel: this.id, ref: `${sent.chat.id}:${sent.message_id}` };
    } catch (err) {
      // A blocked bot or a deleted chat must not propagate into the caller — the
      // digest still happened, it just could not be delivered here.
      console.error(JSON.stringify({
        event: 'telegram_notify_failed',
        error: err instanceof GrammyError ? err.description : String(err),
      }));
      return null;
    }
  }

  async resolveCard(ref: string, text: string): Promise<void> {
    const [chat, message] = ref.split(':');
    if (!this.bot || !chat || !message) return;
    await this.bot.api
      .editMessageText(Number(chat), Number(message), text, { reply_markup: { inline_keyboard: [] } })
      .catch(() => { /* already edited, or deleted by the owner */ });
  }

  async stop(): Promise<void> {
    await this.bot?.stop();
    this.bot = null;
  }
}
