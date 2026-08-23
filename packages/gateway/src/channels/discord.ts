import { Client, GatewayIntentBits, Events, ChannelType } from 'discord.js';
import type { CapabilityState } from '@cleo/shared';
import type { ChannelAdapter, InboundMessage } from './adapter.js';
import type { SecretStore } from '../secrets/secret-store.js';

/**
 * Discord via the gateway websocket — outbound-only, like Telegram (D-13).
 *
 * Intents are the minimum that lets the owner DM the bot. A Discord bot does not
 * need administrator intents to receive a message, and asking for more than the job
 * requires is exactly the least-scope failure Concerns §4 warns about.
 */
export class DiscordAdapter implements ChannelAdapter {
  readonly id = 'discord' as const;
  readonly label = 'Discord';
  private client: Client | null = null;

  constructor(private readonly secrets: SecretStore) {}

  capability(): CapabilityState {
    if (!this.secrets.has('discord.botToken')) {
      return {
        status: 'unconfigured',
        needs: ['discord.botToken'],
        setupHref: '/connections/discord',
      };
    }
    return this.client ? { status: 'ready' } : { status: 'degraded', reason: 'configured but not started' };
  }

  isRunning(): boolean {
    return this.client !== null;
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
      await onMessage({
        channel: 'discord',
        senderId: message.author.id,
        username: message.author.username,
        isGroup: message.channel.type !== ChannelType.DM,
        text: message.content,
        messageId: `discord:${message.channelId}:${message.id}`,
        replyTo: async (text: string) => { await message.reply(text); },
        typing: async () => {
          if (message.channel.isSendable() && 'sendTyping' in message.channel) {
            await message.channel.sendTyping();
          }
        },
      });
    });

    client.on(Events.Error, (err) => {
      console.error(JSON.stringify({ event: 'discord_error', error: String(err) }));
    });

    await client.login(token);
    this.client = client;
  }

  async stop(): Promise<void> {
    await this.client?.destroy();
    this.client = null;
  }
}
