import { Bot } from 'grammy';
import { Client, GatewayIntentBits } from 'discord.js';
import type { SecretStore } from '../secrets/secret-store.js';
import { GoogleCalendar } from '../mcp/google-calendar.js';
import { Transcriber } from '../channels/transcribe.js';
import { SandboxRuntime } from '../sandbox/runtime.js';

/**
 * `cleo verify` — live end-to-end checks against whatever is configured.
 *
 * Three of the roadmap's gates cannot be closed by code, because they need a
 * Telegram account, a Google account, and elapsed time. What code *can* do is make
 * closing them a single command: the moment a credential exists, this proves the
 * whole path against the real service and says so, rather than leaving "probably
 * works" sitting in a document.
 *
 * It deliberately reports **skipped** rather than **passed** for anything
 * unconfigured. A verifier that returns green because it had nothing to check is
 * worse than no verifier — it converts an open question into a false answer, which
 * is the specific failure this project keeps guarding against.
 */

export type CheckState = 'passed' | 'failed' | 'skipped';

export interface VerifyResult {
  gate: string;
  state: CheckState;
  detail: string;
}

async function verifyTelegram(secrets: SecretStore): Promise<VerifyResult> {
  const token = secrets.get('telegram.botToken');
  const ownerId = secrets.get('channel.ownerId');

  if (!token) {
    return { gate: 'Telegram', state: 'skipped', detail: 'No token. Run `cleo connect telegram`.' };
  }

  try {
    const bot = new Bot(token);
    await bot.init();
    const me = bot.botInfo;

    if (!ownerId) {
      return {
        gate: 'Telegram',
        state: 'failed',
        detail: `Token is valid (@${me.username}) but no owner id is set — anyone could talk to it.`,
      };
    }

    // A live send proves the whole path, not just that the token parses.
    await bot.api.sendMessage(Number(ownerId), 'Cleopatra here — this is `cleo verify` confirming the connection works.');
    return {
      gate: 'Telegram',
      state: 'passed',
      detail: `@${me.username} reachable, and a message was delivered to ${ownerId}. Check your phone.`,
    };
  } catch (err) {
    return { gate: 'Telegram', state: 'failed', detail: err instanceof Error ? err.message : String(err) };
  }
}

async function verifyDiscord(secrets: SecretStore): Promise<VerifyResult> {
  const token = secrets.get('discord.botToken');
  if (!token) {
    return { gate: 'Discord', state: 'skipped', detail: 'No token. Run `cleo connect discord`.' };
  }

  const client = new Client({ intents: [GatewayIntentBits.Guilds] });
  try {
    // Logging in exercises the gateway websocket, which is the part that actually
    // matters — a token can be syntactically fine and still fail to connect.
    await client.login(token);
    const tag = client.user?.tag ?? '(unknown)';
    return { gate: 'Discord', state: 'passed', detail: `Connected to the Discord gateway as ${tag}.` };
  } catch (err) {
    return { gate: 'Discord', state: 'failed', detail: err instanceof Error ? err.message : String(err) };
  } finally {
    await client.destroy().catch(() => { /* already gone */ });
  }
}

async function verifyCalendar(secrets: SecretStore): Promise<VerifyResult> {
  if (!secrets.has('calendar.oauth')) {
    return { gate: 'Calendar', state: 'skipped', detail: 'Not connected. Needs a Google OAuth project.' };
  }
  try {
    const cal = new GoogleCalendar(secrets);
    const from = new Date();
    const to = new Date(from.getTime() + 7 * 86_400_000);
    const events = await cal.list(from, to);
    return {
      gate: 'Calendar',
      state: 'passed',
      detail: `Read ${events.length} event${events.length === 1 ? '' : 's'} from the next seven days.`,
    };
  } catch (err) {
    return { gate: 'Calendar', state: 'failed', detail: err instanceof Error ? err.message : String(err) };
  }
}

async function verifySandbox(): Promise<VerifyResult> {
  const runtime = new SandboxRuntime();
  if (!(await runtime.available())) {
    return { gate: 'Sandbox', state: 'skipped', detail: 'Docker is not reachable. Start Docker Desktop.' };
  }
  try {
    const result = await runtime.run({
      image: 'cleo-exec', taskId: 'verify',
      cmd: ['id -u && (touch /etc/x 2>/dev/null && echo WRITABLE || echo readonly-ok)'],
      timeoutMs: 60_000,
    });
    const ok = result.stdout.includes('10001') && result.stdout.includes('readonly-ok');
    return {
      gate: 'Sandbox',
      state: ok ? 'passed' : 'failed',
      detail: ok
        ? 'Container runs as uid 10001 with a read-only root filesystem.'
        : `Unexpected container behaviour: ${result.stdout.trim().slice(0, 120)}`,
    };
  } catch (err) {
    return { gate: 'Sandbox', state: 'failed', detail: err instanceof Error ? err.message : String(err) };
  }
}

function verifyTranscription(): VerifyResult {
  const t = new Transcriber();
  return t.available()
    ? { gate: 'Transcription', state: 'passed', detail: 'A local whisper model is configured.' }
    : { gate: 'Transcription', state: 'skipped', detail: 'No local model. Set CLEO_WHISPER_MODEL.' };
}

export async function verifyAll(secrets: SecretStore): Promise<VerifyResult[]> {
  return [
    await verifyTelegram(secrets),
    await verifyDiscord(secrets),
    await verifyCalendar(secrets),
    await verifySandbox(),
    verifyTranscription(),
  ];
}

const GLYPH: Record<CheckState, string> = { passed: '✓', failed: '✗', skipped: '·' };

export function formatVerifyReport(results: VerifyResult[]): string {
  const lines = results.map((r) => `  ${GLYPH[r.state]} ${r.gate.padEnd(15)} ${r.detail}`);
  const passed = results.filter((r) => r.state === 'passed').length;
  const failed = results.filter((r) => r.state === 'failed').length;
  const skipped = results.filter((r) => r.state === 'skipped').length;

  const verdict = failed > 0
    ? `\n${failed} gate${failed === 1 ? '' : 's'} failing. Fix those first.`
    : skipped > 0
      ? `\n${passed} verified, ${skipped} not set up yet. Skipped is not passed — ` +
        `these stay open until the credential exists.`
      : `\nEvery gate verified against the real service.`;

  return ['cleo verify', ...lines, verdict].join('\n');
}
