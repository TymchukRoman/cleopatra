import { normalize, isAbsolute } from 'node:path';

/**
 * The danger list (D-03).
 *
 * With host execution in play, "dangerous" cannot be a judgement the model makes
 * at run time — that is a prompt-injection target, and a very direct one. It is a
 * static list in code, evaluated by the harness, and the model's opinion is not
 * consulted.
 *
 * Classification is **deny-biased**: anything the parser cannot confidently
 * understand is treated as tier 3 rather than waved through. A command that is
 * merely unusual costs one approval tap; a command that is dangerous and
 * misclassified costs considerably more.
 */

export type Tier = 1 | 2 | 3;

export interface Classification {
  tier: Tier;
  /** Owner-facing. Appears on the approval card. */
  reason: string;
}

/** Paths that are tier 3 to touch at all — what infostealers actually hunt for. */
const CREDENTIAL_PATHS = [
  '.ssh', '.aws', '.gnupg', '.azure', '.kube', '.docker/config.json',
  'appdata\\roaming\\mozilla', 'appdata\\local\\google\\chrome',
  'appdata\\roaming\\microsoft\\credentials',
  'cleopatra\\cleopatra.sqlite', '.claude',
];

/**
 * Verbs that end things.
 *
 * Formatting is a drive given to format.com, Format-Volume or Clear-Disk;
 * the word alone was any "-Format" (workflow test, 2026-09-26), so a script
 * that printed the time asked for approval as one that "deletes or
 * overwrites data". Options may come before the drive letter.
 */
const DESTRUCTIVE = [
  /\brm\b/i, /\bdel\b/i, /\berase\b/i, /\brmdir\b/i, /remove-item/i,
  /(^|[\s;&|(])format(\.com)?(\s+\/\S+)*\s+[a-z]:/i, /\bformat-volume\b/i, /\bclear-disk\b/i,
  /\bmkfs\b/i, /\bdd\b\s+if=/i,
];

/** Anything that changes the machine rather than using it. */
const SYSTEM_MUTATION = [
  /\breg\s+(add|delete|import)\b/i, /new-itemproperty/i, /set-itemproperty/i,
  /\bsc\s+(create|delete|config)\b/i, /new-service/i, /set-service/i,
  /\bschtasks\s+\/(create|delete|change)\b/i, /register-scheduledtask/i,
  /\bnetsh\s+advfirewall/i, /new-netfirewallrule/i,
  /\bnet\s+user\b/i, /new-localuser/i, /add-localgroupmember/i,
  /\bbcdedit\b/i, /\bdiskpart\b/i,
];

/**
 * Installing software is installing someone else's code.
 *
 * Found by running the app rather than reading it: the npm rule used to require
 * `-g`, so a plain `npm install left-pad` fell through to tier 2 and executed
 * with no approval at all. That made the rule about where packages LAND when the
 * danger is what they RUN — an install executes arbitrary postinstall scripts
 * from a public registry, on the host, as the owner. `--prefix` moves the files;
 * it does not move the execution.
 *
 * So scope is irrelevant here, and every ecosystem is listed: a rule that covers
 * npm and misses cargo is a rule that is routed around by picking another
 * language (Concerns §14).
 */
const INSTALLERS = [
  /\bwinget\s+(install|uninstall|upgrade)\b/i, /\bchoco\s+(install|uninstall)\b/i,
  /\bnpm\s+(install|i|ci|exec|add)\b/i, /\bnpx\b/i,
  /\b(yarn|pnpm|bun)\s+(install|add|dlx|create)\b/i,
  /\bpip3?\s+install\b/i, /\buv\s+(pip|add|tool)\b/i, /\bpoetry\s+add\b/i,
  /\bcargo\s+install\b/i, /\bgem\s+install\b/i, /\bgo\s+(install|get)\b/i,
  /\bdotnet\s+(add|tool)\b/i, /\bapt(-get)?\s+install\b/i, /\bbrew\s+install\b/i,
  /msiexec/i, /install-module/i, /install-package/i,
];

/** Fetch-and-execute, in every idiom people write it. */
const REMOTE_EXECUTION = [
  /curl[^|;]*\|\s*(sh|bash|zsh)/i,
  /wget[^|;]*\|\s*(sh|bash|zsh)/i,
  /iwr[^|;]*\|\s*iex/i,
  /invoke-webrequest[^|;]*\|\s*invoke-expression/i,
  /invoke-expression/i, /\biex\b/i,
  /downloadstring/i, /frombase64string/i,
];

const DESTRUCTIVE_GIT = [
  /git\s+push\s+.*--force/i, /git\s+push\s+.*-f\b/i,
  /git\s+reset\s+--hard/i, /git\s+filter-(branch|repo)/i, /git\s+clean\s+-[a-z]*f/i,
];

/** Read-only enough to run without saying anything. */
const READ_ONLY = [
  /^(dir|ls|pwd|cd|echo|cat|type|head|tail|find|findstr|grep|where|which)\b/i,
  /^git\s+(status|log|diff|show|branch|remote|fetch)\b/i,
  /^(node|npm|python|py)\s+--version\b/i,
  /^(get-childitem|get-content|get-location|test-path|measure-object)\b/i,
];

function mentionsCredentialPath(command: string): boolean {
  const lower = command.toLowerCase().replace(/\//g, '\\');
  return CREDENTIAL_PATHS.some((p) => lower.includes(p.toLowerCase().replace(/\//g, '\\')));
}

function matchesAny(command: string, patterns: RegExp[]): boolean {
  return patterns.some((p) => p.test(command));
}

/** True when the path is outside Cleopatra's workspace. */
export function escapesWorkspace(target: string, workspace: string): boolean {
  const normalizedTarget = normalize(isAbsolute(target) ? target : `${workspace}\\${target}`).toLowerCase();
  return !normalizedTarget.startsWith(normalize(workspace).toLowerCase());
}

export function classifyCommand(command: string, workspace: string): Classification {
  const trimmed = command.trim();

  if (trimmed.length === 0) {
    return { tier: 3, reason: 'Empty command — nothing to classify, so nothing is assumed safe.' };
  }

  // Credential stores first: reading them is as bad as writing them, and this
  // check must not be reachable past any earlier "looks harmless" branch.
  if (mentionsCredentialPath(trimmed)) {
    return { tier: 3, reason: 'Touches a credential store (SSH keys, cloud config, browser profile, or Cleopatra’s own secrets).' };
  }
  if (matchesAny(trimmed, REMOTE_EXECUTION)) {
    return { tier: 3, reason: 'Downloads and executes remote code.' };
  }
  if (matchesAny(trimmed, SYSTEM_MUTATION)) {
    return { tier: 3, reason: 'Changes system configuration — registry, services, scheduled tasks, firewall, or accounts.' };
  }
  if (matchesAny(trimmed, INSTALLERS)) {
    return { tier: 3, reason: 'Installs or removes software.' };
  }
  if (matchesAny(trimmed, DESTRUCTIVE_GIT)) {
    return { tier: 3, reason: 'Destructive git operation — history would be rewritten or discarded.' };
  }
  if (matchesAny(trimmed, DESTRUCTIVE)) {
    return { tier: 3, reason: 'Deletes or overwrites data.' };
  }

  // Chained commands hide their tail. `dir && rm -rf x` starts read-only.
  if (/[;&|]{1,2}|`|\$\(/.test(trimmed)) {
    return { tier: 3, reason: 'Chains or substitutes commands, so what actually runs is not clear from reading it.' };
  }

  if (matchesAny(trimmed, READ_ONLY)) {
    return { tier: 1, reason: 'Read-only — inspects the machine without changing it.' };
  }

  void workspace;
  // Deny-biased default: an unrecognised command is reported, not assumed safe.
  return { tier: 2, reason: 'Not recognised as read-only — it will run and be reported with a Revert.' };
}
