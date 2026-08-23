/**
 * `cleo` — the gateway's operator CLI.
 *
 * Phase S ships one subcommand, `run`, which drives the runner exactly as the
 * gateway will: isolation config applied, ceilings enforced by the wrapper, and the
 * effective toolset verified before any output is trusted.
 *
 * This is a real entrypoint, not a demo. It stays as the debugging tool for the
 * runner, and `cleo doctor` lands beside it in Phase 0.
 */
import { runClaude, DEFAULT_CAPS, WORKSPACE_DIR, type RunCaps } from './runner/run.js';
import { assertToolsetSafe, ToolsetViolation } from './runner/toolset.js';
import { resolve } from 'node:path';

// Absolute: the run's cwd is Cleopatra's workspace, not the repo, so relative
// config paths would resolve to nothing and the run would die without explanation.
const SETTINGS = resolve('packages/gateway/runner-settings.json');
const MCP_CONFIG = resolve('packages/gateway/runner-mcp.json');

interface Flags {
  prompt: string;
  maxTurns?: number;
  maxTokens?: number;
  wallClockMs?: number;
  effort?: 'low' | 'medium' | 'high' | 'xhigh' | 'max';
  model?: string;
  /** Deliberately skip isolation, to demonstrate the toolset assertion firing. */
  noIsolation: boolean;
  stream: boolean;
}

function parse(argv: string[]): Flags {
  const flags: Flags = { prompt: '', noIsolation: false, stream: false };
  const rest: string[] = [];

  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    const next = (): string => argv[++i] ?? '';
    switch (a) {
      case '--max-turns': flags.maxTurns = Number(next()); break;
      case '--max-tokens': flags.maxTokens = Number(next()); break;
      case '--timeout-ms': flags.wallClockMs = Number(next()); break;
      case '--effort': { const v = next(); if (v) flags.effort = v as NonNullable<Flags['effort']>; break; }
      case '--model': flags.model = next(); break;
      case '--no-isolation': flags.noIsolation = true; break;
      case '--stream': flags.stream = true; break;
      default: if (a !== undefined) rest.push(a);
    }
  }
  flags.prompt = rest.join(' ');
  return flags;
}

function usage(): never {
  console.error(`cleo run <prompt> [options]

  --max-turns N     turn ceiling      (default ${DEFAULT_CAPS.maxTurns})
  --max-tokens N    token ceiling     (default ${DEFAULT_CAPS.maxTokens})
  --timeout-ms N    wall-clock ceiling(default ${DEFAULT_CAPS.wallClockMs})
  --effort LEVEL    low|medium|high|xhigh|max
  --model NAME      model id
  --stream          print tokens as they arrive
  --no-isolation    UNSAFE: omit --settings/--strict-mcp-config, to show the
                    toolset assertion refusing the run

All ceilings are enforced by this wrapper, not by the CLI: --max-turns
does not exist (D-29).`);
  process.exit(2);
}

async function main(): Promise<void> {
  const [subcommand, ...argv] = process.argv.slice(2);
  if (subcommand !== 'run') usage();

  const flags = parse(argv);
  if (!flags.prompt) usage();

  const caps: RunCaps = {
    maxTurns: flags.maxTurns ?? DEFAULT_CAPS.maxTurns,
    maxTokens: flags.maxTokens ?? DEFAULT_CAPS.maxTokens,
    wallClockMs: flags.wallClockMs ?? DEFAULT_CAPS.wallClockMs,
  };

  console.error(
    `» workspace=${WORKSPACE_DIR}
» isolation=${flags.noIsolation ? 'OFF (unsafe)' : 'on'} `
    + `caps=${caps.maxTurns}turns/${caps.maxTokens}tok/${caps.wallClockMs}ms`
    + (flags.effort ? ` effort=${flags.effort}` : ''),
  );

  const startedAt = Date.now();
  const result = await runClaude({
    prompt: flags.prompt,
    caps,
    allowedTools: [],
    ...(flags.effort ? { effort: flags.effort } : {}),
    ...(flags.model ? { model: flags.model } : {}),
    ...(flags.noIsolation ? {} : { settingsPath: SETTINGS, mcpConfigPath: MCP_CONFIG }),
    ...(flags.stream ? { onDelta: (t: string) => process.stdout.write(t) } : {}),
  });
  const elapsedMs = Date.now() - startedAt;

  if (flags.stream) process.stdout.write('\n');

  // Verify the lock engaged before trusting a single byte of output.
  try {
    assertToolsetSafe(result.effectiveTools, []);
  } catch (err) {
    if (err instanceof ToolsetViolation) {
      console.error(`\n✗ TOOLSET VIOLATION — run aborted, output discarded`);
      console.error(`  ${err.unexpected.length} unexpected tool(s) were available.`);
      console.error(`  first 8: ${err.unexpected.slice(0, 8).join(', ')}`);
      process.exit(1);
    }
    throw err;
  }

  if (result.numTurns === 0 && result.stderr.trim()) {
    console.error(`
✗ the run produced nothing. stderr:
${result.stderr.trim()}`);
    process.exit(1);
  }

  if (!flags.stream) console.log(result.text.trim() || '(no output)');

  console.error(
    `\n✓ tools=${result.effectiveTools.length} `
    + `stopped=${result.stoppedBy} turns=${result.numTurns} `
    + `tokens=${result.totalTokens.toLocaleString()} `
    + `elapsed=${(elapsedMs / 1000).toFixed(1)}s `
    + `cost≈$${result.costUsdEstimate?.toFixed(4) ?? '?'} `
    + `window=${result.rateLimit?.rateLimitType ?? '?'}/${result.rateLimit?.status ?? '?'}`,
  );

  // A breached ceiling is a non-zero exit — the queue must be able to see it.
  process.exit(result.stoppedBy === 'end' ? 0 : 3);
}

main().catch((err: unknown) => {
  console.error('run failed:', err);
  process.exit(1);
});
