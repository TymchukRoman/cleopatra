import type { Store } from '../store/store.js';
import type { Protector } from './protector.js';

/**
 * Every credential Cleopatra can hold (D-39).
 *
 * A closed set on purpose: a typo in a secret name should fail loudly rather than
 * quietly create a ghost entry that nothing ever reads.
 */
export const SECRET_NAMES = [
  'ui.password',          // argon2id hash, not a reversible secret (D-34)
  'claude.token',
  'telegram.botToken',
  'channel.ownerId',        // numeric id, never a username (Concerns §3)
  'discord.botToken',
  'storage.gitRemote',
  'storage.gitToken',
  'storage.backupKey',
  'calendar.oauth',
  // Engines (D-42). A base url is not really a secret, but it lives here so
  // there is exactly one place credentials and endpoints are configured (D-39).
  'omniroute.baseUrl',
  'omniroute.token',
  'ollama.baseUrl',
] as const;

export type SecretName = (typeof SECRET_NAMES)[number];

export interface SecretInfo {
  name: SecretName;
  setAt: string;
}

/**
 * Credentials live here and nowhere else. There is no `.env` — a template that gets
 * filled in is a template that gets committed (D-39).
 *
 * `get` returns null for anything unset. That is the whole of D-36: nothing may
 * throw because a credential is missing, because a fresh clone has none of them and
 * still has to start.
 */
export class SecretStore {
  constructor(
    private readonly store: Store,
    private readonly protector: Protector,
  ) {}

  private assertKnown(name: string): asserts name is SecretName {
    if (!(SECRET_NAMES as readonly string[]).includes(name)) {
      throw new Error(`Unknown secret name: ${name}`);
    }
  }

  has(name: SecretName): boolean {
    return this.store.getSecretRow(name) !== null;
  }

  /**
   * Decrypted once per value (gateway audit A6). DPAPI runs in a PowerShell
   * child, synchronously, and this is read on every notification, button press
   * and login: each one held the whole gateway for up to a second. The row is
   * still read every time (a SQLite read), and the cache is keyed to its
   * ciphertext, so a value `cleo secret set` changed from another process is
   * decrypted afresh at once and a deleted one is gone.
   */
  private readonly plain = new Map<SecretName, { ciphertext: string; value: string }>();

  get(name: SecretName): string | null {
    const row = this.store.getSecretRow(name);
    if (!row) { this.plain.delete(name); return null; }
    const cached = this.plain.get(name);
    if (cached && cached.ciphertext === row.ciphertext) return cached.value;
    const value = this.protector.unprotect(row.ciphertext);
    this.plain.set(name, { ciphertext: row.ciphertext, value });
    return value;
  }

  /**
   * Every stored secret decrypted in one go, at start (ledger 355), so the
   * reads that follow come from the cache. A protector that cannot batch, a
   * batch that fails, or a value it could not decrypt leaves that value to
   * `get`, which decrypts it alone and fails as it always did.
   */
  warm(): void {
    if (!this.protector.unprotectMany) return;
    const rows = this.store.listSecretRows();
    let values: (string | null)[];
    try { values = this.protector.unprotectMany(rows.map((r) => r.ciphertext)); } catch { return; }
    rows.forEach((r, i) => {
      const value = values[i];
      if (typeof value === 'string') this.plain.set(r.name as SecretName, { ciphertext: r.ciphertext, value });
    });
  }

  set(name: SecretName, value: string): void {
    this.assertKnown(name);
    this.store.putSecretRow(name, this.protector.protect(value));
    // The action is auditable; the value is not in the audit entry.
    this.store.appendAudit({ taskId: null, action: 'secret.set', detail: { name } });
  }

  delete(name: SecretName): void {
    this.assertKnown(name);
    this.store.deleteSecretRow(name);
    this.store.appendAudit({ taskId: null, action: 'secret.delete', detail: { name } });
  }

  /** Names and timestamps only — values are never listed, not even masked. */
  list(): SecretInfo[] {
    return this.store.listSecretRows().map((r) => ({ name: r.name as SecretName, setAt: r.setAt }));
  }
}
