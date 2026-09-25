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
