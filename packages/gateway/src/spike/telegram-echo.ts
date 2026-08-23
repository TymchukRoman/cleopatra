/**
 * Phase S spike: one message, end to end.
 *
 * THROWAWAY (D-28). Phase 0 rebuilds this properly with the channel interface, the
 * durable queue, rate limiting, and the state machine. Nothing here should be
 * imported by anything else.
 *
 * The one rule this respects, because it is not negotiable even in a spike: the run
 * gets no tools. Isolation config is passed on every invocation, and the effective
 * toolset is verified before the reply is sent.
 *
 * Run:  node --experimental-strip-types packages/gateway/src/spike/telegram-echo.ts
 */
import { Bot } from 'grammy';
import { runClaude } from '../runner/run.js';
import { assertToolsetSafe, ToolsetViolation } from '../runner/toolset.js';

const token = process.env['TELEGRAM_BOT_TOKEN'];
const ownerId = Number(process.env['TELEGRAM_OWNER_ID']);

// Fail loudly. This is the only task in Phase S that needs a secret, and a spike
// that silently does nothing teaches nothing.
if (!token) {
  console.error('TELEGRAM_BOT_TOKEN is not set.');
  console.error('Create a bot with @BotFather; get your numeric id from @userinfobot.');
  console.error('Then set it inline for this spike only:');
  console.error('  TELEGRAM_BOT_TOKEN=... TELEGRAM_OWNER_ID=... npm run spike:telegram');
  console.error('');
  console.error('NOTE: env vars are a spike affordance. From Phase 0 onward the only');
  console.error('paths are the UI Connections page and `cleo secret set` (D-39) —');
  console.error('there is deliberately no .env file to fill in or accidentally commit.');
  process.exit(1);
}
if (!Number.isInteger(ownerId) || ownerId <= 0) {
  console.error('TELEGRAM_OWNER_ID must be your numeric Telegram user id, not a @username.');
  console.error('Usernames change and can be spoofed — Concerns §3 requires the numeric id.');
  process.exit(1);
}

const SETTINGS = 'packages/gateway/runner-settings.json';
const MCP_CONFIG = 'packages/gateway/runner-mcp.json';

const bot = new Bot(token);

bot.on('message:text', async (ctx) => {
  const from = ctx.from?.id;

  // Allowlist by numeric id, drop everything else silently, log the attempt.
  if (from !== ownerId) {
    console.warn(JSON.stringify({
      event: 'rejected_sender',
      channel: 'telegram',
      fromId: from ?? null,
      at: new Date().toISOString(),
    }));
    return;
  }

  await ctx.replyWithChatAction('typing');
  const startedAt = Date.now();

  try {
    const result = await runClaude({
      prompt: ctx.message.text,
      settingsPath: SETTINGS,
      mcpConfigPath: MCP_CONFIG,
      allowedTools: [],
    });

    // The spike declares zero tools, so anything present is a violation.
    assertToolsetSafe(result.effectiveTools, []);

    const footer = [
      `${((Date.now() - startedAt) / 1000).toFixed(1)}s`,
      `${result.numTurns} turn${result.numTurns === 1 ? '' : 's'}`,
      `${result.totalTokens.toLocaleString()} tokens`,
      result.stoppedBy === 'end' ? null : `stopped: ${result.stoppedBy}`,
    ].filter(Boolean).join(' · ');

    await ctx.reply(`${result.text || '(no output)'}\n\n— ${footer}`);

    console.log(JSON.stringify({
      event: 'run_complete',
      sessionId: result.sessionId,
      stoppedBy: result.stoppedBy,
      numTurns: result.numTurns,
      totalTokens: result.totalTokens,
      costUsdEstimate: result.costUsdEstimate,
      rateLimit: result.rateLimit,
    }));
  } catch (err) {
    if (err instanceof ToolsetViolation) {
      // Fail closed and say so. This is the check that the deny list engaged.
      console.error(JSON.stringify({ event: 'toolset_violation', unexpected: err.unexpected }));
      await ctx.reply('Aborted: the run had tools available that it should not have. Not replying.');
      return;
    }
    console.error(JSON.stringify({ event: 'run_failed', error: String(err) }));
    await ctx.reply('That run failed. Check the gateway log.');
  }
});

bot.catch((err) => console.error(JSON.stringify({ event: 'bot_error', error: String(err) })));

console.log(`spike listening; owner=${ownerId}; tools=none`);
// Long-polling, never webhook mode — a webhook needs a public endpoint (D-13).
await bot.start();
