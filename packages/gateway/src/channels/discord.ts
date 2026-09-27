import {
  Client, GatewayIntentBits, Events, ChannelType,
  ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags,
} from 'discord.js';
import type { CapabilityState } from '@cleo/shared';
import type {
  ChannelAdapter, InboundMessage, OutboundCard, DeliveredCard, DecisionHandler,
} from './adapter.js';
import type { SecretStore } from '../secrets/secret-store.js';
import { Transcriber } from './transcribe.js';

/**
 * Discord via the gateway websocket — outbound-only, like Telegram (D-13).
 *
 * Intents are the minimum that lets the owner DM the bot. A Discord bot does not
 * need administrator intents to receive a message, and asking for more than the job
 * requires is exactly the least-scope failure Concerns §4 warns about.
 */
export class DiscordAdapter implements ChannelAdapter {
  /**
   * Turns a voice note into the message body (D-35, D-60).
   *
   * Its own instance rather than one shared with Telegram: an adapter that
   * reached into another adapter for a capability would be a coupling neither
   * of them needs, and this reads only its own environment.
   */
  private readonly transcriber = new Transcriber();

  readonly id = 'discord' as const;
  readonly label = 'Discord';
  private client: Client | null = null;
  private decide: DecisionHandler | null = null;

  constructor(private readonly secrets: SecretStore) {}

  capability(): CapabilityState {
    if (!this.secrets.has('discord.botToken')) {
      return {
        status: 'unconfigured',
        needs: ['discord.botToken'],
      };
    }
    return this.client ? { status: 'ready' } : { status: 'degraded', reason: 'configured but not started' };
  }

  isRunning(): boolean {
    return this.client !== null;
  }

  onDecision(handler: DecisionHandler): void {
    this.decide = handler;
  }

  async start(onMessage: (msg: InboundMessage) => Promise<void>): Promise<void> {
    const token = this.secrets.get('discord.botToken');
    if (!token) return;

    const client = new Client({
      intents: [
        GatewayIntentBits.DirectMessages,
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent,
      ],
    });

    client.on(Events.MessageCreate, async (message) => {
      if (message.author.bot) return;

      /**
       * Voice notes, transcribed like Telegram's (D-35, D-60).
       *
       * Discord attaches audio rather than carrying a `voice` message type, so
       * the branch is an attachment check rather than a separate event — but
       * the rule is identical: **the owner check runs before the download.**
       * An adapter that fetched the audio and spent a whisper run before
       * emitting would have done both on a stranger's message, and text can
       * afford downstream gating only because reading it costs nothing.
       */
      let text = message.content;
      const audio = message.attachments.find(
        (a) => a.contentType?.startsWith('audio/') ?? false,
      );

      if (!text.trim() && audio) {
        const owner = this.secrets.get('channel.ownerId');
        if (!owner || message.author.id !== owner) return;

        if (!this.transcriber.available()) {
          await message.reply(
            'I cannot listen to voice notes yet — no local model is set up. Type it instead.',
          );
          return;
        }
        try {
          const bytes = Buffer.from(await (await fetch(audio.url)).arrayBuffer());
          text = await this.transcriber.transcribe(bytes, 'ogg');
        } catch (err) {
          await message.reply(
            `I could not make that out: ${err instanceof Error ? err.message : String(err)}`,
          );
          return;
        }
        if (!text.trim()) {
          await message.reply('That came through as silence — nothing to act on.');
          return;
        }
      }

      await onMessage({
        channel: 'discord',
        senderId: message.author.id,
        username: message.author.username,
        isGroup: message.channel.type !== ChannelType.DM,
        text,
        messageId: `discord:${message.channelId}:${message.id}`,
        replyTo: async (text: string) => { await message.reply(text); },
        typing: async () => {
          if (message.channel.isSendable() && 'sendTyping' in message.channel) {
            await message.channel.sendTyping();
          }
        },
      });
    });

    /**
     * Approve / Deny. Re-checks the owner id: an interaction is a different
     * update type from a message, so a gate that only guards messages leaves the
     * buttons open to anyone who can see the card (Concerns §3).
     */
    client.on(Events.InteractionCreate, async (interaction) => {
      if (!interaction.isButton()) return;

      const owner = this.secrets.get('channel.ownerId');
      if (!owner || interaction.user.id !== owner) {
        await interaction
          .reply({ content: 'Not for you.', flags: MessageFlags.Ephemeral })
          .catch(() => { /* expired token */ });
        return;
      }

      const replacement = this.decide ? await this.decide(interaction.customId) : null;
      if (replacement === null) {
        await interaction.deferUpdate().catch(() => { /* expired */ });
        return;
      }
      // Edited in place with the buttons stripped, so history reads truthfully.
      await interaction
        .update({ content: replacement, components: [] })
        .catch(() => { /* the message may be gone */ });
    });

    client.on(Events.Error, (err) => {
      console.error(JSON.stringify({ event: 'discord_error', error: String(err) }));
    });

    await client.login(token);
    this.client = client;
  }

  async notifyOwner(card: OutboundCard): Promise<DeliveredCard | null> {
    const owner = this.secrets.get('channel.ownerId');
    // Unconfigured is a state, not a failure — a scheduled job must survive it.
    if (!this.client || !owner) return null;

    try {
      const user = await this.client.users.fetch(owner);
      const rows = card.buttons?.length
        ? [new ActionRowBuilder<ButtonBuilder>().addComponents(
            ...card.buttons.map((b) => new ButtonBuilder()
              .setCustomId(b.value)
              .setLabel(b.label)
              // Equal weight (D-11): Secondary for both, so neither reads as the
              // pre-selected answer. Deny is not a Danger button either — styling
              // Deny as destructive is a thumb on the scale.
              .setStyle(ButtonStyle.Secondary))),
          ]
        : [];

      const sent = await user.send({ content: card.text, components: rows });
      return { channel: this.id, ref: `${sent.channelId}:${sent.id}` };
    } catch (err) {
      console.error(JSON.stringify({ event: 'discord_notify_failed', error: String(err) }));
      return null;
    }
  }

  async resolveCard(ref: string, text: string): Promise<void> {
    const [channelId, messageId] = ref.split(':');
    if (!this.client || !channelId || !messageId) return;
    try {
      const channel = await this.client.channels.fetch(channelId);
      if (!channel?.isTextBased()) return;
      const message = await channel.messages.fetch(messageId);
      await message.edit({ content: text, components: [] });
    } catch { /* already edited, or deleted */ }
  }

  async stop(): Promise<void> {
    await this.client?.destroy();
    this.client = null;
  }
}
