import { execFileSync } from 'node:child_process';

/**
 * Wraps and unwraps secret material.
 *
 * On Windows this is DPAPI at user scope (Concerns §4): the ciphertext cannot be
 * decrypted by any other account on the machine, which is strictly better than a
 * mode-600 file and needs no native dependency — PowerShell exposes
 * `System.Security.Cryptography.ProtectedData` directly.
 */
export interface Protector {
  protect(plaintext: string): string;
  unprotect(ciphertext: string): string;
  /** Several at once, in order; null for one that cannot be decrypted (ledger 355). */
  unprotectMany?(ciphertexts: string[]): (string | null)[];
}

/** DPAPI, current user scope, via PowerShell. No native module required. */
export class DpapiProtector implements Protector {
  private static ps(script: string, input: string): string {
    // Input goes on stdin, never argv — a command line is visible to any process
    // listing on the machine, which would defeat the point.
    return execFileSync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', script],
      // Bounded: a PowerShell that hangs would otherwise hold the gateway forever (audit A6).
      { input, encoding: 'utf8', windowsHide: true, timeout: 15_000 },
    ).trim();
  }

  protect(plaintext: string): string {
    return DpapiProtector.ps(
      `$i=[Console]::In.ReadToEnd();` +
        `$b=[Text.Encoding]::UTF8.GetBytes($i);` +
        `Add-Type -AssemblyName System.Security;` +
        `$p=[Security.Cryptography.ProtectedData]::Protect($b,$null,'CurrentUser');` +
        `[Convert]::ToBase64String($p)`,
      plaintext,
    );
  }

  unprotect(ciphertext: string): string {
    return DpapiProtector.ps(
      `$i=[Console]::In.ReadToEnd();` +
        `$b=[Convert]::FromBase64String($i.Trim());` +
        `Add-Type -AssemblyName System.Security;` +
        `$p=[Security.Cryptography.ProtectedData]::Unprotect($b,$null,'CurrentUser');` +
        `[Text.Encoding]::UTF8.GetString($p)`,
      ciphertext,
    );
  }

  /**
   * Every value in one PowerShell child rather than one each (ledger 355): a
   * child is about 0.2 s here, and start-up read six secrets one after
   * another. One ciphertext a line in; one line out for each, the plaintext as
   * base64 so a value with a newline in it stays one line, or "-" for one that
   * is not ours to decrypt. The bytes are the ones `unprotect` would print: a
   * value went in through the console's code page, not UTF-8, and comes back
   * right only through the same one, so both paths give the same answer.
   */
  unprotectMany(ciphertexts: string[]): (string | null)[] {
    if (ciphertexts.length === 0) return [];
    const out = DpapiProtector.ps(
      `$ls=[Console]::In.ReadToEnd().Split([char]10);` +
        `Add-Type -AssemblyName System.Security;` +
        `foreach($l in $ls){ try {` +
        `$p=[Security.Cryptography.ProtectedData]::Unprotect([Convert]::FromBase64String($l.Trim()),$null,'CurrentUser');` +
        `[Convert]::ToBase64String([Console]::OutputEncoding.GetBytes([Text.Encoding]::UTF8.GetString($p))) } catch { '-' } }`,
      ciphertexts.map((c) => c.trim()).join('\n'),
    ).split(/\r?\n/);
    if (out.length !== ciphertexts.length) throw new Error(`DPAPI answered ${out.length} of ${ciphertexts.length}.`);
    return out.map((line) => (line.trim() === '-' ? null : Buffer.from(line.trim(), 'base64').toString('utf8')));
  }
}

/**
 * Test double. Obfuscates rather than encrypts — enough to prove no plaintext
 * reaches the database, and deliberately not enough to be mistaken for security.
 */
export class InMemoryProtector implements Protector {
  protect(plaintext: string): string {
    return `mem:${Buffer.from(plaintext, 'utf8').toString('base64')}`;
  }

  unprotect(ciphertext: string): string {
    return Buffer.from(ciphertext.replace(/^mem:/, ''), 'base64').toString('utf8');
  }
}

export function defaultProtector(): Protector {
  if (process.platform === 'win32') return new DpapiProtector();
  // Cleopatra targets Windows (D-01). Elsewhere is development only, and must not
  // silently look like it is protecting anything.
  return new InMemoryProtector();
}
