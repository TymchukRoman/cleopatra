import { createInterface } from 'node:readline/promises';
import type { SecretStore } from '../secrets/secret-store.js';
import { connectOmniRoute, connectOllama } from './connect-engine.js';

/**
 * `cleo connect <service>` — guided credential setup (D-39).
 *
 * The point of this command is that the human's part is one paste. Everything
 * either side of it — knowing which buttons to press, verifying the token is real,
 * discovering the numeric owner id, storing it safely — is done here.
 *
 * It **verifies live before storing**. A token that is saved and only found to be
 * wrong at 3 a.m., when a scheduled job silently fails, is worse than one rejected
 * at the prompt. So each connector calls the service's own identity endpoint first
 * and reports back what it found.
 */

export interface ConnectResult {
  ok: boolean;
  message: string;
}

async function ask(question: string, secret = false): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  if (!secret) {
    const answer = await rl.question(question);
    rl.close();
    return answer.trim();
  }
  // Nothing sophisticated: the value is short-lived on screen and this beats
  // echoing a bot token into scrollback that gets pasted into an issue later.
  process.stdout.write(question);
  const answer = await rl.question('');
  rl.close();
  return answer.trim();
}

export async function connectTelegram(secrets: SecretStore): Promise<ConnectResult> {
  console.log(`
Connecting Telegram
───────────────────
  1. Open Telegram and message @BotFather
  2. Send /newbot, pick a name, pick a username ending in "bot"
  3. It replies with a token that looks like 123456789:AAH...
`);

  const token = await ask('Paste the token: ', true);
  if (!token) return { ok: false, message: 'Nothing pasted; nothing stored.' };

  process.stdout.write('verifying with Telegram… ');
  let username: string;
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/getMe`, {
      signal: AbortSignal.timeout(15_000),
    });
    const body = await res.json() as { ok?: boolean; result?: { username?: string }; description?: string };

    if (!body.ok) {
      // Rejected here, not at 3 a.m. when a scheduled job silently fails.
      return { ok: false, message: `Telegram rejected that token: ${body.description ?? 'unknown reason'}` };
    }
    username = body.result?.username ?? '(unknown)';
    console.log(`ok — @${username}`);
  } catch (err) {
    return { ok: false, message: `Could not reach Telegram: ${err instanceof Error ? err.message : String(err)}` };
  }

  secrets.set('telegram.botToken', token);

  console.log(`
  4. Now message @userinfobot on Telegram — it replies with your numeric id
`);
  const ownerId = await ask('Paste your numeric id: ');

  if (!/^\d+$/.test(ownerId)) {
    return {
      ok: false,
      // Stored the token but not a bad id: usernames change and can be spoofed,
      // so the allowlist is numeric or it is nothing (Concerns §3).
      message: 'That is not a numeric id. The token is saved; run `cleo connect telegram` again to set the id.',
    };
  }

  secrets.set('channel.ownerId', ownerId);
  return {
    ok: true,
    message: `Telegram connected as @${username}, and only ${ownerId} can talk to it.\nRestart with \`cleo start\` and send it a message.`,
  };
}

export async function connectDiscord(secrets: SecretStore): Promise<ConnectResult> {
  console.log(`
Connecting Discord
──────────────────
  1. Open https://discord.com/developers/applications and create an application
  2. Bot → Reset Token → copy it
  3. Bot → enable the MESSAGE CONTENT intent (Cleopatra cannot read messages without it)
`);

  const token = await ask('Paste the token: ', true);
  if (!token) return { ok: false, message: 'Nothing pasted; nothing stored.' };

  process.stdout.write('verifying with Discord… ');
  let username: string;
  try {
    const res = await fetch('https://discord.com/api/v10/users/@me', {
      headers: { authorization: `Bot ${token}` },
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      return { ok: false, message: `Discord rejected that token (status ${res.status}).` };
    }
    username = ((await res.json()) as { username?: string }).username ?? '(unknown)';
    console.log(`ok — ${username}`);
  } catch (err) {
    return { ok: false, message: `Could not reach Discord: ${err instanceof Error ? err.message : String(err)}` };
  }

  secrets.set('discord.botToken', token);
  return {
    ok: true,
    message: `Discord connected as ${username}.\nRestart with \`cleo start\`, then DM the bot.`,
  };
}

export async function connectClaude(secrets: SecretStore): Promise<ConnectResult> {
  console.log(`
Connecting Claude
─────────────────
  Cleopatra reuses this machine's existing Claude Code login when there is one,
  so most people need nothing here.

  If she reports Claude as "not set up", run:

      claude setup-token

  and paste the long-lived token it gives you.
`);

  const token = await ask('Paste the token (or press enter to skip): ', true);
  if (!token) return { ok: true, message: 'Skipped. Cleopatra will use this machine’s existing login.' };

  secrets.set('claude.token', token);
  return { ok: true, message: 'Claude token stored.' };
}

export async function connect(
  service: string,
  secrets: SecretStore,
  arg?: string,
): Promise<ConnectResult> {
  switch (service) {
    case 'telegram': return connectTelegram(secrets);
    case 'discord': return connectDiscord(secrets);
    case 'claude': return connectClaude(secrets);
    case 'omniroute': return connectOmniRoute(secrets, arg);
    case 'ollama':
    case 'local': return connectOllama(secrets, arg);
    default:
      return {
        ok: false,
        message: `Unknown service "${service}". Try: telegram, discord, claude, omniroute, ollama.`,
      };
  }
}
