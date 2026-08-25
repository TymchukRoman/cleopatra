# Cleopatra — Decision Log

Every binding choice made about Cleopatra, with the reasoning that produced it and
the consequences that follow. Where a decision overrides something written in
`cleopatra-feature-blueprint.md`, `cleopatra-security-concerns.md`, or
`cleopatra-design-requirements.md`, it says so — **this file wins.** Those three
documents have been updated to match; this one records *why*.

Format: **Decision** → what we do. **Because** → the reasoning. **Costs** → what we
give up or now owe. **Supersedes** → what it overrides.

Status legend: **[settled]** decided by the owner · **[resolved]** delegated to
Cleopatra's judgement and now fixed · **[open]** still needs an answer.

---

## Platform & runtime

### D-01 — Cleopatra runs as a native Windows service on the primary PC **[settled]**

**Decision.** The gateway, scheduler, and Claude Code runner are a native Node
process on Windows 11, supervised as a Windows Service. Docker Desktop is present
and used, but Cleopatra does not live inside it — she reaches *into* it.

**Because.** D-02 requires that she drive `cmd`/PowerShell and locally installed
Windows applications. A process inside a Linux container physically cannot do that:
it has its own kernel, its own filesystem, and no path to the Windows shell. Any
containerised design would have quietly deleted the requirement. Everything else
followed from picking the requirement over the posture.

**Costs.**
- The machine must not sleep or hibernate, or scheduled jobs, the heartbeat, and
  the digest silently stop. Power plan must be set to never sleep; this is now a
  `cleo doctor` check, not a footnote.
- The Linux ops vocabulary in the concerns doc (`systemd`, `chmod 600`, `ss -tlnp`,
  cgroup limits) no longer applies literally. Windows equivalents are specified in
  `cleopatra-tech-stack.md` §6 and the concerns doc has been rewritten accordingly.
- Blast radius is the owner's primary machine. That is the trade D-02 makes
  explicit; D-02's compensating controls are what make it survivable.

**Supersedes.** Concerns §5 "Not on your primary machine, ideally"; §12's systemd
unit; every Linux-specific verification command in the launch checklist.

**Amended — a scheduled task, and what it actually took.**

"Windows Service" is the wrong mechanism, and the reason is not convenience. A
service runs as LocalSystem; secrets are wrapped with **DPAPI at CurrentUser
scope** (Concerns §4), so a service would start up unable to decrypt a single
credential, and D-25 requires her to run as the owner so she can reach
applications installed under that profile. A logon-triggered scheduled task,
registered for the owner and never elevated, is the same decision applied once
its own constraints are taken seriously.

Getting there took three corrections, every one of which only appears on a
machine that has actually been rebooted:

- The task ran `node.exe` directly, so **a console window opened at logon** and
  stayed for the session. There is no windowless node — it is a console-subsystem
  binary. The action is now a generated `.cmd`, launched through a two-line
  `.vbs` whose entire job is the window style. That is a launcher, not desktop
  automation: D-26 bans driving the desktop, and nothing here grows into one.
- The comment above the function **claimed restart-on-failure and never
  configured it.** `schtasks /Create /TR` cannot express it; only the XML form
  can. Nor can it express an unlimited execution time — the default is three
  days, after which Task Scheduler terminates a service whose whole job is to
  still be there. Registration is now `/XML`, with a `/TR` fallback that *says*
  what it gave up rather than inheriting the old lie.
- The **node path was frozen at install time**, so upgrading node left the task
  pointing at an executable that no longer existed. The script resolves `node`
  against PATH at run time and keeps the recorded path only as a fallback.

The `.vbs` waits for the script rather than returning immediately. With `False`
the launcher exits at once, Task Scheduler marks the task finished while the
gateway is still running, and restart-on-failure watches a process that already
exited successfully — configured, and never able to fire.

**A restart is a first-class operation, and the owner owns it.**

`cleo restart`, `cleo start --detach`, and a Service block in Settings that can
restart or stop her. Three screens already told the owner to go and type
`cleo stop && cleo start`; each was a moment where the app knew exactly what
needed doing and sent them to a terminal to do it. `bind.restartPending` had
been computed on every health check since D-41 and rendered nowhere, so
"Password set. Restart to allow Tailscale" was true, correct, and shown to
nobody.

Three properties hold it together:

1. **The owner may, the model may not.** `/api/service/*` are session routes,
   deliberately absent from the run-token set. A run token is what every spawned
   MCP subprocess presents, so a sandboxed run that could restart the host
   process would not be sandboxed (D-02, D-31). There is no tool for this and no
   path to one.
2. **Spawn, then answer, then exit — in that order.** The successor is started
   *before* the current process tears anything down, so a failed spawn still has
   something alive to report it. Proof of success is a pid on `/api/health` that
   differs from the one being replaced; "health returned 200" is satisfied by a
   dying predecessor answering one last request.
3. **Going down is bounded.** `app.close()` waits for open connections, and the
   dashboard holds one for as long as it is open — an SSE subscription to the
   activity stream. So the first working version hung: the shutdown waited on a
   connection owned by the tab waiting on the shutdown, the old process kept the
   lock, the successor timed out, and what was left was a gateway that was
   neither serving nor gone. Everything here already survives a hard kill (WAL,
   queue recovery at boot, audit appended before actions, a lock that is stolen
   when its owner is dead — Concerns §12), so the graceful path is a courtesy,
   and a courtesy does not get to be unbounded. Five seconds, then exit.

**Known consequence, not a bug.** After a manual restart she is no longer a child
of the scheduled task, so Task Scheduler's restart-on-failure does not cover that
process until the next logon. Re-establishing it would mean stopping, then asking
the task to run — with nothing left alive to do the asking. The simple spawn is
worth more than the window it opens.

---

### D-02 — Relaxed isolation: host shell and local apps allowed, tiers do the work **[settled]**

**Decision.** Cleopatra may execute host commands and drive locally installed
applications. Isolation is no longer a wall around the process; it is a wall
between *runs*. Specifically:

| Profile | Runs where | May read untrusted content | May exec on host | Network |
|---|---|---|---|---|
| `owner-work` | Windows host | **no** | yes, tiered | full |
| `untrusted-read` | Docker container | yes | **never** | broad, no credentials |
| `sandbox-exec` | Docker container | yes | **never** | allowlisted only |
| `router` | Windows host | **no** | no | Anthropic only |

Anything fetched, scraped, browsed, or parsed enters through `untrusted-read` and
leaves as a **structured extract** — never as raw text handed to a host-exec run.

**Because.** The original design bought safety with a sandbox. Removing the sandbox
does not remove the need for safety, it relocates it: the load is now carried
entirely by concerns §1's three-way rule (untrusted input + private data + external
action never co-occur). That rule was always the real defence; the container was
belt-and-braces. Keeping the rule and dropping the container is coherent. Dropping
both is not.

**Costs.**
- The read/act split stops being good practice and becomes **load-bearing**. A bug
  that lets raw fetched text reach a host-exec run is now a full compromise, not a
  degraded one. This is the single highest-value thing for tests to cover
  (concerns §15).
- "Danger zone" must be enumerated in code, not left to judgement. See D-03.
- Cleopatra runs under the owner's Windows account with the owner's privileges.
  A separate low-privilege local account is the recommended hardening but is not
  assumed, because it would break access to the owner's installed applications —
  which is the point of the requirement.

**Supersedes.** Concerns §5 "Own workspace, nothing else" and "Containerize the
execution layer" as blanket rules; both now apply per-profile.

---

### D-03 — The danger zone, enumerated **[resolved]**

> **Amended 2026-08-24, found by running the app.** The installer rule required
> `-g`, so a plain `npm install left-pad` classified as tier 2 and executed with
> no approval. That made the rule about where packages *land* when the danger is
> what they *run*: an install executes arbitrary postinstall scripts from a
> public registry, on the host, as the owner. Scope is now irrelevant, and every
> ecosystem is listed (npm/npx/yarn/pnpm/bun, pip/uv/poetry, cargo, gem, go,
> dotnet, apt, brew) — a rule that covers npm and misses cargo is one an agent
> routes around by choosing another language.

**Decision.** With host execution allowed, "restricted in the danger zone" needs a
list rather than a vibe. Tier 3 (blocked until the owner approves the exact payload)
is exactly:

- Sending a message to **any human who is not the owner**, on any channel.
- Posting anything publicly.
- Spending money, or any action against a payment or banking surface.
- Deleting or overwriting anything **outside** Cleopatra's workspace.
- Any write to the Windows registry, services, scheduled tasks, firewall, or
  user accounts.
- Installing, uninstalling, or updating software.
- Any command touching credential stores: `%USERPROFILE%\.ssh`, `.aws`, browser
  profiles, password-manager data, Cleopatra's own secret store, or the Claude
  credential.
- Any outbound network call from a host-exec run to a destination not on the
  allowlist.
- Git `push --force`, history rewrites, or any destructive git operation on the
  storage repo.

Tier 2 (runs, then reports, with a **Revert** affordance — D-14): writes inside the
workspace, creating calendar events, launching a local application, read-only
commands with side effects (e.g. `git fetch`), file conversion, generating reports.

Tier 1 (runs silently): reading, searching, fetching, listing, computing.

**Because.** A tier system enforced by the harness is only as good as its
enumeration. "Dangerous" evaluated by a model at runtime is a prompt-injection
target; a static list in code is not.

**Costs.** The list will be wrong at the edges and must be revisited whenever a
capability is added — the same rule the concerns doc already applies to channels,
tools, and credentials.

---

### D-04 — Stack: TypeScript on Node 22 LTS **[resolved]**

**Decision.** One language end to end. Node 22 LTS for the gateway; Vite + React 19
for the Control UI; Fastify, SQLite, croner, Pino, Zod, dockerode, Playwright. Full
detail and rationale in `cleopatra-tech-stack.md`.

**Because.** Three things pointed the same way. The gateway is subprocess
orchestration and I/O, not computation — Node's concurrency model fits exactly, and
raw throughput is irrelevant when every task is gated behind a `claude` CLI call
that takes seconds. The best Telegram client (grammY) and the best Discord client
(discord.js) are both TypeScript-native, and no other ecosystem has both at that
quality. And the official Claude Agent SDK — the blueprint's stated upgrade path
from the CLI — exists in TypeScript and Python only, so choosing Go or Rust would
close a door the blueprint deliberately left open.

**Costs.** Node is not the strongest choice for crash-only reliability; the
supervision, single-instance locking, and idempotency requirements in concerns §12
have to be built rather than inherited. Accepted, and specified.

---

## Data

### D-05 — SQLite is the primary store **[resolved]**

**Decision.** All operational state — tasks, sessions, messages, job runs, approvals,
audit ledger, quota accounting — lives in SQLite in WAL mode, accessed through a
single writer process.

**Because.** Concerns §9 asks for a schema, a single writer per store, validation on
load, and transactional integrity. SQLite provides all four as properties rather than
as discipline, in one file, with no service to run — which is also the cheapest
possible answer to "easy to run" and to the 15-minute wipe-and-rebuild in §5.

**Costs.** None material at single-user scale. If concurrency ever demands more, the
migration path is Postgres and the schema is written to survive it.

---

### D-06 — Git is the backup and version layer, not the database **[settled, modified]**

> **Amended by D-40: the repository is now OPTIONAL.** Everything below describes
> what happens *when one is configured*. The default is local-only, and Cleopatra is
> fully functional without any GitHub account at all.

> **Amended 2026-08-24: `age` replaced by AES-256-GCM from Node core.** `age` is
> a binary that has to be installed, which contradicts D-36 — a fresh clone must
> reach a working install with nothing else on the machine — and left the
> encrypted tier silently non-functional on the owner's own machine, where no
> `age` exists. The format is now scrypt (N=2^15) + AES-256-GCM with a
> self-describing `CLEOSNAP1` header, all from `node:crypto`. The key-management
> cost in this decision is unchanged: the passphrase must live somewhere the
> repository does not. The secret is named `storage.backupKey`.

**Decision.** When configured, a private GitHub repository holds:

- **Plaintext, committed on change:** standing profile, skills, job definitions,
  memory documents, configuration (secrets excluded), prompt templates.
- **`age`-encrypted, committed on schedule:** conversation history, task records,
  the audit ledger, and SQLite snapshots.
- **Never:** secrets, tokens, the Claude credential, the `age` private key.

**Because.** The original proposal — GitHub as the storage engine — has the right
instinct and the wrong layer. Git is superb at exactly what the blueprint needs
versioned: documents a human reviews as diffs. The weekly "dreaming" consolidation
(blueprint §4) approving a memory rewrite *is* a git diff; making that literal is
a real simplification. Git is equally bad at what a database does: no transactions,
no queries, a commit per message would bloat the repo without bound, and
**history is permanent** — which breaks the 30-day retention rule in concerns §10
and means one accidentally-committed secret survives every deletion short of a
history rewrite and force-push.

The hybrid encryption split answers the remaining objection. Concerns §10 warns
against a third party holding the agent's memory; under this split GitHub holds the
owner's preferences and job definitions in the clear — useful, low-sensitivity,
worth reading as diffs — and everything genuinely radioactive as ciphertext.

**Costs.**
- Key management becomes real: the `age` private key must exist outside the repo,
  be backed up somewhere the repo is not, and appear in the revocation runbook.
- An untested restore is not a backup. Restore-from-clone is a `cleo doctor` check and
  a launch-checklist line.
- Encrypted snapshots are opaque to GitHub's UI by design; reviewing task history
  happens in Cleopatra, not on github.com.

**Supersedes.** Concerns §10's blanket prohibition on syncing state to a third
party, for the plaintext tier only.

---

### D-07 — Three storage tiers, by consequence of loss **[resolved]**

**Decision.**

| Tier | Contents | Store | Lost on wipe? |
|---|---|---|---|
| Durable | profile, skills, jobs, memory docs, audit ledger | SQLite + git | no |
| Operational | tasks, sessions, messages, quota ledger | SQLite, snapshotted to git | last snapshot only |
| Ephemeral | working context, caches, scratch, container volumes | local disk, no backup | yes, harmlessly |

**Because.** This is the owner's own framing — back up what hurts to lose, let the
rest be disposable — and it maps cleanly onto concerns §9's namespace separation.

---

## Model, quota & cost

### D-08 — Budgets are denominated in quota, not dollars **[settled]**

**Decision.** Cleopatra runs on a Claude subscription. There is no per-task dollar
figure to enforce, so every ceiling is expressed in units that are actually
observable: **turns**, **tokens**, **wall-clock seconds**, **tasks per window**, and
**share of the rolling usage window consumed**. Any dollar figure shown in the UI is
labelled as an estimate and never used as a gate.

**Because.** The concerns doc's cost machinery assumed API-key billing with cost
fields in the runner's JSON output. Under subscription auth that number is imputed
at best and absent at worst. A budget ceiling that cannot be measured is not a
control; it is a comment.

**Costs.** Anomaly detection (concerns §11) loses its cleanest signal. It is
re-based on token counts and turn counts per job, which are observable and stable
enough to alert on.

**Supersedes.** Every `--max-budget-usd` reference and every dollar-denominated cap
in concerns §7 and §11.

---

### D-09 — The quota governor warns, and only exhaustion refuses **[resolved]**

**Decision.** Cleopatra and the owner draw from the same rolling usage windows.
The governor therefore:

- Tracks consumption per window and projects exhaustion.
- Holds a **reserve floor** (default 30% of the window) that background work may
  not touch. Past it, scheduled and heartbeat tasks queue; owner-initiated chat
  still runs.
- Prefers the cheapest viable tier as the window fills, and defers deferrable work
  to the next window rather than degrading quality silently.
- Says so in chat when it defers something. Silent deferral is indistinguishable
  from a bug.

**Because.** Concerns §11 already identifies the failure — "an enthusiastic
overnight loop can rate-limit your own morning" — but leaves it as a warning. Under
D-08 it is the *only* budget that exists, so it needs a mechanism.

> **Simplified by measurement, 2026-08-23.** This decision assumed the governor
> would have to *infer* window state by accumulating usage. It does not: every run
> emits a `rate_limit_event` carrying `{status, resetsAt, rateLimitType:"five_hour",
> overageStatus, isUsingOverage}`. The CLI reports which window is in force and when
> it resets, so the reserve floor is computed against a real timestamp rather than a
> guess. Token counts are also fully available under subscription auth
> (`input`/`output`/`cache_creation`/`cache_read`), so the fallback to turns and
> wall-clock alone is not needed.

**Amended 2026-08-24 — the reserve floor is withdrawn.**

The bullet above says the floor "is computed against a real timestamp". It was
not computed at all. `reserveFraction` existed in the interface, the constructor
and the message string, and in **no comparison anywhere** — and it could not have
been in one: `rate_limit_event` carries a status and a reset time, and *no
remaining-quota number* to take 30% of. The percentage was decoration describing
a mechanism that was never built.

What actually happened was binary: any status other than a clean `allowed`
stopped every background run. The owner found it at 89% of the weekly window,
told to wait thirteen hours with a tenth of the week unspent, by a message
claiming a reserve calculation that did not exist.

So the decision is now:

- **Warn while there is headroom; refuse only when there is none.** `rejected` is
  the sole state that stops anything, because it is the only one where the next
  call fails regardless of what the governor decides.
- **`allowed_warning` is said, not enforced.** It rides on the reply it applies
  to and on the engine switch, and nothing is held back.
- **Windows are tracked separately** by `rateLimitType`. `observe` assigned to a
  single `latest`, so `five_hour` and `seven_day` overwrote each other and the
  governor budgeted against whichever event arrived last — being at 73% of one
  and 89% of the other is the ordinary case, and only one was ever visible.
- **No percentage appears in any message**, because there is no number behind one.

The old floor existed to stop an overnight run eating the owner's morning. That
concern is real, and it is now answered by choice rather than by refusal: the
local engine draws on no Claude window at all, `agent.ts` skips the governor
entirely for it, and the owner switches manually from the top bar.

**Manual, deliberately.** Cleopatra does not fail over to qwen3:14b on her own —
a 14B model with a 40k context silently answering because a window was tight
would change the quality of every reply without anyone deciding to. The switch is
the owner's, and it says what each engine costs.

**Costs.**
- A determined overnight run can now spend a window down to `rejected`, where the
  old behaviour would have stopped it at the first warning. That is the trade the
  owner asked for, and the warning is what makes it a choice rather than a
  surprise.
- Without a remaining-quota number there is no way to be cleverer than this. If
  the CLI ever reports one, proportional throttling becomes possible; until then,
  any threshold would be invented.

---

## Channels & interaction

### D-10 — Telegram and Discord are both first-class from the start **[settled]**

**Decision.** Both adapters ship in Phase 0 against one shared channel interface.
Neither is a "later channel."

**Because.** Owner requirement. Building two adapters against the interface from day
one also proves the interface is real, which is the whole justification for the
gateway pattern in blueprint §1 — a channel abstraction with one implementation is
an untested assumption.

**Costs.** Two bot tokens, two allowlists, two rate limiters, two rendering paths
for the cartouche, two sets of platform formatting limits. Doubles the
channel-authentication surface in concerns §3; both get the same treatment.

**Supersedes.** Blueprint §2 "One chat channel done well."

---

### D-11 — The cartouche is Approve / Deny **[settled]**

**Decision.** No Edit button. To change a payload, deny it and re-instruct.

**Because.** Owner requirement, and it removes a genuinely awkward problem: Edit
implied a payload editor for every payload type, and had no coherent form inside a
Telegram or Discord inline keyboard. Deny-and-re-instruct is one more round trip and
zero ambiguity about what was approved.

**Costs.** Slightly more friction on near-miss payloads. Acceptable — the cartouche
is meant to be deliberate.

**Supersedes.** Design §8 and §9's three-button cartouche.

---

### D-12 — Email integration is removed entirely **[settled]**

**Decision.** No email reading, drafting, sending, or Gmail push triggers. The
capability is out of scope, not deferred.

**Because.** Owner requirement.

**Consequences that had to be repaired.**
- Email was the concerns doc's canonical prompt-injection vector. The threat model
  is unchanged in substance but re-pointed at what now carries untrusted content:
  **fetched web pages, downloaded documents and PDFs, RSS items, webhook payloads,
  forwarded chat messages, and filenames.** The attack is identical; only the
  envelope changed.
- Email-send was also the canonical tier-3 example. Replaced by D-03's list, headed
  by messaging a non-owner human on Telegram or Discord.
- The morning digest loses "inbox highlights" and is now: calendar, watch-list
  changes, follow-ups due, overnight agent activity, and the ops footer.
- Gmail push via Pub/Sub is gone, which incidentally removes the last thing that
  wanted a public HTTPS endpoint. See D-13.

**Supersedes.** Blueprint §5 email bullet, §3 Gmail push, Phase 3's email drafts;
concerns §2's email examples and §4's Gmail scope guidance.

---

### D-13 — Everything is outbound-only; no public endpoint exists **[resolved]**

**Decision.** Telegram and Discord both connect by long-polling / gateway websocket,
never webhook mode. Inbound triggers that would need a public URL are either
converted to a pull model or dropped. Nothing binds to anything but `127.0.0.1`.

**Because.** Webhook mode needs a publicly reachable HTTPS endpoint, which concerns
§6 and blueprint §9 forbid outright. With email gone (D-12), no remaining
requirement needs one, so the conflict resolves cleanly instead of being traded off.

**Costs.** Marginally higher latency and a persistent outbound connection per
channel. Irrelevant at this scale.

---

### D-14 — Undo and Revert are different mechanisms with different names **[resolved]**

**Decision.**

- **Undo** — for actions the owner takes in the UI while present. Executes
  immediately, offers a 5–10 second Undo, then commits. Unchanged from design §5.
- **Revert** — for tier-2 actions Cleopatra takes unattended. Reports what she did,
  and attaches a **Revert** control that stays live for as long as the action is
  technically reversible, not for ten seconds. Appears on the action's chat message,
  its task row, and its audit entry.

**Because.** Design §5's "undo over confirm" is a presence-assuming pattern; a
calendar event created at 03:00 has nobody watching a toast. Two different problems
were sharing one word. Splitting them also satisfies design §10's rule that one
action has exactly one verb across the product — which the merged version violated.

**Costs.** Tier-2 tools must declare their inverse operation, or declare themselves
irreversible and be re-tiered. This is a useful forcing function, not overhead.

---

### D-15 — Approval expiry pauses during quiet hours **[resolved]**

**Decision.**

- Default expiry is **24 hours of waking time**. The clock **pauses during quiet
  hours** and resumes when they end.
- Expiry always resolves to **deny**. There is no configuration that lets an
  approval expire into approval.
- On expiry Cleopatra edits the original card to its resolved state
  ("⌛ Expired — not sent"), reports it in the next digest, and offers one-tap
  **Re-request**.
- A task may declare a **hard deadline** that overrides the pause, shown on the card
  as an absolute time ("must go before 09:00 Thu"). Lapsing a hard deadline still
  denies.

**Because.** The original 6-hour expiry plus silent quiet-hours notifications meant
an approval could arrive at 23:00, be silenced by design, and auto-deny before the
owner woke — a mechanism whose only reachable outcome overnight was failure.
Auto-deny is fail-safe, so this was an annoyance rather than a hazard, but a control
that always fires the same way is not a control.

---

### D-16 — Voice may initiate; voice may never approve tier 3 **[resolved]**

**Decision.** Spoken commands can start any task and can confirm tier-2 actions via
verbatim read-back. Tier-3 approval is **only** ever granted through the visual
cartouche, in the Control UI or in a chat channel. Cleopatra's spoken response is
"I've put it in your approvals" — never "shall I send it?"

**Because.** Two independent reasons, either sufficient. First, the tier-3 rule is
that the owner approves the **exact final payload** — the literal text and
recipient, not a summary of intent. That guarantee cannot be delivered acoustically:
nobody verifies a 400-word payload by ear, and a spoken summary is precisely the
thing the rule exists to forbid. Second, voice is the least authenticated channel in
the system — anyone within earshot, a recording, a television — and tier 3 is where
authentication matters most. The blueprint's own "fresh, exact spoken confirmation"
mitigation raises the bar on replay but does nothing about payload verification.

**Costs.** Fully hands-free irreversible actions are impossible by construction.
That is the intended outcome.

**Supersedes.** Blueprint §2's voice-confirmation pattern for tier-3 actions.

---

## Design

### D-17 — Full neon aesthetic **[superseded by D-45]**

> **Superseded 2026-08-24.** The Control UI was to be luminous — emissive glow,
> gradient fields, particle depth. D-45 replaced it with the owner's own design
> system, which reaches the same instinct through restraint. The one part that
> outlived it is D-19: however the surface looks, contrast, reduced motion,
> keyboard operability and honest states hold.

---

### D-18 — The neon has an identity: lapis and gold **[superseded by D-45]**

> **Superseded 2026-08-24.** Two emissive hues, Cinzel/Inter/JetBrains Mono.
> Replaced wholesale by obsidian and royal gold with Marcellus/Outfit/IBM Plex
> Mono. Kept as a pointer because the palette question is one somebody will ask
> again, and D-45 is the answer.

---

### D-19 — Four rules survive the redesign **[resolved]**

**Decision.** However luminous the surface gets, these hold:

1. **WCAG 2.2 AA contrast floors, verified in CI.** Glow is decoration painted
   *behind* text; the text/background token pair still has to pass. Neon that fails
   contrast is just unreadable neon.
2. **`prefers-reduced-motion` collapses all ambient motion** — orb breathing,
   particles, gradient sweeps, pulses — to static states. Non-negotiable, and now
   more important than before, because there is far more motion to collapse.
3. **Full keyboard operability with visible focus.** Focus rings get the aura
   treatment; they do not get quieter.
4. **No dark patterns in the cartouche.** Approve and Deny keep equal visual weight.
   Deny is never dimmer, never smaller, never gray-on-gray. No countdown-pressure
   styling. This is a safety control wearing a design costume, and it is the one
   place the aesthetic yields.

Additionally: every number displayed is real telemetry with a source the user can
click through to. The tiles may glow; they may not invent.

**Because.** These four are not taste. Three are accessibility obligations that
survive any visual direction, and the fourth is the mechanism that makes the entire
tier-3 approval system meaningful. Everything else in the old anti-pattern list was
aesthetic preference and has gone.

---

### D-20 — Navigation is eight grouped destinations **[resolved, amended]**

> **Amended 2026-08-24: eleven, in four groups.** Tools, Projects and Links each
> earned a destination by being a feature rather than a panel. Grouping is what
> keeps eleven scannable where a flat list would not be — and a feature with no
> destination is a feature nobody can reach, which is a mistake this project has
> already made at scale.

**Decision.** The left rail carries eight destinations in three groups:

- **Operate** — Home · Chat · Approvals
- **Inspect** — Tasks · Jobs · Memory · Logs
- **Settings** (pinned bottom)

**Because.** The original "exactly six" left two specified surfaces homeless:
scheduled job *definitions* (which the blueprint makes central and the design doc
writes microcopy for) and the Digest screen. Tasks-as-specified shows runs, not
definitions, so folding jobs into it would have lost the create/edit/pause surface
the blueprint requires. Home absorbs the Digest and becomes the neon centerpiece.
Grouping keeps the rail scannable at eight without nesting past one level.

**Supersedes.** Design §4 "exactly six destinations."

---

## Scope & setup — second round

### D-22 — Calendar stays, read and write **[settled]**

**Decision.** Google Calendar survives the email cut. Reads are tier-1; event
creation and modification are tier-2 with a Revert.

**Because.** Calendar is the backbone of the morning digest — without it the digest
is weather, follow-ups and agent activity, which is not worth waking up for. The
OAuth cost that made email expensive buys much more here, and the injection surface
is far smaller: an event title is a few dozen characters, not an attacker-authored
document. Treat invite text as untrusted content anyway (§2).

**Costs.** One Google OAuth app, two scopes, a token refresh path, and a revocation
runbook entry. Calendar is now the only cloud personal-data integration in the
product, which makes it the only one whose outage matters.

---

### D-23 — Voice is output only **[settled]**

**Decision.** Cleopatra can *speak* — read the digest or a reply aloud on demand —
and cannot *listen*. No wake word, no microphone anywhere, no two-way talk mode, no
outbound calls, no paired-device mic, no STT.

**Because.** Owner requirement, and it deletes an entire category of problem rather
than mitigating it. D-16 built a careful rule about voice never granting tier-3
approval; with no voice input, the rule has nothing to govern and the whole
voice-authentication surface — anyone in earshot, replay, a television — ceases to
exist. Output-only keeps the pleasant part at a fraction of the cost.

**Implementation.** Control UI reads aloud via the browser's Web Speech API (zero
dependencies). Where an actual audio file is needed — a voice note pushed to
Telegram or Discord — the gateway synthesises with the Windows speech API, which is
offline and adds no third party. A cloud TTS provider is an optional quality upgrade
and an explicitly recorded new third party if ever taken.

**Supersedes.** D-16, which is now moot but stays on the record: if voice input is
ever added, its rule is already written.

---

### D-24 — Browser automation is contained and never authenticated **[settled]**

**Decision.** Playwright runs in its own container with a throwaway profile. It
reads public pages, follows links, fills public forms, and screenshots. It logs into
nothing — not the owner's accounts, and not accounts created for her.

**Because.** The value of browsing is reaching sites without APIs; the danger is
holding a session an injected page can steal. Removing all credentials removes the
prize, so a hostile page that fully compromises the browser container gets a
throwaway profile and a scratch volume. This is the single cheapest large risk
reduction available in the whole design.

**Costs.** Anything behind a login is out of reach. When that bites, the answer is a
deliberate, separately-recorded decision, not a quiet exception.

---

### D-25 — She runs under the owner's Windows account **[settled]**

**Decision.** No dedicated low-privilege account. Cleopatra runs as the owner, with
the tier list (D-03) as the boundary.

**Because.** Owner requirement, and consistent with D-02: a separate account would
hide exactly the per-user application installs she is meant to drive. The blast
radius is the owner's machine and everything on it, which the blast-radius inventory
(Concerns §16) now has to state plainly rather than imply.

**Costs.** `%USERPROFILE%\.ssh`, browser profiles, and credential directories are
reachable by the OS and blocked only by the tier list. That list is therefore a
security control, not a convenience, and its enforcement needs test coverage equal
to the approval flow's. Never run the service elevated.

---

### D-26 — Local app control is CLI and launching, not GUI automation **[settled]**

**Decision.** She may run executables, scripts and CLI tools, and may launch
installed applications with arguments (open this file in that program). She may
**not** drive graphical interfaces — no synthetic clicks, no keystroke injection, no
UIAutomation, no AutoHotkey.

**Because.** Owner requirement, and it happens to be the right engineering call.
Every permitted action is a command line: deterministic, idempotent-checkable,
loggable verbatim in the audit ledger, and showable *exactly* in an approval card —
which is what tier 3 requires. GUI automation satisfies none of those. It breaks on
any UI change, can't be represented honestly to a human for approval ("she will
click near here"), and is the least testable thing in the box.

**Costs.** Applications with no command-line surface are out of reach. Accepted.

**Consequence.** No UI-automation dependency enters the stack — no pywinauto, no
AutoHotkey, no UIAutomation bindings. Host control is `child_process` and nothing
more.

---

### D-27 — Remote access via Tailscale **[settled]**

**Decision.** The gateway binds to loopback **and** the Tailscale interface. The
Control UI is reachable from the owner's phone and laptop anywhere, over WireGuard,
with nothing publicly exposed.

> **Gated by D-41.** Tailscale binding is refused until a UI password exists. On a
> fresh install the bind set is loopback only, and `cleo doctor` reports amber.

**Because.** Owner requirement, and the only option that satisfies both "I want to
look at the dashboard" and Concerns §6. Chat already works from anywhere; this is
about the visual surface, which is a stated priority (D-17).

**Costs.**
- A new interface to get wrong. `cleo doctor` must assert the bind set is exactly
  {loopback, tailscale0} and nothing else — a bind to `0.0.0.0` that *happens* to
  include Tailscale is the failure mode, and it looks identical from the phone.
- Tailscale is now a dependency and a third party holding the coordination layer
  (not traffic). Worth stating; it is a widely-audited one.
- UI auth and origin checks matter more, not less: "it's on my tailnet" is the same
  bad argument as "it's on localhost" (Concerns §6).

---

### D-28 — Build order: vertical slice, then the phases **[settled]**

**Decision.** Before Phase 0, a deliberately throwaway spike — **Phase S** — that
gets one message end to end: Telegram → allowlist → `claude -p` → reply, with a
SQLite task row and a structured log. Then the phases proceed as written, with
Phase 0 rebuilding the spike properly rather than growing it.

**Because.** Owner requirement. A week of building an echo bot before the first real
reply is a good way to discover a wrong assumption late; getting one path working
end to end surfaces the runner's actual behaviour — output shape, session handling,
latency, subscription auth quirks — while it is still cheap to react to.

**The one hard rule for the spike.** It gets **no tools at all**:
`--allowedTools` empty, no host execution, no sandbox, no writes. The tier engine
does not exist yet, and the moment of maximum temptation to "just let it run a
command to see if it works" is precisely when nothing is there to stop it. A spike
that can only talk is a spike that cannot hurt anything.

**Costs.** Some throwaway work, deliberately. The spike is not a foundation and must
not be treated as one — Phase 0's gate still has to be met by code that was written
to meet it.

---

### D-29 — The CLI's real flag surface, verified **[resolved]**

Checked against the installed `claude` **2.1.241**. This closes the open item and
corrects two things the earlier documents assumed:

| Assumed | Reality |
|---|---|
| `--max-turns` | **Does not exist.** Turn caps must be enforced by the wrapper counting turns in the `stream-json` stream and killing the child. |
| `--max-budget-usd` | **Exists** (`--print` only). Kept as a secondary belt; D-08 still stands, because its behaviour under subscription auth is unverified and a dollar cap that silently never fires is worse than none. |
| effort control | **`--effort low\|medium\|high\|xhigh\|max` exists.** The router's `{model, effort}` output maps directly onto `--model` and `--effort` — §7 is buildable as written rather than approximated. |
| subscription headless auth | **`claude setup-token`** creates a long-lived token for exactly this use. This is the supported path for D-01 and should be what onboarding walks through. |
| our `doctor` command | `claude doctor` already exists. Ours is namespaced as **`cleo doctor`** — no rename needed, but the docs must not say "run `doctor`" unqualified. |
| `--allowedTools` as the enforcement point | **Wrong.** It governs prompting, not availability — see the correction in D-31. Real isolation is `--settings permissions.deny` + `--strict-mcp-config`. |
| `spawn(shell: true)` on Windows | **Mangles quoted arguments.** `claude` is a native `.exe`; spawn it directly with `shell: false`. |

Confirmed present and safe to depend on: `--print`, `--output-format
text\|json\|stream-json`, `--input-format`, `--allowedTools`, `--disallowedTools`,
`--model`, `--effort`, `--permission-mode`, `--resume`, `--session-id`,
`--fork-session`, `--settings`, `--mcp-config`, `--strict-mcp-config`,
`--append-system-prompt`, `--add-dir`, `--agents`. Pin this version (Concerns §14)
and re-verify on every upgrade; a flag disappearing is exactly how a silent security
regression enters.

---

### D-30 — All four workload categories are in scope **[settled]**

**Decision.** Daily briefing and reminders, research and monitoring, dev work on
this machine, and personal ops / file wrangling — all four.

**Because.** Owner requirement. Recorded because it changes priorities rather than
features: two of the four (dev work, personal ops) sit entirely behind the tier
engine and host execution, which the phase sequence places at Phase 3. Half of what
Cleopatra is *for* is therefore gated on Phase 3, and its schedule should be read
that way.

**The adjacency to watch.** "Research and monitoring" and "dev work on this machine"
in the same product is precisely the dangerous pair: she reads attacker-authored web
content *and* runs commands on the owner's machine. They must never be the same run
(§5's profile table), and the boundary suite is the test that proves it. If any
single feature request ever seems to need both at once, that request is the bug.

---

## Structural resolutions — closing the review gaps

The verification pass found four mechanisms the documents assumed but never
specified, plus one contradiction. Resolved here so the implementation plan has no
holes to fall into.

### D-31 — The gateway is an MCP server, and the only one **[resolved]**

**Decision.** Cleopatra's capabilities are not native Claude Code tools. They are MCP
tools served by the gateway process itself. Every runner invocation is:

```
claude -p --settings <runner-settings.json>      # permissions.deny, every tool by name
          --strict-mcp-config                    # ignore host MCP configuration
          --mcp-config <gateway-mcp.json>        # only our server
          --disallowedTools <native tools>       # secondary belt only
          --model <router> --effort <router> --output-format stream-json
```

Native file, shell, and web tools are removed outright. Anything Cleopatra can do
arrives back in the gateway as an MCP request, where the tier engine runs *before*
anything executes.

> **Corrected by measurement, 2026-08-23** (see `docs/spike-findings.md` §1).
> The original form of this decision put `--allowedTools` / `--disallowedTools` at
> the enforcement point. **That is wrong.** Those flags govern permission
> *prompting*, not tool *availability*: a run launched with both still reported
> **133 available tools**, including every native tool named in the deny list and
> **every MCP server configured on the host machine** — Vercel deploy, Jira writes,
> Playwright browser control. The model kept trying them for 15 turns.
>
> What actually empties the toolset is `--settings` carrying an exhaustive
> `permissions.deny`, plus `--strict-mcp-config`. Verified: `TOOL COUNT: 0`,
> `mcp_servers: []`. The same settings file needs `disableAllHooks: true`, or the
> host's `SessionStart` hooks fire inside Cleopatra's runs.
>
> **And we still do not trust it.** A deny list is an enumeration, and enumerations
> rot — any CLI upgrade may add a tool it has never heard of, and noticing that
> because Cleopatra *used* the tool is not a detection mechanism. So the runner
> reads the effective toolset from `system/init` and **aborts the run** on anything
> outside the profile's declared MCP tools (`runner/toolset.ts`). The deny list is
> the lock; the assertion is the check that the lock engaged.

**Because.** The tier engine, the read/act boundary, and the audit ledger all assume
the gateway sees every capability call before it happens, and nothing said how. Of
the three mechanisms Claude Code offers — `--allowedTools` patterns, `PreToolUse`
hooks, and MCP — only MCP puts the gateway *in the call path* rather than adjacent to
it. `--strict-mcp-config` (verified present, D-29) makes it airtight: no other
server can be loaded, including by anything the model reads.

**What it collapses.** One mechanism answers four questions at once:
- The profile table (§5) becomes a per-profile MCP tool list — data, not code paths.
- The audit ledger writes at the MCP boundary, so "every consequential action is
  logged" is structural rather than remembered at each call site.
- Sandbox containers are reachable *only* through gateway-owned tools, so the
  untrusted boundary is enforced in exactly one place and the boundary suite has one
  thing to test.
- Third-party MCP servers (Concerns §8) are proxied by the gateway rather than
  connected directly by the runner, so they inherit tiering and logging for free.

**Costs.** Every capability is now an MCP tool with a schema — more upfront
ceremony than calling a function. That ceremony is the audit trail, so it is the
feature. Also: `PreToolUse` hooks remain available as a cheap second belt and should
be configured to hard-deny the native tools, in case an `--allowedTools` typo ever
lets one through.

---

### D-32 — Pending approvals kill the child and resume by session ID **[resolved]**

**Decision.** When a run requests a tier-3 action, the gateway records the approval
with the run's `session_id`, returns a "pending" result to the MCP call, and lets the
child process exit. On decision, a fresh `claude --resume <session_id>` continues the
work with the outcome injected as the tool result — approved with the payload,
denied with the reason, or expired.

**Because.** Approvals live up to 24 waking hours (D-15). Holding a child process
that long costs memory for nothing, dies on every service restart, and cannot survive
a reboot — which on a personal Windows machine is a weekly event, not an edge case.
`--resume` and `--session-id` both exist (D-29), so the durable option is also the
available one.

**Costs.** Resuming re-reads the session's context, which consumes quota. Budget one
resume per approval and count it in the task's usage; a task with many tier-3 actions
is a task that should have batched them, and the accounting will show that.

**Consequence.** `approvals` needs `session_id`, `tool_call_id`, `payload`,
`tier`, `profile`, `expires_at`, `quiet_hours_paused_ms`, and `decision`. Restart
recovery reads pending approvals and does *not* re-run their tasks.

---

### D-33 — The task state machine **[resolved]**

**Decision.** Eleven states, not four:

```
queued ──▶ routing ──▶ running ──┬──▶ done
   ▲                    │  ▲     ├──▶ failed ──▶ queued   (retry, bounded)
   │                    │  │     └──▶ cancelled
   │                    │  └───────── steering  (note injected, resumes)
   │                    ▼
   │            awaiting_approval ──┬──▶ running   (approved, --resume)
   │                    │           ├──▶ cancelled (denied)
   │                    │           └──▶ expired
   └──── deferred_quota ◀── (governor refuses dequeue)
                        └──▶ paused (owner, /pause)
```

**Because.** The documented `queued → running → done/failed` cannot express the
features already specified: approvals pause a run (D-32), the quota governor defers
work without failing it (D-09), long tasks are steerable and stoppable mid-flight
(Blueprint §8), and expiry is a distinct outcome from denial (D-15). Every one of
those is a state the UI must render and the queue must recover into after a restart.

**Costs.** More transitions to test. Each legal transition gets a unit test; illegal
ones must throw rather than silently pass — a task that moves from `expired` back to
`running` is exactly the bug that sends a message the owner declined.

---

### D-34 — Control UI auth: password, argon2, signed cookie **[resolved]**

> **Amended 2026-08-24: sessions are durable, stored as hashes.** They lived only
> in memory, on the reasoning that a restart signing you out is fine for a local
> tool and that a stolen database then carries no live session. The first half did
> not survive contact with D-01: as a Windows service, Cleopatra restarts on every
> reboot, upgrade and crash, and each one signed the owner out — surfacing on the
> chat page as "I could not open the connection", which reads as a broken app
> rather than an expired session. Only the SHA-256 of the token is now written, so
> the second half of the reasoning is kept exactly: a stolen database yields
> hashes, and a hash is not a session. (Also: the password hash is scrypt, not
> argon2id — see `http/password.ts` for why.)

**Decision.** A password set during onboarding — which under D-36 is now the very
first thing the UI asks for — hashed with argon2id into the DPAPI store. Login issues a signed, `HttpOnly`, `SameSite=Strict` session cookie. Every
request additionally checks `Origin`/`Host` against an allowlist of the loopback and
Tailscale origins. Sessions expire and are revocable from Settings.

**Because.** "Behind auth even locally" appears four times across the documents and
was never given a mechanism. Tailscale identity is deliberately *not* the only
factor: a compromised device on the tailnet is still on the tailnet, which is exactly
the argument Concerns §6 already makes about localhost. Defence in depth means the
network boundary and the auth boundary fail independently.

**Costs.** One more secret for the owner to hold, and a login screen on a personal
tool. Both are cheap next to a browser tab on the tailnet reaching the approval queue.

---

### D-35 — Voice notes are transcribed; that is not "voice input" **[resolved]**

**Decision.** Voice notes sent to Telegram or Discord are transcribed locally
(Whisper, offline) and treated as the message body, so mention detection and slash
commands work on them exactly as OpenClaw does it. This does **not** reopen D-23:
there is still no microphone, no wake word, no ambient listening, and no
speech-originated tier-3 approval.

**Because.** D-23 removed ambient listening and acoustic approval. A voice note is
neither — it is a message the owner deliberately recorded, sent, and authenticated
through the channel allowlist, and refusing it would be an odd gap in a chat-first
product. The blueprint already specified it; the contradiction was in the wording of
D-23, not in the intent.

**Costs.** A local Whisper model (~1GB) and its inference time. No third party, no
API key, nothing leaves the machine — which is why local is the only acceptable form.

**Reversible.** If the transcription quality disappoints, dropping it costs one
adapter branch and a "type it instead" reply.

---

## Distribution & first run — third round

### D-36 — Cleopatra runs with zero credentials configured **[settled]**

**Decision.** A fresh clone must reach a working UI with **no secrets of any kind**.
No Claude token, no bot tokens, no GitHub repo, no `.env` to hand-edit. Start it and
it comes up, serves the Control UI, and tells you what it can and cannot do yet.

**Because.** Owner requirement, and it is the single most consequential constraint
added so far — it inverts a default that runs through every previous decision.
Nothing may treat "not configured" as an error, a crash, or a startup abort. It is a
first-class state that every subsystem reports and the UI renders.

**Costs.** Every subsystem needs a readiness contract rather than an assumption that
its dependencies exist. That is D-37. The alternative — scattering `if (!token)
throw` through the codebase — is how a project ends up with a startup sequence
nobody can reason about.

**Supersedes.** The onboarding wizard's position in Phase 5 (it is now the entry
point, so it lands in Phase 0), and the implicit assumption throughout the concerns
doc that secrets exist before the service starts.

---

### D-37 — The capability registry **[resolved]**

**Decision.** Every capability declares what it needs and reports its own state:

```ts
type CapabilityState =
  | { status: 'ready' }
  | { status: 'unconfigured'; needs: string[]; setupHref: string }
  | { status: 'degraded'; reason: string }
  | { status: 'failed'; reason: string };
```

The gateway holds one registry. The UI renders from it. `cleo status` prints it.
Nothing else may decide independently whether a feature is usable.

**Because.** D-36 is only real if there is one mechanism enforcing it. A registry
makes "what works right now" a queryable fact rather than something inferred from
scattered null checks — which is also exactly what the first-run UI needs to render,
what `cleo doctor` needs to audit, and what the digest's ops footer already wanted.

**Costs.** A small amount of ceremony per capability. It replaces a larger amount of
ad-hoc branching, so this is a net simplification, not an addition.

---

### D-38 — A global `cleo` CLI, installed by one command **[settled]**

**Decision.** The install path is exactly:

```bash
git clone git@github.com:TymchukRoman/cleopatra.git
cd cleopatra
npm run setup      # deps, build, link `cleo` globally, create state dirs, self-check
cleo start         # gateway up, UI at http://127.0.0.1:8787
```

`cleo` is the single entry point: `start`, `stop`, `status`, `doctor`, `run`,
`secret`, `logs`, `service install|uninstall`.

**Because.** Owner requirement. It also removes a class of "works on my machine"
problem: if the documented path is one command, it is the path that gets tested, and
`npm run setup` is where Node-version checks, build-tool checks, and the Docker probe
belong.

**Costs.** A `bin` entry, a setup script that must work on a clean machine, and the
discipline to keep the documented path working — which means running it from a clean
clone periodically, not just trusting it.

**Note.** `cleo doctor` does not collide with `claude doctor` (D-29); different CLIs.

---

### D-39 — Every credential is entered through the UI or the CLI **[settled]**

**Decision.** No credential is ever configured by hand-editing a file. Each one has
two equivalent paths — a Connections page in the UI, and `cleo secret set <name>` —
and both write to the same DPAPI-backed store (Concerns §4), which is created empty
on first run.

This covers: the Claude token, both bot tokens, the GitHub state-repo credentials,
the `age` key, calendar OAuth, and anything added later.

**Because.** Owner requirement. It also closes a real hazard that D-36 would
otherwise create: a project that boots without secrets invites a `.env.example` that
people fill in by hand, commit by accident, and leak. If there is no file to edit,
there is no file to commit. `.env.example` is deleted.

**Claude auth specifically.** `claude setup-token` is interactive. Cleopatra first
checks `claude auth status` and offers to reuse an existing machine login; failing
that, the UI walks the token flow and streams the CLI's output into the page. Neither
path blocks startup — an unauthenticated Cleopatra simply reports the `chat`
capability as `unconfigured`.

**Costs.** More UI surface earlier than planned, and a secret-entry path that must
itself be safe (loopback-only until a password exists — D-41).

---

### D-40 — The state repository is optional **[settled]**

**Decision.** Storage has one interface and two backends:

| Configured | Behaviour |
|---|---|
| No repo (**default**) | Everything local. SQLite plus files under the state directory. Fully functional; no backup. |
| Repo set | Same local store, **plus** a mirror: documents in plaintext, transcripts and snapshots `age`-encrypted, pushed on schedule. |

The UI states which mode is active and never implies the local-only mode is broken.

**Because.** Owner requirement, and it corrects an overreach in D-06, which made a
private GitHub repo load-bearing for a single-user local tool. Backup is valuable;
requiring a GitHub account to run a personal agent on your own machine is not.

**Costs.** The sync layer becomes a plugin behind an interface rather than a
always-present component, and both paths need testing — including the transition
when a repo is added later, which must back-fill rather than start from empty.

**Supersedes.** D-06's assumption that the repo exists; D-07's tiering, where the
"durable" tier is now local-first with git as an optional mirror. The encryption
split and the "history is permanent, so filter before commit" rule are unchanged and
still apply whenever a repo *is* configured.

---

### D-41 — First-run security posture **[resolved]**

**Decision.** D-36 (no credentials to start) and D-34 (the UI must be behind auth)
collide on first boot. Resolved by binding scope rather than by weakening either:

1. With **no password set**, the gateway binds **loopback only**. Tailscale binding
   is refused, and `cleo doctor` reports it amber, not green.
2. First visit to the UI is the onboarding wizard, whose **first step is setting the
   password**. Nothing else is reachable until it is.
3. Only once a password exists may Tailscale binding be enabled (D-27).
4. `cleo secret set` works from the local shell regardless, since that already
   implies host access.

**Because.** The dangerous reading of "no credentials required" would be an
unauthenticated UI reachable over the tailnet. Scoping the bind to loopback means
the unauthenticated window is only ever reachable by someone already sitting at the
machine — which is the same trust level `cleo secret set` assumes anyway.

**Costs.** Remote setup is impossible; the first run must happen at the keyboard.
Correct, and worth stating in the install docs rather than discovering.

---

## Still open

- **[open] Google Cloud project for calendar.** D-22 needs an OAuth client. Whose
  project, which consent screen, and where the refresh token lives are setup details
  for the onboarding wizard.
- **[resolved] State repo.** Optional per D-40. The project's own remote is
  `git@github.com:TymchukRoman/cleopatra.git` (code). A *separate* private repo for
  state is configured through the UI when the owner wants backups — never the code
  repo, which is public-shaped and would leak transcripts.
- **[open] `age` key backup location.** Still undecided, and only matters once a
  state repo is configured.
- **[resolved] Quiet hours, timezone, digest time.** Settable in Settings →
  Rhythm, defaulting to exactly the values that used to be hardcoded
  (Europe/Kyiv, 07:30 digest, 22:00–08:00 quiet). `store/preferences.ts` owns
  them; the digest's cron is built from the time rather than stored beside it.
- **[open] Cloud TTS.** D-23 defaults to the offline Windows voice. Whether the
  quality is good enough to live with, or worth adding a paid third party for, is a
  judgement to make after hearing it — and `cleo say "..."` now makes hearing it
  possible, delivered to Telegram so the judgement is made on a phone rather than
  on desktop speakers.

---

*This log is append-mostly. Superseding a decision means adding a new one that says
so, not editing the old one silently — the reasoning that turned out to be wrong is
the useful part.*


---

### D-42 — Non-Claude engines are Claude Code profiles, not a second runtime **[resolved]**

**Decision.** A run that should use a model other than Claude is **the same
`claude` child process with different environment** — `ANTHROPIC_BASE_URL`,
`ANTHROPIC_AUTH_TOKEN` and `CLAUDE_CONFIG_DIR`, set per spawn. The subscription
engine sets none of them.

**Because.** OmniRoute serves an Anthropic-compatible endpoint; its own `launch`
and `setup-claude` commands exist to point Claude Code at it. Taking that route
keeps the agent loop, the MCP transport, streaming, the turn/token/wall-clock
ceilings and the fail-closed toolset assertion working unchanged. The alternative
was writing our own tool-calling loop, which buys nothing except a second thing
to keep correct.

Setting those variables process-wide would be the `--bare` failure this project
forbids: the CLI switches to API-key auth and the owner's subscription login
silently stops being used. Per-spawn is what makes the two coexist, and a test
asserts the subscription path gets an empty environment.

**Amended 2026-08-24 — the local model is a first-class engine.**

The cost below said ollama could not be driven by `claude` because it speaks
OpenAI. That was reasoned about rather than checked, and it was wrong: **ollama
serves an Anthropic-compatible `/v1/messages`**, so the same binary points at it
like any other engine. Verified live against `claude` 2.1.241 before it was
built — an `assistant` turn and a `result` carrying `num_turns`, identical in
shape to the subscription path, which is what lets the accumulator, the
ceilings, the transcript and the toolset assertion carry over untouched.

It works **without `--bare`**, which matters more than it sounds. `--bare` drops
the MCP config, and a run with no MCP config has no capability at all (D-31);
`--strict-mcp-config --mcp-config` was confirmed to take effect on the local
path, so a local run gets the gateway's tools like every other run. The owner's
own `claude-local.cmd` uses `--bare` because it has no MCP server to keep.

Two measured facts shape the ceilings, and both are recorded because neither is
guessable:

- A trivial prompt costs **14,935 input tokens** against a **40,960** window, so
  `LOCAL_CAPS` replaces the frontier's 400,000 rather than being min'd with it.
  Carried over, the ceiling would never fire and the run would die at the API —
  an error where a budget was intended.
- `total_cost_usd` comes back as **0.0747** for a run billed to nobody. D-08 says
  record cost and never gate on it; this one is not even imputed, it is invented,
  so a local run reports no cost at all.

The engine env also maps every model tier onto `qwen3:14b` and declares the real
context window, because the router asks for `claude-opus-5` and Claude Code
otherwise assumes 200k.

**Costs.**
- qwen3 is a reasoning model: unshimmed it spends ~10k characters thinking before
  answering, measured at 275s against 19s through a no-think shim. The shim is
  preferred when one is listening and irrelevant when not — slow is a state,
  broken is not.
- **OmniRoute currently reaches no provider on this machine** — the free tiers
  refuse (`ddgw` → 418 anti-abuse, `felo` → 400) and the `auto/*` pools report no
  connected models. It reports `degraded` rather than `ready`, and nothing depends
  on it.
- It binds `0.0.0.0` with no auth on its default context, which is looser than
  D-27 holds Cleopatra's own surfaces to. `cleo connect omniroute` says so.

---

### D-43 — A generated tool is a declarative spec plus sandboxed code **[resolved]**

**Decision.** The Tools creator emits a typed `ToolSpec` — `name`, `description`,
`language`, `inputs` of `file | text | number | select`, `code`, `produces` — and
Cleopatra renders the form with her own components. The program runs in
`cleo-exec`. A generated tool is also registered as an MCP tool, granted to
`code-work` and no other profile.

**Because.** Model-authored HTML or JavaScript rendered in the dashboard runs
against a page that holds a live session cookie and can reach every API route,
`/api/secrets` included. That is self-inflicted XSS against the highest-value
target on the machine, and no amount of sanitising makes it a good trade when a
declarative schema covers the same ground.

Registering it as a tool is what makes it a capability rather than a page: a
model wrote it once, and no model is involved when it runs. `code-work` only,
because a generated tool executes code and `web-research` exists to read
attacker-authored pages — the profile table's invariant would mean nothing if
code execution sat behind it.

**Amended 2026-08-24 — an input may be optional.**

`ToolInput` had no way to say a field could be left empty, so every declared
input was mandatory and a four-field tool could not be run by filling in one.
Reported as "validation never let me do anything", which is what it was.

Absent still means required, because every tool saved before this declared its
inputs without the flag and flipping the default would silently loosen all of
them. An optional input the owner skipped reaches the program as an **empty
file** rather than a missing one, so the brief's promise — every declared input
is a file under `/scratch/inputs` — holds for the case a program is most likely
to get wrong.

One validator (`validateValues`) serves both the run endpoint and the executor,
and it returns **every** problem keyed by field: a form with four empty boxes has
to light up four times, and a refusal that names no field is a locked door rather
than validation. `PATCH /api/tools/:name` loosens a field without regenerating
the tool — the generator over-declares, because it cannot know the owner never
has a value for "delimiter" — but input *names* are fixed, since the program
opens them by name.

**Costs.**
- Tools are limited to what four input kinds can express. That was the CSV
  example that prompted it, and most of what people actually build.
- Reserved names are refused: the registry resolves by name, so a collision with
  `host_exec` would mean the generated one answers instead of the audited one.

---

### D-44 — Projects are explicitly registered repositories **[resolved]**

**Decision.** An agent may read and write inside a repository the owner
registered, and nowhere else. `project_exec` runs through the same danger
classifier as `host_exec`. There is no separate git tool.

**Because.** Nothing should become reachable by being on disk. Registration
requires a `.git` directory — not a taste preference: a whole drive registered by
accident is this decision with the safety removed, and a repository at least has
a boundary and an undo.

A `git_push` tool that bypassed the classifier would be a hole shaped exactly
like the commands people most want gated, so git goes through `project_exec` like
everything else and `git push --force` still produces a cartouche. The card names
the project, because "run npm install" is not a decidable question when three are
registered.

**Amended 2026-08-24 — a crew, not a pipeline.**

The original loop always started at the planner and handed off by matching the
literal string `NEXT_ROLE: coder` in a role's prose. When that string was absent
— which is most of the time, because it is a magic word at the end of an essay —
no successor was found, and **no successor was treated as finished**. A plan got
written, no code did, and the run reported `done`. Reported as "only the planner
does the work and then it marks it Done."

Four changes, and the first is the one that matters:

- **"Nobody said what happens next" is not "it is done".** A run whose only
  completed steps are the evaluator and the planner stops with `no-work-done` and
  says nothing was changed. A state that flatters a run is worse than a failure,
  because the owner stops looking at it.
- **An evaluator picks the crew first**, on the cheap model. A rename gets a
  coder alone; something real gets planner + coder + tester. Starting at the
  planner meant a typo fix cost a frontier planning call before anything happened.
- **The planner emits assignments with `dependsOn`**, and everything whose
  dependencies are met is dispatched together, two at a time.
- **Any worker may hand to any worker.** The old graph was a fixed pipeline, so a
  tester could never ask for a replan. What keeps an open graph safe is the
  handoff budget, not the graph's shape — which was the load-bearing part all
  along.

Handing off is parsed from a structured block, with the old line still accepted;
a planner that answers in prose has its answer become the first worker's
instruction rather than ending the run.

**Costs.**
- Multi-agent runs are background work. Since D-09 was amended they run under
  pressure and pause only on an exhausted window — but a pause is still possible,
  and it has to say so rather than looking failed. Pinning the run to the local
  engine avoids it entirely.
- Handoffs are capped, and so is how much work one plan may create. A planner
  asked for "everything" could otherwise open twenty frontier runs at once, which
  is a week of quota in a minute.
- The evaluator is one extra call on every task. It is on the cheap model, and it
  pays for itself the first time it declines to hire a planner.

---


---

### D-45 — The design system is vendored, and restraint replaces neon **[settled]**

**Decision.** Cleopatra's interface is built from the supplied Cleopatra design
system: obsidian dark as the primary theme with a papyrus light theme, royal gold
`#C2A05A` as the only accent, Marcellus for display, Outfit for UI, IBM Plex Mono
for data. The tokens and component CSS are **copied** into `packages/ui/src/design`
rather than referenced.

**Because.** It is a complete, coherent language written for this product, and it
answers the brief better than what it replaced. The old system was neon: glows,
bloom, halos, lapis-on-void. This one is the same instinct — regal, Egyptian,
unmistakably not a template — reached through restraint instead of luminosity.

Copied rather than referenced because the source directory is named
`design_system_temp`, and a running product should not depend on a path the owner
may reasonably delete. An upgrade is then a visible diff rather than a silent
change underneath.

**Amended 2026-08-24 — the brain may use the secondary ramps.**

"Royal gold as the only accent" held everywhere until Home's brain reached 360
marks. At that density a single hue stops reading as a made object and starts
reading as texture — the owner's word was *monotone*, and it was the right one.

So the brain, and only the brain, threads **faience, nile and terracotta**
through the gold. Those are the system's own secondary ramps, and they are
turquoise, lapis and carnelian: the three stones an Egyptian goldsmith actually
worked in. Using them there is closer to this decision's brief than gold alone,
not a departure from it.

The proportion is the rule that keeps it from becoming a fruit salad: **roughly
seven marks in ten are gold**, the rest split between the three stones. And it
is scoped — every other surface in the product still has exactly one accent, so
a button, a badge or a link is gold wherever it appears.

**What it costs.**
- **The gold budget is a real constraint.** One gold-filled element per view, and
  it is the primary action. Three views claimed two; a test now enforces it,
  because "the important thing" stops meaning anything at two.
- **Approve and Deny are both secondary.** Making Approve the gold primary would
  be a thumb on the scale wearing a design costume (D-11).
- The old `--space-*`, `--glow-*` and `--lapis-*` tokens are gone. The app's own
  CSS is layout only; a colour literal in it is a review failure, and a test says so.
- The orb and the grain layer are deleted. The orb encoded run state and nothing
  replaced that yet — Home says it in words instead, which is what the design
  requirements always asked for as the accessible fallback.

**Amendments to the system as supplied.**
- **Four contrast failures, fixed by measurement.** The system as supplied does
  not meet the WCAG AA floor it is used at. `--text-3` on `--bg-sunken` measures
  **2.93:1** in papyrus, which is what the rail's group labels were set in. And
  the soft badge tints its background out of its own colour, so a status tone is
  read against a wash of itself: `ok`, `warn` and `info` failed in papyrus and
  `danger` failed in obsidian. Both classes now have static tests, because a
  colour bug is a property of the palette rather than of whichever page happened
  to render it. See `packages/ui/src/design/README.md` for the exact values.
- **Fonts are self-hosted.** The system loads them from the Google Fonts CDN.
  Cleopatra is a local-first personal agent: a CDN font tells a third party every
  time the owner opens the dashboard, and falls back to Times New Roman whenever
  the network is down. 140K of woff2, latin and latin-ext only.
- **The "no emoji, ever" rule is scoped to the interface.** Chat cartouches keep
  their leading glyph: a Telegram message competes for attention in a feed of
  ordinary messages, which is not the problem a dashboard has.

---

### D-46 — A project is a workspace; a repo is a folder **[settled]**

**Decision.** "Projects" meant two things and one of them gave up the name. A
**repo** is a registered folder on this machine that agents may read and write
in, with a crew of roles working against it (what D-44 describes). A **project**
is the workspace built around a piece of work: the repositories it touches, the
links kept for it, what is known about it, and the conversations had about it.
They are separate destinations, and a project *points at* repos rather than
owning them.

The `project_*` MCP tools became `repo_*`, and a new, smaller `project_*` set —
`project_list`, `project_read`, `project_remember` — reaches the workspace.
Those go to `host-work` and to nothing that reads the open web.

**Because.** Two features with one name is one feature nobody can find, and the
owner reported exactly that. Underneath it there was a real gap: everything in
the product was a flat list — links here, chats there, repositories somewhere
else — and the join between them lived only in the owner's head.

Deleting a project detaches its repos and unfiles its links and conversations
rather than destroying them. "I no longer want this workspace" and "throw the
work away" are different sentences and only one of them gets typed.

**Costs.** A table rename in a live database, and every `project_*` tool name
changed under any run that had learned them. Both are one-time; two permanently
confusable nouns are not.

The project facts table is a place a model writes prose, which is exactly what
the extract boundary exists to be careful about. It is mitigated the same way:
typed `kind`, bounded `title` and `body`, and `source` set by the tool rather
than passed to it — so "she believes" can never be recorded as "you said".

---

### D-47 — Work is a row before it is a promise **[settled]**

**Decision.** Anything that outlives the request that started it — writing a
tool, filing a link, running a crew, backing up — is recorded as an **activity**
before it begins. The HTTP handler answers with the record; the work continues
regardless of who is still listening; the dashboard follows it over SSE and a
reload rejoins it. Every activity still `running` at boot is swept to `failed`.

**Because.** Two complaints turned out to be one missing object: "I cannot see
what is happening" and "it stops if I reload". Both are what you get when work
lives inside an HTTP handler — there is nowhere to write progress to and nothing
holding the work up once the socket closes. Hitting "Add tool" and reloading
killed a four-minute generation.

Deliberately **not** the task queue. The queue is durable, retryable,
at-least-once work that must survive a crash and run again. An activity is the
opposite: a narration of something happening now, which after a crash is over
and must say so. Generating a tool twice because the machine rebooted is not a
recovery, it is a second bill.

**Costs.** Two things that look similar — the queue and the ledger — with a
distinction that has to be understood before choosing between them. The comment
at the top of `activity/activity.ts` is load-bearing.

---

### D-48 — The transcript is the record **[settled]**

**Decision.** Conversations and their messages are rows. Each conversation has
its own `claude` session key, and what the owner can read and what Cleopatra
resumes are the same object.

**Because.** They were not. The transcript lived in a React state array while
the server resumed a session that still held every word of it — so a reload
emptied the visible half of a conversation the invisible half went on
remembering. Cleopatra remembered a conversation the owner could not see, which
is the most disorienting failure this product had.

The per-conversation session key is the other half. A single global `chat:web`
meant opening a second conversation silently continued the first.

**Costs.** Transcripts are now on disk, in the database the encrypted backup
covers. That is the point, and it is also a thing to be deliberate about: the
plaintext database holds everything ever said, and D-06's reasoning about what
goes to a remote in the clear applies to it exactly.

---

## What Cleopatra is

### D-49 — Cleopatra is an AI workspace, not a coding assistant **[settled]**

**Decision.** The product is a **personal AI workspace**: automations that run
without being asked, monitoring that notices things first, and quick access to
everything the owner keeps. Working in repositories is one capability among
several, not the point of the product.

Concretely, this orders the work:

- **Automations, monitoring, quick access are the primary surface.** Scheduled
  jobs, watchers, reminders, follow-ups, the digest, links, memory, capture.
- **Chat is the way in**, not a feature beside the others.
- **The repo crew stays and stops growing.** It is good, and it is done. Effort
  goes elsewhere unless something is broken.

**Because.** The build drifted. The last several rounds of work went almost
entirely into the coding crew — roles, handoffs, plans, sessions, transcripts —
because that is the part with the most obvious machinery and the most satisfying
tests. Meanwhile the things the owner actually opens the dashboard for every day
got a list view and a table.

That drift is easy to keep making, because "improve the agent crew" always has an
obvious next task and "make daily work easier" does not. Writing it down is the
only thing that stops it: a decision that says *where effort goes* is worth more
here than one that says what exists.

The name is a hint the product had stopped taking. A workspace is somewhere you
keep things and get things done — not a tool you point at a repository.

**Costs.**
- Some coding-crew work now reads as out of scope that would previously have read
  as obvious. That is the decision working, not a gap.
- "Workspace" is a wide brief and invites sprawl. The three nouns —
  **automate, monitor, reach** — are the test: a feature that is none of them
  needs a reason.

**Amended — what an audit against the three nouns found.**

Measuring the built product against *automate, monitor, reach* turned up four
gaps that had nothing in common except being invisible from inside the code:

1. **The calendar was built and unreachable.** `Calendar` and `GoogleCalendar`
   were complete — OAuth refresh, split scopes, event sanitisation, a Revert on
   every write — and imported by exactly one file, `cli/verify.ts`. No MCP tool
   wrapped them, so no profile declared one. The OAuth project the docs asked the
   owner to create would have unblocked nothing. *A subsystem nothing constructs
   does not exist* is written at the top of `gateway.ts`; it needs to be checked
   against the tool registry too, not only against the constructor list.

2. **Cleopatra could not create an automation.** The owner could type a cron
   expression into a form; she could not schedule anything. So the *automate*
   pillar required the owner to translate their own sentence into `0 8 * * *`
   and paste it into a second screen — which is the work a workspace exists to
   remove.

3. **Monitoring had one shape.** Hash the page, say it changed. That fires on
   adverts and datestamps, and the watches people actually want — a threshold, a
   phrase, a feed — could not be expressed.

4. **There was no search.** Every screen was reverse-chronological-or-nothing.

**The rules these produced, which are the durable part:**

- **A capability is reachable or it does not exist.** Built, tested and
  unregistered is the same as absent, and is harder to notice.
- **Where a notification's words come from is a design decision, not a detail.**
  A watch notification is built from typed fields and the owner's own phrase; the
  page decides whether a message is sent and never a character of what it says
  (Concerns §2). No model runs in the watcher, which is what makes that checkable
  rather than hoped for.
- **Silence has to be distinguishable from breakage.** A watch that has looked
  forty times and found nothing, and one that has been failing since Tuesday,
  look identical from outside — and the owner's confidence in the first grows at
  exactly the rate the second decays. Every poll is recorded, including the
  boring ones, and the same rule now applies to scheduled jobs.
- **Recorded is not the same as shown.** `total_cost_usd` was parsed and
  displayed to nobody; the router's reason for choosing a model was discarded a
  millisecond after it was made. D-08 forbids gating on cost, not showing it.
- **A refusal a model receives must be a sentence.** Handed an exception, a model
  retries with a slightly different name until something sticks; handed "the
  floor is every fifteen minutes", it changes the schedule.

**Amended again — what using it found.**

The first audit was structural: it read the code and asked what was unreachable.
The second was the owner using the thing, which found a different class of
problem entirely — mechanisms that were wired, tested, and *pointed at the wrong
place*.

- **`chooseProfile` tested for a URL before anything else**, so every "watch this
  page" request landed in `web-research`, the one profile with no `watch_for`.
  She answered that she could not monitor anything, which was true of the
  profile she had been given and false of her. Nearly every request of that shape
  carries a URL, so the URL was the worst available signal for it.
- **`SteerableRun.stop()` set a flag nothing consulted.** The websocket answered
  `{accepted: true}` and the run finished anyway.
- **`TaskQueue.enqueue` is called from nowhere**, so the "Tasks" screen listed
  only channel messages while the real record lived in `activities`.
- **The scheduler created no activity**, so unattended work was invisible while
  it happened — the brain sat at rest during a watch sweep.

The rule that covers all four: **a mechanism is not finished when it works, only
when something calls it and a surface shows it.** Every one of these had tests
that passed.

And one that is a standing hazard rather than a bug: `runner-settings.json` is an
enumeration, and CLI 2.1.241 added a `Workflow` tool it had never heard of. The
fail-closed assertion caught it, which is the system working — but the owner's
first symptom was their work being refused after the answer had already streamed
to them. The check now runs at `system/init` so a bad lock refuses before a token
is produced, and `cleo doctor` asks the CLI what it would actually offer, so the
next upgrade is a red line in a report rather than a mystery.

**What was deliberately *not* built, and why:**

- **Credentialed HTTP endpoints.** `http_request` calls endpoints the owner
  registered and attaches no credential. A response body is untrusted content
  whoever serves it, and the profile table's rule is that credentials are
  unavailable to anything reading untrusted content. An API needing a key is
  served by a generated tool (D-43), which runs sandboxed and holds its own.
- **Deleting a built-in job.** They are code, not rows, so a "delete" would be
  undone by the next restart. They pause instead — except `approval-expiry` and
  `heartbeat`, which refuse: both fail *quietly* when off (approvals wait
  forever, reminders never fire), and the owner would not find out until they
  needed the thing that had stopped.
- **A document viewer in the Library.** One per format is a lot of code, and
  every one of them is a place where file content reaches a page holding a live
  session. Artifacts open in whatever the owner already uses, and the row
  carries enough to decide whether to open it.
- **Generated tools in `host-work`.** The obvious repair for "she cannot reach a
  tool I made in ordinary conversation" is to widen the grant, which
  `ToolRegistry.grant()` refuses and correctly: a generated tool is sandboxed
  code execution and `host-work` executes on the owner's machine. The profile
  moves to the tool instead — a message naming a created tool routes to
  `code-work`, which already has it. That direction is safe by construction:
  `code-work` is containerised and holds no credentials, so being talked into it
  is a demotion.

---
