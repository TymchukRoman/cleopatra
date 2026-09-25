# Cleopatra

Single-user, self-hosted **personal AI workspace**. Native Windows service, Claude
Code CLI as the engine, Telegram + Discord as the interface, a dark Control UI.

**What it is for (D-49).** Automations that run without being asked, monitoring
that notices things first, and quick access to everything the owner keeps. The
three nouns are **automate, monitor, reach** — a feature that is none of them
needs a reason.

Working in repositories is deliberately not a capability. The registered-repo
tools, the multi-agent crew and the project workspaces were removed (D-148) —
Claude Code itself is the better tool for that work — and effort goes to daily
work.

## Documents — read before changing behaviour

| File | What it governs |
|---|---|
| `docs/cleopatra-decisions.md` | Binding decisions. **Wins on any conflict.** |
| `docs/cleopatra-feature-blueprint.md` | Feature surface |
| `docs/cleopatra-security-concerns.md` | Constraints and threat model |
| `docs/cleopatra-design-requirements.md` | UI/UX and the design system |
| `docs/cleopatra-tech-stack.md` | Stack, topology, enforcement points |
| `docs/build-record.md` | What was built, what is still open, what it taught |
| `docs/spike-findings.md` | Measurements from Phase S. Facts, not intentions |
| `docs/tasks.md` | The task ledger: what was proposed, and how each one ended |

Decisions are referenced as `D-nn` throughout the code and docs. When you change
something a decision governs, update the decision — do not silently diverge.

## Invariants — never violate these

1. **No profile both reads untrusted content and executes on the host.** (D-02)
   This is *the* security model. Everything else supports it.
2. **All capability goes through the gateway MCP server.** Native `Bash`, `Write`,
   `Edit`, `Read`, `Glob`, `Grep`, `WebFetch`, `WebSearch` are denied on every
   runner invocation. (D-31)
3. **Untrusted content leaves the sandbox only as a schema-validated extract.**
   A free-text `summary` field is a smuggling channel — typed fields only. (Concerns §2)
4. **Tier 3 requires the exact payload and an Approve/Deny cartouche.** No Edit, no
   bulk approve. (D-11)
5. **Bind set is exactly loopback + Tailscale**, asserted by interface list. (D-27)
6. **Host control is `child_process` only.** No GUI automation dependency ever
   enters this tree. (D-26)
7. **The browser is never authenticated.** (D-24)
8. **Budgets are turns/tokens/wall-clock, never dollars as a gate.** (D-08)
9. **Secrets never enter prompts or logs.** Pino `redact` is configured at logger
   construction; there is no code path around it. (Concerns §10)
10. **Cleopatra starts with zero credentials.** No module may throw on a missing
    secret — absence is a `CapabilityState`, not an exception. A fresh clone must
    reach a working UI. (D-36, D-37)
11. **There is no `.env`.** Credentials arrive only through the UI or
    `cleo secret set`, into the DPAPI store. (D-39)
12. **Loopback only until a UI password exists.** Tailscale binding is refused
    before then. (D-41)
13. **The state repo is optional.** `LocalOnly` is a supported mode, not a stub;
    never treat "no backups configured" as broken. (D-40)

## Engine facts (verified against `claude` 2.1.241 — re-verify on upgrade)

- **`--max-turns` does not exist.** Turn/token ceilings are enforced by the wrapper
  parsing `stream-json` and killing the child.
- `--effort low|medium|high|xhigh|max` exists — the router maps onto it directly.
- `--strict-mcp-config` is what makes D-31 airtight.
- **The deny list in `runner-settings.json` rots.** It removes every native tool
  by name, and 2.1.241 added `Workflow`, which was then available to every run.
  The runner refuses such a run at `system/init`; `cleo doctor` reports the
  effective toolset so an upgrade is caught before work fails. **Re-run
  `cleo doctor` after every CLI upgrade.**
- **Never use `--bare`** — it forces `ANTHROPIC_API_KEY` auth and breaks the
  subscription login this project depends on. It also drops the MCP config, so a
  `--bare` run has no capability at all (D-31). Nothing in this tree passes it,
  including the local engine.
- **ollama serves an Anthropic-compatible `/v1/messages`**, so `claude` drives
  the local model with nothing but environment — no translation layer. Verified
  live: `--strict-mcp-config --mcp-config` still takes effect, and the
  stream-json shape is identical to the subscription path. `total_cost_usd` is
  still reported there and is pure fiction; a local run reports no cost.
- The stream emits `rate_limit_event` with `{status, resetsAt, rateLimitType}`.
  The quota governor reads window state rather than inferring it.
- Auth is `claude.ai` / pro. `total_cost_usd` *is* reported but is imputed — record
  and display it, never gate on it.

## Conventions

- TypeScript strict ESM, Node 22+ (LTS preferred for the service — see
  `docs/spike-findings.md`).
- `packages/shared` holds types and Zod schemas used by both gateway and UI.
- Unit tests are `packages/*/test/**/*.test.ts(x)`; the end-to-end and browser
  suites are `tests/**/*.test.ts(x)`. `npm test` runs both — including the
  Playwright `axe`, `spacing` and `accessibility` checks, which is why it takes
  minutes. **Keep the `x`**: a `.tsx` test file once reported "no test files
  found" and sat unrun (see `vitest.config.ts`).
- Write the failing test first. Security controls without a test that fails first
  are decoration.
- Pin every dependency to an exact version. Auto-update is off. (Concerns §14)
- Fixtures in `tests/fixtures/stream-json/` are real captured CLI output — use them
  instead of spending quota in tests.

## Install path — keep this working

This is the documented path, so it is the tested path. Run it from a clean clone
periodically rather than trusting it.

```bash
git clone git@github.com:TymchukRoman/cleopatra.git
cd cleopatra
npm run setup          # deps · build · sandbox · link `cleo` · state dirs · self-check
cleo start             # UI at http://127.0.0.1:8787, nothing configured yet
cleo stop              # stop it again
```

`cleo start --detach` starts her in the background; `cleo restart` stops and
replaces her, detached, and proves the successor answered before saying so. Both
are what the Restart button in Settings drives. **`/api/service/*` are session
routes and must never join the run-token set** — a sandboxed run that can restart
the host process is not sandboxed (D-01, D-02).

The CLI reaches a running gateway through `<state>/operator.token`, honoured
only on the workflow routes and only from loopback; it is rotated on every
start and never joins the run-token routes either (D-149).

The sandbox step builds the two images and creates the two Docker networks
(`cleo-broad`, `cleo-allowlist`) that D-02's egress split is made of. It warns
rather than fails when Docker is down — a fresh clone still reaches a working UI
(D-36) — and `cleo doctor` reports a red **Sandbox** line until it has run, so a
missing network cannot hide behind a green Docker check (D-70).

`cleo service install` registers a logon task and writes
`<state>/cleopatra-start.cmd` — an ordinary script, so it also works by hand or
shortcut into `shell:startup`. Its own log is `<state>/logs/startup.log`, which
`cmd` holds open exclusively while she runs; a detached start therefore writes to
`restart.log` instead, and must never be changed to share the other.

## Finishing setup — the three things code cannot do

Everything else is built and tested. These need a human because they need an
account, a file, or elapsed time:

```bash
cleo connect telegram    # @BotFather token + your numeric id, verified live
cleo connect discord     # Developer Portal token, verified live
node scripts/soak.mjs --report   # progress toward Phase 0's uptime gate
```

Calendar needs a Google OAuth project; transcription needs a whisper.cpp model on
disk (`CLEO_WHISPER_MODEL`). Both report `unconfigured` and degrade cleanly until
then — nothing breaks while they are unset. Transcription said this for months
while being wired to nothing; it is real now, and `voice.in` is a capability row
you can see on the Settings screen (D-56).

## Commands

```bash
npm test              # vitest
npm run typecheck     # tsc --build --force
npm run build         # tsc --build
npm run capture       # re-capture stream-json fixtures (costs quota)
npm run cleo -- run "prompt"   # drive the runner directly
cleo run <workflow> --input value   # run one of your workflows through the running gateway (D-149)
cleo workflow list|show|put|validate|rm|runs|versions|restore|schema
```
