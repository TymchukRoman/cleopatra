/**
 * A vision model on the same ollama (ledger #119, #122).
 *
 * `/api/generate` takes `images` as base64, so a picture is read by the model
 * already on this machine and never leaves it. That matters more here than
 * anywhere else: a photograph is the most personal thing the owner is likely to
 * hand over.
 *
 * Never throws, for the same reason the embedder does not — an unreadable
 * image is an ordinary state.
 */
export const DEFAULT_VISION_MODEL = 'qwen2.5vl:7b';

/** A vision pass is slower than an embedding and worth waiting longer for. */
const VISION_TIMEOUT_MS = 120_000;

export class OllamaVision {
  readonly model: string;

  constructor(
    private readonly baseUrl: string,
    model?: string,
    private readonly doFetch: typeof fetch = fetch,
  ) {
    this.model = model || DEFAULT_VISION_MODEL;
  }

  async see(base64: string, instruction: string): Promise<string | null> {
    try {
      const res = await this.doFetch(`${this.baseUrl}/api/generate`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          model: this.model,
          prompt: instruction,
          images: [base64],
          stream: false,
          // Deterministic: this is a transcription, and a different answer on
          // every sweep would re-index an unchanged picture for ever.
          options: { temperature: 0 },
        }),
        signal: AbortSignal.timeout(VISION_TIMEOUT_MS),
      });
      if (!res.ok) return null;

      const body = await res.json() as { response?: unknown };
      return typeof body.response === 'string' && body.response.trim()
        ? body.response : null;
    } catch {
      return null;
    }
  }
}
