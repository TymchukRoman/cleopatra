import { Bot, InlineKeyboard, GrammyError } from 'grammy';
import type { CapabilityState } from '@cleo/shared';
import type {
  ChannelAdapter, InboundMessage, OutboundCard, DeliveredCard, DecisionHandler,
} from './adapter.js';
import type { SecretStore } from '../secrets/secret-store.js';
import { Transcriber } from './transcribe.js';
import { SerialTurns, answersAtOnce } from './serial-turns.js';

/**
 * Telegram via long-polling — never webhook mode, which would need a public
 * endpoint that Concerns §6 forbids outright (D-13).
 */
/**
 * The slash commands as Telegram's command menu (round 3). Telegram refuses
 * the whole list when one entry breaks its rules — a name of 1–32 lower-case
 * letters, digits and underscores, a description of 1–256 characters — so an
 * entry it would refuse is left out rather than costing the rest.
 */
export function commandMenu(list: { name: string; description: string }[]): { command: string; description: string }[] {
  return list
    .filter((c) => /^[a-z0-9_]{1,32}$/.test(c.name))
    .map((c) => ({ command: c.name, description: (c.description.trim() || c.name).slice(0, 256) }));
}

export class TelegramAdapter implements ChannelAdapter {
  readonly id = 'telegram' as const;
  readonly label = 'Telegram';
  private bot: Bot | null = null;
  private readonly turns = new SerialTurns((err) => {
    console.error(JSON.stringify({ event: 'telegram_turn_failed', error: err instanceof Error ? err.message : String(err) }));
  });
  private decide: DecisionHandler | null = null;

  /**
   * Turns a voice note into the message body (D-35).
   *
   * Constructed here rather than injected: it reads its own environment and
   * reports `unconfigured` when there is no model, which is the state a fresh
   * install is in and is not an error (D-36).
   */
  private readonly transcriber = new Transcriber();

  constructor(private readonly secrets: SecretStore) {}

  capability(): CapabilityState {
    if (!this.secrets.has('telegram.botToken')) {
      return {
        status: 'unconfigured',
        needs: ['telegram.botToken'],
      };
    }
    return this.bot ? { status: 'ready' } : { status: 'degraded', reason: 'configured but not started' };
  }

  isRunning(): boolean {
    return this.bot !== null;
  }

  /**
   * Whether she can hear a voice note (D-35, D-55).
   *
   * Exposed so the capability registry can report it. It was computed inside
   * the transcriber and asked by nobody, so a voice note simply went unanswered
   * and no screen said why.
   */
  transcriptionCapability(): CapabilityState {
    return this.transcriber.capability();
  }

  onDecision(handler: DecisionHandler): void {
    this.decide = handler;
  }

  private menu: () => { name: string; description: string }[] = () => [];

  /** The commands to offer in Telegram's menu, set once the router exists. */
  useCommandMenu(list: () => { name: string; description: string }[]): void {
    this.menu = list;
  }

  async start(onMessage: (msg: InboundMessage) => Promise<void>): Promise<void> {
    const token = this.secrets.get('telegram.botToken');
    if (!token) return; // Unconfigured is not an error. Nothing to start.

    // grammY's default API timeout is 500 s; a hung send held a heartbeat for
    // that long and let the next one send the same reminder again (audit A3).
    const bot = new Bot(token, { client: { timeoutSeconds: 30 } });
    bot.on('message:text', async (ctx) => {
      const from = ctx.from?.id;
      if (from === undefined) return;
      const msg: InboundMessage = {
        channel: 'telegram',
        senderId: String(from),
        ...(ctx.from?.username ? { username: ctx.from.username } : {}),
        isGroup: ctx.chat.type !== 'private',
        text: ctx.message.text,
        messageId: `telegram:${ctx.chat.id}:${ctx.message.message_id}`,
        replyTo: async (text: string) => { await ctx.reply(text); },
        typing: async () => { await ctx.replyWithChatAction('typing'); },
      };
      // A command is answered now, even mid-turn; a turn waits for the one
      // before it but not on grammY's loop (channels/serial-turns.ts).
      if (answersAtOnce(msg.text)) { await onMessage(msg); return; }
      this.turns.enqueue(() => onMessage(msg));
    });

    /**
     * Voice notes, transcribed and treated as the message body (D-35).
     *
     * D-35 is explicit that this is not "voice input" under D-23: there is no
     * microphone, no wake word and no ambient listening. A voice note is a
     * message the owner deliberately recorded and sent through the channel
     * allowlist, and it was the one message type she silently ignored — the
     * transcriber was written, tested, and wired to nothing.
     *
     * **The owner check runs before the download.** The pipeline's rule is
     * allowlist first, before anything is parsed or logged (`pipeline.ts`), and
     * an adapter that fetched the audio and spent a whisper run *before*
     * emitting would have done both on a stranger's message. Text can afford to
     * be gated downstream because reading it costs nothing; this cannot.
     */
    bot.on('message:voice', async (ctx) => {
      const from = ctx.from?.id;
      if (from === undefined) return;

      const owner = this.secrets.get('channel.ownerId');
      if (!owner || String(from) !== owner) return;

      if (!this.transcriber.available()) {
        // Saying so beats silence: a voice note that vanishes reads as her
        // being broken rather than as a capability that was never set up.
        await ctx.reply('I cannot listen to voice notes yet — no local model is set up. Type it instead.');
        return;
      }

      // Transcribing takes seconds and the turn minutes; both wait their turn
      // off grammY's loop, like a typed message.
      this.turns.enqueue(async () => {
        let text: string;
        try {
          const file = await ctx.getFile();
          const url = `https://api.telegram.org/file/bot${token}/${file.file_path ?? ''}`;
          const audio = Buffer.from(await (await fetch(url, { signal: AbortSignal.timeout(60_000) })).arrayBuffer());
          text = await this.transcriber.transcribe(audio, 'oga');
        } catch (err) {
          await ctx.reply(`I could not make that out: ${err instanceof Error ? err.message : String(err)}`);
          return;
        }
        if (!text) {
          await ctx.reply('That came through as silence — nothing to act on.');
          return;
        }

        await onMessage({
          channel: 'telegram',
          senderId: String(from),
          ...(ctx.from?.username ? { username: ctx.from.username } : {}),
          isGroup: ctx.chat.type !== 'private',
          text,
          messageId: `telegram:${ctx.chat.id}:${ctx.message.message_id}`,
          replyTo: async (reply: string) => { await ctx.reply(reply); },
          typing: async () => { await ctx.replyWithChatAction('typing'); },
        });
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
    // A convenience: a menu Telegram would not take leaves the commands working.
    void bot.api.setMyCommands(commandMenu(this.menu())).catch(() => {});
    // start() resolves only when the bot stops, so it is deliberately not
    // awaited. It *rejects* on a revoked token (401) or a second poller (409),
    // which, unhandled, crashed the gateway on this boot and every boot after
    // it (audit A2). The channel stops; the rest of her keeps running.
    bot.start().catch((err: unknown) => {
      if (this.bot === bot) this.bot = null;
      console.error(JSON.stringify({
        event: 'telegram_stopped',
        error: err instanceof GrammyError ? `${err.error_code} ${err.description}` : String(err),
      }));
    });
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
