#!/usr/bin/env node
/**
 * `cleo` — the single entry point (D-38).
 *
 * Everything the UI can configure, this can configure, and vice versa (D-39).
 * Nothing here requires a credential to run; commands that need one say which one
 * and how to set it, rather than failing with a stack trace.
 */
import { join } from 'node:path';
import { homedir } from 'node:os';
import { writeFileSync } from 'node:fs';
import { Gateway } from '../gateway.js';
import { Store } from '../store/store.js';
import { resolveSync } from '../sync/storage-sync.js';
import { speak, voiceCapability } from '../channels/speak.js';
import { SecretStore, SECRET_NAMES, type SecretName } from '../secrets/secret-store.js';
import { defaultProtector } from '../secrets/protector.js';
import { runCommand, runUsage } from './run-command.js';
import { doctor, formatDoctorReport } from './doctor.js';
import { serviceInstall, serviceUninstall, serviceStatus } from './service.js';
import { connect } from './connect.js';
import { stopGateway, formatStopResult } from './stop.js';
import {
  restartGateway, formatRestartResult, launchDetached, detachedLogPath, shutdownWithin,
} from './restart.js';
import { verifyAll, formatVerifyReport } from './verify.js';
import { createInterface } from 'node:readline/promises';

export const STATE_DIR =
  process.env['CLEOPATRA_STATE'] ??
  join(process.env['LOCALAPPDATA'] ?? join(homedir(), '.local', 'share'), 'Cleopatra');

function usage(): never {
  console.error(`cleo — Cleopatra's control CLI

  cleo start [--port N]     start the gateway (UI at http://127.0.0.1:8787)
       --detach             start it in the background and return
  cleo stop [--force]       stop the running gateway
  cleo restart [--force]    stop it and start it again, detached
  cleo status               capability readiness, as the UI sees it
  cleo doctor               audit the deployment
  cleo secret list          which credentials are set (never their values)
  cleo secret set <name>    set a credential, read from stdin or prompted
  cleo secret rm <name>     remove a credential
  cleo run <prompt>         drive the runner directly (debugging)
  cleo connect <service>    guided setup: telegram | discord | claude | omniroute | ollama
  cleo engine [mode]        show or set which engine picks models (auto|subscription|local)
  cleo verify               prove each configured service against the real thing
  cleo backup               run a backup now and say what happened
  cleo say <text>           hear the offline voice (D-23)
  cleo service install      start automatically at logon
  cleo service uninstall    stop starting automatically
  cleo service status       is it registered?

State directory: ${STATE_DIR}
Nothing here needs a credential to run. Start it first, configure after.`);
  process.exit(2);
}

function openSecrets(): { store: Store; secrets: SecretStore } {
  const store = Store.open(join(STATE_DIR, 'cleopatra.sqlite'));
  return { store, secrets: new SecretStore(store, defaultProtector()) };
}

async function cmdStart(argv: string[]): Promise<void> {
  const portFlag = argv.indexOf('--port');
  const port = portFlag >= 0 ? Number(argv[portFlag + 1]) : undefined;

  /**
   * `--detach` — start her and give the terminal back.
   *
   * Kept opt-in rather than made the default: `cleo start` is the documented
   * install path and the shape people already have in their fingers, and a
   * command that used to hold the terminal and now returns is a change that
   * breaks scripts silently.
   */
  if (argv.includes('--detach')) {
    const pid = launchDetached({ stateDir: STATE_DIR, port });
    if (pid === null) {
      console.error('Could not start a background process.');
      process.exit(1);
    }
    console.log(`cleopatra starting in the background — pid ${pid}`);
    console.log(`output           ${detachedLogPath(STATE_DIR)}`);
    console.log(`UI               http://127.0.0.1:${port ?? 8787}`);
    return;
  }

  /**
   * `--wait-for-lock <seconds>` — how a successor tolerates its predecessor.
   *
   * Set by a restart, which spawns this process *before* the old one exits so
   * that a failed spawn still has something alive to report it. Nobody types
   * this by hand, which is why it is absent from the usage text.
   */
  const waitFlag = argv.indexOf('--wait-for-lock');
  const waitSeconds = waitFlag >= 0 ? Number(argv[waitFlag + 1]) : 0;

  const gateway = await Gateway.start({
    stateDir: STATE_DIR,
    ...(port !== undefined ? { port } : {}),
    ...(Number.isFinite(waitSeconds) && waitSeconds > 0
      ? { waitForLockMs: waitSeconds * 1000 }
      : {}),
  });

  const plan = gateway.bindPlan();
  console.log(`\ncleopatra is up  ${gateway.baseUrl()}`);
  console.log(`bound            ${gateway.boundAddresses().join(', ')}`);
  if (plan.health === 'amber') console.log(`\n  ⚠ ${plan.reason}`);

  const summary = gateway.capabilities.summary();
  console.log(
    `capabilities     ${summary.ready} ready · ${summary.unconfigured} unconfigured` +
      `${summary.failed ? ` · ${summary.failed} failed` : ''}`,
  );
  if (summary.ready === 0) {
    console.log(`\nNothing is configured yet — that is expected on a fresh install.`);
    console.log(`Open ${gateway.baseUrl()} to set things up.`);
  }

  const shutdown = async (): Promise<void> => {
    console.log('\nstopping…');
    // Bounded, for the same reason the UI's restart is: an open event stream
    // makes `app.close()` wait for a client that is not going to leave. On
    // Windows this path is mostly academic — a signal is a hard terminate — but
    // Ctrl-C in a terminal reaches it, and hanging there is no better.
    await shutdownWithin(() => gateway.stop());
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

/**
 * `cleo engine [mode]` — which engine chooses models.
 *
 * Default `subscription`, so a fresh install behaves exactly as it always has.
 * `auto` is opt-in because it changes where the owner's words are sent, and that
 * is not a decision to make on someone's behalf by defaulting it on.
 */
/**
 * `local` is deliberately absent.
 *
 * It was offered, accepted, stored — and then silently fell back to the
 * subscription, because ollama speaks OpenAI rather than Anthropic and `claude`
 * cannot be pointed at it the way it can at OmniRoute. A mode that is accepted
 * and ignored is worse than one that does not exist: it tells the owner their
 * choice took effect.
 *
 * The local model is used in `auto` (it does the judging) and is reachable with
 * tools by registering it as an OmniRoute provider node.
 */
const ENGINE_MODES = ['auto', 'subscription', 'omniroute'] as const;

/**
 * `cleo say` — hear the offline voice (roadmap 5.9, D-23).
 *
 * `cleopatra-decisions.md` carries "[open] Cloud TTS. Whether the quality is
 * good enough to live with, or worth adding a paid third party for, is a
 * judgement to make after hearing it." This is what makes hearing it possible.
 *
 * Delivered to Telegram when it is connected, so the judgement is made on the
 * surface it would actually be used on — a voice that is fine through desktop
 * speakers and unintelligible on a phone is a different answer.
 */
async function cmdSay(argv: string[]): Promise<void> {
  const text = argv.join(' ').trim();
  if (!text) {
    console.error('cleo say "something to read aloud"');
    process.exit(2);
  }

  const state = await voiceCapability();
  if (state.status !== 'ready') {
    console.log('cleo say');
    console.log(`  ✗ ${state.status === 'degraded' ? state.reason : 'No Windows speech voice is available.'}`);
    process.exitCode = 1;
    return;
  }

  console.log('cleo say');
  const spoken = await speak(text);
  if (!spoken) {
    console.log('  ✗ Nothing came back from the synthesiser.');
    process.exitCode = 1;
    return;
  }

  const out = join(STATE_DIR, 'last-spoken.wav');
  writeFileSync(out, spoken.wav);
  console.log(`  ✓ ${(spoken.wav.length / 1024).toFixed(0)} KB — ${out}`);

  const { store, secrets } = openSecrets();
  try {
    const token = secrets.get('telegram.botToken');
    const owner = secrets.get('channel.ownerId');
    if (!token || !owner) {
      console.log('');
      console.log('  Telegram is not connected, so it was only written to disk.');
      return;
    }

    const { Bot, InputFile } = await import('grammy');
    const bot = new Bot(token);
    await bot.init();
    // sendAudio rather than sendVoice: a voice-note bubble needs OGG/Opus, and
    // converting would mean ffmpeg. See channels/speak.ts.
    await bot.api.sendAudio(Number(owner), new InputFile(spoken.wav, 'cleopatra.wav'), {
      caption: spoken.said.slice(0, 200),
    });
    console.log('  ✓ Sent to Telegram. Listen on your phone — that is where it matters.');
  } finally {
    store.close();
  }
}

/**
 * `cleo backup` — run one now and say what happened (issue 1).
 *
 * The only trigger was a 3 a.m. cron, so configuring a repository produced no
 * observable effect at all until the next morning, which is exactly what
 * "github store is not working" looks like from the outside whether or not it
 * is true.
 *
 * Runs against the state directory directly rather than through the HTTP API,
 * so it works when the service is not running — which is when someone is most
 * likely to be trying to work out why a backup did not happen.
 */
async function cmdBackup(): Promise<void> {
  const { store, secrets } = openSecrets();
  try {
    const sync = resolveSync(secrets, STATE_DIR, store);

    if (sync.kind === 'local') {
      const state = sync.capability();
      console.log('cleo backup');
      console.log(`  · ${state.status === 'degraded' ? state.reason : 'Backups are off — everything is kept locally.'}`);
      console.log('');
      console.log('  Local-only is a supported mode (D-40). Set a repository in Settings to change that.');
      return;
    }

    console.log('cleo backup');
    console.log('  … staging documents and encrypting the snapshot');

    const result = await sync.push('Backup, from the command line');
    store.setSetting('backup.last', JSON.stringify({
      at: new Date().toISOString(), pushed: result.pushed, reason: result.reason,
    }));

    console.log(`  ${result.pushed ? '✓' : '·'} ${result.reason}`);
    if (!result.pushed && result.reason.startsWith('Backup did not go through')) {
      console.log('');
      console.log('  An https remote needs a token — set `storage.gitToken`, or use an ssh');
      console.log('  remote and let your existing key do the work.');
      process.exitCode = 1;
    }
  } finally {
    store.close();
  }
}

function cmdEngine(argv: string[]): void {
  const { store } = openSecrets();
  try {
    const mode = argv[0];
    if (mode === undefined) {
      console.log(`engine  ${store.getSetting('engine.mode') ?? 'subscription'}`);
      console.log(`\nmodes   ${ENGINE_MODES.join(' | ')}`);
      return;
    }
    if (!(ENGINE_MODES as readonly string[]).includes(mode)) {
      console.error(`Unknown mode "${mode}". Try: ${ENGINE_MODES.join(', ')}.`);
      process.exit(2);
    }
    store.setSetting('engine.mode', mode);
    console.log(
      mode === 'auto'
        ? 'Automatic model choice is on. A local model judges each request; anything substantial still goes to Claude.'
        : `Engine set to ${mode}.`,
    );
  } finally {
    store.close();
  }
}

function cmdStatus(): void {
  const { store, secrets } = openSecrets();
  const set = new Set(secrets.list().map((s) => s.name));
  console.log('credentials');
  for (const name of SECRET_NAMES) {
    console.log(`  ${set.has(name) ? '●' : '○'} ${name}`);
  }
  console.log(`\nstate  ${STATE_DIR}`);
  console.log('\nFull capability readiness needs a running gateway — `cleo start`.');
  store.close();
}

async function cmdSecret(argv: string[]): Promise<void> {
  const [action, name] = argv;
  const { store, secrets } = openSecrets();

  try {
    if (action === 'list') {
      const listed = secrets.list();
      if (listed.length === 0) {
        console.log('No credentials set. That is a valid state — Cleopatra runs without them.');
        return;
      }
      for (const s of listed) console.log(`● ${s.name}   set ${s.setAt}`);
      return;
    }

    if (!name || !(SECRET_NAMES as readonly string[]).includes(name)) {
      console.error(`Usage: cleo secret <list|set|rm> <name>\n\nKnown names:\n  ${SECRET_NAMES.join('\n  ')}`);
      process.exit(2);
    }

    if (action === 'rm') {
      secrets.delete(name as SecretName);
      console.log(`removed ${name}`);
      return;
    }

    if (action === 'set') {
      // stdin first, so it works in a pipe without ever hitting a shell history.
      let value = '';
      if (!process.stdin.isTTY) {
        value = (await new Promise<string>((resolve) => {
          let buf = '';
          process.stdin.setEncoding('utf8');
          process.stdin.on('data', (d) => { buf += d; });
          process.stdin.on('end', () => resolve(buf));
        })).trim();
      } else {
        const rl = createInterface({ input: process.stdin, output: process.stdout });
        value = (await rl.question(`value for ${name}: `)).trim();
        rl.close();
      }
      if (!value) { console.error('empty value; nothing set'); process.exit(1); }
      secrets.set(name as SecretName, value);
      console.log(`set ${name}`);
      return;
    }

    console.error('Usage: cleo secret <list|set|rm> <name>');
    process.exit(2);
  } finally {
    store.close();
  }
}

async function main(): Promise<void> {
  const [subcommand, ...argv] = process.argv.slice(2);

  switch (subcommand) {
    case 'start': return cmdStart(argv);
    case 'stop': {
      const result = await stopGateway({ stateDir: STATE_DIR, force: argv.includes('--force') });
      console.log(formatStopResult(result));
      // Stopping something already stopped is not an error — a script that stops
      // before starting must not fail on a clean machine. Only a refusal or a
      // genuine failure is worth a non-zero code.
      process.exit(result.kind === 'stopped' || result.kind === 'not-running' ? 0 : 1);
      break;
    }
    case 'restart': {
      const result = await restartGateway({
        stateDir: STATE_DIR,
        ...(argv.includes('--force') ? { force: true } : {}),
      });
      console.log(formatRestartResult(result));
      process.exit(result.kind === 'restarted' || result.kind === 'started' ? 0 : 1);
      break;
    }
    case 'status': return cmdStatus();
    case 'backup': return cmdBackup();
    case 'say': return cmdSay(argv);
    case 'engine': return cmdEngine(argv);
    case 'doctor': {
      const report = await doctor(STATE_DIR);
      console.log(formatDoctorReport(report));
      process.exit(report.some((c) => c.level === 'red') ? 1 : 0);
      break;
    }
    case 'connect': {
      const { store, secrets } = openSecrets();
      try {
        const result = await connect(argv[0] ?? '', secrets, argv[1]);
        console.log(`
${result.message}
`);
        process.exit(result.ok ? 0 : 1);
      } finally {
        store.close();
      }
      break;
    }
    case 'verify': {
      const { store, secrets } = openSecrets();
      try {
        const results = await verifyAll(secrets);
        console.log(formatVerifyReport(results));
        // Skipped is not a failure — it is an open gate, and the exit code says so
        // only when something configured is actually broken.
        process.exit(results.some((r) => r.state === 'failed') ? 1 : 0);
      } finally {
        store.close();
      }
      break;
    }
    case 'secret': return cmdSecret(argv);
    case 'service': {
      const action = argv[0];
      if (action === 'install') { console.log(serviceInstall(STATE_DIR)); return; }
      if (action === 'uninstall') { console.log(serviceUninstall()); return; }
      if (action === 'status') { console.log(serviceStatus()); return; }
      console.error('Usage: cleo service <install|uninstall|status>');
      process.exit(2);
      break;
    }
    case 'run': {
      if (argv.length === 0) runUsage();
      return runCommand(argv);
    }
    default: usage();
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
