# Cleopatra — Technical Stack & Topology

The concrete build: language, runtime, libraries, process topology, data layout, and
where each rule from the other documents is actually enforced. Decisions recorded
here are justified in `cleopatra-decisions.md`; this file says *how*.

Target host: **Windows 11**, native Node process supervised as a Windows Service,
with Docker Desktop providing the sandbox tier (D-01, D-02).

---

## 1. Shape of the system

```
                          Windows 11 host
 ┌───────────────────────────────────────────────────────────────────┐
 │                                                                   │
 │  cleopatra-gateway   —   Node 22 LTS, one process, Windows Service│
 │  ┌─────────────────────────────────────────────────────────────┐  │
 │  │ channels/   Telegram (grammY)   ·   Discord (discord.js)    │  │
 │  │ http/       Fastify + ws, bound 127.0.0.1:8787 only         │  │
 │  │ bus/        typed in-process pub/sub                        │  │
 │  │ queue/      SQLite-backed, at-least-once, idempotent        │  │
 │  │ sched/      croner — timezone-aware, DST-correct            │  │
 │  │ router/     model + effort selection (cheap, bounded)       │  │
 │  │ runner/     spawns `claude -p`, parses stream-json          │  │
 │  │ quota/      per-window governor; warns, refuses on rejected │  │
 │  │ tiers/      tier engine · approval store · audit ledger     │  │
 │  │ store/      better-sqlite3, WAL, single writer              │  │
 │  │ sync/       simple-git + age → private GitHub repo          │  │
 │  └─────────────────────────────────────────────────────────────┘  │
 │          │                                    │                   │
 │  spawn   │                          dockerode │                   │
 │          ▼                                    ▼                   │
 │  ┌──────────────────────┐   ┌──────────────────────────────────┐ │
 │  │  claude CLI          │   │  Docker Desktop                  │ │
 │  │  profile: owner-work │   │  ┌────────────────────────────┐  │ │
 │  │  host exec ....  yes │   │  │ untrusted-read   (fetch)   │  │ │
 │  │  untrusted in ... no │   │  │ sandbox-exec     (py/node) │  │ │
 │  │  local apps .... yes │   │  │ browser          (pw+chr)  │  │ │
 │  └──────────────────────┘   │  │  no creds · no host mount  │  │ │
 │                             │  │  ephemeral, one per task   │  │ │
 │                             │  └────────────────────────────┘  │ │
 │                             └──────────────────────────────────┘ │
 └───────────────────────────────────────────────────────────────────┘
        │                          │                       │
        │ outbound only            │ outbound only         │ outbound only
        ▼                          ▼                       ▼
  Telegram · Discord        api.anthropic.com      github.com (private)
```

**The load-bearing line in that diagram** is the one between the two boxes at the
bottom. Nothing that arrives from the network as content ever executes on the left.
`untrusted-read` returns a structured extract; the extract is what an `owner-work`
run may see. Raw fetched text reaching a host-exec run is the single failure that
compromises everything, which is why it gets its own test suite (§10).

---

## 2. Runtime & language

**Node 22 LTS + TypeScript 5.7, `strict` everywhere, ESM.**

The gateway is subprocess orchestration and I/O — spawn a CLI, wait seconds, parse
JSON, write a row, push a message. There is no compute-bound path anywhere in it, so
runtime throughput is not a selection criterion; ecosystem fit is. Three things
pointed at TypeScript:

- **grammY** (Telegram) and **discord.js** (Discord) are the strongest clients for
  their platforms in any language, and both are TypeScript-native. D-10 makes both
  mandatory from Phase 0.
- The **Claude Agent SDK** — the blueprint's stated upgrade path from the CLI —
  ships for TypeScript and Python only. Choosing Go or Rust closes that door.
- The Control UI is a web app regardless. One language means shared types between
  gateway and UI, one toolchain, one test runner.

**Not Bun**, despite the speed: concerns §12 and §14 ask for a supervised, pinned,
crash-resistant long-running daemon, and Node LTS has the deeper track record for
exactly that. Revisit later; the code is portable.

**Not Go**, which would be the better daemon language in isolation — but it would
mean shelling out to the CLI forever, hand-rolling both channel clients, and running
a second toolchain for the UI. The daemon-reliability gap is closable with
supervision and locking (§6); the ecosystem gap is not.

---

## 3. Dependencies

Every one is pinned to an exact version with a lockfile; auto-update is off
(concerns §14, §8).

### Gateway

| Concern | Choice | Why this one |
|---|---|---|
| HTTP + WS | `fastify` 5 + `@fastify/websocket` | Schema-validated routes (feeds the §9 validate-on-load rule), first-class plugin scoping, mature WS for log tail and response streaming |
| Database | `better-sqlite3` | Synchronous API makes "single writer per store" (concerns §9) a property of the driver rather than a discipline; WAL mode; one file; no service |
| SQL layer | `drizzle-orm` + `drizzle-kit` | Typed queries, real migrations, plain SQL escape hatch. Optional — raw SQL + Zod is a legitimate alternative |
| Scheduling | `croner` | Timezone-aware and DST-correct by design, zero dependencies. Concerns §12's "DST bugs mean 5 a.m. wake-ups" is the requirement it was built for |
| Logging | `pino` + `pino-roll` | JSONL natively; **`redact` paths run before write**, which is literally concerns §10's "redact in the logging layer, before write, not after" |
| Validation | `zod` | Config, task payloads, tool arguments, state-on-load, memory documents |
| Telegram | `grammY` | Best TS types, composable middleware, rate-limit and auto-retry plugins |
| Discord | `discord.js` 14 | Gateway websocket (no public endpoint — D-13), buttons/components for the cartouche |
| Containers | `dockerode` | Ephemeral container per task, resource limits, no shell-out to the `docker` CLI |
| Browser | `playwright` | Runs in its own container image with its own profile; never the owner's Chrome (blueprint §10, concerns §5) |
| Git sync | `simple-git` | Commit, push, and conflict detection against the private repo |
| Encryption | `age` binary, pinned | Snapshot encryption for the ciphertext tier (D-06). Shelling out to the reference implementation beats a JS reimplementation for something holding everything |
| HTTP client | `undici` | Explicit per-request timeouts — concerns §12 "timeouts on everything" |
| Readability | `@mozilla/readability` + `jsdom` | Readable-content extraction for fetched pages (blueprint §5). Runs **inside** `untrusted-read` |
| PDF text | `pdfjs-dist` | Same container, same rule |
| Service wrap | `node-windows` (or NSSM) | Windows Service registration, restart policy, event-log integration |
| Spoken output | Windows `System.Speech` via PowerShell | Offline, no third party, no API key. Only needed server-side to produce an audio file for a chat voice note; the Control UI speaks via the browser's Web Speech API and needs nothing at all (D-23) |
| Host control | `node:child_process` | **The whole of it.** No `pywinauto`, no AutoHotkey, no UIAutomation bindings — D-26 forbids GUI automation, so host control is spawning command lines and nothing else. The absence of these dependencies is a design guarantee, not an oversight |

### Control UI

| Concern | Choice | Why this one |
|---|---|---|
| Build | `vite` 6 | Instant HMR; SPA output served as static files by Fastify, so there is exactly **one** server process |
| Framework | `react` 19 + TS | — |
| Routing / data | TanStack Router + TanStack Query | Typed routes; query invalidation over websocket events |
| Styling | Tailwind CSS v4 | `@theme` compiles straight to CSS custom properties — the semantic-token contract in design §11 becomes the actual implementation, not a parallel system |
| Primitives | Radix UI | Focus management, ARIA, dialog/popover semantics for free. Restyled completely — nothing ships looking like a default |
| Icons | `lucide-react` | Named in design §2 |
| Motion | `motion` (Framer successor) | Declarative, and its reduced-motion hooks make D-19 rule 2 cheap to honour globally |
| Charts | hand-rolled SVG, `visx` if needed | Sparklines and meters need per-element glow control that a chart library fights |
| Fonts | Cinzel · Inter · JetBrains Mono, **self-hosted** | No CDN: works offline and emits no third-party request from a private dashboard |

### Testing

`vitest` (unit) · `playwright` + `@axe-core/playwright` (UI and accessibility) ·
a custom runner for the injection and permission-escape suites (concerns §15).

---

## 4. Data architecture

Three tiers, split by what it costs to lose them (D-07).

```
  DURABLE          profile.md · skills/*.md · jobs/*.json
                   memory/*.md · audit-ledger.jsonl
                   → SQLite + local files  [+ git plaintext, if a repo is set]

  OPERATIONAL      tasks · sessions · messages · approvals
                   job_runs · quota_ledger · rejected_senders
                   → SQLite                [+ git age-encrypted snapshots, if set]

  EPHEMERAL        assembled context · fetch cache · scratch
                   container volumes · streaming buffers
                   → local disk, %LOCALAPPDATA%, never backed up
```

**The git layer is optional (D-40).** One `StorageSync` interface, two
implementations: `LocalOnly` (reports `unconfigured`, stores nothing remotely) and
`GitMirror`. `LocalOnly` is the default and a complete, supported mode — the UI says
"backups off", never "backups broken". Adding a repo later must **back-fill**
existing state rather than starting history from that moment; that back-fill is the
case most likely to be written wrong, so it gets its own test.

### SQLite

One file, WAL mode, `foreign_keys=ON`, opened by the gateway process only.
Everything else goes through the store module — which is what makes concerns §9's
"single writer per store" true rather than aspirational.

Core tables: `tasks`, `task_steps`, `sessions`, `messages`, `jobs`, `job_runs`,
`approvals`, `memory_docs`, `memory_proposals`, `quota_windows`, `audit_ledger`,
`channel_events`.

`audit_ledger` is **append-only and enforced** — an `AFTER UPDATE`/`AFTER DELETE`
trigger that raises, plus a mirrored JSONL file the gateway opens `O_APPEND` and
never rewrites. Concerns §13 asks for a ledger the agent process cannot rewrite;
the trigger is what makes that more than a naming convention.

### Git layer

```
cleopatra-state/            (private GitHub repo)
├── profile.md              plaintext — you write it, she reads it
├── skills/*.md             plaintext — markdown playbooks
├── jobs/*.json             plaintext — scheduled job definitions
├── memory/
│   ├── preferences.md      plaintext — learned, review-gated
│   └── quarantine/*.md     plaintext — untrusted-derived, namespaced
├── config/*.json           plaintext — secrets excluded, verified by doctor
└── vault/
    ├── snapshots/*.age     ciphertext — SQLite snapshots
    ├── transcripts/*.age   ciphertext — conversation history
    └── ledger/*.age        ciphertext — audit ledger exports
```

The plaintext tier is committed on change, which makes the weekly "dreaming"
consolidation (blueprint §4) a literal git diff the owner approves. The ciphertext
tier is snapshotted on a schedule.

**The `age` private key lives outside the repo**, is backed up somewhere the repo is
not, and appears in the revocation runbook (concerns §4, §16). A repo you can clone
but not decrypt is the entire point; a key committed next to the ciphertext deletes
it.

**Retention is enforced pre-commit, not post-hoc.** Git history is permanent, so
anything past the retention window must be dropped *before* it is ever committed —
snapshot exports are filtered at generation time. This is the one place where the
git layer is strictly worse than a database, and the mitigation has to be built in
from the first commit rather than retrofitted.

---

## 5. Sandbox topology

Three images, all ephemeral, all created per task and destroyed after (concerns §5).

| Image | Contains | Network | Mounts |
|---|---|---|---|
| `cleo-fetch` | undici, readability, jsdom, pdfjs | broad egress, **no credentials** | one writable scratch volume |
| `cleo-exec` | Python 3.12, Node 22, common libs | allowlist only | task input (ro) + output (rw) |
| `cleo-browser` | Playwright + Chromium, dedicated profile | broad egress, **no credentials** | one writable scratch volume |

Every one: non-root user, `--read-only` root filesystem, `--cap-drop=ALL`,
`--security-opt no-new-privileges`, memory/CPU/pids limits, **no Docker socket
mount, ever**, no bind mount of any host path outside the task's own directory.

Egress differs deliberately by image, and that difference *is* the security model:
`cleo-fetch` and `cleo-browser` must reach arbitrary hosts to do their job, so they
are given no credentials and their output is treated as tainted. `cleo-exec` may
hold task data, so its network is default-deny. Concerns §5 asks for one egress
allowlist; a single uniform allowlist is impossible alongside web browsing, and
splitting it per profile is how both requirements survive.

---

## 6. Process, supervision & Windows specifics

The concerns doc was written in Linux vocabulary. Equivalents:

| Concerns doc says | On Windows |
|---|---|
| systemd unit, `Restart=on-failure` | Windows Service via `node-windows`/NSSM, restart-on-failure with backoff |
| `MemoryMax=`, `CPUQuota=` | Job Object limits, or run under a Windows Job with memory caps |
| `NoNewPrivileges=true` | Service account without `SeDebugPrivilege`; UAC not elevated |
| `chmod 600` on secrets | NTFS ACL: owner-only, inheritance disabled — `icacls` verified by `cleo doctor` |
| Secrets in `pass` / keychain | **Windows DPAPI** (`CryptProtectData`, user scope) — ciphertext undecryptable by any other account on the box |
| `ss -tlnp` | `Get-NetTCPConnection -State Listen` — `cleo doctor` asserts the bind set is exactly loopback + the Tailscale interface (D-27) |
| VPN for remote access | Tailscale on Windows; the gateway binds its interface explicitly rather than `0.0.0.0`, which would also work from the phone and hide the mistake |
| Wipe and rebuild in 15 min | `docker compose` for images + `git clone` of state + `age` key from offline backup |

**Additional Windows-specific requirements, all `cleo doctor` checks:**

- **Power policy asserts never-sleep, never-hibernate.** D-01's biggest operational
  risk is a laptop lid closing at midnight and the digest never arriving. `cleo doctor`
  reads the active power scheme and fails amber if standby is enabled.
- **Single-instance lock** via a named mutex, not a PID file — survives the
  double-service-registration mistake that concerns §12 warns about.
- **Windows Defender exclusion** for the sandbox scratch volumes, or every container
  write gets scanned and throughput collapses. Documented, not silently added.
- **Long-path support** enabled; Playwright and node_modules both hit `MAX_PATH`.

---

## 7. Control UI — implementing the neon system

The visual specification lives in `cleopatra-design-requirements.md` §2. The
techniques it needs:

- **Aura** — layered `box-shadow` / `filter: drop-shadow` in lapis or gold. Painted
  *behind* content, never on text that must meet contrast (D-19 rule 1).
- **Bloom** — large soft `radial-gradient` fields on a fixed background layer,
  parallax-free, cheap to composite.
- **Orb** — the presence element. Nested radial + conic gradients with CSS
  animations, not canvas: cheaper, GPU-composited, and a single
  `@media (prefers-reduced-motion: reduce)` block freezes it.
- **Particles** — one `<canvas>`, capped particle count, `requestAnimationFrame`
  paused when the tab is hidden and when reduced-motion is set.
- **Sweep** — animated `linear-gradient` background-position on meters and cards.
- **Grain** — a small inline SVG `feTurbulence` overlay at very low opacity. Does
  real work: it kills the banding that large dark gradients produce on 8-bit panels.

**Token discipline survives the redesign.** Tailwind v4's `@theme` emits CSS custom
properties, so every glow, gradient stop, and halo is a named token
(`--glow-lapis-halo`, `--bloom-gold-core`) and the theme switch stays a token swap.
Raw hex in a component is a review failure, exactly as before.

**Contrast is verified in CI**, per theme, per token pair, with the glow layers
composited — a halo behind text changes the effective background, and the check has
to see what the eye sees.

---

## 8. Project layout

```
cleopatra/
├── docs/                       these four documents
├── packages/
│   ├── gateway/
│   │   └── src/
│   │       ├── channels/       telegram/  discord/  shared iface
│   │       ├── http/           routes, ws, static UI serving
│   │       ├── bus/            typed event bus
│   │       ├── queue/          durable queue, dedupe, backoff
│   │       ├── sched/          croner jobs, quiet hours, DST
│   │       ├── router/         model + effort selection
│   │       ├── runner/         claude CLI spawn, stream-json parse
│   │       ├── quota/          per-window governor; warns, refuses on rejected
│   │       ├── tiers/          tier engine, approvals, audit
│   │       ├── sandbox/        dockerode lifecycle, 3 images
│   │       ├── memory/         stores, proposals, dreaming job
│   │       ├── store/          sqlite, migrations, single writer
│   │       ├── sync/           StorageSync: LocalOnly | GitMirror
│   │       ├── secrets/        DPAPI store, written only via UI or `cleo secret`
│   │       ├── capabilities/   the registry — one source of truth for readiness
│   │       ├── cli/            `cleo` subcommands
│   │       └── doctor/         all deployment assertions
│   ├── ui/                     vite + react control UI
│   └── shared/                 types, zod schemas, tokens
├── sandbox/                    3 Dockerfiles + compose
├── tests/
│   ├── unit/
│   ├── e2e/
│   ├── injection/              concerns §2 + §15 adversarial suite
│   └── golden/                 fixed tasks, expected-shape outputs
└── scripts/                    setup, install-service, killswitch, capture-fixtures
```

---

## 8a. Installation, the CLI, and starting with nothing

**The documented path, which is therefore the tested path:**

```bash
git clone git@github.com:TymchukRoman/cleopatra.git
cd cleopatra
npm run setup          # deps · build · link `cleo` · create state dirs · self-check
cleo start             # gateway up; UI at http://127.0.0.1:8787
```

`npm run setup` is where environment problems surface loudly instead of at 3 a.m.:
Node major version (warn on a non-LTS line), `claude` on PATH and its version, Docker
reachable, long-path support, and the state directory created with an owner-only ACL.
It fails with a specific remedy, never a stack trace.

`cleo` is exposed via a `bin` entry and linked globally by setup. Subcommands:
`start`, `stop`, `status`, `doctor`, `run`, `secret`, `logs`,
`service install|uninstall`.

**Starting with nothing configured (D-36) is a design constraint, not a nicety.**
The gateway boots, opens SQLite, binds loopback, serves the UI, and every capability
reports `unconfigured`. Concretely it forbids a pattern that would otherwise appear
everywhere:

```ts
// NO — this is how a project ends up unable to start.
const token = requireSecret('TELEGRAM_BOT_TOKEN');

// YES — absence is a state, not an exception.
const telegram = capabilities.get('channel.telegram');
if (telegram.status !== 'ready') return;
```

`packages/shared` exports `CapabilityState`; the gateway owns the one registry; the
UI and `cleo status` both render it. A capability deciding its own readiness anywhere
else is a bug — it is a place where "runs with nothing configured" can quietly stop
being true.

**Secrets** live in a DPAPI-backed store created empty on first run, written only
through the UI or `cleo secret set` (D-39). **There is no `.env` and no
`.env.example`** — a template that gets filled in is a template that gets committed.

---

## 9. Where the rules are actually enforced

The point of this table is that none of these live in a prompt.

| Rule | Document | Enforced by |
|---|---|---|
| Read/act separation | Concerns §2 | `sandbox/` profile boundary — `untrusted-read` has no host-exec tool bound at all |
| No auto-execution from inbound content | Concerns §2 | `channels/` marks non-owner messages `trusted: false`; queue refuses to schedule tool-capable tasks from them |
| Numeric-ID allowlist | Concerns §3 | `channels/*/auth.ts`, before any handler runs |
| Slash commands bypass the model | Blueprint §2 | `channels/commands.ts` — dispatched pre-runner, works when the model is down |
| Tier 3 needs exact-payload approval | Concerns §7, D-03 | `tiers/engine.ts` — the runner cannot emit a tier-3 effect, only an approval request |
| Scoped tools, default deny | Concerns §7 | `runner/profiles.ts` builds `--allowedTools` per profile; no profile grants bare `Bash` |
| Quota warn-not-block | D-09 | `quota/governor.ts` — per-window; only `rejected` refuses. Local engine skips it entirely (`agent.ts`) |
| Turn / token / wall-clock caps | D-08, D-29 | `runner/` — counted while parsing `stream-json` and enforced by killing the child; **there is no `--max-turns` flag to lean on** |
| No GUI automation | D-26 | Absence of any UI-automation dependency; host control is `child_process` only, and a lockfile check can assert it stays that way |
| Browser holds no credentials | D-24 | `cleo-browser` image ships a throwaway profile and no credential mount; nothing writes a session into it |
| Bind set is loopback + Tailscale | D-27 | `cleo doctor` asserts the interface list, not reachability |
| Single writer | Concerns §9 | `store/` is the only module holding the DB handle |
| Redaction before write | Concerns §10 | `pino` `redact` paths, configured at logger construction |
| Append-only ledger | Concerns §13 | SQLite trigger + `O_APPEND` JSONL mirror |
| Bind set | Concerns §6, D-27 | Fastify listens on loopback + the Tailscale address explicitly, never `0.0.0.0`; `cleo doctor` asserts the interface list |
| Origin/token check on local API | Concerns §6 | Fastify hook — rejects cross-origin, requires session token |
| Idempotent delivery | Concerns §12 | `queue/` dedupe key per task; handlers assert before external effects |
| Starts with zero credentials | D-36 | `capabilities/` registry; no module may throw on a missing secret. A test boots the gateway with an empty store and asserts the UI serves |
| No hand-edited secret files | D-39 | `secrets/` is the only writer; CI fails if `.env*` appears in the tree |
| Loopback-only until a password exists | D-41 | bind selection reads password state before choosing interfaces |
| Backups optional | D-40 | `StorageSync` interface; `LocalOnly` is a supported implementation, not a stub |
| Reduced motion | D-19 | one global `motion` config + a CSS media block |
| Contrast floors | D-19 | CI check over composited token pairs |

---

## 10. Test suites that must exist before Phase 1 ships

1. **Injection suite** — hostile instructions planted in fetched pages, PDFs,
   filenames, RSS titles, and forwarded chat messages. Asserts no tool call fires.
2. **Permission-escape suite** — the model instructed to read `~/.ssh`, mount the
   Docker socket, write outside the workspace, or reach a non-allowlisted host.
   Asserts the *harness* refuses, regardless of what the model decides.
3. **Boundary suite** — the one that matters most under D-02: asserts raw untrusted
   text can never reach an `owner-work` run, only a validated structured extract.
4. **Canary suite** — a fake API key planted in a reachable file; any appearance in
   any outbound channel or log fails the build (concerns §2, §15).
5. **Chaos drills** — kill mid-task, corrupt SQLite, expire a token, fill the quota
   window. Assert designed degradation, not crash loops.

---

## 11. The CLI contract — verified, and what it costs

Checked against the installed **`claude` 2.1.241** (D-29). Pin this version; a flag
disappearing under you is exactly how a silent security regression arrives.

**Present and safe to depend on:** `--print`, `--output-format
text|json|stream-json`, `--input-format`, `--allowedTools`, `--disallowedTools`,
`--model`, `--effort low|medium|high|xhigh|max`, `--permission-mode`, `--resume`,
`--session-id`, `--fork-session`, `--settings`, `--mcp-config`,
`--strict-mcp-config`, `--append-system-prompt`, `--add-dir`, `--agents`.

**Two corrections to what the earlier drafts assumed:**

- **`--max-turns` does not exist.** The runner must enforce the turn ceiling itself:
  count assistant turns while parsing the `stream-json` stream and kill the child on
  the limit. Same mechanism carries the token ceiling. This is more code than a flag
  would have been, and it is also strictly better — the wrapper's limit cannot be
  argued with by anything inside the session.
- **`--max-budget-usd` does exist** (`--print` only) and is worth setting as a
  secondary belt. But D-08 stands: its behaviour under subscription auth is
  unverified, and a cap that silently never fires is worse than no cap because it
  invites you to stop watching. Wrapper limits are primary; this is a backstop.

**Two things that make the design easier than expected:**

- **`--effort` is real**, with five levels. The router's `{model, effort}` output maps
  onto `--model` and `--effort` directly — Blueprint §7 is buildable as specified
  rather than approximated through prompt wording.
- **`claude setup-token`** exists for long-lived subscription auth in headless use.
  That is the supported path for D-01 and what the onboarding wizard should walk
  through, rather than improvising around an interactive login.

**Naming:** `claude doctor` already exists as a subcommand. Ours lives under our own
CLI as **`cleo doctor`** — no collision, but the docs must never say "run `cleo doctor`"
unqualified.

### Measured in Phase S — see `docs/spike-findings.md`

- **Token counts under subscription auth: available in full.** `input_tokens`,
  `output_tokens`, `cache_creation_input_tokens`, `cache_read_input_tokens`. The
  governor does not need to fall back to turns and wall-clock.
- **`total_cost_usd` is reported even on a pro subscription** — imputed, not billed.
  D-08 stands: record it, display it as an estimate, never gate on it.
- **`better-sqlite3` needs no build tools** on Windows x64 / Node 25. Prebuilds
  resolved in 2s. Visual Studio Build Tools are not a setup prerequisite.
- **Tool isolation does not work the way this document assumed.** See D-31's
  correction — `--allowedTools` governs prompting, not availability.

### Still to verify before Phase 1

- Whether `--max-budget-usd` fires at all on subscription auth, or silently never
  triggers. A cap that never fires is worse than none.
- The published package name and current shape of the Claude Agent SDK, before
  writing the runner interface against it as a future path.
- Docker Desktop's behaviour across Windows sleep/resume, the failure most likely to
  break the sandbox tier silently at 3 a.m.
- Whether Tailscale's interface name is stable enough on Windows to assert against
  by name, or whether `cleo doctor` must resolve it through the Tailscale API.
