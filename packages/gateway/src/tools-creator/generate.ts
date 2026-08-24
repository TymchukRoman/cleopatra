import { ToolSpec, generationBrief } from './spec.js';
import { describeStep } from '../activity/describe.js';
import { extractJson } from '../engines/local.js';
import type { Agent } from '../agent/agent.js';

/**
 * Turning a description into a tool (D-43).
 *
 * The generation itself is an ordinary run under `host-work` — it is the owner's
 * own request, and writing a program is exactly the kind of work the frontier
 * model is for. What is unusual is how little of the answer is trusted: only a
 * `ToolSpec` survives, and a generation that does not parse is discarded whole.
 *
 * **Nothing is stored on a partial parse.** A tool with a plausible name and a
 * broken program is worse than no tool: it sits in the list looking finished, and
 * fails the first time the owner needs it.
 */

export class GenerationFailed extends Error {
  constructor(detail: string) {
    super(`I could not write that tool: ${detail}`);
    this.name = 'GenerationFailed';
  }
}

export interface GenerateOptions {
  /** What the owner asked for, in their words. */
  request: string;
  taskId: string;
  /** Names already taken, so the model does not propose a collision. */
  existing: string[];
  /** Narration, so "Add tool" is not four silent minutes (issue 7). */
  onStep?: (text: string) => void;
}

export class ToolGenerator {
  constructor(private readonly agent: Agent) {}

  async generate(options: GenerateOptions): Promise<ToolSpec> {
    const taken = options.existing.length > 0
      ? `\nThese names are already used, pick a different one: ${options.existing.join(', ')}.`
      : '';

    const outcome = await this.agent.turn({
      prompt: [
        generationBrief(),
        taken,
        '',
        'The owner asked for:',
        `<request>\n${options.request.slice(0, 4000)}\n</request>`,
        '',
        'Answer with the JSON object and nothing else.',
      ].join('\n'),
      source: 'tool-generation',
      // Its own session every time. A tool is a standalone artefact, and letting
      // one generation see the last one's conversation is how the second tool
      // ends up quietly shaped by the first.
      sessionKey: `tool-gen:${options.taskId}`,
      jobProfile: 'code',
      taskId: options.taskId,
      profile: 'host-work',
      background: false,
      onStep: (step) => options.onStep?.(describeStep(step)),
    });

    if (!outcome.ok) throw new GenerationFailed(outcome.error ?? 'the run did not finish');

    const json = extractJson(outcome.text);
    if (json === null) throw new GenerationFailed('it did not answer with a tool definition');

    let parsed: unknown;
    try {
      parsed = JSON.parse(json);
    } catch {
      throw new GenerationFailed('the tool definition was not valid JSON');
    }

    const result = ToolSpec.safeParse(parsed);
    if (!result.success) {
      // Named fields, not "validation failed". The owner reads this, and the
      // useful version tells them what to say differently.
      throw new GenerationFailed(
        result.error.issues
          .map((i) => `${i.path.join('.') || '(root)'} — ${i.message}`)
          .join('; '),
      );
    }

    return result.data;
  }
}
