import type { SecretStore } from '../secrets/secret-store.js';
import { OmniRoute } from '../engines/omniroute.js';
import { LocalModel, DEFAULT_LOCAL_MODEL } from '../engines/local.js';
import type { ConnectResult } from './connect.js';

/**
 * `cleo connect omniroute` and `cleo connect ollama` (D-39, D-42).
 *
 * Same rule as every other connector: **verify live before storing.** An endpoint
 * saved and only found to be wrong at 3 a.m., when a scheduled job silently falls
 * back, is worse than one rejected at the prompt.
 *
 * For OmniRoute that means more than "the URL parsed". It means asking how many
 * models actually answer, and saying so — because the state this install is
 * genuinely in is "a hundred models listed, none reachable", and a connector that
 * called that success would be lying on its first run.
 */

const DEFAULT_OMNIROUTE_URL = 'http://127.0.0.1:20128';
const DEFAULT_OLLAMA_URL = 'http://127.0.0.1:11434';

export async function connectOmniRoute(secrets: SecretStore, urlArg?: string): Promise<ConnectResult> {
  const baseUrl = urlArg ?? DEFAULT_OMNIROUTE_URL;

  console.log(`
Connecting OmniRoute
────────────────────
  Cleopatra talks to OmniRoute's Anthropic-compatible endpoint, so a run that
  should use another model is the same claude process pointed somewhere else.

  Start it first if it is not already up:

      omniroute serve

  It takes about a minute to warm its model catalog.
`);

  process.stdout.write(`probing ${baseUrl}… `);
  const probe = new OmniRoute({ baseUrl, token: secrets.get('omniroute.token') });
  const models = await probe.models();

  if (models.length === 0) {
    console.log('no answer');
    return {
      ok: false,
      message: `Nothing answered at ${baseUrl}. Start it with \`omniroute serve\` and try again.`,
    };
  }

  const concrete = models.filter((m) => m.concrete);
  console.log(`ok — ${models.length} listed, ${concrete.length} concrete`);
  secrets.set('omniroute.baseUrl', baseUrl);

  /**
   * The security note is not optional decoration.
   *
   * Measured on this machine: OmniRoute binds 0.0.0.0 and the default context has
   * no auth, which puts an unauthenticated AI proxy on the owner's LAN whenever
   * it runs. D-27 holds Cleopatra to loopback plus Tailscale; she should at least
   * say when something she depends on is looser than that.
   */
  const warning = [
    '',
    '  ⚠ OmniRoute binds 0.0.0.0 by default, and its default context has no auth.',
    '    That is an unauthenticated AI proxy on your local network while it runs.',
    '    Bind it to 127.0.0.1 and set an access token before relying on it.',
  ].join('\n');

  if (concrete.length === 0) {
    return {
      ok: true,
      message:
        `Stored ${baseUrl}, but only routing pools are listed — no provider is connected, ` +
        `so every run through it would fail.\nConnect one with \`omniroute oauth\` or a ` +
        `provider API key; Cleopatra will report OmniRoute as degraded until you do.${warning}`,
    };
  }

  return {
    ok: true,
    message: `OmniRoute connected at ${baseUrl} with ${concrete.length} usable model(s).${warning}`,
  };
}

export async function connectOllama(secrets: SecretStore, urlArg?: string): Promise<ConnectResult> {
  const baseUrl = urlArg ?? DEFAULT_OLLAMA_URL;

  console.log(`
Connecting a local model
────────────────────────
  Used for the small, frequent decisions — how complex a request is, what kind
  of link you pasted — so they cost nothing and never leave this machine.
`);

  process.stdout.write(`probing ${baseUrl}… `);
  const model = new LocalModel({ baseUrl });

  if (!(await model.available())) {
    console.log('no answer');
    return { ok: false, message: `Nothing answered at ${baseUrl}. Is ollama running?` };
  }

  console.log('ok');
  secrets.set('ollama.baseUrl', baseUrl);
  return {
    ok: true,
    message:
      `Local model connected at ${baseUrl}, using ${DEFAULT_LOCAL_MODEL}.\n` +
      `Turn automatic model choice on with \`cleo engine auto\`.`,
  };
}
