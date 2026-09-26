import { z } from 'zod';
import type { CapabilityState } from '@cleo/shared';

/**
 * The local model — one request, one answer, no tools (D-42).
 *
 * Deliberately **not** an agent loop. Everything that needs an agent goes through
 * `claude`; this exists for the small, frequent, boring decisions where spending
 * subscription quota would be absurd: how complex is this message, what kind of
 * link is this, which category does that belong in.
 *
 * It is the dependable non-Claude path. ollama is running on this machine with
 * `qwen3:14b` (tools, thinking, 40k context) and answers reliably, where OmniRoute
 * currently reaches no provider at all. So the classifier and link classification
 * are built on this, not on the router.
 *
 * ollama speaks OpenAI rather than Anthropic, which is why `claude` cannot simply
 * be pointed at it the way it can at OmniRoute. Reaching it *with* tools is a
 * matter of registering it as an OmniRoute provider node — a configuration
 * question, not a code one.
 */

export interface LocalModelOptions {
  baseUrl: string | null;
  model?: string;
  fetchImpl?: typeof fetch;
}

export class LocalModelUnavailable extends Error {
  constructor(reason: string) {
    super(`No local model: ${reason}`);
    this.name = 'LocalModelUnavailable';
  }
}

export class LocalModelBadOutput extends Error {
  constructor(detail: string) {
    super(`The local model did not answer in the shape asked for: ${detail}`);
    this.name = 'LocalModelBadOutput';
  }
}

export const DEFAULT_LOCAL_MODEL = 'qwen3:14b';
const TIMEOUT_MS = 60_000;

/**
 * Generous on purpose.
 *
 * Measured: at 200 tokens qwen3 was cut off mid-answer and the JSON never
 * closed, which surfaces as "the model did not answer in the shape asked for" —
 * a parse error that looks like a bad model rather than a small budget. It is a
 * thinking model and wants room before it commits to an answer. These are local
 * tokens on the owner's own GPU, so there is nothing to conserve.
 */
const DEFAULT_MAX_TOKENS = 1_500;

export interface CompleteOptions {
  system?: string;
  user: string;
  maxTokens?: number;
  /**
   * Longer than a classification (workflow author spec §7): drafting a whole
   * workflow takes the local model a minute or more.
   */
  timeoutMs?: number;
  /** Ask ollama to answer with one JSON object. */
  json?: boolean;
  /** A stop from the caller ends the request. */
  signal?: AbortSignal;
}

export class LocalModel {
  constructor(private readonly options: LocalModelOptions) {}

  private get fetch(): typeof fetch {
    return this.options.fetchImpl ?? fetch;
  }

  get model(): string {
    return this.options.model ?? DEFAULT_LOCAL_MODEL;
  }

  async available(): Promise<boolean> {
    if (!this.options.baseUrl) return false;
    try {
      const res = await this.fetch(`${this.options.baseUrl}/v1/models`, {
        signal: AbortSignal.timeout(5_000),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  capability(): CapabilityState {
    if (!this.options.baseUrl) {
      return { status: 'unconfigured', needs: ['ollama.baseUrl'] };
    }
    return { status: 'ready' };
  }

  async complete(input: CompleteOptions): Promise<string> {
    if (!this.options.baseUrl) throw new LocalModelUnavailable('no base url is configured');

    const messages = [
      ...(input.system ? [{ role: 'system', content: input.system }] : []),
      { role: 'user', content: input.user },
    ];

    let res: Response;
    try {
      res = await this.fetch(`${this.options.baseUrl}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          model: this.model,
          messages,
          max_tokens: input.maxTokens ?? DEFAULT_MAX_TOKENS,
          // Deterministic on purpose: these are classifications, not writing.
          temperature: 0,
          stream: false,
          ...(input.json ? { response_format: { type: 'json_object' } } : {}),
        }),
        signal: AbortSignal.any([
          AbortSignal.timeout(input.timeoutMs ?? TIMEOUT_MS),
          ...(input.signal ? [input.signal] : []),
        ]),
      });
    } catch (err) {
      throw new LocalModelUnavailable(err instanceof Error ? err.message : String(err));
    }

    if (!res.ok) throw new LocalModelUnavailable(`the model returned ${res.status}`);

    const body = await res.json() as { choices?: { message?: { content?: unknown } }[] };
    const text = body.choices?.[0]?.message?.content;
    if (typeof text !== 'string') throw new LocalModelBadOutput('no text in the response');
    return text;
  }

  /**
   * A completion parsed against a schema.
   *
   * Local models pad JSON with prose, fences, and — for a thinking model like
   * qwen3 — a reasoning preamble. So the JSON is extracted before parsing, and a
   * mismatch throws rather than returning something plausible. A classifier that
   * quietly returns garbage is worse than one that is down, because the caller
   * cannot tell.
   */
  async completeJson<T>(input: CompleteOptions, schema: z.ZodType<T>): Promise<T> {
    const raw = await this.complete(input);
    const json = extractJson(raw);
    if (json === null) throw new LocalModelBadOutput(`no JSON object in "${raw.slice(0, 120)}"`);

    let parsed: unknown;
    try {
      parsed = JSON.parse(json);
    } catch {
      throw new LocalModelBadOutput(`the JSON did not parse: "${json.slice(0, 120)}"`);
    }

    const result = schema.safeParse(parsed);
    if (!result.success) {
      throw new LocalModelBadOutput(
        result.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; '),
      );
    }
    return result.data;
  }
}

/**
 * Pulls the first balanced JSON object out of a model's answer.
 *
 * A regex cannot do this: nested braces defeat a non-greedy match and a greedy
 * one swallows trailing prose. Counting depth while skipping over string
 * literals is the smallest thing that is actually correct.
 */
export function extractJson(text: string): string | null {
  const start = text.indexOf('{');
  if (start === -1) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = start; i < text.length; i++) {
    const ch = text[i]!;

    if (escaped) { escaped = false; continue; }
    if (inString) {
      if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') { inString = true; continue; }
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return null;
}
