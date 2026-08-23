# Phase S — Spike Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Learn how the Claude Code runner actually behaves, and capture real
`stream-json` fixtures so every later phase can test without spending quota.

**Architecture:** A thin NDJSON stream parser feeding a run wrapper that enforces
turn, token, and wall-clock ceilings by killing the child process — because
`--max-turns` does not exist. Everything else in this phase is measurement.

**Tech Stack:** Node 22+ · TypeScript 5.9 strict ESM · vitest · `node:child_process`.

**Spec:** `docs/superpowers/plans/2026-08-23-cleopatra-roadmap.md` (Phase S) ·
`docs/cleopatra-decisions.md` (D-28, D-29) · `docs/cleopatra-tech-stack.md` §11.

## Global Constraints

- **The spike gets no tools.** `--allowedTools ""` on every invocation. No host
  execution, no writes, no sandbox. (D-28)
- **Never use `--bare`** — it forces `ANTHROPIC_API_KEY` auth and breaks subscription
  login.
- Spike *code* is deleted at the end. Spike *fixtures* and *findings* are permanent.
- Pin every dependency exactly. No `^`, no `~`.

---

## Observed stream shape (captured 2026-08-23, `claude` 2.1.241)

Reference for every task below. NDJSON, one object per line, on stdout.

| `type` | Notes |
|---|---|
| `system` / `subtype:"init"` | Has `session_id`, `cwd`, and **`tools[]` — the effective allowlist, so we can assert D-31 took hold** |
| `system` / `subtype:"status"` | `status:"requesting"` etc. |
| `system` / `subtype:"hook_*"` | Host-machine hook noise. Must be filtered — see Task 5 |
| `stream_event` | Wraps a raw Anthropic event in `.event`: `message_start`, `content_block_start`, `content_block_delta`, `content_block_stop`, `message_delta`, `message_stop`. Only present with `--include-partial-messages` |
| `assistant` | A complete assistant message with `.message.content[]` |
| `user` | Tool results |
| `rate_limit_event` | `.rate_limit_info = {status, resetsAt, rateLimitType:"five_hour", overageStatus, isUsingOverage}` |
| *final result* | Identified by `num_turns` being present. Carries `is_error`, `session_id`, `total_cost_usd`, `usage`, `duration_api_ms` |

---

## Task 1: NDJSON line splitter

**Files:**
- Create: `packages/gateway/src/runner/ndjson.ts`
- Test: `packages/gateway/test/ndjson.test.ts`

**Interfaces:**
- Produces: `createNdjsonSplitter(): (chunk: string) => string[]` — stateful; buffers
  partial trailing lines across calls and returns only complete lines.

- [ ] **Step 1: Write the failing test**

```ts
import { describe, it, expect } from 'vitest';
import { createNdjsonSplitter } from '../src/runner/ndjson.js';

describe('createNdjsonSplitter', () => {
  it('returns complete lines and buffers a partial tail', () => {
    const split = createNdjsonSplitter();
    expect(split('{"a":1}\n{"b":2}\n{"c":')).toEqual(['{"a":1}', '{"b":2}']);
    expect(split('3}\n')).toEqual(['{"c":3}']);
  });

  it('handles CRLF and skips blank lines', () => {
    const split = createNdjsonSplitter();
    expect(split('{"a":1}\r\n\r\n{"b":2}\n')).toEqual(['{"a":1}', '{"b":2}']);
  });

  it('handles a chunk boundary mid-multibyte-safe string', () => {
    const split = createNdjsonSplitter();
    expect(split('{"t":"hel')).toEqual([]);
    expect(split('lo"}\n')).toEqual(['{"t":"hello"}']);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run packages/gateway/test/ndjson.test.ts`
Expected: FAIL — cannot find module `../src/runner/ndjson.js`

- [ ] **Step 3: Write minimal implementation**

```ts
export function createNdjsonSplitter(): (chunk: string) => string[] {
  let buffer = '';
  return (chunk: string): string[] => {
    buffer += chunk;
    const parts = buffer.split('\n');
    buffer = parts.pop() ?? '';
    return parts.map((l) => l.replace(/\r$/, '')).filter((l) => l.length > 0);
  };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run packages/gateway/test/ndjson.test.ts` → PASS

- [ ] **Step 5: Commit**

```bash
git add packages/gateway/src/runner/ndjson.ts packages/gateway/test/ndjson.test.ts
git commit -m "feat(runner): NDJSON line splitter with partial-line buffering"
```

---

## Task 2: Stream event types and classifier

**Files:**
- Create: `packages/gateway/src/runner/events.ts`
- Test: `packages/gateway/test/events.test.ts`

**Interfaces:**
- Produces: `type StreamEvent` (discriminated union), `classify(raw: unknown): StreamEvent`,
  `type RateLimitInfo`, `type RunUsage`.
- Consumes: nothing.

- [ ] **Step 1: Write the failing test**

```ts
import { describe, it, expect } from 'vitest';
import { classify } from '../src/runner/events.js';

describe('classify', () => {
  it('identifies the final result by num_turns, not by a type tag', () => {
    const e = classify({ is_error: false, num_turns: 3, session_id: 's1',
                         total_cost_usd: 0.18, usage: { input_tokens: 2, output_tokens: 4 } });
    expect(e.kind).toBe('result');
    if (e.kind === 'result') {
      expect(e.numTurns).toBe(3);
      expect(e.sessionId).toBe('s1');
    }
  });

  it('extracts rate limit window state', () => {
    const e = classify({ type: 'rate_limit_event', session_id: 's1',
      rate_limit_info: { status: 'allowed', resetsAt: 1787500200,
                         rateLimitType: 'five_hour', isUsingOverage: false } });
    expect(e.kind).toBe('rate_limit');
    if (e.kind === 'rate_limit') expect(e.info.rateLimitType).toBe('five_hour');
  });

  it('extracts the effective tool allowlist from system init', () => {
    const e = classify({ type: 'system', subtype: 'init', session_id: 's1', tools: ['Bash', 'Read'] });
    expect(e.kind).toBe('init');
    if (e.kind === 'init') expect(e.tools).toEqual(['Bash', 'Read']);
  });

  it('extracts text deltas for streaming', () => {
    const e = classify({ type: 'stream_event', session_id: 's1',
      event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'hi' } } });
    expect(e.kind).toBe('text_delta');
    if (e.kind === 'text_delta') expect(e.text).toBe('hi');
  });

  it('classifies hook noise as ignorable', () => {
    const e = classify({ type: 'system', subtype: 'hook_started', hook_name: 'SessionStart:startup' });
    expect(e.kind).toBe('ignore');
  });

  it('never throws on malformed input', () => {
    expect(classify(null).kind).toBe('ignore');
    expect(classify({ type: 'nonsense' }).kind).toBe('ignore');
  });
});
```

- [ ] **Step 2: Run to verify it fails** — module not found.

- [ ] **Step 3: Implement** — see `packages/gateway/src/runner/events.ts` (written in
  full during execution; discriminated union with `kind` of `init | text_delta |
  assistant | rate_limit | result | ignore`, classification by structural probing
  rather than by trusting a `type` tag, and no throwing path).

- [ ] **Step 4: Run to verify it passes.**

- [ ] **Step 5: Commit** — `feat(runner): classify stream-json events`

---

## Task 3: Run wrapper with wrapper-enforced ceilings

**Files:**
- Create: `packages/gateway/src/runner/run.ts`
- Test: `packages/gateway/test/run.test.ts`

**Interfaces:**
- Consumes: `createNdjsonSplitter`, `classify`.
- Produces:
  ```ts
  interface RunCaps { maxTurns: number; maxTokens: number; wallClockMs: number }
  interface RunResult {
    sessionId: string | null; text: string; numTurns: number;
    usage: RunUsage; rateLimit: RateLimitInfo | null;
    stoppedBy: 'end' | 'max_turns' | 'max_tokens' | 'timeout' | 'error';
    costUsdEstimate: number | null; effectiveTools: string[];
  }
  function runClaude(opts: RunOptions): Promise<RunResult>
  ```
- The ceiling enforcement is the point: `--max-turns` does not exist (D-29), so the
  wrapper counts turns/tokens off the stream and calls `child.kill()`.

- [ ] **Step 1: Write the failing test** — drive the state machine from a fixture
  file rather than spawning a process, so the test is fast and free:

```ts
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { consumeStream } from '../src/runner/run.js';

const fixture = (n: string) =>
  readFileSync(`tests/fixtures/stream-json/${n}.ndjson`, 'utf8');

describe('consumeStream', () => {
  it('assembles text and reports the session id from a real capture', () => {
    const r = consumeStream(fixture('simple-reply'), { maxTurns: 10, maxTokens: 100_000, wallClockMs: 60_000 });
    expect(r.text.trim()).toBe('ready');
    expect(r.sessionId).toMatch(/^[0-9a-f-]{36}$/);
    expect(r.stoppedBy).toBe('end');
  });

  it('captures the rate-limit window state', () => {
    const r = consumeStream(fixture('simple-reply'), { maxTurns: 10, maxTokens: 100_000, wallClockMs: 60_000 });
    expect(r.rateLimit?.rateLimitType).toBe('five_hour');
    expect(typeof r.rateLimit?.resetsAt).toBe('number');
  });

  it('signals max_turns when the ceiling is one turn', () => {
    const r = consumeStream(fixture('multi-turn'), { maxTurns: 1, maxTokens: 100_000, wallClockMs: 60_000 });
    expect(r.stoppedBy).toBe('max_turns');
  });

  it('signals max_tokens when the ceiling is tiny', () => {
    const r = consumeStream(fixture('simple-reply'), { maxTurns: 10, maxTokens: 1, wallClockMs: 60_000 });
    expect(r.stoppedBy).toBe('max_tokens');
  });
});
```

- [ ] **Step 2: Run to verify it fails.**
- [ ] **Step 3: Implement `consumeStream` (pure, testable) and `runClaude` (spawns,
      pipes into `consumeStream`'s incremental form, kills on ceiling breach).**
- [ ] **Step 4: Run to verify it passes.**
- [ ] **Step 5: Commit** — `feat(runner): run wrapper with wrapper-enforced ceilings`

---

## Task 4: Fixture capture harness

**Files:**
- Create: `scripts/capture-fixtures.mjs`
- Output: `tests/fixtures/stream-json/*.ndjson`

Captures five scenarios with `--allowedTools ""`:
`simple-reply`, `multi-turn`, `tool-denied`, `error`, `resume`.

- [ ] **Step 1: Write the capture script** (spawns `claude`, tees raw stdout to file).
- [ ] **Step 2: Run it** — `node scripts/capture-fixtures.mjs`
- [ ] **Step 3: Verify each fixture is non-empty and ends with a `num_turns` line.**
- [ ] **Step 4: Commit** — `test(fixtures): capture real stream-json for five scenarios`

**Why this is the phase's real deliverable:** every runner test from Phase 1 onward
runs against these instead of spending quota.

---

## Task 5: Hook-noise isolation

**Files:**
- Create: `packages/gateway/src/runner/settings.ts`
- Create: `packages/gateway/runner-settings.json`

The capture showed the owner's `SessionStart` hooks firing inside our runs — five
`hook_started` events before any work. That is host state leaking into Cleopatra's
runs, and it will differ between the dev machine and the service account.

- [ ] **Step 1: Confirm `--settings` with an empty `hooks` object suppresses them.**
- [ ] **Step 2: Write `runner-settings.json` with `{"hooks":{}}` plus the D-31
      `PreToolUse` deny belt.**
- [ ] **Step 3: Re-capture `simple-reply` and assert zero `hook_*` events.**
- [ ] **Step 4: Commit** — `fix(runner): isolate runs from host hook configuration`

---

## Task 6: Telegram echo (token-gated)

**Files:**
- Create: `packages/gateway/src/spike/telegram-echo.ts`

- [ ] **Step 1: grammY bot reading `TELEGRAM_BOT_TOKEN` and `TELEGRAM_OWNER_ID`.**
- [ ] **Step 2: Drop every update whose `from.id` is not the numeric owner ID; log it.**
- [ ] **Step 3: On an allowed message, call `runClaude` and reply.**
- [ ] **Step 4: Exit with a clear message if either env var is missing** — this task
      is the only one needing a secret, so it must fail loudly rather than silently.
- [ ] **Step 5: Commit** — `feat(spike): telegram echo behind numeric allowlist`

---

## Task 7: Findings and teardown

- [ ] **Step 1: Write `docs/spike-findings.md`** with the measured answers to
      tech-stack §11's open questions.
- [ ] **Step 2: Fold corrections back into `docs/cleopatra-decisions.md`.**
- [ ] **Step 3: Delete `packages/gateway/src/spike/`.** Keep `runner/`, fixtures,
      findings.
- [ ] **Step 4: Commit** — `docs: phase S findings; remove spike code`

---

## Execution record — 2026-08-23

Actual order differed from the plan, for reasons worth keeping:

| Planned | What happened |
|---|---|
| Task 3 before Task 4 | **Swapped.** Task 3's tests parse fixtures, so Task 4 had to produce them first. |
| Task 5 = "hook-noise isolation", cosmetic | **Promoted to the most important task in the phase.** Investigating hook noise surfaced that `--allowedTools`/`--disallowedTools` do not remove tools at all — 133 were still available, including host MCP servers. See `docs/spike-findings.md` §1 and D-31's correction. |
| Fixtures captured once | **Captured twice.** The first round was silently corrupted by `spawn(shell: true)` mangling quoted arguments on Windows; the model replied "looks like your message got cut off". Tests now assert the argument vector. |
| A synthetic multi-turn fixture | **Not needed.** The pre-isolation capture burned 15 real turns retrying denied tools. Kept as `contaminated-toolset.ndjson`, and it doubles as the regression case proving the deny list is insufficient on its own. |
| `runner/` is spike code, deleted at the end | **Kept.** `ndjson.ts`, `events.ts`, `run.ts`, `toolset.ts` were written to Phase 0 standards with 30 passing tests. Only `src/spike/` is throwaway. |

**Unverified:** Task 6's Telegram path. It is built, typechecks, and fails loudly
without credentials, but proving it needs a bot token from @BotFather and the
owner's numeric id. Everything upstream of it — runner, ceilings, isolation,
toolset verification — is proven against real captures.

---

## Self-review

**Coverage.** Roadmap Phase S steps S1→Task 1–2 scaffold (done ahead of plan),
S2→verified during scaffold, S3→Task 6, S4→Task 3, S5→Task 4, S6→Task 7,
S7→Task 7. Task 5 is new — it addresses hook noise found in the capture, which the
roadmap could not have anticipated.

**Type consistency.** `RunUsage` and `RateLimitInfo` are defined in Task 2 and
consumed by Task 3 under the same names. `consumeStream` (pure) and `runClaude`
(spawning) are distinct exports; tests only touch the pure one.

**No placeholders.** Tasks 1–2 carry complete test code. Tasks 3–7 name exact files,
exact assertions, and exact commit messages.
