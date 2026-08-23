import { pino, destination, type Logger, type DestinationStream } from 'pino';

/**
 * Structured logging with redaction that cannot be bypassed (Concerns §10).
 *
 * Redaction is configured at logger construction, so there is no code path that
 * writes an unredacted record — "redact before write, not after" is a property of
 * the object rather than a rule people remember.
 *
 * Two layers, because they fail differently:
 *   - `redact` paths catch credentials passed as structured fields, which is the
 *     common case and the cheap one.
 *   - A message scrubber catches credentials interpolated into free text, which is
 *     how they actually leak: a bot token pasted into an error string by a library
 *     that had no idea it was holding a secret.
 */

export const REDACT_PATHS = [
  'token', 'botToken', 'password', 'passphrase', 'authorization', 'auth',
  'secret', 'apiKey', 'api_key', 'ciphertext', 'privateKey', 'cookie',
  '*.token', '*.botToken', '*.password', '*.secret', '*.apiKey', '*.ciphertext',
  'secrets.*', 'headers.authorization', 'headers.cookie',
] as const;

/** Shapes that are unmistakably credentials wherever they appear. */
const SECRET_PATTERNS: RegExp[] = [
  /\b\d{8,12}:[A-Za-z0-9_-]{30,}\b/g,          // Telegram bot token
  /\b[A-Za-z0-9_-]{24,28}\.[A-Za-z0-9_-]{6}\.[A-Za-z0-9_-]{27,}\b/g, // Discord token
  /\bsk-[A-Za-z0-9-_]{20,}\b/g,                 // API keys
  /\bghp_[A-Za-z0-9]{36}\b/g,                   // GitHub PAT
  /\bAGE-SECRET-KEY-[A-Z0-9]+\b/g,              // age private key
];

export function scrubMessage(text: string): string {
  let out = text;
  for (const pattern of SECRET_PATTERNS) out = out.replace(pattern, '[REDACTED]');
  return out;
}

export interface LoggerOptions {
  stream?: DestinationStream;
  level?: string;
}

export function createLogger(options: LoggerOptions = {}): Logger {
  return pino(
    {
      level: options.level ?? process.env['CLEO_LOG_LEVEL'] ?? 'info',
      redact: { paths: [...REDACT_PATHS], censor: '[REDACTED]' },
      formatters: {
        level: (label) => ({ level: label }),
      },
      hooks: {
        logMethod(args, method) {
          // Scrub the free-text message before pino ever serialises it.
          const scrubbed = args.map((a) => (typeof a === 'string' ? scrubMessage(a) : a));
          return method.apply(this, scrubbed as typeof args);
        },
      },
    },
    options.stream ?? destination({ sync: false }),
  );
}
