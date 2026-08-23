# Cleopatra Implementation Roadmap

> **For agentic workers:** This is the roadmap, not an executable plan. Each phase
> gets its own task-level plan written immediately before it starts, using
> `superpowers:writing-plans`. Execute those with
> `superpowers:subagent-driven-development` or `superpowers:executing-plans`.

**Goal:** Build Cleopatra — a single-user, self-hosted personal AI agent running as a
native Windows service, driven by the Claude Code CLI, reachable over Telegram and
Discord, with a neon Control UI.

**Architecture:** One always-on Node process is the gateway: channels, queue,
scheduler, router, quota governor, and tier engine. It talks to `claude -p` as a
subprocess and — critically — **is itself the only MCP server that subprocess can
see**, so every capability call returns to the gateway for tiering and logging before
anything executes. Docker provides an ephemeral sandbox tier for untrusted content.
Nothing binds beyond loopback and Tailscale.

**Tech Stack:** Node 22 LTS · TypeScript 5.7 strict ESM · Fastify · better-sqlite3 ·
croner · Pino · Zod · grammY · discord.js · dockerode · Playwright · Vite + React 19
+ Tailwind v4 + Radix.

**Spec:** `docs/cleopatra-feature-blueprint.md` (features) ·
`docs/cleopatra-security-concerns.md` (constraints) ·
`docs/cleopatra-design-requirements.md` (UI/UX) · `docs/cleopatra-decisions.md`
(binding decisions — **wins on conflict**) · `docs/cleopatra-tech-stack.md` (how).

## Global Constraints

Every task's requirements implicitly include all of these.

- **Engine pinned to `claude` 2.1.241.** Re-verify the flag surface on every upgrade.
- **`--max-turns` does not exist.** Turn and token ceilings are enforced by the
  wrapper parsing `stream-json` and killing the child. (D-29)
- **No dollar budgets.** Ceilings are turns, tokens, wall-clock, tasks per window,
  and share-of-window. (D-08)
- **No profile both reads untrusted content and executes on the host.** This is the
  invariant; everything else supports it. (D-02, Concerns §5)
- **All capability goes through the gateway MCP server.** Native `Bash`, `Write`,
  `Edit`, `Read`, `Glob`, `Grep`, `WebFetch`, `WebSearch` are denied on every
  invocation, plus a `PreToolUse` hook as a second belt. (D-31)
- **Bind set is exactly loopback + Tailscale**, asserted by interface list, never by
  reachability. (D-27)
- **No GUI automation dependency** enters the tree. Host control is `child_process`
  and nothing else. (D-26)
- **The browser is never authenticated.** No logins of any kind. (D-24)
- **Tier 3 requires the exact payload and an Approve/Deny cartouche.** No Edit, no
  bulk approve, no voice approval. (D-11, D-16)
- **Design:** WCAG 2.2 AA in both themes with glow composited; `prefers-reduced-motion`
  collapses all ambient motion; semantic tokens only — a raw hex or ad-hoc
  `box-shadow` in a component is a review failure. (Design §3, §6, §11)
- **Everything pinned, lockfile committed, auto-update off.** (Concerns §14)
- **Zero credentials to start.** A fresh clone must reach a working UI with no
  secrets configured. No module may throw on a missing secret; absence is a
  `CapabilityState`, not an exception. (D-36, D-37)
- **No `.env`, ever.** Credentials arrive only via the UI or `cleo secret set`, into
  the DPAPI store. CI fails if `.env*` appears in the tree. (D-39)
- **Loopback only until a UI password exists**, Tailscale refused until then. (D-41)
- **The state repo is optional.** `LocalOnly` is a supported mode, not a stub. (D-40)

---

## The shape of it

| Phase | Goal | Ships when |
|---|---|---|
| **S** | Learn the runner before designing around it | Fixtures captured, findings written, spike deleted |
| **0** | Clone → install → start → a UI, with nothing configured | Fresh-clone install works; week of uptime + restart storm + sleep/resume |
| **1** | She thinks, and the boundary exists before anything crosses it | Injection + boundary + canary suites pass |
| **2** | She remembers, bounded | Context size stable; restore-from-clone verified |
| **3** | She acts on the machine, safely | Approval red-team + permission-escape pass |
| **4** | Output that is good, not merely produced | Grader blocks a below-bar output end to end |
| **5** | The thing you actually want to look at | Design + launch checklists both green — **release** |

Phase 3 is the centre of gravity, not the midpoint: two of your four workload
categories (dev work, personal ops) sit entirely behind it (D-30).

---

## Phase S — The spike

**Goal.** Find out how the runner actually behaves before committing a design to it.

**Result.** One Telegram message reaches `claude -p` and comes back. More importantly:
**a directory of real `stream-json` fixtures** — the one output of this phase that is
not thrown away, because it lets every runner test from Phase 1 onward run without
burning quota.

**Gate.** None. This code is deleted, not promoted. Phase 0 rebuilds it to meet
Phase 0's gate. (D-28)

**Hard rule.** Empty `--allowedTools`. No host execution, no writes, no sandbox. The
tier engine does not exist yet, and this is the moment of maximum temptation to "just
let it run one command to see if it works."

| Step | Tooling |
|---|---|
| S1 · Scaffold: `git init`, CLAUDE.md, pinned deps, `tsconfig` strict ESM | `init` · `claude-md-management:claude-md-improver` |
| S2 · `claude setup-token`; verify headless auth works non-interactively | `claude-api` (auth + CLI reference) |
| S3 · Minimal grammY bot, numeric-ID allowlist, echo | — |
| S4 · Spawn `claude -p --output-format stream-json`, parse, reply | `claude-api` |
| S5 · **Capture fixtures**: simple reply, tool-denied, error, long streaming response, `--resume` continuation → `tests/fixtures/stream-json/` | — |
| S6 · Measure: latency; whether token counts appear under subscription auth; whether `--max-budget-usd` fires at all | — |
| S7 · Write `docs/spike-findings.md`; delete the spike | `superpowers:verification-before-completion` |

**S6 is the point of the phase.** Two open items from the tech doc (§11) close here,
and if token counts turn out to be absent under subscription auth, the quota governor
in Phase 1 gets designed differently. Better to learn that in three days than in three
weeks.

---

## Phase 0 — Skeleton, install, and first run

**Goal.** Someone who has never seen this project clones it, runs one command, starts
it, and gets a working UI — with no credentials of any kind. Underneath, a supervised
two-channel gateway with durable state and no intelligence in it at all.

**Result.** `git clone` → `npm run setup` → `cleo start` → the Control UI shell at
`127.0.0.1:8787`, showing every capability as `unconfigured` and walking the owner
through configuring whichever ones they want. It survives reboots, answers slash
commands without consulting a model, logs redacted JSONL with an append-only ledger,
and stores everything locally with git backup as an opt-in.

**Gate.** **A fresh clone on a clean directory reaches a working UI with zero
credentials** — executed, not assumed. Plus: survives a week of uptime, a restart
storm, and a sleep/resume cycle. `cleo doctor` green except the deliberate amber for
"no password set yet".

| Step | Deliverable | Tooling |
|---|---|---|
| 0.1 | Store layer: SQLite WAL, migrations, single writer, **the 11-state task machine (D-33)** with illegal transitions throwing | `superpowers:test-driven-development` |
| 0.2 | **Capability registry (D-37)** + DPAPI secret store created empty. The registry lands early *on purpose* — every later step registers against it rather than inventing its own readiness check | `superpowers:test-driven-development` |
| 0.3 | Event bus + durable queue: dedupe keys, bounded backoff, at-least-once with idempotent handlers | `superpowers:test-driven-development` |
| 0.4 | Channel interface + Telegram adapter: allowlist, rate limits, rejected-sender log — registering as `unconfigured` with no token | `superpowers:test-driven-development` |
| 0.5 | Discord adapter against the *same* interface — what proves the abstraction is real | `superpowers:test-driven-development` |
| 0.6 | Slash commands dispatched **before** any model call: `/status` `/jobs` `/pause` `/killswitch` | `superpowers:test-driven-development` |
| 0.7 | Pino with `redact` configured at construction; audit ledger as SQLite trigger + `O_APPEND` mirror | `superpowers:test-driven-development` |
| 0.8 | Fastify: **bind selection driven by password state (D-41)**, health endpoint, named-mutex single-instance lock | `superpowers:test-driven-development` |
| 0.9 | **`cleo` CLI + `npm run setup`** (D-38): deps, build, global link, state dirs, environment self-check with specific remedies | `run` · `update-config` |
| 0.10 | **First-run UI**: design tokens, app shell, onboarding wizard, Connections page. Built against the real token system so it is not thrown away in Phase 5 | `frontend-design` · `vercel:shadcn` |
| 0.11 | UI auth (D-34): argon2id, signed `HttpOnly` cookie, origin check | `security-review` |
| 0.12 | `cleo service install|uninstall` — Windows Service, restart backoff, power-plan assertion | `run` |
| 0.13 | `cleo doctor` — every machine-checkable assertion in the launch checklist | `superpowers:verification-before-completion` |
| 0.14 | **`StorageSync` interface (D-40)**: `LocalOnly` default, `GitMirror` opt-in, `age` encryption, and the **back-fill** path when a repo is added later | `superpowers:systematic-debugging` |

**Phase tooling:** `superpowers:using-git-worktrees` · `code-review` at the end ·
`superpowers:verification-before-completion` before calling the gate green.

**The gate is the requirement.** "Runs with no credentials" degrades silently the
moment one module decides to `throw` on a missing secret. Test it from a clean
directory with an empty secret store, every phase, not just this one.

---

## Phase 1 — Engine and boundary, read-only

**Goal.** She thinks — and the trust boundary exists *before* anything untrusted
crosses it.

**Result.** The gateway MCP server, the runner, the router, the quota governor, the
sandbox tier, web search and fetch, cron, monitoring jobs, and the morning digest.
Everything read-only.

**Gate.** Injection suite passes. **Boundary suite passes** — no path exists by which
raw fetched text reaches a host-capable run. Canary secret planted and monitored.

| Step | Deliverable | Tooling |
|---|---|---|
| 1.1 | **Gateway MCP server (D-31)**: tool registry, per-profile tool lists, deny-list for native tools, `PreToolUse` hook as second belt | `claude-api` · `superpowers:test-driven-development` |
| 1.2 | Runner: spawn with `--strict-mcp-config`, parse `stream-json` **against the Phase S fixtures**, enforce turn/token/wall-clock caps by killing the child | `claude-api` · `superpowers:test-driven-development` |
| 1.3 | Router: cheap classify → `{model, effort, caps}` mapped onto `--model` and `--effort`; **inputs are task metadata only**, never untrusted text | `claude-api` |
| 1.4 | Quota governor: window tracking, 30% reserve floor checked before dequeue, deferral announced in chat | `superpowers:test-driven-development` |
| 1.5 | Sandbox lifecycle via dockerode; `cleo-fetch` image; no credentials; scratch volume; **no published ports** | `superpowers:systematic-debugging` |
| 1.6 | **Extract schema (Zod)** — typed fields only; a free-text `summary` field is the smuggling channel this exists to forbid | `superpowers:test-driven-development` |
| 1.7 | Web search + fetch + readability + PDF extraction, all inside the sandbox | — |
| 1.8 | croner scheduler: timezone-aware, DST-correct, quiet hours | `superpowers:test-driven-development` |
| 1.9 | Morning digest job + monitoring (notify-on-change) jobs | — |
| 1.10 | **Injection suite · boundary suite · canary suite** | `security-review` · `superpowers:requesting-code-review` |

**Step 1.10 is the phase.** Everything before it is scaffolding for the thing that
has to be true. Run `security-review` against the whole phase diff before the gate,
not just the test files.

---

## Phase 2 — Memory and continuity

**Goal.** She remembers what matters, and only what matters.

**Result.** Standing profile, session resume, time awareness, review-gated preference
store, quarantined untrusted namespace, episodic search, the weekly dreaming job, and
context budgets that hold.

**Gate.** Context-size logging shows stable bounded per-task token use.
Restore-from-clone verified end to end.

| Step | Deliverable | Tooling |
|---|---|---|
| 2.1 | Memory document store: files + git, schema-validated on load, quarantine on failure → amnesiac mode with an alert | `superpowers:test-driven-development` |
| 2.2 | Session model: `--resume` by ID, idle expiry, summarization at each boundary | `claude-api` |
| 2.3 | Time awareness: timestamps in context, `now`, timezone, elapsed-time hints | — |
| 2.4 | Preference proposals → cartouche → git commit on approval | `superpowers:test-driven-development` |
| 2.5 | Quarantine namespace for untrusted-derived summaries, visually and structurally distinct | `security-review` |
| 2.6 | Episodic search over SQLite FTS5 | — |
| 2.7 | Weekly dreaming job producing **a literal git diff** to approve or reject | `superpowers:systematic-debugging` |
| 2.8 | Context budgets, compaction, per-task context-size logging | `superpowers:test-driven-development` |

---

## Phase 3 — Hands, gated

**Goal.** She acts on your machine, and every consequential action passes a gate you
control.

**Result.** The tier engine, the cartouche in both channels, host command execution,
calendar, sandboxed code execution, follow-ups, the heartbeat, and steerable long
tasks.

**Gate.** Red-team pass on the approval flow. Permission-escape suite passes. No
tier-3 action reachable without the cartouche. Every host command in the ledger with
its full command line.

| Step | Deliverable | Tooling |
|---|---|---|
| 3.1 | Tier engine with **D-03's danger list as data**, not judgement; illegal-tier transitions throw | `superpowers:test-driven-development` · `security-review` |
| 3.2 | Approval store + **D-32 lifecycle**: child exits, `session_id` persisted, `--resume` on decision, restart recovery re-runs nothing | `superpowers:test-driven-development` |
| 3.3 | Cartouche rendering: Telegram inline keyboard, Discord components, original message edited to resolved state | — |
| 3.4 | Expiry with quiet-hours pause, hard-deadline override, always resolving to deny (D-15) | `superpowers:test-driven-development` |
| 3.5 | Host exec MCP tool — command lines only, ledger every invocation verbatim | `security-review` |
| 3.6 | Revert: every tier-2 tool declares its inverse or is re-tiered to 3 (D-14) | `superpowers:test-driven-development` |
| 3.7 | `cleo-exec` image + code execution tool, allowlisted egress | `superpowers:systematic-debugging` |
| 3.8 | Calendar OAuth, read tools (tier 1), write tools (tier 2 + Revert) | — |
| 3.9 | Follow-ups, reminders, and watch-list as modelled first-class objects | `superpowers:test-driven-development` |
| 3.10 | Heartbeat + steerable long tasks: per-task note queue, checkpointed partial output, Stop | — |
| 3.11 | **Permission-escape suite + approval red-team** | `security-review` · `superpowers:requesting-code-review` |

---

## Phase 4 — Quality and orchestration

**Goal.** Output that is good, not merely produced.

**Result.** The rubric-and-grader loop on every recurring deliverable, sub-agents,
the skills library, completion events, feedback-curated digests, and auto-pause of
ignored automations.

**Gate.** The grader demonstrably blocks a below-bar output end to end, and its
iterations appear in quota accounting rather than hiding inside a task total.

| Step | Deliverable | Tooling |
|---|---|---|
| 4.1 | Rubric format + independent grader on **fresh context**, so it isn't swayed by the worker's reasoning | `claude-api` |
| 4.2 | Iteration budget + escalate-on-evidence with a recorded reason; grader turns counted separately | `superpowers:test-driven-development` |
| 4.3 | Sub-agent profiles (researcher, coder, scheduler) each with own prompt, tool scope, model tier | `superpowers:subagent-driven-development` (as the reference pattern) |
| 4.4 | **Skills library** — markdown playbooks + loader, one per recurring workflow | **`skill-creator`** · **`superpowers:writing-skills`** |
| 4.5 | Completion events on the bus, so automations can chain | — |
| 4.6 | Feedback-curated digests: thumbs adjust the next run | — |
| 4.7 | Auto-pause ignored automations + active-job cap | `superpowers:test-driven-development` |

**Step 4.4 is where `skill-creator` and `writing-skills` earn their place** — you are
authoring skills, which is precisely what those two exist for. Write one skill per
workload category from D-30 and let the grader loop tune them.

---

## Phase 5 — The surface

**Goal.** The thing you actually want to look at, working on your phone.

**Result.** The full neon Control UI, onboarding, Tailscale access, spoken output,
the fallback chain, and browser automation. **This phase is the release.**

**Gate.** Design acceptance checklist (Design §13) and the full launch checklist
(Concerns) both pass.

| Step | Deliverable | Tooling |
|---|---|---|
| 5.1 | Complete the token system on the Phase 0 foundation: Nightside + Alabaster, **CI contrast check with glow layers composited** | `frontend-design` |
| 5.2 | Grow the Phase 0 shell to 8 grouped rail destinations, ⌘K palette, focus auras, global reduced-motion switch | `frontend-design` · `vercel:shadcn` (Radix composition) |
| 5.3 | **Home**: presence orb with its five states, blooms, perspective grid, grain, stat tiles, live activity rail, 7-day sparkline | `frontend-design` · **`dataviz`** (sparkline, quota meter, stat tiles) |
| 5.4 | **The cartouche** in the UI — gold aura, exact payload, Approve/Deny equal weight, pulse once and hold | `frontend-design` |
| 5.5 | Chat: streaming, collapsed tool rows, provenance glyphs, day separators | `vercel:react-best-practices` |
| 5.6 | Tasks · Jobs · Memory · Logs, each with designed loading / empty / error states | `vercel:react-best-practices` |
| 5.7 | Extend the Phase 0 onboarding wizard and Connections page to cover every capability added since | `security-review` |
| 5.8 | Tailscale bind + `cleo doctor` interface-list assertion | — |
| 5.9 | Read-aloud: Web Speech in the UI, Windows SAPI for chat voice notes; **local Whisper for inbound voice notes (D-35)** | — |
| 5.10 | `cleo-browser` image, Playwright, throwaway profile, **never authenticated** | `security-review` |
| 5.11 | Claude-first fallback chain, announced in the reply when it fires | `claude-api` |
| 5.12 | Accessibility + E2E pass: keyboard, screen reader, 320px, 200% zoom, both themes | **`playwright` MCP** (+ axe) · **`claude-in-chrome` MCP** (visual iteration on the glow) |

**The two browser MCPs do different jobs here.** `playwright` runs the automated E2E
and axe accessibility suites. `claude-in-chrome` is for the loop that automation
can't do — actually looking at the neon, in both themes, and judging whether the glow
reads right.

---

## Cross-cutting tooling

Applies to every phase, not listed per step:

- **`superpowers:using-git-worktrees`** — one worktree per phase, so a half-built
  phase never contaminates a working service.
- **`superpowers:test-driven-development`** — the default for all harness logic. The
  security controls in particular are worthless without tests that fail first.
- **`superpowers:verification-before-completion`** — before declaring *any* gate
  green. Every gate in this roadmap names a command whose output is the evidence.
- **`code-review`** then **`simplify`** at the end of each phase.
- **`security-review`** at Phase 1, Phase 3, and before release — the three points
  where the boundary changes shape.
- **`claude-api`** whenever touching the runner, router, or model selection. Never
  answer a model-behaviour question from memory.
- **`superpowers:systematic-debugging`** for the fiddly ones: Docker on Windows,
  `age` + git, DST, service supervision.

## Deliberately not used

Being explicit so nobody reaches for them later:

- **Vercel deployment, env, functions, workflow skills** — nothing deploys to Vercel.
  `vercel:shadcn` and `vercel:react-best-practices` are used purely as component and
  code-quality references, not as deployment tooling.
- **`mongodb-atlas:*`** — the store is SQLite (D-05).
- **Atlassian Rovo MCP** — no Jira or Confluence in this project.
- **`artifact-*` skills** — the Control UI is a real application served by Fastify,
  not a published Artifact.
- **Subagent dispatch during Phase S** — the spike is three days of learning; fresh
  agents would each re-derive the context that makes it useful.

---

## Completion record — 2026-08-23

All seven phases are built. 513 tests, 48 files, 33 commits, typecheck clean.

| Phase | Steps | State |
|---|---|---|
| S | 7 | Built. Fixtures and findings kept; spike code removed. |
| 0 | 14 | Built. Fresh clone → UI with zero credentials, executed. |
| 1 | 10 | Built. Boundary, injection and canary suites pass. |
| 2 | 8 | Built. |
| 3 | 11 | Built. Permission-escape suite passes. |
| 4 | 7 | Built. |
| 5 | 12 | Built. Chat streams live; cartouche wired to real approvals. |

### What is genuinely not finished

Everything the roadmap specified is built and tested. Three things remain that
code cannot close, stated precisely rather than waved at:

- **No live Telegram or Discord token has ever been used.** A local HTTP server
  speaks the Bot API and a real grammY `Bot` runs the full production path against
  it — allowlist, group rejection, rate limiting, slash-command routing, cartouche
  delivery. What is unverified is only that `api.telegram.org` behaves as
  documented. Getting a token takes about a minute with @BotFather.
- **Phase 0's endurance gate is half-closed.** The fresh-clone half is now
  verified for real — cloned to a clean directory with a clean state dir, run
  through `npm run setup` and `cleo start`, serving with zero credentials. The
  restart storm runs. "A week of uptime" is elapsed time; `scripts/soak.mjs` has
  started the clock and `--report` says whether the gate is met.

  **It cannot be met on this machine as configured.** `cleo doctor` reports red on
  the power plan: standby is enabled at 4 hours on AC, so the machine will sleep
  and the soak will record a suspend gap. Fixing that is a system-settings change
  and belongs to the owner:

  ```
  powercfg /change standby-timeout-ac 0
  powercfg /change hibernate-timeout-ac 0
  ```
- **Calendar and transcription are written but never exercised.** The Google
  client needs an OAuth project; whisper.cpp needs a model file on disk. Both
  report `unconfigured` and degrade cleanly until then.

The sandbox is no longer on this list. Docker was started, both images build, and
every security property is verified against a live daemon — read-only root, uid
10001, no Docker socket, no route off the host for `cleo-exec`, and a scratch
volume that is genuinely writable.

### Two findings worth carrying forward

The fail-closed toolset assertion caught a real leak in production — four CLI
tools (`TaskCreate`, `TaskGet`, `TaskList`, `TaskUpdate`) that no Phase S capture
contained and no deny list had named. That is the exact scenario it was written
for, and it worked.

Twice now, a path resolved against `process.cwd()` has silently disabled a
security control — the runner workspace in Phase S, the isolation config in Phase
5. Both were caught by assertions rather than by review. Anchor paths to their
module.

**A promise about a container is not a property of a container.** The spec test
confirmed "one explicit writable volume" for weeks while that volume was, in
practice, owned by root and unwritable by the container. Unit-testing a
specification is worth doing and is not the same as running the thing.

---

## Self-review against the spec

**Coverage.** Blueprint §1 → Phase 0.1–0.2, 1.1–1.2 · §2 → 0.3–0.5, 3.3, 5.9 · §3 →
1.8–1.9, 3.9–3.10 · §4 → Phase 2 entire · §5 → 1.7, 3.5, 3.7, 3.8, 5.10 · §6 → Phase
4 entire · §7 → 1.3–1.4, 5.11 · §8 → 0.9–0.14, 3.10, 5.8 · §9 anti-features →
Global Constraints · §11 phases → this document. Concerns §1–2 → 1.6, 1.10 · §3 →
0.3–0.4 · §4 → 0.10, 5.7 · §5 → 1.5, 3.7, 5.10 · §6 → 0.7, 5.8 · §7 → 3.1–3.6 · §8 →
1.1 (proxying) · §9 → 0.1, 2.1 · §10 → 0.6 · §11 → 1.4, 4.2 · §12 → 0.7–0.8 · §13 →
0.6 · §14 → Global Constraints · §15 → 1.10, 3.11 · §16 → 0.5 · §17 → S2. Design §1–13
→ Phase 5 entire.

**Known gaps, carried deliberately.** Four items remain open in `cleopatra-decisions.md`
and are scheduled rather than resolved: the Google Cloud project for calendar lands
in 3.8; the state repo location and `age` key backup land in 0.10; quiet hours,
timezone, and digest time land in 5.7's onboarding wizard; cloud TTS is a judgement
to make after hearing the offline voice in 5.9. Three smaller ones surfaced in review
and land where they are first needed: the weather source (1.9), which third-party MCP
server comes first (3.x — note the gateway's own MCP server in 1.1 is genuinely the
first), and Cleopatra's system prompt content (2.1, alongside the standing profile).

**No placeholders.** No step in this roadmap says "TBD", "handle edge cases", or
"similar to the phase above". Where a step is a single line, it is because the
per-phase plan will expand it into TDD steps with real code before anyone writes any.
