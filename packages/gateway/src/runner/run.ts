import { spawn } from 'node:child_process';
import { createNdjsonSplitter } from './ndjson.js';
import { classifyLine, type RateLimitInfo, type RunUsage } from './events.js';

/**
 * Ceilings on an unattended run.
 *
 * `--max-turns` does not exist in claude 2.1.241 (D-29), so every ceiling here is
 * enforced by this wrapper: it counts off the stream and kills the child. That is
 * more code than a flag would have been, and it is also strictly better — a limit
 * living outside the session cannot be argued with by anything inside it.
 */
export interface RunCaps {
  maxTurns: number;
  /** Total tokens across input, output, and cache. Blunt on purpose. */
  maxTokens: number;
  wallClockMs: number;
}

export const DEFAULT_CAPS: RunCaps = {
  maxTurns: 12,
  maxTokens: 400_000,
  wallClockMs: 5 * 60_000,
};

export type StoppedBy = 'end' | 'max_turns' | 'max_tokens' | 'timeout' | 'error';

export interface RunResult {
  sessionId: string | null;
  /** Complete assistant text, or the partial stream if the run was cut short. */
  text: string;
  numTurns: number;
  usage: RunUsage;
  totalTokens: number;
  rateLimit: RateLimitInfo | null;
  stoppedBy: StoppedBy;
  /** Imputed under subscription auth. Record it; never gate on it (D-08). */
  costUsdEstimate: number | null;
  /** From system/init — lets us assert the D-31 allowlist actually took hold. */
  effectiveTools: string[];
}

const ZERO_USAGE: RunUsage = {
  inputTokens: 0,
  outputTokens: 0,
  cacheCreationInputTokens: 0,
  cacheReadInputTokens: 0,
};

function sumTokens(u: RunUsage): number {
  return u.inputTokens + u.outputTokens + u.cacheCreationInputTokens + u.cacheReadInputTokens;
}

export interface AccumulatorHooks {
  /** Called for each text delta, for streaming replies into a channel. */
  onDelta?: (text: string) => void;
}

/**
 * Incremental state machine over classified stream events.
 *
 * Shared by the pure path (`consumeStream`, used in tests against fixtures) and
 * the spawning path (`runClaude`), so the two can never drift.
 */
export function createRunAccumulator(caps: RunCaps, hooks: AccumulatorHooks = {}) {
  const split = createNdjsonSplitter();

  let sessionId: string | null = null;
  let effectiveTools: string[] = [];
  let completedText = '';
  let streamedText = '';
  let turns = 0;
  let usage: RunUsage = { ...ZERO_USAGE };
  let rateLimit: RateLimitInfo | null = null;
  let costUsdEstimate: number | null = null;
  let resultTurns: number | null = null;
  let sawError = false;
  let breach: StoppedBy | null = null;

  /** Feed a raw chunk. Returns a breached ceiling the caller must act on. */
  function push(chunk: string): StoppedBy | null {
    for (const line of split(chunk)) {
      if (breach) break;
      const event = classifyLine(line);

      switch (event.kind) {
        case 'init':
          sessionId = event.sessionId ?? sessionId;
          effectiveTools = event.tools;
          break;

        case 'text_delta':
          streamedText += event.text;
          hooks.onDelta?.(event.text);
          break;

        case 'assistant':
          turns += 1;
          sessionId = event.sessionId ?? sessionId;
          if (event.text) completedText += event.text;
          if (event.usage) usage = event.usage;
          if (turns > caps.maxTurns) breach = 'max_turns';
          else if (sumTokens(usage) > caps.maxTokens) breach = 'max_tokens';
          break;

        case 'rate_limit':
          rateLimit = event.info;
          break;

        case 'result':
          sessionId = event.sessionId ?? sessionId;
          resultTurns = event.numTurns;
          if (event.usage) usage = event.usage;
          costUsdEstimate = event.costUsdEstimate;
          sawError = event.isError;
          // A result can report totals a mid-stream check never saw.
          if (resultTurns > caps.maxTurns) breach = 'max_turns';
          else if (sumTokens(usage) > caps.maxTokens) breach = 'max_tokens';
          break;

        case 'ignore':
          break;
      }
    }
    return breach;
  }

  function finish(stoppedBy?: StoppedBy): RunResult {
    return {
      sessionId,
      text: completedText || streamedText,
      numTurns: resultTurns ?? turns,
      usage,
      totalTokens: sumTokens(usage),
      rateLimit,
      stoppedBy: stoppedBy ?? breach ?? (sawError ? 'error' : 'end'),
      costUsdEstimate,
      effectiveTools,
    };
  }

  return { push, finish };
}

/** Parses a complete NDJSON capture. Used by tests against real fixtures. */
export function consumeStream(ndjson: string, caps: RunCaps = DEFAULT_CAPS): RunResult {
  const acc = createRunAccumulator(caps);
  // Fixtures may lack a trailing newline; the splitter only emits on one.
  acc.push(ndjson.endsWith('\n') ? ndjson : `${ndjson}\n`);
  return acc.finish();
}

export interface RunOptions {
  prompt: string;
  caps?: RunCaps;
  model?: string;
  /** Maps directly onto --effort (D-29). */
  effort?: 'low' | 'medium' | 'high' | 'xhigh' | 'max';
  resumeSessionId?: string;
  /** Tool names to allow. Empty means none — the Phase S default (D-28). */
  allowedTools?: string[];
  /** Path to a settings JSON whose permissions.deny removes every native tool. */
  settingsPath?: string;
  /** Path to an MCP config. With --strict-mcp-config this excludes host servers. */
  mcpConfigPath?: string;
  cwd?: string;
  /** Override the `claude` binary path. Defaults to PATH lookup. */
  binary?: string;
  onDelta?: (text: string) => void;
}

/** Native tools are denied on every invocation; capability arrives via MCP (D-31). */
export const DENIED_NATIVE_TOOLS = [
  'Bash', 'Write', 'Edit', 'Read', 'Glob', 'Grep', 'WebFetch', 'WebSearch', 'Task',
] as const;

export function buildArgs(opts: RunOptions): string[] {
  const args = [
    '-p', opts.prompt,
    '--output-format', 'stream-json',
    '--verbose',
    '--include-partial-messages',
  ];

  // NOTE (Phase S finding): --allowedTools / --disallowedTools govern permission
  // *prompting*, not tool *availability*. They are kept as a secondary belt only.
  // What actually empties the toolset is settingsPath's permissions.deny plus
  // --strict-mcp-config. See runner/toolset.ts for why we verify rather than trust.
  const allowed = opts.allowedTools ?? [];
  if (allowed.length > 0) args.push('--allowedTools', ...allowed);
  args.push('--disallowedTools', ...DENIED_NATIVE_TOOLS);

  if (opts.settingsPath) args.push('--settings', opts.settingsPath);
  if (opts.mcpConfigPath) args.push('--strict-mcp-config', '--mcp-config', opts.mcpConfigPath);
  if (opts.model) args.push('--model', opts.model);
  if (opts.effort) args.push('--effort', opts.effort);
  if (opts.resumeSessionId) args.push('--resume', opts.resumeSessionId);

  // Never --bare: it forces ANTHROPIC_API_KEY auth and breaks subscription login.
  return args;
}

export function runClaude(opts: RunOptions): Promise<RunResult> {
  const caps = opts.caps ?? DEFAULT_CAPS;

  return new Promise((resolve, reject) => {
    const acc = createRunAccumulator(caps, { onDelta: opts.onDelta ?? (() => {}) });
    // shell:false deliberately. `claude` is a native executable, and spawning
    // through cmd.exe mangles any argument containing spaces or quotes — which
    // silently corrupted the first round of Phase S fixtures.
    const child = spawn(opts.binary ?? 'claude', buildArgs(opts), {
      cwd: opts.cwd ?? process.cwd(),
      shell: false,
    });

    let settled = false;
    const done = (stoppedBy?: StoppedBy) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(acc.finish(stoppedBy));
    };

    const kill = (stoppedBy: StoppedBy) => {
      child.kill();
      // SIGTERM can be ignored; escalate rather than hang on a stuck child.
      setTimeout(() => child.kill('SIGKILL'), 2_000).unref();
      done(stoppedBy);
    };

    const timer = setTimeout(() => kill('timeout'), caps.wallClockMs);

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      const breach = acc.push(chunk);
      if (breach) kill(breach);
    });

    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', () => done());
  });
}
