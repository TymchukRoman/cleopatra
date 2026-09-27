import type { SecretStore } from '../secrets/secret-store.js';
import { LocalModel, DEFAULT_LOCAL_MODEL } from '../engines/local.js';
import type { ConnectResult } from './connect.js';

/**
 * `cleo connect ollama` (D-39, D-42).
 *
 * Same rule as every other connector: **verify live before storing.** An endpoint
 * saved and only found to be wrong at 3 a.m., when a scheduled job silently falls
 * back, is worse than one rejected at the prompt.
 */

const DEFAULT_OLLAMA_URL = 'http://127.0.0.1:11434';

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
