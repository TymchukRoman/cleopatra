import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { decryptSnapshot } from './storage-sync.js';

/**
 * The other half of a backup (D-68).
 *
 * `push()` was the only operation this product had. Memory and skills went up
 * as plaintext, the database as `snapshot.enc`, and nothing anywhere could
 * bring any of it back — no route, no command, no caller. The README the
 * backup writes for itself says *"Cleopatra restores it"*, and D-06 says
 * restore-from-clone is a `cleo doctor` check. Neither sentence was true.
 *
 * ## Verify and restore are different questions
 *
 * `verifySnapshot` answers "could this be brought back?" and touches nothing.
 * That is what belongs in `doctor`: a backup you have never proved you can
 * read is a hope, and the moment you find out is the moment you need it.
 *
 * `restoreSnapshot` writes, and **refuses to overwrite**. The one thing a
 * restore must never do is destroy the state it was called to rescue, so the
 * owner names a target that does not exist yet and moves it into place
 * themselves. That last step is deliberately manual: swapping a live database
 * under a running gateway is not something to do behind one button.
 */

const SNAPSHOT = 'snapshot.enc';

/** Every SQLite file starts with this. */
const SQLITE_MAGIC = 'SQLite format 3';

export interface RestoreCheck {
  ok: boolean;
  /** In the owner's words, whether it worked or not. */
  detail: string;
  /** Plaintext size, when there was one to measure. */
  bytes?: number;
}

/**
 * Could the backup in `workDir` be restored?
 *
 * Decrypts in memory and writes nothing. A wrong passphrase or a tampered file
 * throws inside `decryptSnapshot` — GCM authenticates, so it cannot quietly
 * return plausible rubbish — and that throw is the answer rather than an error
 * to propagate.
 */
export function verifySnapshot(workDir: string, passphrase: string): RestoreCheck {
  const path = join(workDir, SNAPSHOT);
  if (!existsSync(path)) {
    return { ok: false, detail: `No snapshot at ${path} — nothing has been backed up yet.` };
  }

  let plaintext: Buffer;
  try {
    plaintext = decryptSnapshot(readFileSync(path), passphrase);
  } catch (err) {
    return {
      ok: false,
      detail: 'The snapshot did not decrypt. Either the passphrase is not the one it was '
        + `written with, or the file has been altered (${err instanceof Error ? err.message : err}).`,
    };
  }

  /**
   * Decrypting is not the same as being a database.
   *
   * A snapshot that unlocks and holds something else is a restore that fails
   * later, on the day it is needed — which is the failure this whole check
   * exists to move forward in time.
   */
  if (!plaintext.subarray(0, SQLITE_MAGIC.length).toString('utf8').startsWith(SQLITE_MAGIC)) {
    return { ok: false, detail: 'The snapshot decrypted but is not a database.' };
  }

  return {
    ok: true,
    detail: `Readable — ${(plaintext.length / 1_048_576).toFixed(1)} MB of database.`,
    bytes: plaintext.length,
  };
}

/**
 * Writes the backed-up database to `target`.
 *
 * Refuses an existing file. The owner puts it into place themselves, which is
 * the step where they get to stop the gateway first — a live database swapped
 * underneath a running process is not something to do behind one button.
 */
export function restoreSnapshot(
  workDir: string,
  passphrase: string,
  target: string,
): RestoreCheck {
  if (existsSync(target)) {
    return {
      ok: false,
      detail: `${target} already exists. Restore to a new path and move it into place yourself — `
        + 'a restore must never be the thing that destroys what it was called to rescue.',
    };
  }

  const checked = verifySnapshot(workDir, passphrase);
  if (!checked.ok) return checked;

  // Verified above, so this cannot throw for a reason the caller has not
  // already been told about.
  writeFileSync(target, decryptSnapshot(readFileSync(join(workDir, SNAPSHOT)), passphrase));
  return { ok: true, detail: `Restored to ${target}.`, ...(checked.bytes ? { bytes: checked.bytes } : {}) };
}
