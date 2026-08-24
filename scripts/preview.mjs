/**
 * A throwaway gateway for looking at the UI.
 *
 * Its own state directory and its own password, so a visual pass never touches
 * the owner's live database or mints a session against their real one.
 *
 * Not part of the product: `scripts/` is developer tooling, and this is the
 * "actually look at it" half of the run skill that keeps finding bugs no test
 * does — the misaligned stat cards, the badge with no chip, the sign-in screen
 * that had been throwing a ReferenceError since the design-system commit.
 */
import { Gateway } from '../packages/gateway/dist/gateway.js';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const port = Number(process.argv[2] ?? 8791);
const stateDir = mkdtempSync(join(tmpdir(), 'cleo-preview-'));
await Gateway.start({ stateDir, port });

const res = await fetch(`http://127.0.0.1:${port}/api/setup/password`, {
  method: 'POST',
  headers: {
    'content-type': 'application/json',
    // The origin check requires the header on state-changing methods, and
    // requires it rather than merely validating it when present.
    origin: `http://127.0.0.1:${port}`,
  },
  body: JSON.stringify({ password: 'preview-password' }),
});

console.log(`preview on http://127.0.0.1:${port}  password: preview-password  (${res.status})`);
console.log(`state: ${stateDir}`);
