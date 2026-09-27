import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { createNdjsonSplitter } from './ndjson.js';
import { findUnexpectedTools } from './toolset.js';
import { classifyLine, type RateLimitInfo, type RunUsage } from './events.js';
import { scrubTranscript, type TranscriptEvent } from './transcript.js';
import { HIDDEN } from '../util/hidden.js';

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

export type StoppedBy =
  | 'end' | 'max_turns' | 'max_tokens' | 'timeout' | 'error'
  /**
   * The lock did not engage (D-31).
   *
   * Detected at `system/init`, which is the first event of the run, so the child
   * is killed before it has produced a single token. The check already existed
   * and ran *after* the run finished — correct, and a poor experience: the owner
   * watched a complete answer stream in and then vanish, because output from a
   * run with an unexpected tool available is discarded. A refusal that arrives
   * before the answer is the same security property and an honest one.
   */
  | 'toolset'
  /**
   * The owner changed their mind.
   *
   * `SteerableRun.stop()` set a flag and `shouldStop()` was never consulted by
   * anything — the socket answered `{accepted: true}` and the run carried on to
   * completion. A cancel button that does nothing is worse than no cancel
   * button, so stopping now aborts the child rather than raising an intention.
   */
  | 'stopped';

export interface RunResult {
  sessionId: string | null;
  /** Complete assistant text, or the partial stream if the run was cut short. */
  text: string;
  numTurns: number;
  usage: RunUsage;
  totalTokens: number;
  rateLimit: RateLimitInfo | null;
  stoppedBy: StoppedBy;
  /** Child stderr. Empty on success; the only clue when a run dies early. */
  stderr: string;
  /** Imputed under subscription auth. Record it; never gate on it (D-08). */
  costUsdEstimate: number | null;
  /** From system/init — lets us assert the D-31 allowlist actually took hold. */
  effectiveTools: string[];
  /**
   * Everything the run did, in order, scrubbed (issue 5).
   *
   * Already scrubbed when it gets here, rather than at each consumer: this
   * structure carries tool inputs and results, and a caller that forgets is a
   * credential in the database. One chokepoint (`transcript.ts`).
   */
  transcript: TranscriptEvent[];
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
  /**
   * Called when the run does something worth saying out loud — a tool call, a
   * new turn. This is what a chat pane shows while there is no text yet, and
   * without it a forty-second run of tool calls is indistinguishable from a
   * crash (issue 7).
   */
  onStep?: (step: { kind: 'tool' | 'turn'; name: string }) => void;
  /**
   * Called for each block as it lands — text, thinking, a tool call, a tool
   * result. This is what lets a pane show the work while it happens rather than
   * a summary once it is over.
   */
  onTranscript?: (event: TranscriptEvent) => void;
}

/**
 * Incremental state machine over classified stream events.
 *
 * Shared by the pure path (`consumeStream`, used in tests against fixtures) and
 * the spawning path (`runClaude`), so the two can never drift.
 */
export function createRunAccumulator(
  caps: RunCaps,
  hooks: AccumulatorHooks = {},
  /**
   * The exact tools this profile may have. Anything else at `system/init` kills
   * the run on the spot.
   *
   * Optional so the fixture-driven tests that only care about parsing can leave
   * it out; `runClaude` always passes it.
   */
  declaredTools?: string[],
) {
  const split = createNdjsonSplitter();

  let sessionId: string | null = null;
  let effectiveTools: string[] = [];
  const transcript: TranscriptEvent[] = [];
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
          /**
           * Checked here, at the first event, rather than at the end.
           *
           * `runner-settings.json` is an enumeration and enumerations rot: CLI
           * 2.1.241 added a `Workflow` tool the deny list had never heard of,
           * and it was available to every run. The assertion caught it — after
           * the answer had streamed to the owner, who then watched it disappear.
           */
          if (declaredTools) {
            const unexpected = findUnexpectedTools(effectiveTools, declaredTools);
            if (unexpected.length > 0) breach = 'toolset';
          }
          break;

        case 'text_delta':
          streamedText += event.text;
          hooks.onDelta?.(event.text);
          break;

        case 'assistant':
          turns += 1;
          sessionId = event.sessionId ?? sessionId;
          for (const block of event.blocks) {
            // Scrubbed one block at a time so the hook and the stored array see
            // the same thing — a live pane must not be the one surface that
            // gets the unredacted version.
            const [safe] = scrubTranscript([block]);
            if (safe) {
              transcript.push(safe);
              hooks.onTranscript?.(safe);
            }
          }
          for (const tool of event.toolUses) hooks.onStep?.({ kind: 'tool', name: tool });
          if (event.text) completedText += event.text;
          if (event.usage) usage = event.usage;
          if (turns > caps.maxTurns) breach = 'max_turns';
          else if (sumTokens(usage) > caps.maxTokens) breach = 'max_tokens';
          break;

        case 'tool_results':
          // Not a turn: counting what a tool answered as a turn would move every
          // ceiling in the system.
          for (const block of event.blocks) {
            const [safe] = scrubTranscript([block]);
            if (safe) {
              transcript.push(safe);
              hooks.onTranscript?.(safe);
            }
          }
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

  function finish(stoppedBy?: StoppedBy, stderr = ''): RunResult {
    return {
      stderr,
      sessionId,
      text: completedText || streamedText,
      numTurns: resultTurns ?? turns,
      usage,
      totalTokens: sumTokens(usage),
      rateLimit,
      stoppedBy: stoppedBy ?? breach ?? (sawError ? 'error' : 'end'),
      costUsdEstimate,
      effectiveTools,
      transcript,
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
  /**
   * The exact tools this run may have, checked against what the CLI reports.
   *
   * Distinct from `allowedTools`, which is an argument the CLI takes and which
   * Phase S found does not actually remove anything. This is the *assertion*:
   * anything at `system/init` that is not in here kills the run before it has
   * produced a token (`toolset`).
   */
  declaredTools?: string[];
  /** Path to a settings JSON whose permissions.deny removes every native tool. */
  settingsPath?: string;
  /** Path to an MCP config. With --strict-mcp-config this excludes host servers. */
  mcpConfigPath?: string;
  /**
   * Working directory for the run. Defaults to Cleopatra's own workspace, never
   * the caller's cwd — see WORKSPACE_DIR.
   */
  cwd?: string;
  /** Override the `claude` binary path. Defaults to PATH lookup. */
  binary?: string;
  /**
   * Aborts the run and kills the child.
   *
   * Whatever it produced before the abort is kept and returned — a stopped run
   * that throws away its half-written answer punishes the owner twice for
   * changing their mind (jobs/steering.ts makes the same argument).
   */
  signal?: AbortSignal;
  /**
   * Environment overlaid on the child, from the run's engine profile (D-42).
   *
   * Per spawn, never process-wide. A non-Claude engine is this and nothing else:
   * the same binary, the same arguments, the same MCP config, pointed somewhere
   * else. Absent means the subscription login is used, which is the default and
   * must stay untouched.
   */
  env?: Record<string, string>;
  onDelta?: (text: string) => void;
  onStep?: AccumulatorHooks['onStep'];
  onTranscript?: AccumulatorHooks['onTranscript'];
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

/**
 * Cleopatra's workspace — the only directory a run is launched from.
 *
 * WHY (Phase S finding, run 2): launched from the project repo, a run reported the
 * current git branch, the modified files in the working tree, and content from the
 * repo's CLAUDE.md. The CLI composes cwd, git status, and discovered memory files
 * into its system prompt, so the *caller's* directory becomes context the model
 * sees and can act on.
 *
 * That is the same class of leak as the host's MCP servers and SessionStart hooks:
 * ambient machine state entering a run that should be hermetic. It also breaks the
 * profile model — an `untrusted-read` run must not learn about the owner's repos.
 *
 * The first fix — a `state/workspace` directory inside the repo — did NOT work.
 * CLAUDE.md discovery walks *up* the directory tree, so a nested workspace still
 * found the repo's memory file two levels above it and recited it back verbatim.
 * Nesting is not isolation.
 *
 * So the workspace lives outside the project entirely, contains no CLAUDE.md, and
 * is not a git repository. Concerns §5 ("own workspace, nothing else") already
 * required this; the finding is that the obvious default was silently wrong, and
 * the obvious fix was too.
 *
 * Override with CLEOPATRA_WORKSPACE.
 */
export const WORKSPACE_DIR =
  process.env['CLEOPATRA_WORKSPACE']
  ?? join(
    process.env['LOCALAPPDATA'] ?? join(homedir(), '.local', 'share'),
    'Cleopatra',
    'workspace',
  );

/**
 * The spawn options, separated out so the environment rule is testable.
 *
 * `env` is omitted entirely rather than passed as `process.env` when no engine
 * asked for anything — the difference matters on Windows, where the inherited
 * block is case-insensitive and rebuilding it can drop `Path`.
 */
export function buildSpawnOptions(opts: RunOptions): {
  cwd: string; shell: false; windowsHide: true; env?: NodeJS.ProcessEnv;
} {
  return {
    ...HIDDEN,
    cwd: opts.cwd ?? WORKSPACE_DIR,
    // shell:false deliberately. `claude` is a native executable, and spawning
    // through cmd.exe mangles any argument containing spaces or quotes — which
    // silently corrupted the first round of Phase S fixtures. No engine setting
    // gets to reopen that.
    shell: false,
    /**
     * No console window, ever (D-54).
     *
     * `launchDetached` starts the gateway with `detached: true`, which on
     * Windows is `DETACHED_PROCESS`: she has no console at all. A console-less
     * parent spawning a console application with no creation flags makes
     * Windows allocate a *new* console for the child — so every chat put a cmd
     * window on the owner's desktop and left it there for the length of the run.
     *
     * This was invisible while Cleo was only ever started from a terminal, whose
     * console the child inherited silently. Start-at-logon is what exposed it,
     * and it was the one spawn site in this tree that had been missed. It is
     * `HIDDEN` above now, so a fourth instance of this bug has to get past a
     * test rather than past a reviewer.
     */
    ...(opts.env && Object.keys(opts.env).length > 0
      // Inherited then overlaid. Replacing outright loses PATH, and the child
      // cannot find its own binary.
      ? { env: { ...process.env, ...opts.env } }
      : {}),
  };
}

export function runClaude(opts: RunOptions): Promise<RunResult> {
  const caps = opts.caps ?? DEFAULT_CAPS;
  const cwd = opts.cwd ?? WORKSPACE_DIR;
  mkdirSync(cwd, { recursive: true });

  return new Promise((resolve, reject) => {
    const acc = createRunAccumulator(caps, {
      onDelta: opts.onDelta ?? ((): void => {}),
      onStep: opts.onStep ?? ((): void => {}),
      onTranscript: opts.onTranscript ?? ((): void => {}),
    }, opts.declaredTools);
    // shell:false deliberately. `claude` is a native executable, and spawning
    // through cmd.exe mangles any argument containing spaces or quotes — which
    // silently corrupted the first round of Phase S fixtures.
    const child = spawn(opts.binary ?? 'claude', buildArgs(opts), {
      ...buildSpawnOptions(opts), ...HIDDEN,
    });

    let settled = false;
    let stderr = '';
    const done = (stoppedBy?: StoppedBy) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(acc.finish(stoppedBy, stderr));
    };

    const kill = (stoppedBy: StoppedBy) => {
      child.kill();
      // SIGTERM can be ignored; escalate rather than hang on a stuck child.
      setTimeout(() => child.kill('SIGKILL'), 2_000).unref();
      done(stoppedBy);
    };

    const timer = setTimeout(() => kill('timeout'), caps.wallClockMs);

    // Already aborted before the child got going — kill it on the next tick so
    // `settled` and the listener wiring below are both in place.
    if (opts.signal) {
      if (opts.signal.aborted) queueMicrotask(() => kill('stopped'));
      else opts.signal.addEventListener('abort', () => kill('stopped'), { once: true });
    }

    // Without this, a child that dies before emitting any JSON fails silently —
    // the caller sees zero turns, zero tokens, and no reason why.
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => { stderr += chunk; });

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
