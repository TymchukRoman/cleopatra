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

### D-20 — Navigation is eight grouped destinations **[resolved, amended twice]**

> **Amended 2026-08-24: eleven, in four groups.** Tools, Projects and Links each
> earned a destination by being a feature rather than a panel. Grouping is what
> keeps eleven scannable where a flat list would not be — and a feature with no
> destination is a feature nobody can reach, which is a mistake this project has
> already made at scale.
>
> **Amended 2026-08-26: twenty, and the rail is allowed to give way.** The count
> kept rising and nothing was checking that the rail still fitted on a screen.
> At twenty it did not: 960px of destinations against a 900px laptop, inside
> `.app { overflow: hidden }`, so the tail was not scrolled but **clipped** —
> and `margin-top: auto` on the foot collapses the moment there is no free
> space, which meant Sign out went first. On an ordinary panel there was no way
> to reach Settings or sign out with a mouse.
>
> The rail is now three bands: the brand, a list that scrolls, and a foot that
> does not. **Settings and Sign out live in the foot**, which is what this
> decision and Design §4 always said and what the code never did. A density pass
> (rows 36 → 32px, tighter group labels) takes the rail to 844px, so nothing
> scrolls at 864 — a 1920 panel at the 125% scaling Windows sets by default — or
> above. 1366×768 scrolls by 108px, with the exits still pinned.
>
> **Twenty is the rail full, and that is now measured.**
> `tests/e2e/rail.test.ts` renders it at four real panel sizes and fails if any
> destination is unreachable, if either exit needs scrolling, or if the list
> scrolls at all at 864 or above. The last of those is a guard meant to stop
> you: destination twenty-one makes it fail by name, and the answer is to merge
> two or to decide deliberately that the rail scrolls on a laptop — not to relax
> the number.
>
> **Amended 2026-09-25: eleven, in two groups (D-148).** Nine destinations went
> with the features behind them. *Overview* — Home · Chat · To do · Approvals ·
> Tools; *Ledger* — Jobs · Mornings · Library · Links · Logs; Settings pinned in
> the foot. The rail test now guards a rail with room to spare.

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

**And it was deleted, on 2026-08-25.** The clause above stopped being
hypothetical: `design_system_temp/` is gone from the tree and the product did not
notice, which is the whole return on having copied it. Re-vendoring is now
"obtain the system, diff it against `packages/ui/src/design`" rather than a path
reference to something that is not there.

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

- **Inbound triggers — something outside saying "this happened".** Declined by
  the owner, 26 Aug 2026, when the competitive survey's last three rows were put
  to them. D-27 already permits the Tailscale interface, so the *binding* was
  never the obstacle: the obstacle is the shared secret, which makes it a
  credentialed HTTP endpoint and so an anti-feature (Blueprint §9). Everything
  reactive stays on a clock, and the cost is accepted latency — a thing that
  happens at 09:00 is noticed at the next sweep. Do not re-propose this as a
  "tailnet-only, so it is safe" endpoint; the tailnet was never the question.
- **Host activity tracking — what you actually spent the day on.** Declined by
  the owner, 26 Aug 2026. Reading foreground window titles is `child_process`
  and so passes D-26 on the letter of it, which is exactly why this needed an
  answer rather than a rule: it is the only feature ever proposed here that
  watches the owner rather than the world. Cleo watches the world. Correlations
  (D-83) keep working from check-ins the owner writes themselves, which is the
  version where they chose what was recorded.
- **Web Push to a phone.** Declined by the owner, 26 Aug 2026. It routes through
  a browser vendor's push service, and a third party in the notification path
  contradicts the argument the whole product is built on. Telegram and Discord
  already reach a phone once configured; D-102 makes it visible on the Settings
  screen when *nothing* does, which was the real failure underneath the request.
  A self-hosted relay was offered and declined for the same reason — unless the
  owner runs it themselves it is a smaller third party, not none.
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
- **A rubric-and-grader loop over her own output.** Cut in D-67. It needs a
  second model call per deliverable on fresh context, which doubles the quota
  spent on unattended work, and D-49 orders effort away from that machinery.
- **A project that holds a watch or an automation.** Declined in D-66. D-49
  orders effort away from projects and nothing there is broken; naming one for
  its project, plus search, already finds it.
- **An automatic event when a task finishes.** Declined in D-61. The explicit
  form — an automation calling `http_request` by name as its last step —
  already exists; the automatic one is a standing outbound channel carrying run
  output that nothing gates. "Tell me when it is done" is served by the
  completion notification instead.
- **A tool that deletes Library artifacts.** Removing one is a button on the
  Library screen (D-58), never a capability a run can call. The only thing a
  tool would buy is "ask her to clear out old summaries", and it would cost a
  power that is unrecoverable when misused — plus a tier-3 cartouche per
  deletion, which is absurd for housekeeping.
- **Generated tools in `host-work`.** The obvious repair for "she cannot reach a
  tool I made in ordinary conversation" is to widen the grant, which
  `ToolRegistry.grant()` refuses and correctly: a generated tool is sandboxed
  code execution and `host-work` executes on the owner's machine. The profile
  moves to the tool instead — a message naming a created tool routes to
  `code-work`, which already has it. That direction is safe by construction:
  `code-work` is containerised and holds no credentials, so being talked into it
  is a demotion.

---
### D-50 — The card is the outcome; the journal is the story **[settled]**

**Decision.** An activity keeps two records of itself. The **card** carries the
last forty steps while it runs and none once it settles — a finished card reads
as one sentence. The **journal** (`activity_journal`) keeps every step it ever
reported, for thirty days, and is fetched on demand.

**Because.** `settle()` set `steps: []`, and the reasoning for that was right
about the card and wrong about the record. A scheduled job that failed at 04:12
left one line of detail and no trace of what it had been doing — and the moment
you most want the story is the moment it had already been thrown away. The two
have genuinely different jobs: one is glanceable, one is diagnostic, and making
one object serve both is what lost the second.

A table rather than a second column, because the card wants the last forty and
the journal wants all of them. One JSON blob cannot be both without the card
paying for the journal's size on every read.

**Costs.**
- A row per step. A chatty week is tens of thousands of rows, which is why
  retention exists (`housekeeping`, weekly, thirty days).
- The narration is now durable, so anything a step's text contains is kept for a
  month. Steps are written by the runner, not by fetched content, so this does
  not widen what untrusted text reaches — but a step that quoted a page would
  now persist, and steps should stay descriptions of actions.

---

### D-51 — She starts ollama, and never stops it **[settled]**

**Decision.** When the sixty-second probe finds nothing answering on a
**loopback** `ollama.baseUrl`, Cleopatra spawns `ollama serve` detached and
unref'd. She never signals it, never stops it, and `OllamaStarter` deliberately
has no `stop()`. Five attempts, ten minutes apart; the counter resets the moment
ollama is seen alive.

**Because.** The local engine is the dependable non-Claude path — the classifier
and link classification are built on it — and it was reachable only when the
owner had remembered to start it from a terminal. The probe already asked every
minute whether it was there; doing something about "no" is the whole feature.

Owning the child outright was the tidier design and was rejected: an ollama
Cleopatra started is indistinguishable from one the owner started for their own
work, so `cleo stop` taking it down is a surprise the first time it happens and
a data-losing one if something was mid-generation. Never killing is the
conservative half of the trade, and the one the owner chose.

Loopback only. Starting a daemon is a local act; pointed at another host the
right answer is to report it unreachable, not to bind a port nobody is watching
and call it success.

**Costs.**
- An orphan process is possible — ollama outlives her by design, including after
  a crash. It binds a port, so a second one exits immediately.
- Host control stays `child_process` only (D-26). No new dependency.
- The capability message had to learn a second sentence: "starting it" and
  "tried and could not" want different things from the owner.

---

### D-52 — Overdue is read from the schedule, not from the process **[settled]**

**Decision.** `isOverdue` derives a job's missed occurrences from its cron
expression and the clock, never from `Cron.previousRun()`. Work missed while
Cleopatra was down is run once at boot by `Scheduler.catchUp()` — once each,
however many turns were missed, sequentially, and never while paused.

**Because.** `previousRun()` is the last time *that object* fired, and it is
`null` for a Cron constructed at boot. So every job read as healthy for one
interval after every restart, a weekly job for a full week, and any check made
at boot — which is exactly when a catch-up sweep runs — found nothing wrong no
matter what had been missed. The overdue badge on the Jobs screen was therefore
wrong precisely when the owner had most reason to trust it.

The underlying failure is worse than the badge: croner has no memory, so a
scheduled time that passes while the process is down is never fired and never
mentioned. A laptop that sleeps overnight silently skips the 03:00 backup, and a
job that never ran looks exactly like a job with nothing to report — the one
failure mode a monitoring product cannot afford.

**Costs.**
- The interval is taken from the next two occurrences, which is an approximation
  for irregular schedules. Two missed turns rather than one is the lenience that
  makes it safe: being wrong costs a badge one turn late, not a false alarm.
- A job that has never run is never overdue, because "new" and "broken" are
  indistinguishable from here and a fresh install must not greet its owner with
  five warnings. `lastError` covers the genuinely broken case.
- A catch-up at boot spends quota on work the owner was not present to ask for.
  It is bounded at one run per job and obeys the global pause.

---

### D-53 — Home is mission control **[settled]**

**Decision.** Home carries an **attention band** above the stage: jobs that
failed or stopped running, watches the product has judged broken, and the global
pause — each with the buttons that fix it. Running work moves into a `Running`
panel with an elapsed clock and, where a task id makes it real, a stop button.

**Amends D-49's Home composition.** That said "the brain across the full width,
and nothing else", and the negative margin that pulls the stage under the topbar
was built for it. When Home has something to say, the content now starts below
the topbar like every other screen. On a healthy day nothing is raised and the
composition is exactly the one that shipped.

**Because.** Every fact in the band was already computed and drawn somewhere the
owner had to think to visit. The normal way to discover the nightly backup had
failed four nights running was to go looking for it; the normal way to *not*
discover it was to have no reason to look. A failure the owner has not seen is
not a failure the system has reported, and Home is the screen that is open.

The elapsed clock is the other half. A card reading "Reading a page" is
reassuring at four seconds and alarming at four minutes, and it looked identical
at both.

**Costs.**
- A second warning surface on Home beside `home__notice`. They share an idiom
  deliberately; two warning styles would read as two unrelated systems.
- The band must stay silent on a good day. One that is always populated is one
  the owner learns to scroll past, which is why the paused case collapses to a
  single row rather than one per suppressed job, and why an errored job is not
  also listed as overdue.
- Stopping is offered only where it works. A control that is present and answers
  409 is the bug the owner already found once, in the chat cancel button.

---

### D-54 — Nothing she spawns may open a window **[settled]**

**Decision.** Every `spawn`/`execFile` in this tree passes `windowsHide: true`.
It is not a per-call judgement: a host process that puts a window on the owner's
desktop is a bug whatever it is running.

**Because.** `launchDetached` starts the gateway with `detached: true`, which on
Windows is `DETACHED_PROCESS` — she then has **no console at all**. A
console-less parent spawning a console application with no creation flags makes
Windows allocate a new console for the child, and that console is visible. So
every chat opened a cmd window and left it there for the length of the run.

`buildSpawnOptions` was the one site in the tree that had been missed; the
other nine already set it. It stayed invisible for as long as Cleopatra was
only ever started from a terminal, whose console the child inherited silently.
Start-at-logon (D-26's script, `cleopatra-start.vbs`) is what exposed it — the
feature did not introduce the bug, it removed the thing that was hiding it.

Measured rather than reasoned about: a console-less parent spawning `ping`
without the flag produced one visible `ConsoleWindowClass` window and with it
produced none.

**Costs.**
- A console child can no longer be watched by looking at it. Nothing here was
  ever meant to be — the runner parses `stream-json` off the pipe, and a window
  the owner can see is a window they may close mid-run.
- One more thing to remember at a new spawn site. `run.ts` proves remembering
  does not scale, which is why the test asserts the option rather than trusting
  the next author.

---

### D-55 — A capability the owner cannot reach is not a capability **[settled]**

**Decision.** Every capability this product has must be reachable from the
dashboard, and every fact it computes about itself must be visible somewhere or
deleted. Fourteen findings from a repo scan are settled here as one rule,
because they were all the same mistake.

**What was built server-side and reachable from nowhere.** Undo (`/api/reverts`,
D-03's whole tier-2 affordance, previously only `/undo` in chat and only for one
action); steering a running task (a route *and* a websocket frame, no screen);
endpoints (a full API, no screen, so the only way to register one was to ask her
in conversation); removing a stored credential (`cleo secret rm` from a
terminal, which is the wrong asymmetry at the moment you have decided a token
leaked); revoking a sign-in (`listSessionTokens` had exactly one caller, a test);
re-checking one watch (the only repair offered was deletion, which is the wrong
answer when the cause was a site down for an hour); renaming a conversation.

**What was computed and shown to nobody.** `setupHref` — nine values, drawn by
nothing, every one pointing at a `/connections/*` route that has never existed.
Removed rather than repaired: what the owner needs is *what to do*, which
`Capabilities.tsx` already holds as prose beside the field. **This is the third
instance of the shape that shipped `restartPending` twice.** Also the digest's
own auto-pause: after five unopened mornings it stops, and `enabled` is a
different setting, so the Jobs screen went on showing it scheduled with a next
run while it had quietly given up.

**What promised more than it did.** Search said "everything the owner keeps" and
covered nine kinds of fourteen — Library, Mornings, Projects, Repos and
Endpoints were absent. And the watch form: `watchFor` has been a four-mode union
since watches shipped, `api.ts` says "the form offers something better", and the
form sent no mode at all, so every watch made from the dashboard was the
whole-page hash that the same comment calls out for firing on adverts and
datestamps. ⌘K did the same thing silently; it now hands the address to the form
and lets the owner choose.

**Because.** Each of these passed its tests. The build record's rule — *a
mechanism is not finished when it works, only when something calls it and a
surface shows it* — had been applied to features and not to the affordances
around them. A monitor that cries wolf, an undo you cannot reach, and a search
box that quietly means "most things" all fail the same way: they teach the owner
not to trust the thing that is working.

**Costs.**
- More surface to keep honest. The mitigation is that most of these render
  nothing when there is nothing to say — no held notifications, no reverts, no
  digest warning — so a healthy install is unchanged.
- Removing `setupHref` is a breaking change to `CapabilityState`. It was worth
  it: a field carried across the wire to point at a 404 is a lie with a type.
- `/api/sessions` revokes the caller's own session too. Deliberate: "everywhere"
  that spares the browser you are holding cannot help when the browser you are
  worried about is elsewhere.

---

### D-56 — Voice notes are wired, and the blueprint was the stale document **[settled]**

**Decision.** D-35 stands and is now implemented: a voice note sent to Telegram
is transcribed locally and becomes the message body. `voice.in` is a registered
capability, so it reports `unconfigured` until a whisper model exists — which is
what `CLAUDE.md` had claimed for months.

**Because.** Three documents told the owner to install a whisper model to unlock
a capability, and `Transcriber` was referenced by exactly one file: `cli/verify.ts`.
It was implemented, tested, and connected to nothing.

The near-miss is worth recording. The obvious reading was that **D-23** ("no
speech-to-text… she speaks, she does not listen") and blueprint §9 ("Voice
input… no speech-to-text") had settled the question, and the correct action was
to delete the code. That was wrong: **D-35 [resolved] explicitly narrows D-23**
and says so in as many words — "the contradiction was in the wording of D-23,
not in the intent". Blueprint §9 was simply out of date and has been corrected.

**The allowlist runs before the download.** The pipeline's rule is allowlist
first, before anything is parsed or logged; an adapter that fetched the audio
and spent a whisper run *before* emitting would have done both on a stranger's
message. Text can afford to be gated downstream because reading it costs
nothing. This cannot, so the owner check is in the adapter.

**Costs.**
- The Telegram adapter now knows about transcription, which is a coupling it did
  not have. The alternative — a lazy `transcribe()` on `InboundMessage` resolved
  after gating — is tidier and was not worth the refactor for one adapter.
- Discord voice notes are still ignored. Same shape, unbuilt.

---

### D-57 — What was working and is not, is watched like everything else **[settled]**

**Decision.** Capability health is tracked the way job health already was: the
heartbeat compares which capabilities are `degraded` or `failed` against the
last picture and notifies once per outage, and Home's attention band raises them
above the jobs and watches they break. Three smaller repairs of the same shape
ship with it — the chat says which model answered, an automation's last answer
is shown, and the bind addresses reach the screen.

**Because.** Every other kind of unattended failure watched itself. Jobs had
`unhealthy()` and a once-per-outage message; watches counted consecutive
failures and alarmed on a threshold. Capabilities had neither — the registry
could say what was wrong *if asked*, and only the Settings screen asked. Docker
stopping takes out every watch, every fetch and all browsing, and the first sign
was watches failing often enough to be judged broken, days later, reported as a
watch problem rather than the one cause underneath them.

**`unconfigured` is deliberately not a fault.** A fresh install has eight and is
working as designed (D-36). `Onboarding` counting `degraded` as *satisfied* is
also right, for the question it asks: "did you connect a channel" is yes for one
that is configured and currently down. This asks a different question.

**Fingerprinted by id, not by reason.** The reasons move on their own — the
ollama sentence changes with whether starting it has been tried (D-51) — and
alarming on wording would re-notify every five minutes while nothing changed.

**The three that came with it.**
- **The chat never said which model answered.** The server has always sent a
  `routed` frame with engine, model, effort and the router's sentence; the
  client dropped it, and the only trace was a step line cleared by the first
  token. On auto that is the question — this turn either spent subscription
  quota or ran on the owner's own GPU, and afterwards the two looked identical.
- **An automation's last answer was recorded and shown nowhere.** Four hundred
  characters of it, stored since automations shipped, while the row displayed
  only *when* it ran. For `deliver: 'notify'` the answer went to a chat channel
  and left no trace on the screen that owns the automation.
- **`plan.addresses` never reached the health payload.** Computed since D-27 and
  sent to nobody, so the one thing needed to *use* remote access — the tailnet
  address to type into a phone — was known to the process and to no one else.

**And one lie repaired.** `keys.ts` claimed the `g` table was derived from the
list the help sheet renders, "so the two cannot disagree". It was not; they were
two literals side by side, and they disagreed the moment seven destinations were
added to one. `GO_KEYS` is now built from `SHORTCUTS`, and a test asserts every
screen has a key and every advertised key has a screen.

**Costs.**
- A second alarm channel. Docker going down now sends a capability message *and*
  eventually job or watch messages. That is honest — they are different facts —
  and the capability one leads because it is the cause.
- The chat meta line is longer. Worth it: it is the only place the routing
  decision was recoverable after the fact without opening Activity.

---

### D-58 — The Library can be tidied, from the screen and not by a tool **[settled]**

**Decision.** `DELETE /api/library` removes one artifact, reachable from a
per-row control on the Library screen that arms on the first click. There is
**no `workspace_delete` tool**, and generated tools cannot reach this.

**Because.** The Library only ever grew — a list and an open, with no delete
anywhere — while an automation set to `deliver: 'artifact'` writes a file every
single run. Neither the owner nor Cleopatra could tidy up, and nothing in the
decision record had ever said whether that was on purpose.

**Why not a tool.** A run that can delete the owner's files is a power with no
compensating benefit: the only thing it buys is "ask her to clear out old
summaries", and D-03 would make each deletion a tier-3 approval cartouche, which
is absurd for housekeeping. The failure mode is worse than the convenience — a
page that talked a run into deleting the Library is unrecoverable, and this is
precisely the direction D-02 exists to prevent.

**Confinement is reused, not rewritten.** `removeArtifact` goes through
`resolveArtifact`, which already anchors to the two roots, refuses a directory
and refuses a path that is not there. The build record has *twice* recorded a
path resolved against the wrong base silently disabling a control, and a delete
is the one operation where that is unrecoverable. The source is checked strictly
here, which `resolveArtifact` does not do — it maps anything that is not
`tool-runs` onto the workspace, forgiving for a read and wrong for a delete.

**Costs.**
- A destructive control on a screen, one arming click from firing. Mitigated by
  the two steps and by the label changing rather than only the colour.
- No retention sweep. Artifacts still accumulate unless the owner removes them;
  an age-based sweep like the journal's was considered and left out, because a
  file she wrote for you is not narration and should not expire on a timer.

---

### D-59 — A timestamp names when the thing happened, not when you asked **[settled]**

**Decision.** `CapabilityReport.checkedAt` is removed. It was `Date.now()` taken
at serialisation — the moment the report was *requested*, labelled as the moment
the capability was *checked*.

**Because.** For most probes those are the same instant and the field was
harmless. Two are not: `sandbox.docker` and `engine.omniroute` answer from
`lastKnown()`, which returns a cached verdict and kicks off a refresh in the
background (`omniroute.ts:107-110`). Their state can be minutes old while the
timestamp beside it reads *now*.

Nothing rendered it, so no owner was ever misled — which was equally true of
`setupHref` right up until it was removed for the same reason (D-55). The rule
this repo keeps paying to relearn is that a field which would lie the moment
someone drew it is worse than an absent one, because the person who draws it
will reasonably believe the name.

Removed rather than repaired. Making it truthful means threading a real probe
time out of two cached engines and into a wire type, for a line no screen has
asked for. When something does want probe freshness — and D-57 makes that
plausible, now that a degraded capability raises an alarm — it can be added then,
with a source that actually knows.

**Costs.**
- A third breaking change to `CapabilityState`/`CapabilityReport` in two days.
  They are internal to this tree and typechecked end to end, so the cost is one
  compile.
- If a "checked 30s ago" line is wanted later, it is now new work rather than a
  field waiting to be used. That is the right trade: the field waiting to be
  used was wrong.

---

### D-60 — A feature with one dimension usually wants a second **[settled]**

**Decision.** Fourteen items from the fourth scan, settled together because they
are one observation: almost every gap found was a capability that existed with a
single setting where the owner needed two.

**Scheduling.** Automations were recurring only — `remind_me` notifies and does
not work — so "draft the summary at 5pm today" had nowhere to live. `runAt`
makes a one-off, and `oneOffState` derives it from the row and the clock rather
than from a live timer, because croner has no memory of a moment that passed
while the process was down (the hole `isOverdue` closes for recurring work). The
dashboard form also stopped demanding cron: `cronFromWords` reads the shapes
people ask for and **returns null for everything else**, which is the whole
design — a job silently running at the wrong time is found out weeks later, and
"I did not understand that" costs one retype.

**Trackers.** A watch could be deleted and not held, so a site down for a week
meant delete-and-remember-to-recreate. And `DELETE /api/trackers/:id` called
`satisfy()`, so one × recorded "the thing happened" whichever the owner meant —
the single distinction a follow-up exists to make. Now `paused`, and `satisfied`
versus `cancelled`. `watches()` deliberately does **not** build on `open()`: the
sweep needs paused ones gone and the screen needs them present, and a paused
watch that vanished would be one nobody could resume.

**The digest.** All-or-nothing, so an owner who read the follow-ups and ignored
the activity counts could only stop the whole thing — which is what they did.
Per-source switches, and a preview that composes without sending, because
checking a change should not mean messaging yourself.

**Links.** Kept forever and never looked at, so "reach" filled quietly with
addresses that 404. A weekly sweep records a verdict — **only a boolean leaves
the sandbox**, which is the narrowest typed extract there is and keeps this from
becoming a channel for page text (Concerns §2).

**Things carried and never shown.** The profile a run chose — the D-02 boundary,
and the reason "I cannot monitor that" was ever true — reached `TurnOutcome` and
no screen. Search carried `at` on every result and could not narrow by it; the
chips are a filter, not the operator language `search.ts` refuses on purpose.

**Reach.** "Run now" existed for the built-in jobs and not for the owner's own
automations, which is backwards. A run that finished after the tab closed said
nothing; past ninety seconds it now says so, through the channel that exists.
Discord got Telegram's voice branch, with the same rule: **the owner check runs
before the download**, because text can afford downstream gating only since
reading it costs nothing.

**People and places** became their own namespace (§10, from Gemini for Home).
`agent-reviewed` like preferences: an agent writing relationships about real
people unreviewed is the version of this feature nobody wants.

**Costs.**
- Three migrations (19–21) in one pass. Each adds nullable columns with
  defaults, so every existing row keeps its meaning.
- More surface to keep honest, and one more notification channel. The long-run
  threshold is the mitigation: a message per quick answer is one that gets muted
  along with the useful ones.
- `cronFromWords` is not a parser and will refuse things a model would manage.
  That is deliberate; the expression box is still there, and null is what sends
  the owner to it.

---

### D-61 — No automatic event when a task finishes **[settled]**

**Decision.** Cleopatra does not fire an outbound event or webhook when work
completes. Blueprint §8 names the pattern; it is declined.

**Because.** The safe form already exists and is explicit: an automation can
call `http_request` by name as its last step, which the owner wrote, for that
job, once. An automatic fire-on-completion is something else — a **standing
outbound channel carrying run output**, on by default for every task, gated by
nothing and reviewed by no cartouche. That is the same shape as credentialed
endpoints, already on the not-built list, and it fails the same way: a mistyped
or compromised endpoint leaks continuously rather than once.

The owner-facing want underneath it — "tell me when it is done" — is real and is
now served by D-60's completion notification, through the channel that already
carries everything else.

**Costs.**
- No pipelines. One automation cannot trigger another by event; it has to call
  the next thing itself, which is more typing and entirely visible.
- If this is ever reopened, the question to answer first is what the event
  *carries*. A bare "task X finished" is a much smaller decision than one
  carrying the output, and conflating them is how the dangerous version gets
  built by accident.

---

### D-62 — The scan's best target was the previous scan's work **[settled]**

**Decision.** Fifteen items from the fifth scan. Five of them were defects in
D-60, shipped the day before — and that is the finding worth recording, more
than any individual fix.

**What D-60 got wrong.**
- A one-off automation stored `0 0 * * *` as a placeholder and the row rendered
  `describeSchedule` over it, so the table asserted *"Next at 00:00 on
  Wednesday"* for a job that runs once at the time the owner chose. A
  confident, specific, wrong sentence — the quota governor's phantom reserve,
  one year later.
- A finished one-off was disabled, so the row offered **Resume**. It succeeded,
  returned ok, and did nothing, because `oneOffState` reports `finished` and the
  scheduler skips it. A control that is present and silently does nothing is the
  bug D-55 exists to prevent, written while fixing that bug.
- `links.check`, `endpoints.remove` and the `people` namespace each had a route
  and no way to reach it. Three instances of the shape, in code written to close
  that shape.

**Why it happened.** The defect engine looks for seams between layers, and the
newest code has the most seams that nothing has crossed yet. A scan run the day
after a large change should start there, not treat it as trusted ground.

**The rest.** Watches gained hours and a cadence (`dueForCheck`) and a *try it
now* that fetches once and creates nothing. Reminders can be snoozed —
`firedAt` is cleared, because a snoozed reminder has not happened and the
heartbeat raises what is due and unfired. Automations can go to one channel
rather than all. The run journal is searchable, Activity can be narrowed by
date like Search, endpoints are swept for health beside links, past approvals
are shown, and a conversation can be kept as an ordinary artifact.

**Costs.**
- Three more migrations (22–24), all nullable with defaults.
- `tryWatch` spends a container per press. It is owner-initiated and bounded,
  which is the same trade `checkNow` already makes.
- The endpoint check is a `HEAD` with the body discarded — a verdict, never
  content, because a response body is untrusted whoever serves it (D-49).

---

### D-63 — A test with no timeout has the wrong budget, not a flake **[settled]**

**Decision.** `server.test.ts`'s sign-in test carries an explicit 30s timeout.

**Because.** It hashes a password twice with argon2id, which is *meant* to be
expensive (D-34), and it had no timeout — so vitest's 5s default applied. It sat
just inside that until enough suites ran alongside it, then failed as a timeout
that read like a broken sign-in. It passed in isolation every time, which is the
signature of a budget problem rather than a logic one.

The rule: a test whose subject is deliberately slow states its own budget. The
default is for tests that should be fast, and using it for one that should not
be turns unrelated load into a false failure — the most expensive kind, because
it sends you looking at the wrong code.

---

### D-64 — A setting must reach every reader of it **[settled]**

**Decision.** Eleven items from the sixth scan. Seven were defects in D-60 and
D-62, and all of them are one mistake: a field was added, one reader was taught
about it, and its neighbour was not.

**The paused tracker, twice over.** D-60 added `paused` and filtered it in
`open()`. `due()` — the method the heartbeat calls to raise reminders — reads
`all()` and never looked at it, so a paused reminder went on firing. And
`/api/jobs` sent `open()`, so the row vanished from the screen along with the
only control that could bring it back. Held and still nudging, from somewhere
you cannot see: worse than either half alone. `outstanding()` is now "what the
owner still has" as distinct from "what should fire" — the same split
`watches()` was given at the time, on the neighbour nobody checked.

**Done and Never mind, recorded and unreadable.** D-60 split `satisfied` from
`cancelled` because telling them apart is the whole reason a follow-up is not a
reminder. The answer went into a column that never crossed the wire, on a row
that leaves `open()` the moment it settles. A distinction built to be read later
with no later at all. `settled()` is that later.

**A comment describing a mechanism that did not exist — mine.** `watch-window.ts`
said the hours were read "in the gateway's timezone" and called `getHours()`,
which is the machine's. `minutesInZone` is now exported from `schedule.ts` and
both readers of "until six" share it, because two that disagree is worse than
either.

**The rest.** A watch can send to one channel, as an automation could since
D-62 — including its outage report, since an alarm arriving somewhere its alerts
do not is one nobody connects to them. A second keep no longer overwrites the
first. A waiting one-off can be moved instead of deleted and rewritten. An
automation keeps its answers rather than one slot. And the weekly sweep's
verdict finally reaches the two surfaces that should carry it: the morning, and
Home — through **one** reader, `unreachableKept()`, because two counts of the
same thing drift and the second is always the one nobody notices is wrong.

**Costs.**
- Migrations 25 and 26. Both nullable-or-new, so existing rows keep their
  meaning.
- `automation_runs` grows per run, swept on the journal's own retention. One
  clock for both, deliberately: two would drift apart.
- More rows on the Jobs screen. Mitigated by the same rule everywhere else here
  — the Settled list and the earlier-answers control render nothing when there
  is nothing to say.

**Amends D-63.** Its rule — a test whose subject is deliberately slow states its
own budget — was applied to one file and not to `owner-control.test.ts`, which
signs in eight times and failed under load the same way. The rule was right; it
had one caller.

---

### D-65 — The budget belongs where the slowness is **[settled]**

**Decision.** Nine items from the seventh scan, plus a generalisation of D-63.

**D-64 repeating itself, three times.** `channel` is a column on `trackers` —
reminders, follow-ups and watches alike — and D-64 taught only the watcher to
read it, so every reminder row carried a setting that governed nothing, one
commit after a decision written about exactly that. `settled()` sorted on
`createdAt` while the payload displayed `firedAt`, and neither was right:
nothing recorded *when* a tracker was settled at all, so a follow-up made three
weeks ago and marked done this morning read as three weeks old. `endedAt()` is
now the one reader both the sort and the row use. And `recordRun` wrote a
history row for an answer that was empty.

**Seeing a problem you cannot fix is worse than not seeing it.** D-60 and D-64
made a dead link and a watch's last value *observable* and left both
uncorrectable — the repair for "it moved" was delete and re-add, losing the
tags, the date and the history. A link's address and a number watch's threshold
can now be revised in place. Both clear the stale verdict with the change,
because an answer about the old address is not an answer about the new one.

**And three smaller things.** A finished one-off is swept on the journal's
clock, its answer surviving in the run history. A kept link becomes a watch
through the handoff the palette already uses. And `costUsd` — on every receipt
since D-49 and never added together — is summed on the Activity screen, with
local runs *excluded* rather than counted as zero, because the CLI's price for
them is fiction and a zero would put them in the denominator.

**Generalising D-63.** Its rule — a test whose subject is deliberately slow
states its own budget — was right and did not scale: it was applied per test,
so each new slow test inherited the wrong default again. It failed three times
in two days, each one sending someone to look at the wrong code. The budget now
sits in `vitest.config.ts` where the slowness actually lives. Fast unit tests
are unaffected: a fast test does not notice a generous ceiling.

**Costs.**
- Migration 27, nullable.
- A one-off is now deleted a month after it runs. Its answer is kept; the timer
  is not. A recurring automation is never touched — those are the owner's
  standing instructions.
- A 30s default hides a test that has genuinely hung until the run ends. The
  alternative was false failures on code that works, which is worse: one wastes
  a minute, the other sends you debugging the wrong thing.

---

### D-66 — A project does not hold a watch or an automation **[settled]**

**Decision.** `projectId` stays on activities, links and conversations. Trackers
and custom jobs do not get one.

**Because.** D-49 orders effort away from projects — "one capability among
several, not the point of the product" — and says to touch that area only when
something there is *broken*. This is absent, not broken: a watch works
identically whether or not it carries a project label.

The cost is not the column. It is that every list, every create form and the
project page would have to learn about it, which is surface growth in exactly
the part of the product a settled decision deprioritised. The benefit is
organisational rather than a capability.

And the cheap version already works: a watch or an automation can be *named*
for its project, and search covers both kinds since D-55 — so "kitchen" finds
them today, without a schema change.

**Reversible.** If projects ever become where the daily work happens, this is a
column and a filter, and D-49 is the decision to revisit first.

---

### D-67 — The grader loop is cut, not deferred **[settled]**

**Decision.** `quality/grader.ts` and its test are deleted. Cleopatra does not
run a rubric-and-grader loop over her own output.

**Because.** It was three exported functions, a test file, and **no importer
anywhere in `src`** — built during Phase 4, never connected, and listed in the
build record as part of a phase marked *Built*. Blueprint §11 makes it that
phase's gate: "grader demonstrably improves outcomes." Nothing ever measured
it, because nothing ever ran it.

Wiring it now is not free. The scoring itself is pure — `grade` takes verdicts
and returns a result — but the verdicts have to come from **a second model call
per deliverable, on fresh context**, which is the whole point of the design and
the whole cost of it. Applied where it would help most (an automation, judging
its own unattended answer) it doubles the quota spent on work the owner is not
watching. That is exactly the kind of change Step 6 of the scan skill says needs
a decision, and D-08's spirit is against silent extra spend.

And D-49 orders effort away from the quality-and-crew machinery: it is one
capability among several, not the point of the product.

**Deleted rather than left in place.** The precedent is D-28 — the Phase S spike
was deleted rather than promoted, on the grounds that code which is not the
system is a worse description of the system than the system. Tested,
unreachable code is worse still: it makes an audit read green over something
that has never run, which is precisely the failure `cleo-browser` and the
transcriber both taught.

**Costs.**
- The idea goes with the code. If recurring deliverables ever want a quality
  loop, it is rewritten against whatever produces the verdicts — and the first
  question to answer is what pays for the second call.
- `build-record.md`'s Phase 4 line is corrected: the phase shipped without its
  own gate, and saying so is worth more than the tick.

---

### D-68 — A backup you cannot restore is a hope **[settled]**

**Decision.** Seven items from the eighth scan. The one that matters is the
first: Cleopatra can now read a backup back, and `cleo doctor` proves it.

**`push()` was the whole feature.** Memory and skills went up as plaintext, the
database as `snapshot.enc`, and **nothing anywhere could bring any of it back**
— no route, no command, no caller. `decryptSnapshot` existed, with a docstring
reading "the other half, because an untested restore is not a backup (D-06)",
and it was the other half of nothing.

Two sentences described the missing mechanism. The README the backup writes for
itself says *"Cleopatra restores it"*. D-06 says *"Restore-from-clone is a `cleo
doctor` check"* — and `doctor.ts` had no such check. That is the quota
governor's phantom reserve again, this time written into a decision.

**Verify and restore are different questions.** `verifySnapshot` asks "could
this be brought back?", decrypts in memory and writes nothing — that is what
belongs in `doctor`, because the day you find out is otherwise the day you need
it. It also refuses a file that decrypts but is not a database: unlocking is not
the same as being restorable.

`restoreSnapshot` writes, and **refuses to overwrite**. The one thing a restore
must never do is destroy the state it was called to rescue, so the owner names a
new path and moves it into place themselves — which is the step where they get
to stop the gateway first.

**The rest.** An activity that was a chat now opens it (`ref` carried the
conversation id and no view read it — the fifth instance of that shape). Search
looks inside plain-text artifacts, so a note is findable by what is in it rather
than only by its filename; **only the formats that are already text**, because a
PDF needs a parser and `read_document` is where that lives, behind a tool and a
profile. An endpoint can be tried before it is registered, like a watch since
D-62. A generated tool's code can be rewritten under its own name. And
`setSpec` refuses a non-watch, instead of storing a setting no reader consults.

**Costs.**
- The restore is deliberately two steps. A one-button restore that swapped a
  live database under a running gateway would be the more dangerous feature.
- Reading artifact text costs a file read per search. Bounded at 64 KB per file
  and skipped for anything much larger, so a hundred notes do not become a
  hundred megabytes on one keystroke.
- `cleo doctor` now decrypts on every run when backups are on. It reads and
  discards; the cost is one AES pass over a snapshot.

---

### D-69 — Redirects are not followed; private addresses are the point **[settled]**

**Decision.** Every host-side fetch — `http_request`, the endpoint health
sweep, and the try-before-you-register check — passes `redirect: 'manual'`. No
address is blocked by range.

**Because, on redirects.** `http_request` reaches an endpoint **by name** and a
run cannot supply a URL; that is the whole control (D-49). But the endpoint can
answer 302, and a followed hop puts the gateway process wherever that points —
loopback, its own API, anything on the owner's network. The run does not choose
the destination, a careless or compromised endpoint does, which is precisely the
threat `endpoints.ts` already names about the response body and did not carry
through to the transport. Raised by an automated review; it was right, and the
sharpest edge was in code that predated the route it flagged.

`manual` surfaces the 3xx as the status it is. The owner registered an address;
if it has moved, that is for them to see and re-register, and the try check now
says so in as many words.

**Because, on blocking private ranges — declined, deliberately.** The review
suggested rejecting RFC1918, loopback and link-local before fetching. That would
delete the feature. An endpoint *is* an address on the owner's own network:
`endpoints.ts` names "a home-automation bridge, a status API" and the worked
example throughout this tree is `http://10.0.0.5/api/temp`. There is no cloud
metadata service on a self-hosted Windows desktop, and the reachability this
guards against is the reachability the owner asked for.

The SSRF shape is real and the exposure is not: `/api/endpoints/try` sits behind
the session cookie, and `RUN_TOKEN_ROUTES` is exactly `/api/mcp/tools` and
`/api/mcp/invoke` — a sandboxed run cannot reach it. The only actor who can
supply a URL is the owner, who can already type one into the register form. What
a run can do is name an endpoint the owner registered, which is D-49 working.

**Costs.**
- A genuinely relocated endpoint now fails until the owner updates it. That is
  the intended trade: a silent hop is how an address the owner vetted becomes
  one they did not.
- The health sweep counts a 3xx as reachable — it answered, it has moved — so
  "does not answer" keeps meaning what it says.
- If Cleopatra is ever run somewhere with a metadata service, the range check
  declined here becomes necessary, and this decision is where to start.

---

### D-70 — The install path is not the path anyone had run **[settled]**

**Decision.** `npm run setup` prepares the sandbox — both networks, both
required images — and `cleo doctor` refuses to call Docker healthy without
them. Plus retention for the activity ledger, two more things a watch can
follow, and the week's cost in the morning.

**Because.** `sandbox/compose.yml` declares `cleo-broad` and `cleo-allowlist`
and its header calls the split "the security model". **Nothing ever ran
compose.** `scripts/build-images.mjs` exists to build the three images, and its
own docstring says a fresh clone "reached a working UI with every sandboxed
capability quietly broken" — someone wrote it to fix exactly this and never
wired it into anything. No setup step, no package script, no document mentioned
it.

They were present on the machine this was built on because someone made them by
hand once. Anywhere else, `npm run setup` succeeded, `cleo doctor` printed
**"Docker ✓ reachable"**, and every container failed to start with "network not
found" — fetch, watch, browse, the link sweep, every generated tool.

CLAUDE.md says of that path: *"This is the documented path, so it is the tested
path. Run it from a clean clone periodically rather than trusting it."* It had
not been. This is `cleo-browser` one level up: not an image that had never run,
but an install that had never been done.

**`--internal` is asserted, not assumed.** A `cleo-allowlist` created without it
looks identical in `docker network ls` and silently gives `cleo-exec` egress,
which is half of D-02 gone. The script inspects the flag and recreates a network
that has it wrong.

**Proved rather than reasoned about.** `cleo-broad` was deleted, doctor went red
while Docker stayed green, the setup step recreated it with the correct flags,
and doctor went green.

**The rest.** The `activities` table is swept on the journal's own clock — D-50
gave the narration a window and D-64 gave automation answers one, and the rows
they hang off had neither, at ninety-six a day from the watch sweep alone.
Running rows are never touched: a long job is not a stale one. A watch can now
follow `endpoint:<name>` — by name, redirects refused, so it cannot become a way
to reach an address the owner did not register — or `workspace:<path>`, confined
to the workspace root. And the morning says what the week cost, above a cent,
reported and never a gate (D-08).

**Costs.**
- Setup now depends on Docker for a step. It warns rather than fails when the
  daemon is down, because D-36 says a fresh clone must reach a working UI with
  nothing configured.
- Thirty days of activity is all there is. The audit ledger keeps its own
  record, and that is the one built to be the long memory.
- Two new watch targets are two more things that can fail; both report through
  the same consecutive-failure path as a page.

---

### D-71 — Undo cannot survive a restart, and says so **[settled]**

**Decision.** `RevertBook` stays in memory. `/api/reverts` reports `since`, and
an empty Undo list explains itself once the gateway has been up an hour.

**Because.** A revert handle holds the *inverse* — the function that puts the
thing back — as a closure. A closure cannot be written to SQLite. `ApprovalBook`
restores from disk because a pending approval is data; an undo is behaviour, and
the two are not the same problem wearing different names.

Making it durable means every tier-2 registration declaring its inverse as
*data* the gateway can rebuild and run — a change to what `registerTier2` is,
across every caller, for a feature whose value is mostly "undo the thing I just
did". D-03 gets what it needs from that: within a session, tier 2 runs and
reports and can be taken back.

**The danger was silence, and that is what is fixed.** An empty list read
exactly like "nothing to undo" when it meant "what you could have undone went
with the restart" — and D-55 shipped that list without noticing. It now says
since when, after an hour, so a fresh start does not lecture anyone about a
limit that has not bitten yet.

**Costs.**
- A tier-2 action taken before a restart is permanently un-undoable, and the
  product now admits it rather than implying otherwise.
- If undo ever needs to outlive the process, this is the decision to revisit,
  and the first question is what a declared inverse looks like as data.

---

### D-72 — Ten things she could not do, and the shape of each **[settled]**

**Decision.** Scan 10 asked only for new capability, and the ten rows it
produced turned out to share one shape: *she had the mechanism and not the
moment*. Each of these is that gap closed.

**Come back with options instead of a decision.** `offer_options` is a tier-1
gateway tool available to `web-research` and `host-work`. A run that has done
the legwork offers two to five candidates and stops; the owner picks one or none
of them; the choice resumes the run by claude session id, the way D-32 resumes
an approval. Blueprint §10 calls this one worth stealing verbatim, and every
unattended shape here ended in an action or an answer.

It is **not** an approval, and it deliberately does not wear the cartouche.
D-11 is about permission — this exact payload, yes or no. A shortlist is about
preference: several things are all allowed and only the owner knows which.
Putting one through the cartouche would make "pick the second one" into three
approvals, two of which have to be denied, and would teach the owner to read the
most important object in the product as a menu.

The schema is the security half. Legwork means reading pages Cleopatra did not
write, so `OptionsExtract` goes through `defineExtract` and carries a bounded
label, a bounded URL and up to six name/value facts — **and no prose field of
any kind**. "Why I recommend this one" is precisely the channel through which a
page would address the owner directly (Concerns §2). The surface shows a link's
host beside it, so where it goes is legible before it is clicked.

**What happened while I was away.** `jobs/away.ts` composes a brief from what
ran, what changed, what fired and what is waiting; Home shows it and nothing
else. D-52 taught her to catch up on missed work and D-50 gave every run a
journal, so by this point she genuinely did things unattended and kept a full
record — and someone arriving after a day was shown the same Home as someone who
had never left. The record existed; the arrival did not.

Two rules, both the digest's: nothing is shown when nothing happened, and a
short gap is not being away. The third is the interesting one — the moment it
measures from is recorded on **mutating** requests only, because a read is not
evidence that anyone was here. A tab left open holds an `EventSource` and
reconnects by itself; moving between views refetches; a remount refetches again.
A write is the one request that means a person did something.

**Writing a skill without a text editor.** `SkillLibrary` had `load`, `for`,
`assemble` and `all` — read, read, read, read — while its own header called
skills "the highest-leverage customisation surface there is". It now has `write`,
`remove` and `raw`, an editor beside Tools, and session-only routes.

Concerns §8 is untouched: the threat is a playbook arriving from *somewhere
else*, and there is still no install command, no registry and no auto-update.
What holds that line is that **`/api/skills` is a session route and must never
join `RUN_TOKEN_ROUTES`**. A skill is instructions; a run that could write one
could rewrite the instructions of every run after it, which is how a single
poisoned page becomes permanent. That property is asserted beside the restart
route, which is the only other thing in the tree with that shape.

**Forking a conversation.** Chat was one line with no branches: a conversation
that had gone somewhere useful and then somewhere wrong could be continued or
deleted, and going back to the good part meant retyping it. `ChatBook.fork`
copies the transcript up to a chosen message into a conversation with **its own
session key**.

The session is the load-bearing part, and the captured fixtures settle it:
`long-stream` and the `resume` capture taken from it report the *same*
`session_id`, so `--resume` continues one session rather than branching it. Two
conversations sharing a key would interleave into a single upstream thread and
the fork would corrupt the thing it was forked from. So the model is caught up
the only way that keeps them separate — the carried transcript is handed to it
once, on the fork's first turn, which is what `conversations.forked_from`
records and why it is cleared immediately afterwards.

**A captured thought is not a reminder.** `/api/capture` filed everything that
was not a URL as a reminder with no `dueAt`, failing in both directions at once:
a tracker with no time never reaches `due()`, so "remind me Friday to call the
bank" was never said again — and it stayed in `outstanding()` forever, so the
list of things the owner owed grew by one every time they kept a passing
thought. Keeping meant being nagged, and reminding did not remind.

`jobs/capture-when.ts` reads a moment out of the line. A line that names one is
a reminder and gets that time; a line that does not is a thought and is kept in
the Library, where it is findable and silent.

**Amended (ledger #115).** A captured thought first got a slug-named file of
its own. That works and accumulates into nothing: forty notes is forty files,
and none of them is "what I was thinking about on Tuesday". Thoughts now land on
`workspace/daily/YYYY-MM-DD.md` under a time heading — still an ordinary
markdown artifact, still searchable and openable elsewhere, but readable back as
a diary. The reminder half is unchanged. It says no easily: the two
mistakes are not symmetrical, and a bare number is never a time.

**Quiet until a moment.** `quietUntil` sits on top of the daily window, which
was a shape of the day and could not say "not today" or "until Friday" — so
going quiet for an afternoon meant moving the window and remembering to move it
back.

**Pinning the places things are kept.** Home's pinned rail accepted watches,
links, jobs, projects, repos and tools: every surface except the Library, Memory
and a conversation, whose entire purpose is keeping something.

**Costs and things to watch.**
- `offer_options` is available to the profile that reads the open web. That is
  deliberate and is why the schema has no prose field; if a field is ever added
  there, this is the decision that has to be reopened first.
- The moment `seen.at` measures from moves on any write, so choosing a shortlist
  or approving something also counts as "you are back". That is correct and
  worth knowing: the brief is about absence, not about attention.
- A fork's seed is one extra prompt the size of the carried transcript. It is
  sent once, and cleared before the run rather than after, so a run that dies
  halfway cannot replay it.
- `momentFromWords` computes in minutes from now rather than constructing a
  wall-clock date, so a reminder set across one of the two clock changes a year
  is an hour out. The alternative is picking an offset, which is where DST bugs
  live.

---

### D-73 — Fifty-one gaps, and the shape of the boundary in each **[settled]**

**Decision.** Scan 11 came from researching what comparable products ship that
she does not — the self-hosted assistants closest to her, the proactive
flagships, the dedicated monitors, and the tools that own the habits around her.
Fifty-one rows were filed and all fifty-one are built. Eight more were held
back because they collide with a standing invariant and need a decision first;
they are listed at the end of this entry rather than quietly forgotten.

**The four kinds of waiting are now complete.** This is the through-line of the
whole scan. An **approval** is permission — this exact payload, yes or no
(D-11). A **shortlist** is preference — several things are allowed, pick one
(D-72). A **question** is a missing fact — "which account did you mean" (#128).
A **plan** is direction — the work has not started and changing it is still free
(#123). Each has its own ceiling, its own resume path by claude session id, and
deliberately its own visual treatment: dressing four different waits alike would
teach the owner to read them alike, and the cartouche is the one that must never
become routine.

**Every new crossing is typed, and the boundary decided the design each time.**
`OptionsExtract`, `SeenExtract`, `ForecastExtract` and `PlanExtract` all went
through `defineExtract`, and in each case the shape follows from Concerns §2
rather than from convenience:

- **Reading a picture** (#119, #122) returns a bounded transcription, a bounded
  caption and an enum — never a free-running description. An image is written by
  whoever made it, and a model reading one will follow instructions painted into
  the pixels.
- **Watching what a page looks like** (#140) stores a digest and a size. The
  screenshot never leaves the container: attacker-composed pixels in the owner's
  dashboard and in the backup buy nothing a change detector can use.
- **Showing what changed** (#141) is *counts*, computed here. A before-and-after
  of page text is exactly the raw-content channel §2 forbids, and "fourteen lines
  added" is genuinely more useful than "something changed".
- **The feed inbox** (#120) carries titles and links, which is what the
  notification already quoted. No summaries, and no model reads a row.
- **Steps before a watch reads** (#144) have two verbs, click and wait. There is
  deliberately no verb that types, because typing is how a login starts and D-24
  says the browser is never authenticated.

**Optional local models, and honest degradation.** Search by meaning (#109) and
reading pictures (#119) both come from ollama. Both report `unconfigured` and
fall back — search stays literal, an image stays listed and openable — and both
are capability rows on Settings, because "why can she not find my screenshot"
had no other answer. Neither may throw: absence is a state (D-36).

**Two output-only sinks, which are not channels.** A desktop toast (#156) and a
Slack webhook (#159) cannot listen, so they are `Sink`s rather than
`ChannelAdapter`s — the precedent is D-23's voice, where saying "she speaks and
cannot hear" beat a half-implemented microphone. Neither is D-61's declined
automatic event: they carry what the notifier already sends, to a destination
the owner configured once, and are off until then.

**What amends an earlier decision.** Capture now lands on a daily page rather
than a slug-named file per thought (#115), which supersedes what D-72 shipped
and is recorded there. `library.ts`'s refusal to parse PDFs on the query path
was right and is untouched — #121 moved the parsing to an hourly sweep instead
of relaxing the rule.

**Held back, needing a decision first.** Background memory synthesis, a reader
view for a kept link, understanding an image sent in chat, deep research with
citations, assembling a trip from confirmations, subscription tracking, and
location triggers. The largest is deep research: a cited prose report is
untrusted text crossing the boundary, and it should be opened as its own
decision rather than smuggled in as a feature.

**Costs.**
- Fourteen new tables and 44 migrations. The ordering guard in
  `cleopatra-finalize`'s CHECKS earns its keep on every batch.
- Two optional models mean two more things that can be absent, and every caller
  of them has an untested-in-CI path. The tests cover the null branch of each.
- `gateway.ts` is now past 4,000 lines. Individual routes are small; the
  aggregate is not, and a route split is the obvious next structural task.
- The vision and appearance features cannot be exercised without ollama and
  Docker respectively, so both are covered by unit tests against fakes and by
  nothing live.

---

### D-74 — One row layout, one place to make things, and the prose behind an ⓘ **[settled]**

**Decision.** Four changes to how every screen is built, applied across the
whole dashboard rather than screen by screen.

**1. One row vocabulary, and at most two inline actions.** `packages/ui/src/ui/controls.tsx`
ships `Tip`, `InfoTip`, `IconAction`, `RowMenu`, `Meta`, `Clip`, `PageHead` and
`Segmented`; `shell.css` ships one `.row` layout that every list uses. The rule
a row now follows:

> **At most two inline actions, and everything else behind `⋯`.** An inline
> action has to earn its width by being frequent *and* by showing state — a
> checkbox, a pin. Everything else is a menu item, where it costs nothing.

**2. One creation manager.** `packages/ui/src/create/` holds a modal with a rail
of eight things you can make, opened by `+` in the topbar, by `c` from anywhere,
and by any screen handing it a head start. Every inline creation form on the
dashboard is gone.

**3. A free-text tab that parses locally and creates nothing on its own.**
"Just say it" reads a paragraph into proposed rows, each one showing why it was
read that way. Nothing is created until the owner has looked at it.

**4. Cleopatra is "Cleo", and is not "she".** Every sentence in the interface
was rewritten. The two wordmarks — the rail and the sign-in screen — keep the
full name, because those are the product's name rather than a reference to it.

---

**Because.**

*The design system already shipped the fix and the app had never used it.*
`.clp-tip`, `.clp-iconbtn` and `.clp-menu` — a tooltip, an icon button, an
overflow menu — appeared in `components.css` and in **no `.tsx` in the tree**.
So every row spelled its actions out as text buttons, and the ones with five of
them were unreadable. A chat row carried Rename, Keep, Branch, Pin and Delete in
a 260px column; the conversation's own name had about eighty pixels left.

*An explanation is read once and then read past forever.* Every screen opened
with two or three lines saying what it was for. Between them they pushed the
actual content below the fold on a laptop — the Todos screen gave more height to
*adding* a task than to the tasks. The paragraphs are not deleted: they are the
`info` of a `PageHead`, one hover from the first visit and free on the four
hundredth.

*Seven inline forms were seven chances to disagree.* One validated its URL and
the next did not; one trimmed and the next stored the spaces. A field descriptor
and one renderer means a fix to the way dates behave is a fix everywhere. The
Jobs page alone shed 420 lines: `AutomationAdd` was 170 and `TrackerAdd` 250,
both expanded on a page whose subject is a list of what runs.

*The free-text tab parses here, not in the engine.* Sending it to a model would
read better in a demo and be worse to live with: it would cost quota for "milk",
take two seconds to turn four words into four words, be unavailable on a fresh
install (D-36) — and, being a model, would occasionally invent a due date. The
rules are boring, instant, offline, and wrong in ways you can see.

*And it never guesses a time.* The standing rule (D-55, `palette-actions.ts`):
`today` and `tomorrow` are facts; `next Thursday` is a guess, and a reminder on
the wrong Thursday is indistinguishable from one that never fired. A vague date
is read as **no date and said so** — the row appears with its due field empty
and a sentence explaining that it declined. Forced to a reminder anyway, the row
becomes unmakeable rather than guessed at.

*Half the interface read like a biography.* "Everything she keeps", "what she
had to say", "pages she checks", "Ask her something". The owner asked for it to
stop. Where a pronoun is genuinely needed the product says "it": this is a
program.

---

**What was preserved rather than lost.** The two inline forms that went into the
manager each carried a **"try it" probe** — `watches.tryWatch` (D-62) and
`endpoints.try` (D-68) — and deleting the forms would have deleted both. They
are `EntityForm.probe` now. The watch probe and the watch submit share one
`watchSpec(values)`: a "try it" that tested a different spec from the one about
to be saved would be worse than no try at all, because it would say yes to a
watch that cannot work.

The palette's `watch` and `remind` actions no longer travel through
`sessionStorage` to a form on another page — they open the manager directly, so
`Handoff` is now `chat` only, which is the one case that really is going to
another screen.

**Costs.**

- **`.row` is now load-bearing across eleven screens.** A change to it is a
  change to all of them. That is the point, and it is also the risk.
- **Two ways to add a to-do** — the topbar `+` and the page's own — which is
  deliberate (a page-level action is where people look) and is duplication.
- **The dead-CSS cull removed two rules that were still in use.** Caught by
  grepping the tsx afterwards, restored, and recorded in the build record as
  the reason a regex over a stylesheet is not a refactor.
- **The seeded preview has no to-dos**, so the screen the owner complained
  about hardest is the one a visual pass sees empty. The row tests create their
  own.
- **`RowMenu` measures the viewport on open** to decide whether to flip up. One
  layout read per open, which is cheap, but it is a layout read in a list.

**Held.** The Library, Repos, Projects and Settings screens still have inline
forms of their own. They are creating things scoped to the page they are on — a
session in *this* repo, a fact about *this* project — which is a different act
from "make a thing", and folding them into a global modal would mean the modal
had to carry the page's context. Left alone deliberately.

---

### D-75 — The gate asks about the engine that will run, and no child draws a window **[settled]**

**Decision.** Four changes, three of them repairs to things that were quietly
wrong, one of them the feature the owner asked for.

**1. `chooseProvider` is asked about a specific provider.** `Agent.turn` now
passes `providerFor(engineName)`, and the provider list is derived from the
engine registry rather than from a literal.

**2. Every child process is launched through `util/hidden.ts`,** and
`hidden-spawn.test.ts` fails if any launch site in the gateway does not carry
it.

**3. The voice capability is probed on first read, not at boot** — and reports
`unconfigured` rather than `degraded` until it has an answer.

**4. ollama can be started from Settings,** and the screen distinguishes
"installed and down" from "not installed".

---

**Because.**

*Two mechanisms decided the same thing and never spoke.* The owner reported
"Settings says the local model is ready, chat says no model could be reached",
and both screens were telling the truth. `pickEngine` resolves what will answer
by asking the engine registry — the same source Settings reports from — so
Settings meant it. Then `chooseProvider` decided whether the turn could start at
all, by walking a fixed chain against a hard-coded literal in which
`local-model` was `configured: false` forever. Its own comment said "only the
subscription is configured today", written before the local engine existed. So
the moment a Claude failure marked the subscription down, **every chat was
refused — including the ones ollama was ready to answer.**

The lesson generalises past this bug: a comment that records what was true when
it was written becomes a lie at the speed the product changes, and this one had
been load-bearing.

*A grep for `execFile(` cannot see a call to `run`.* This tree has now found the
same console-window bug three times. The third audit reported it clean while
`speak.ts` was spawning PowerShell through `const run = promisify(execFile)`.
The guard follows what a file *imports* from `node:child_process` and the local
names it binds — including a promisified alias — so the fourth instance has to
get past a test rather than past a reviewer.

*A capability that answers by starting a process should not answer during
startup.* The voice probe was the only one, and it ran while the owner was
watching Cleo come up. Making it lazy then exposed a second bug the eager probe
had been hiding: its placeholder was `degraded`, which Home reads as a problem,
so the first read of the dashboard said **"Voice has stopped working"**.
`unconfigured` is the honest one of the four available — nothing is wrong, this
is simply not established yet, and it is explicitly never an error.

*"Not installed" and "installed but down" are different sentences, and only one
is a button.* The starter collapsed both into `not-installed`, so no screen
could offer the obvious thing. `startNow()` also ignores the attempt budget: the
loop gives up after five tries ten minutes apart, which is right for a timer and
wrong for a person who has just fixed whatever was wrong.

**A latent bug found on the way.** `findOllama` accepted `ollama.cmd`, and Node
has refused to spawn a `.cmd` without a shell since the fix for CVE-2024-27980.
On a machine where ollama arrived as a shim, Cleo caught the `EINVAL` and
reported it **not installed** — the one thing it certainly was.

**Costs.**

- **The provider chain now has two modes.** Asked about a provider it answers
  about that one only; asked about nothing it still walks the chain. Both are
  wanted and it is one more thing to hold.
- **`AppDeps` gained two fields** so the routes can reach the starter. The
  alternative — constructing a second starter in `buildApp` — would have
  reported a fresh, wrong story about how the first one is getting on.
- **The console-window guard is a source scan, not a runtime check.** It cannot
  see a spawn inside a dependency, and it cannot see what `claude` spawns for
  itself. It catches this tree's own sites, which is where all three instances
  have been.

---

### D-76 — The rail is the owner's, and a row's actions are icons **[settled]**

**Decision.** Continuing D-74 on the four surfaces it had not reached.

- **Pins are one shared read** (`pins.tsx`), and the control is an icon that is
  lit when the thing is on Home.
- **Tags are a picker** (`TagPicker`), with the vocabulary already in use as
  suggestions.
- **The chat row's actions are all behind `⋯`**, which fades in on hover and is
  always present for a keyboard or a touch screen. A pinned conversation is
  marked on the row itself.
- **The owner chooses what the rail shows** (`/api/nav`), except Home and
  Settings.

**Because.**

*The pin button did not know whether it was pinned.* State started at `idle` on
every mount, so a pinned watch showed a button reading "Pin" and pressing it
un-pinned the thing — the one control whose whole job is to show a state,
showing the wrong one. It read the list on click and threw the answer away.
Reading it once, centrally, fixes that and makes the six-pin cap honest: a full
Home can say so *before* you press.

*A comma-separated string is not a tag field.* You cannot see what you have,
cannot remove one without editing a sentence, and — the part that costs
something — **cannot see which tags exist already**, so one idea gets filed
under `infra`, `Infra` and `infrastructure` and the filter that was the whole
point stops working. Normalisation stops at lowercase and collapsed whitespace:
`invoice` and `invoices` stay two tags, because a picker that merged them would
be making a judgement about the owner's filing it is in no position to make.

*Hidden means off the rail, not gone.* ⌘K still lists it, `g x` still goes
there, and a link into it still works. A setting that could make part of the
product unreachable is one people are afraid to use, and the point of this one
is that it should feel cheap. Home and Settings are not offered — Home is where
every unknown route falls back to, and this switch lives on Settings.

**Cost.** The rail's twenty-destination guard now measures a rail the owner may
have shortened. It runs against a fresh preview with nothing hidden, which is
the state that has to fit; a shortened rail is strictly easier.

---

### D-77 — Egypt has to name something the product does **[settled]**

**Decision.** The interface takes a second layer of Egyptian material, under one
rule: **every borrowed thing has to name something the product already does.**

| Borrowed | Names |
|---|---|
| Her cartouche, the eleven signs of the Bankes obelisk | the gate — the screen that says her name |
| A nilometer | a rate-limit window: it fills, is drawn down, refills on a cycle |
| A shabti, added as a twelfth glyph | an automation: written once, put away, answers when counted on |
| The feather of Ma'at | the audit log — the record you check when something went wrong |
| The wedjat | watching, one of the three nouns |
| The was sceptre | capability: what Cleo is permitted to do |
| The blue lotus | the digest, and the day starting again |
| The shen | the approval cartouche, which is a shen pulled long (D-11) |
| The civil calendar, in the topbar | today |
| Khepri / Ra / Atum | the three parts of the day the greeting already divides |
| Egyptian numerals | a number, ornamentally, never instead of the number |
| A khekher frieze | the top of a panel — the one ornament that means nothing |

Where the mapping fails, the ornament does not ship. The material lives in
`ui/egypt.ts` (the facts) and `ui/marks.tsx` (the drawings); an explaining
panel, **The signs**, sits folded at the foot of Settings.

**Because.**

*A house style that says nothing is where restraint ends up if nobody spends the
extra minute.* D-45 bought coherence and spent the product's Egyptian-ness
buying it: one accent, one motif, and the same sun over twenty empty screens.
The signs already meant things. A screen about watching may as well use the eye.

*The rule is what stops it becoming a costume.* The failure mode of "add more
theme" is a sun that means daytime on one screen and "press here" on another —
the design system already warns about exactly that, and it is why the motifs are
kept apart from the icons. Requiring each borrowing to name a real mechanism is
the same discipline D-45 used to pick the brain's three secondary hues: faience,
nile and terracotta are turquoise, lapis and carnelian, the three stones an
Egyptian goldsmith worked in. Accuracy is what makes a thing feel found rather
than invented.

*A decoration that makes a claim is a bug in fancy dress.* The topbar now shows
a date, which is arithmetic, and arithmetic can be quietly wrong every day
without anyone checking the decoration. So it is tested against dates that can
be looked up — and the first anchor written was wrong, caught by the
implementation disagreeing with it (see the build record).

**Costs, and they are real.**

- **The calendar is the Alexandrian one, not the pharaonic one.** The true civil
  year had no leap day at all and slid a full circuit against the sun every
  ~1,460 years, which is a lovely fact and useless for a clock: a wandering year
  has no fixed epoch, so any conversion would be invented. The 25 BC reform kept
  the shape and the names and pinned it, and is still in use as the Coptic
  calendar. Honest and computable beat evocative and made up.
- **The nilometer has six rungs and three readings.** The engine reports a
  status and a reset time and — the governor is emphatic about this —
  *deliberately not a percentage*. Feeding a fabricated fraction into a gauge is
  precisely the mistake the plain dot beside it was introduced to avoid, so the
  water sits at one of three heights. The unused rungs are the instrument, not a
  claim, and the reading is in words beside it either way.
- **The easter eggs are invisible to a screen reader, and on a touch screen.**
  Every mark is `aria-hidden` and every gloss is a `title`. That is the correct
  trade for ornament — none of it carries information not already in text — but
  it does mean the reward for curiosity is mouse-and-sighted only. **The signs**
  panel exists partly to give that material one place that is ordinary readable
  text.
- **The brain draws twelve glyphs where it drew eleven**, which is one more mark
  in a field of 360 and within the proportion D-45 set.
- **`Empty` takes a `mark` name as a string**, and an unknown name renders
  nothing at all — silently, which is the right behaviour and an invitation to
  typos. A test scans every `mark="…"` in the tree against the glyph set, for
  the same reason the token test scans every `var(--…)`.

**A defect found while photographing it.** The engine popover survived a
navigation: open it, go to Settings, and it is still there over a different
screen with no way out but the button that opened it. The palette and the
shortcut sheet have had a guard against exactly this since they were built; this
layer was added by a different change and never got one. It closes on
`hashchange` and on Escape now.

---

### D-78 — Things with a shape, and two joins nobody had made **[settled]**

**Decision.** Three additions, from the competitive survey in
`docs/competitive-gaps.md`:

1. **Typed records** (`shared/records.ts`, `memory/record-book.ts`). Seven kinds
   — person, appliance, document, subscription, vehicle, supply, trip — each a
   row with named fields, and three sweeps over them: what is **expiring**, who
   the owner is **out of touch** with, and what is **running low**. Reachable as
   a screen, three MCP tools, and — the part that matters — lines in the morning
   digest.
2. **Patterns** (`jobs/patterns.ts`). The join between the check-ins and what
   actually happened.
3. **Spend by job** (`quota/spend.ts`). The join between the per-run cost and
   the thing that spent it.

**Because.**

*Prose cannot be queried.* Memory has been a document per subject with a fact
graph through it since D-40, and that is the right home for what Cleo has
**learned**. It is the wrong one for what the owner **has** — because "which
appliances are out of warranty", "who have I not spoken to since spring" and
"what renews this month" are three shapes of one question, and each is trivial
the moment a record has fields and impossible while it is a paragraph.

*The dates are the whole feature.* Every type here earns its place by making a
**scheduled** question answerable; a type with no date on it would be a folder,
and there are already folders. Nobody opens a list of appliances on a Tuesday,
and they are not meant to — the return arrives in the morning, on the one
surface that reaches somebody on the day a passport quietly expires.

*Two halves that had never been introduced.* `reflect` reads the check-ins
against themselves — averages, best day, the move on last week — and that is
four facts about the check-ins and none about the owner. Meanwhile the activity
record knew exactly which nights ran late and which days failed. Both were
sitting here. Likewise `costUsd` has been on every receipt since D-49 and
`spendByDay` has answered *when* since D-65; nothing has ever answered *what*,
which is the only version of the question anybody can act on.

**Costs, and one refusal.**

- **The type set is fixed, and user-defined schemas are not coming yet.** A type
  nobody has filled in is a form; seven that already know what a warranty is are
  a product. The generalisation is real and premature.
- **Unknown fields are dropped on write, not stored.** A key no type defines is
  a key no sweep will ever read, so keeping it produces data that appears saved
  and is functionally invisible. Refused at the door instead.
- **Patterns is two averages and a great many refusals.** No regression, no
  coefficient — over one person's fortnight that is a horoscope with a decimal
  point. Both sides need at least three days, the gap must clear half a point on
  a five-point scale, a missing check-in is dropped rather than scored, and the
  support count travels with the claim so a thin one reads thin. It never says
  *why*: two averages differing is not a cause, and the phrasing is held to
  *tends to*.
- **`null` is not zero, anywhere in the spend report.** A local run reports no
  cost because there is no bill, and adding that in as zero says a fortnight
  cost ninety cents when half of it was never priced — wrong in the direction
  that makes you relax. Every group carries runs, priced-runs and total
  separately, and `saySpend` prints "not priced" rather than "$0.00". The figure
  is imputed even where it exists (D-08): it ranks things against each other and
  is not a bill.
- **The rail gave up four pixels per group label.** Twenty-one destinations stop
  fitting a 1536×864 panel, which D-76's guard caught immediately. A label is
  furniture and a row is a target, so the labels paid.

**Costs it did *not* pay.** `list_records`, `records_due` and `keep_record` are
granted to `host-work` only, for the reason the to-do tools are: a page that
could file an appliance could file a renewal date that is a lie, and the sweep
would then raise it in a briefing as though the owner had written it.

---

### D-79 — The survey was wrong about nine of its fifty-five **[settled]**

**Decision.** `docs/competitive-gaps.md` is corrected in place. Nine rows were
false — the features exist — and five more were partial. The real figure is
**forty-six**, and the file now says so.

**Because.** The survey inventoried the twenty nav destinations, the twenty-nine
MCP tools, the twenty-two job modules and the capability registry, and did not
read `store.ts`'s migration list. That list is this project's actual feature
log: forty-five entries, each with a paragraph saying what was missing and why
it was added. Reading it turns up, in order, watch **conditions** ("tell me when
it drops below 40" is named in migration 12), **habits that move** (32),
**Leitner-box highlights and resurfacing** (34), **temporal facts with
`valid_until`** (40), **YouTube transcripts** (41 and `library/transcript.ts`),
and **automation failure branches** with fallback chaining (38).

The scan skill has said for three rounds that a false "this is missing" is the
expensive kind of error, because a false "this is broken" is corrected the
moment you open the file while a false absence survives all the way to someone
building the thing twice. This survey committed exactly that error, at scale,
and then a `/goal` to implement all fifty-five nearly acted on it.

**What changes.** The scan skill's Step 1 gate gains `store.ts`'s migration list
as a required source. It is the cheapest possible check — one `awk` over one
file — and it is the only place in the tree where every shipped feature has
written down what it replaced.

---

### D-80 — Six more from the survey, and a tenth false row **[settled]**

**Decision.** Continuing D-78 through `docs/competitive-gaps.md`:

1. **A watch keeps what it read** (`jobs/watch-history.ts`, migration 46). The
   state is stored per check rather than only on the tracker, which turns the
   sweep that already runs into a series — a price history, with a verdict.
2. **A `pages` watch mode.** "A new page appeared" is a different question from
   "this page changed", and the page mode cannot answer it.
3. **Automation templates** (`shared/automation-templates.ts`). Eight ready-made
   automations that land as ordinary ones.
4. **Two more record types**: `goal` and `decision`.
5. **On this day** (`store.onThisDay`). The record read sideways.
6. And **`appearance` mode is visual diff**, which the survey listed as missing.
   That is the tenth false row; `competitive-gaps.md` and D-79 are updated.

**Because.**

*A watch knew what the price is and had never once known what the price was.*
The state has been computed on every sweep since the spec modes arrived and
written to one slot, overwritten each time. Keeping it per check costs one short
column and answers the only question anybody has about a price — *is this a good
one?* — from the watch's own history and nothing else. That is a narrower claim
than the shopping sites make and the only one that can be justified: the owner
set the watch, and what Cleo knows is what it has looked at.

*The verdict goes quiet below four readings.* A chart of three points is fine to
look at; a claim about a range built from three points is a guess with a number
on it. The reading count travels with it either way.

*It cannot diff two snapshots, and is not meant to.* A state is a number or a
fingerprint, never page text — which is what makes it safe to store and to
render. Keeping the text to diff would be building exactly the store Concerns §2
exists to prevent, so **survey row 11 is delivered in scope and not in full**:
*when* it changed and *by how much*, never *what it said*.

*A blank page is why nobody writes the second automation.* The pillar has been
complete since D-49 and the box asks you to invent a schedule and a prompt at
once, in a product where getting either wrong spends quota unattended. A
template lands as an ordinary automation — same table, same editor, same delete
— and its prompt is shown in full before it is installed. **A one-click agent
whose contents you cannot read is the shape of thing this product's approval
model exists to refuse**, and a template library is exactly where that would
creep in. Nothing shipped messages anybody, spends money or writes outside the
workspace; a test asserts it, because the risky half of automation is the half
that should stay hand-written.

*A memory is not news.* "A year ago today you kept this" earns a line and must
never be a reason to *send* a morning — a daily message that is usually
furniture is one you stop reading, and then the one that matters is missed too.
A digest containing only that is still a quiet digest. The test that caught this
was written before the behaviour existed and failed the first time.

**Costs.**

- **`watch_checks` grows a column, and rows.** A fifteen-minute watch writes ~96
  a day; the history read is bounded at 400 and the existing retention already
  prunes.
- **`pages` mode keeps its whole URL set as the state**, which for a large
  sitemap is a few kilobytes per watch. Bounded by being one row.
- **A fetch that finds no addresses keeps the old set** rather than overwriting
  with nothing — otherwise one bad afternoon makes every page look new tomorrow
  and the owner gets the entire site in one notification.
- **Templates are a curated list, not a marketplace.** Eight, chosen because
  each is a job somebody would want running unattended. There is no install
  path for anything the owner has not read.

---

### D-81 — What one job may do, and a photograph **[settled]**

**Decision.** Three more from the survey, and a contrast bug found on the way:

1. **Per-automation guardrails** (`jobs/guardrails.ts`, migration 47). An effort
   ceiling and a tool narrowing, stored per job.
2. **Dry runs.** `POST /api/automations/:name/dry-run` runs the real prompt with
   the toolset narrowed to tier 1 and nothing delivered anywhere.
3. **Capture takes a photograph** (`POST /api/capture` with an image).

**Because.**

*Budgets are global and blast radius is per-profile; neither is per job.* So the
hourly watch-summary and the monthly deep review are given identical licence,
and the only cost control in the product is auto-pause — which fires on nobody
reading the output rather than on anything being expensive.

**A guardrail may only ever take licence away, and that is the whole security
argument.** Both fields are intersected with the profile by `resolveRunOptions`,
which is where D-02 is actually enforced, so naming a tool the profile does not
have wins nothing. That asymmetry is what makes it safe to keep a guardrail as
JSON in a column and let the owner type it into a form. **A guardrail that could
widen a run would be a permission system with a text box** — the thing this
product has an approval model instead of.

*"Schedule it and find out" is a poor way to test something that spends quota
unattended and may message somebody.* A dry run stops the side effects by
narrowing to tier 1, which is the tier *definition*: tier 1 is what runs
automatically because it changes nothing outside. Tiers 2 and 3 — the ones with
a Revert and a cartouche behind them — are simply absent from the run. That is a
stronger guarantee than a flag threaded through every tool, because it is
enforced at the same intersection D-02 is.

*A photograph is the commonest way anything gets captured on a phone.* A poster,
a receipt, a whiteboard, a parking sign, an error message — and the capture
screen took text only, while the local vision model that reads all of those sat
wired to `seeing` and reachable from a tool call and nowhere else.

**Where the transcription goes.** To the **quarantine** namespace, because it is
text an image chose: unreadable into a prompt, never rendered as though Cleo had
said it (Concerns §2). What reaches the daily note is the `caption` — a typed
field of eight words, the same line `PageExtract`'s title has carried since
Phase 1. **The picture is kept whether or not it can be read**: an unreadable
image is an ordinary state, and losing the photograph because the transcription
failed would be the worst possible reading of "capture".

**Costs, and two bugs the tests caught.**

- **The route's body limit is 20MB for a 12MB image ceiling**, and the gap is
  deliberate. Fastify's default is 1MB — smaller than any photograph a phone
  takes — so this would have failed at the socket. And base64 is four thirds of
  what it encodes, so a 16MB body caps the decoded image at exactly 12MB and the
  handler's own message could never fire: every oversized photograph would die
  with an error about bytes instead of one about pictures. **The limit a person
  is told about has to be the one that fires.**
- **Only the extension is taken from the supplied filename**, never the path.
- **`.artifact__path` failed contrast, and had before this change.**
  `opacity: .8` sat on top of `--text-3` — a tone the design README records as
  having been *raised* in both themes precisely so the muted tone clears the 4.5
  floor, because a path carries information. **An opacity on top of a colour
  chosen to just pass is a contrast bug with an extra step.** Found because a
  capture test left a daily note in the real workspace, which put a row in the
  Library that the accessibility suite then rendered.
- **Guardrails are read through a validator, never trusted from the column.** A
  value that does not parse means "no guardrail", which is the old behaviour —
  a job that silently *cannot work* is a worse failure than one with no ceiling.

---

### D-82 — What a job used to say, a question to watch, and one day **[settled]**

**Decision.** Three more from the survey:

1. **Automation version history** (`custom_job_versions`, migration 48), plus the
   edit path that was missing: `PATCH /api/automations/:name/text`.
2. **A `search` watch mode.** The tracker's `what` is a query, not an address.
3. **A page for one day** (`store.dayPage`, `GET /api/day/:day`).

**Because.**

*`automation_runs` kept what a job produced; nothing kept what it was.* An
automation edited three weeks ago and behaving oddly now had no history to
consult anywhere — and the only way to change a prompt at all was to delete the
job and write it again, which threw its run history away with it.

**A version is written before the change, not after.** So the newest version row
is the *previous* configuration and the live one is in `custom_jobs`. Recorded
the other way round, every restore is an off-by-one and the newest row is a
duplicate of the live one. The validation runs before the snapshot for the same
reason: a refused edit must not leave a row recording a change that never
happened. And a restore is itself snapshotted — **a one-way restore is how
somebody loses the version they meant to keep while trying to look at an old
one.**

*Every watch needed a URL, so the owner had to already know where the thing
would appear.* The commonest monitoring wish is the opposite. The search runs in
the same sandboxed container `web_search` uses, and **only the addresses cross
back** — dropped in the watcher rather than in the spec, because a result title
is attacker-chosen prose in a field whose whole purpose is to be read, and this
watch's alert is something the owner reads at breakfast.

*The record of a Tuesday is spread across six screens.* Reconstructing it means
visiting all of them and holding the join in your head, which is the thing this
product exists not to make anybody do. Not a rail destination: the rail is at
its height limit (D-78), and a day is somewhere you arrive from somewhere else,
never somewhere you go cold.

**Costs.**

- **`dayPage` reads a wide UTC window and narrows in JavaScript.** SQL has no
  timezone table, and doing the arithmetic in one place keeps one rule for what
  a day is rather than two that drift. For a page *about* a day, getting the
  boundary wrong is not a rounding error — it is the wrong page.
- **A search that returns nothing keeps the old set.** A search returning
  nothing is a search that went wrong far more often than it is the internet
  having no opinion.
- **A job's version history is deleted with the job.** A version list for
  something that no longer exists is a row nothing can reach and nothing prunes.

**A hazard, recorded because it recurred.** An escaped newline written into
`watcher.ts` through a shell round-trip became a real newline — and then did it
again *inside the comment explaining the hazard*. `watch-spec.ts` already keeps
a `NEWLINE = String.fromCharCode(10)` constant for exactly this. Use it.

---

### D-83 — Being somewhere costs more than the appointment **[settled]**

**Decision.** An event with a location gets travel time kept clear either side
of it, and the plan says when to set off. `CalendarEvent` gains a bounded
`location`; `planDay` gains `travelMinutes` and returns `leaveBy`.

**And two more survey rows were already built.** `planner.ts` has implemented
**time blocking** (survey row 22) and **focus time** (row 23) since ledger #133–#135,
wired to `/api/plan`. That takes the false-row count to **twelve** and the real
figure to **43** (D-79 as amended).

**Because.**

*A located event is not the same commitment as a call.* It starts before it
starts and ends after it ends, and a planner that treats the two alike schedules
half an hour of deep work into the walk to the dentist. Cleo had the event and
the forecast and joined neither of them to **"leave at 08:20"** — which is the
only part of any of this a person actually acts on, and is nowhere on a calendar
that says the appointment is at nine.

*It does not guess a real journey, deliberately.* That needs a route, a mode and
a departure point, none of which are here — and a confident wrong time is worse
than a padded one. What the padding claims is only that being somewhere costs
more than the appointment, which is true of every appointment.

**Costs.**

- **The padding is symmetric and configured once**, not per event. A single
  number is a thing an owner will actually set; a per-event field is a form nobody
  fills in.
- **`leaveBy` is empty when travel is unconfigured.** "Set off at the time it
  starts" is the calendar read back, not advice, and a line that says nothing is
  how a plan stops being read.
- **The location is bounded and sanitised like the title**, for the same reason:
  it is written by whoever sent the invite. Nothing reads it as *text* — the
  planner asks only whether it is set, and the address is shown back to the
  owner and read by nothing else.
- **Zero is the default**, so a caller that has not thought about travel gets
  exactly the plan it got before.

---

### D-84 — Superseding out loud, and a comparison that admits when it is close **[settled]**

**Decision.** Two more from the survey:

1. **Contradiction detection** (`FactBook.conflicts`, `assertReporting`). A new
   fact says what it replaced instead of closing the old one silently.
2. **A decision matrix** (`shared/matrix.ts`, `compare_options`). Options scored
   against weighted criteria, with a verdict on whether the winner is a real one.

**Because.**

*Superseding has been silent since D-40, which is right for storage and wrong to
do quietly.* "He moved to Berlin" replacing "he lives in Kyiv" is exactly the
moment somebody should be told — one of the two is wrong and Cleo has no way of
knowing which. **Two contradictory memories are worse than one missing memory,
because they are invisible.** `assert` keeps its shape so the existing callers
are untouched; `assertReporting` is what anything with a surface uses.

*A weighted total nobody can inspect is a number that launders a preference into
a fact.* `make_table` renders a table and `offer_options` presents a shortlist,
and neither *structures* a comparison — the criteria live in the prompt and the
weights live in the model's head, so re-running next week gives a different
answer for reasons nobody can see.

**Three refusals make it worth having.**

- **`lowerIsBetter` cannot be inferred.** Without it every matrix silently
  rewards the most expensive option, and the mistake is invisible because the
  arithmetic is right.
- **A missing score is named, never zeroed.** A zero ranks an option last for
  something nobody measured.
- **It says when a criterion barely separates the options.** Min–max
  normalisation stretches whatever range it is given to the full 0–1, so £100
  against £110 reads as a landslide on price. The arithmetic is right and the
  impression is wrong — which is the exact failure a decision matrix is supposed
  to *prevent* rather than commit. It is **said, not corrected**: the owner may
  well mean a £10 difference to be decisive, and quietly damping it would be the
  module making the decision.

**And the output worth more than the ranking is `fragility`.** Each weight is
doubled and halved in turn; if any of that flips the top place, the owner is
told which criterion is carrying the result. A decision that turns on a guess
about a weight is one the owner should make themselves, and reporting it as a
clean victory would launder a coin toss into a recommendation.

**Costs.** `fragility` runs the whole matrix 2n times, which for twenty options
and twelve criteria is trivial and would not be for a thousand. The tool caps
both, and the cap is the answer rather than a cleverer algorithm — a personal
decision with a thousand options is not a decision.

---

### D-85 — A brief before the thing it is about **[settled]**

**Decision.** A `meeting-prep` sweep every ten minutes: for an event starting in
the next twenty-five, compose a short brief from the owner's own records — who
this is, when you last spoke, what is outstanding between you, and any open work
naming them. `jobs/meeting-prep.ts` is pure; the scheduler is the only part that
touches a clock.

**Because.** Briefings run on a schedule and the morning covers the day. Neither
answers the question you actually have four minutes before a meeting, and Cleo
had all three halves of the answer already — the calendar, the person records
and the to-do list — joined by nothing.

**No model is involved, and that is deliberate.** A prep note assembled by a
model from an invite title would be a paragraph written partly by whoever sent
the invite, arriving at the moment the owner is least able to read it
critically. Every line here is built from the owner's own material; the title is
used **only to look things up** and is echoed once, already bounded to 300
characters by `sanitiseEvent`.

**Whole-word matching, and a floor on name length.** Substring matching turns
"Ana" into a hit for "analytics review" — funny once, and then the whole feature
is untrusted. Names under three characters are skipped for the same reason: they
match everything and mean nothing.

**It stays quiet, and the caller must honour that.** A brief before every event
that usually says nothing is furniture, and then the one that mattered is missed
too — the digest's rule about quiet mornings, applied here. A person matched by
name with nothing worth saying is dropped rather than listed. **A location alone
is not a brief**: the plan already says when to leave (D-83), and a second
notification about one journey is how both get ignored.

**Costs.**

- **A sweep rather than a timer per event.** A timer is a thing to cancel when
  the event moves, and this machine restarts weekly; a sweep re-derives the
  answer from the calendar and cannot be left holding a reminder for a meeting
  cancelled on Tuesday.
- **What has been briefed is kept in memory.** The cost of forgetting across a
  restart is at worst one repeated brief; the cost of a table is a migration for
  a thing whose whole lifetime is twenty minutes.

---

### D-86 — The pile, sorted **[settled]**

**Decision.** Drop a scan into `<workspace>/inbox/` and a sweep reads it, dates
it, types it and moves it to `documents/<year>/<kind>/`, leaving a `document`
record behind. `library/filing.ts` is the pure half; `library/inbox.ts` is the
half that touches disk.

**Because.**

*`read_document` has existed since Phase 1 and the vision model since ledger
#119, so the text of a scan has been reachable for months and nothing has ever
done anything with it.* There is no inbox, no filing, and the only way to find
last year's insurance renewal is to remember what the file was called.

**The document's date, not the scan's.** The part every filing system
underrates and the reason the module exists: a bill scanned in March is a
*January* bill, and a system that files it under March has quietly destroyed the
one ordering that makes an archive useful. Everything else — the type, the
correspondent — is convenience.

**Heuristics, not a model.** The vision model already turns pixels into text and
that is the expensive, uncertain step. Deciding "this says invoice, so it is
one" does not need a second one — and a model asked to classify a document it
has been told to obey is a prompt-injection surface for no gain.

**Every guess carries a confidence, and the pile is a first-class outcome.** A
filing system that is confidently wrong is worse than one that puts things in a
pile, **because a pile is visibly a pile and a wrong folder is invisible until
the day it matters** — which for paperwork is the worst possible day.

**Costs and refusals.**

- **An ambiguous date is refused outright.** `03/04/2026` is March in one
  country and April in another; a filing system that silently picks is wrong
  half the time in a way nobody notices for a year.
- **The unlabelled fallback is the *earliest* date**, because a bill's own date
  comes before its due date and filing under the due date puts January's bill in
  February. It is scored below `SURE`, so it lands in the pile.
- **Only insurance and contracts get an `expires`.** An invoice filed with an
  expiry would put a paid bill in the morning digest, which is exactly the noise
  that gets a digest muted.
- **The extracted text goes to quarantine**, like a photograph's transcription.
  The correspondent is unavoidably a line the document chose — the position
  `PageExtract`'s title has occupied since Phase 1 — and is bounded to sixty
  characters and never read into a prompt.
- **It moves rather than copies.** An inbox that leaves what it processed behind
  processes everything twice and is never empty, and "is this pile done?" becomes
  a question again — the question the feature exists to abolish.
- **A sweep every twenty minutes, not a file watcher.** A watcher fires while
  the file is still being written, and half a download filed as a document is
  worse than one that waits. Dotfiles are skipped for the same reason.

---

### D-87 — What recurs, read off the paper rather than a bank feed **[settled]**

**Decision.** `library/recurring.ts` looks at the filed documents and reports
what appears to be on a rhythm — who it is from, how often, and when the next
one is due. Exposed on `/api/records` beside the sweeps.

**Because.** Every product that does this reads a bank feed. Cleo cannot and
should not: a credentialed financial integration is precisely what the profile
table forbids, and it was ruled out explicitly when `http_request` was built.
What Cleo *does* have, since D-86, is a filing cabinet — invoices and statements
with a correspondent and a date on each. **Three bills from the same company a
month apart is a subscription**, and that needs no bank at all.

**It refuses far more often than it reports.** A predicted renewal that is wrong
is worse than no prediction: the owner either acts on a date that has not come,
or stops reading the ones that have. So:

- **Two sightings are a coincidence with a straight line through them.** Three
  minimum.
- **The gaps have to agree with each other, not merely average well.** 25, 30
  and 40 days average 31.7, which is inside the monthly slack — and the mean
  alone cannot tell that apart from a real subscription.
- **The cadence has to be one people actually bill on.** Every 50 days is not a
  rhythm.
- **Invoices and statements are grouped separately**, because the same company
  sends one monthly and the other yearly and the merge is neither.

**It names a company and a rhythm, never an amount.** It has seen paper, not
money; claiming a figure would be inventing one.

**Kept apart from `attention`.** Those three sweeps are about dates the owner
*entered*; this is an inference. Keeping them separate means a wrong inference
cannot make a real expiry look doubtful.

---

### D-88 — A trip is one object **[settled]**

**Decision.** `jobs/trip.ts` and `GET /api/records/trip/:id` gather everything
known about one trip: the dates, a countdown, the confirmations, **documents
that expire while the owner is away**, and a short packing prompt from the
forecast and the length.

**Because.** A trip is the most scattered thing a person owns — the flight in
one place, the hotel in another, the passport in a drawer, the forecast on a
website, the packing list in their head at eleven at night. The pieces have all
existed since D-78 and nothing joined them.

**The one thing this catches that nothing else can.** A passport valid *today*
and expired on the way home is invisible on every other screen in the product,
because every other screen asks "is this expired?" and today the answer is no.
The expiry sweep (D-78) is anchored on now; this one is anchored on the end of
the trip.

**The packing list is a prompt, not a decision.** Nobody wants a machine-written
list of forty items. What is useful is the two or three things the weather makes
non-obvious — that it drops below freezing, that it rains most days, that the
swing between day and night is the thing people pack wrong for. The owner's own
list stays above the generated one, because theirs is the one they trust.

**`gaps` is as much of the point as the rest.** A dossier that silently omits
the forecast because the capability is unconfigured *looks* complete, and the
owner finds out at the airport rather than at the desk. It says what is missing
and why.

**What it will not do.** No booking, no cancelling, no checking in. Those are
tier-3 actions against credentialed sites and the browser is never
authenticated (D-24). This gathers what is already known.

**Cost, and it is currently real.** The forecast is passed as `null` from the
route: `weather.ts` answers for the owner's *own* place, and a forecast for
somewhere they are going in three weeks is a different request to a different
endpoint. Inventing one here would be worse than the gap the dossier now names —
so the packing prompt is dates-only until that lands.

---

### D-89 — A person has a history, not only a record **[settled]**

**Decision.** `store.aboutPerson(name)` gathers everything that mentions
somebody — conversations, to-dos, kept links — alongside what is *known* about
them from the fact graph, most recent first.
`GET /api/records/person/:id/timeline`.

**Because.** The person record holds their standing details (D-78) and the fact
graph holds what is known about them (D-40). Neither holds the history, and
*"when did we last actually talk about this"* is the first question anybody has
before picking up the phone.

**Whole-word matching, above two characters.** The same rule the meeting brief
follows (D-85) and for the same reason: `LIKE '%Ana%'` finds "analytics",
"banana" and "Diana", and a timeline full of things that are not about the
person is one nobody opens twice. SQL narrows with a cheap `LIKE` and the
boundary test runs in JavaScript afterwards — SQLite has no word boundary, and a
regex extension for one query is more machinery than the query is worth.

**A `~` escape, not a backslash.** `%` and `_` are LIKE wildcards, so a name
containing one would match far more than itself, and the escape character has to
be escaped too. A backslash — in a SQL string, inside a TypeScript string, in a
file edited through a shell — was mangled **twice** while writing this. A
character that needs no escaping anywhere cannot be.

**Cost.** Four queries rather than a union: each table has a different date
column and a different notion of a title, and one query with four `SELECT`s in
it would be shorter and much harder to add the fifth to.

---

### D-90 — A persona is preference; a profile is permission **[settled]**

**Decision.** Named ways of working — "Money", "Travel", "The book" — each
carrying standing instructions, an optional tool narrowing and an effort
ceiling. `agent/personas.ts`, migration 49, `/api/personas`.

**Because.** Every frontier product has these, and what they buy is not
capability: it is *not having to say the same thing every time*. "Amounts in
GBP, never round", "I fly from Lviv" are true for a whole class of conversation
and tedious to repeat.

**The distinction is the entire design.** `ProfileName` is the D-02 boundary and
is chosen from *what the message is* — whether it reads untrusted content,
whether it executes on the host — and is deliberately not something the owner
sets, because the one thing an attacker would most like to influence is which
side of that line a run lands on.

A persona sits on a different axis. It may add instructions and it may
**narrow** the toolset; it cannot name a profile, cannot grant a tool, and
cannot reach an engine. `resolveRunOptions` intersects its tools with the
profile's, so naming one the profile does not have wins nothing. **A persona
that could widen a run would be a profile with a friendly name**, and the whole
security model of this product is that those are two different things. There is
no profile column in the table and there never will be.

**There is no tool that creates one.** A persona is written through the
dashboard or the CLI, because a run that could write its own standing
instructions could write itself a new personality and keep it — which is a
different product from this one.

**The instructions are read by a model, and that is fine.** They are the owner's
own words, prepended to the prompt, exactly as dangerous as anything else the
owner types and no more. They are labelled and fenced so the model can tell
standing instructions from the question — and, more usefully, so *the owner* can
tell when a surprising answer came from something they set up in March and
forgot.

**Cost.** An unreadable row reads as *no persona*, which is the behaviour every
conversation had before this existed. A chat that silently loses its standing
instructions is a bad day; a chat that cannot start is a worse one.

---

### D-91 — A day that slipped, and a Home that is the owner's **[settled]**

**Decision.** Two more from the survey:

1. **`replan`** (`jobs/planner.ts`). The plan re-derived from where the day
   actually is, returned alongside the plan whenever the day is today.
2. **A Home layout** (`ui/home/panels.ts`, `/api/home/layout`). Panels the owner
   can hide and order.

**Because.**

*Nobody's day survives contact with itself.* A meeting overruns, a call lands at
eleven, and from that moment the morning plan describes a morning that did not
happen. Re-running `planDay` at two in the afternoon would helpfully schedule
work into the hours that have gone.

**A block whose time went by is reported, not silently moved.** Only the owner
knows whether it happened, and a planner that quietly pushes it to five o'clock
is one that fills every evening with the morning's failures. `done` exists
because the commonest reason a block *looks* missed is that it happened and
nobody told the machine in the right order. What never fitted is carried too,
but after the work that was placed once — something already scheduled has a
claim the unplaced never had.

*The rail became the owner's in D-76 and Home did not,* which is the wrong way
round: Home is the screen they look at every day and the rail is the one they
use to leave it.

**Two panels cannot be hidden.** `now` and `firstSteps` both answer "is anything
wrong, and what do I do about it". Hiding those produces **a dashboard that
looks calm during an incident**, which is the one state a dashboard must never
be able to reach — the same rule that keeps Home and Settings on the rail.

**Costs.**

- **Hiding is complete; ordering is not.** Home's panels are structurally placed
  — two above the stage, three in a side rail, one floating — so arbitrary
  rearrangement is a layout rewrite rather than a preference. Ordering works
  within the side rail, which is where the panels that compete actually are.
  Saying so beats shipping a control that half works.
- **An unknown id in a stored layout is ignored, not drawn.** A panel removed
  from the product must not leave a hole in somebody's Home, and one added to it
  should appear without everybody re-saving an arrangement first.
- **A failed request means the default Home**, like the rail's preference. A
  dashboard that renders nothing because a preference endpoint hiccuped is worse
  than one that ignores a preference.

---

### D-92 — What runs next, and on what condition **[settled]**

**Decision.** An automation may carry up to six branch rules — `always`,
`failed`, `quiet`, `said` — evaluated in the order the owner wrote them.
`jobs/branches.ts`, migration 50, `PUT /api/automations/:name/branches`.

**Narrowed by D-149.** These rules decide which automation runs next and
stay one level deep. Anything that needs more — a loop, a condition on a
number, several steps passing values — is a workflow.

**Because.** An automation has been able to chain since ledger #153 and to fall
back on failure since #152. Between those two there was no *choice*: "if the
sweep found something, write it up; otherwise do nothing" is the shape of most
useful chains and could not be expressed at all. The alternative was one prompt
hoping the model held the whole thing together — exactly the kind of work that
fails silently at 4am.

**The conditions are about the run, not about the world.** `failed`, `quiet` and
`said` are the three things knowable about a completed run without asking
anybody. There is deliberately no arithmetic and no comparison against an
external value: **a flow builder that could do that needs an expression
language, and an expression language is a program the owner cannot read at a
glance.**

**`quiet` is not `failed`, and the distinction is the point.** A sweep that
worked and found nothing is the commonest outcome of any monitoring job.
Collapsing the two is how an escalation chain fires every single night.

**`said` matches the owner's own phrase**, and the result is a boolean — the
same shape a phrase watch has had since D-49. Nothing from the output crosses
into the decision except "did your words appear", which is not a channel
anything can be smuggled through. It never matches on a failed run, whose text
is an error message.

**First match wins, in the order written.** A rule list where the most specific
has to come first is one people get wrong. So `always` last is the "otherwise"
everybody expects, and `always` first shadows the rest — visibly, on the screen,
rather than surprisingly at 4am.

**A cycle is refused when it is set, not when it runs.** A loop is not a clever
workflow; it is a job that runs for ever spending quota unattended, which is
what the single-step fallback already refuses. A loop discovered at 4am has
already cost something. Convergence is allowed: two branches ending at the same
job is a diamond, and refusing it would rule out most real escalation chains.

**Costs.**

- **Branches and `thenRun` are not combined.** A job with both would run two
  things and nobody reading either screen would expect it; the chain wins when
  there is one.
- **A restore does not restore the chain.** A version records what a job *said*;
  what runs after it is a property of the graph rather than of this job's text.
- **An unreadable value means no branching**, which is the behaviour every
  automation had before this existed.

---

### D-93 — A money ledger the owner feeds **[settled]**

**Decision.** `library/ledger.ts` and `POST /api/ledger/read` parse a bank CSV
export, categorise it against the owner's own rules, and report **what changed
against the months before**. Nothing is stored.

**Because.** Every product in this category reads a bank feed. Cleo cannot and
should not — a credentialed financial integration is exactly what the profile
table forbids. What every bank *does* offer is a CSV export, and a CSV the owner
downloaded and dropped in is a file: no credential, no standing access, nothing
to revoke.

**The useful half is not the total.** "You spent £412 on groceries" is a number
nobody acts on. "You spent 60% more on groceries than the three months before"
is a sentence — and it is the one thing a spreadsheet will not tell you without
being asked. That makes this a monitoring problem, which is what this product
is for.

**Categories are rules the owner wrote, not a model's guess.** A substring and a
category, first match wins — the same shape as a mail filter, so the owner can
read the list and see why something landed where it did. **A model classifying
transactions would be confidently wrong about the interesting ones and
unauditable about the rest, and this is somebody's money.**

**Parsing is where the honesty lives.** Bank exports are a minefield:

- Quoted commas in descriptions. Split naively, every row after the first one
  lands in the wrong column.
- Bracketed negatives — `(12.30)`. Read as positive, a month of spending becomes
  a month of income.
- Columns in an order nobody agrees on, so headings are matched by name.
  Guessing by index is how a balance column becomes a spend column.
- **An ambiguous date is refused**, exactly as the document filing refuses one.
- **Skipped rows are counted and reported.** A row silently dropped is a total
  that quietly stops being a total.

**Nothing is stored.** Keeping a copy of somebody's transaction history is a far
larger promise than "tell me what changed" needs, and the file is already on
their disk. Income is excluded from the comparison: a salary landing is not a
category going up.

---

### D-94 — Recipes to a week to a list **[settled]**

**Decision.** A `recipe` record type, `library/meals.ts`, and
`POST /api/meals/list`: a week of meals becomes a shopping list with the
cupboard already subtracted.

**Because.** The last step of the household cluster, and the one that pays for
the rest — supplies already know what runs out (D-78) and the inbox already
files what was bought (D-86). The only missing piece was the thing that turns
"what are we eating" into "what do we need".

**It adds up only what can be added up.** Two onions and one onion is three
onions. Two hundred grams of flour and one cup of flour is **not anything**, and
a list that confidently prints a combined figure — or silently converts using a
density nobody supplied — is worse than one that prints two lines. Quantities
combine when the unit matches and are listed separately when it does not. That
looks slightly untidy on the page and is the only truthful thing to print.

**"Some" stays some.** A recipe that says "olive oil" with no quantity, wanted
by three meals, is still olive oil. Treating null as one and adding produces
"3 olive oil", which is a list nobody trusts.

**What the cupboard covers is marked, not removed.** A line that silently
vanished is one the owner buys again anyway; struck through, they can see it was
considered.

**Ingredients are one per line, not a form.** `2 onions`, `500 ml stock`,
`olive oil` — what people already write on the back of an envelope. A recipe
typed into six fields per ingredient is a recipe nobody types twice. A line the
parser cannot read is kept whole with no quantity, because dropping it would
silently shorten a shopping list — and a list that is short is one you find out
about in the shop.

**A missing recipe is named.** Same reason: a week planned with holes in it
should say so before anybody leaves the house.

### D-95 — The forecast where they are going **[settled]**

**Decision.** `Weather.place(name)` resolves a destination through Open-Meteo's
geocoder, `Weather.forDays(where, n)` fetches a span, `outlook(days)` folds it
into a low, a high and a rain share, and `GET /api/records/trip/:id` passes the
result to the dossier. D-88's packing list is no longer dates-only.

**Because.** D-88 built a trip dossier whose most useful output — the two or
three things the weather makes non-obvious — could never fire, because
`weather.ts` answered only for the owner's own coordinates. The dossier named
the gap honestly and named it every single time.

**A name crosses out and two numbers cross back.** The geocoder also returns a
country, a timezone, an administrative region and a display name. None of them
reach a prompt or a screen: `place()` returns `{latitude, longitude}` and
nothing else, so a hostile `name` field in a geocoding result has nowhere to go
(Concerns §2). The coordinates are range-checked rather than merely finite —
a longitude of 900 is a service having a bad day, and it would fail the next
call confusingly instead of here.

**Extremes, not averages.** A week averaging 12°C with one night at −2 still
needs a coat. The mean is the one number that is wrong for packing, because it
hides exactly the day the owner would have packed for.

**Rain means more likely than not.** Seven days at 40% is a week where rain is
possible every day and likely on none. Counting those as rainy days would make
the list say "rain most days", which is the forecast asserting something it does
not know.

**A trip past the horizon still gets `null`.** Sixteen days is what the service
forecasts; beyond that the dossier keeps saying it has no forecast. That
sentence is worth more than a confident guess about August, and it is the same
refusal the dossier was already built around.

**Only the trip's own days are folded.** The span is sliced to the window
between departure and return: the coldest night of next week is not something to
pack for if the trip starts the week after.

**Resolved places are remembered for the life of the process.** A destination
name maps to the same two numbers every time; re-asking on every open of the
same screen is a round trip spent to learn nothing. Only successes are cached,
so a geocoder that was down is retried rather than remembered as "unknown".

### D-96 — A reading sits where it happened **[settled]**

**Decision.** `spread(points)` in `jobs/watch-history.ts` returns each reading's
place across the chart, 0 to 1, from its timestamp. The history route sends it
beside the verdict; the chart no longer computes x from the index.

**Because.** D-80's chart spaced readings evenly, which quietly asserts they
arrived at a steady rate. They do not: a watch has a schedule, an hours window
(D-62), and days when she was not running. Three readings in three days and then
one a fortnight later is a page that went quiet — drawn evenly, it is a page that
was watched steadily. That is a claim about the shape of the history the history
does not make, and the shape is the entire reason to draw a line rather than
print the last number.

**Every reading gets a position, including an unreadable one.** A point dropped
for want of an x vanishes from the line while still being counted in the verdict
underneath it, and the two would disagree on the same screen. An unreadable
timestamp is placed where the index would have put it.

**Every reading inside one second falls back to even spacing.** A backfill, or
several fires in the same tick. Stacked on zero it draws as a single dot and
reads as one reading.

**It is computed on the server, next to the verdict.** Both are claims about the
same history; putting one in the chart component and one in the route is how
they drift.

### D-97 — The notes' shape, on a screen **[settled]**

**Decision.** `hubs()` and `broken()` in `library/notelinks.ts`, both returned by
`GET /api/notes/graph`, and a **How the notes connect** panel in the Library.
`[[wiki links]]` have been parsed since ledger #113 and the graph derived on
every request since — and none of it had ever been on a screen. The backlink,
the thing the parser exists for, was computed and rendered nowhere.

**Not a hairball.** The obvious build is a force-directed cloud of dots. At forty
notes it is pretty and says nothing; at four hundred it is a grey disc. What was
actually wanted is *navigate by connection rather than by search*, and that is a
**neighbourhood**: one note in the middle, what points at it on one side, what it
points at on the other, every name a button that re-centres. Two clicks of that
answers questions a picture of the whole graph never does — and it is reachable
by keyboard, which the cloud of dots is not.

**The broken links are the actionable half.** A link written before its note is
how these tools are used, so a dangling `[[…]]` is usually an intention. Nothing
else in the product will show you the ones you never got back to. Everyone
pointing at a missing note is named, because three notes waiting on the same
missing page is a different job from one.

**A note that does not exist is still walkable.** Its neighbourhood is the list
of notes waiting on it, which is exactly what you want when you click it.

**Loaded only when the panel is opened.** The graph reads up to 500 files off
disk; the Library list must not pay for that on every visit.

### D-98 — Where the two engines disagree **[settled]**

**Decision.** `agent/council.ts` lifts the figures out of both answers to a
Side-by-side comparison and labels each one `contested`, `agreed` or `alone`.
`POST /api/compare` returns the findings and one sentence; the sentence sits
above both answers.

**Because.** Ledger #129 runs one question through both engines and puts the
answers next to each other. The only thing the second engine tells you that the
first did not is **where they differ** — and finding that across two long
answers by eye is exactly the work nobody does. In practice the feature showed
two answers and the owner read one.

**It finds disagreement; it does not adjudicate it.** No third model reads the
two answers and pronounces. That is a fourth opinion presented as a verdict, and
the one thing neither engine can be trusted to do is decide which of them was
right. Everything the panel says was already in one of the two answers.

**Figures, because a figure is the part that can actually conflict.** Two
answers can phrase the same idea a hundred ways and mean the same thing; they
cannot both be right about a number. Numbers are also the part most likely to be
confabulated and the part an owner is most likely to act on without checking —
so a corroborated figure is worth as much here as a contested one, and `agreed`
is reported rather than assumed.

**A bare number is not a figure.** "There are 3" counts something the sentence
does not name. A currency symbol, a percent, or a unit word is what makes a
number comparable.

**A unit one answer used twice is left alone entirely.** "18 hours of video and
60 hours of audio" against "about 20 hours" has no honest pairing, and picking
one would manufacture a disagreement out of a sentence that never made one. That
silence is what keeps everything the panel does say worth reading.

**A council of one says nothing.** When only one engine answered, labelling its
every figure `alone` would dress a single opinion up as a comparison.

### D-99 — A draft that stays, where the change is the output **[settled]**

**Decision.** `shared/src/diff.ts`, migration 51 (`drafts`, `draft_versions`),
`/api/drafts*`, and a **Drafts** destination. A document persists between turns;
every revision keeps the text it replaced; what comes back from an ask is a diff.

**Because.** Every long piece Cleo has written came back whole, once, in a chat
bubble. Revising meant asking again, getting the whole thing again, and reading
two versions against each other to find the three sentences that moved — more
work than making the edit by hand. So nobody did it, and anything long got
written somewhere else.

**Aligned, not positional.** `memory/proposals.ts` compares line *n* with line
*n*, which is fine for a three-line memory entry and catastrophic on a draft:
insert one sentence at the top and every paragraph after it reports as
rewritten. That is true of the line numbers and false about the document. The
new diff aligns on a longest common subsequence over paragraphs first, so an
insertion is an insertion.

**Two grains, because a document has two.** Paragraphs answer "what changed";
words answer "what changed in it". That order is also what keeps it cheap — the
word pass only runs on paragraphs that actually differ, so a fifty-paragraph
draft with one edit costs one word diff rather than fifty.

**A paragraph rewritten from scratch is not an edit.** Below two words in five
in common, it is reported as gone and replaced. Word-diffing two paragraphs that
share nothing produces a confetti of one-word spans that is *harder* to read
than "this went, that came". Edge punctuation is stripped for that measurement
only — "Two." against "Two, revised." is a sentence somebody extended, and
letting a full stop decide otherwise is the measure answering a question about
typography.

**Unchanged paragraphs are shown, not elided.** A draft is a thing you read, and
a diff you cannot read the document out of is a diff you have to open the
document beside.

**The whole text goes out and the whole text comes back.** There is no way to
ask a model for a patch and trust the line numbers. What makes that bearable is
that the *reading* is a diff. If the model answers with commentary instead of a
document, the commentary appears as added paragraphs — visible, one click from
being restored, and never a silent replacement of the draft with an apology.

**It is editable by hand.** A canvas you can only ask a model to change is a
canvas you cannot fix a typo in. An edit by hand keeps a version exactly as a
revision does, so the history has no holes where the person was working. A save
that changed nothing pushes no version.

**A restore keeps a version first.** Undoing an undo is the second thing anybody
does.

**No conversation, no memory.** A revision runs on its own session key, like
Side by side. It is work on a document, not a turn.

### D-100 — A brief, answered overnight, into a report you can check **[settled]**

**Decision.** `agents/research.ts`, migration 52 (`page_reads`, `drafts.sources`)
and `POST /api/research`. A question becomes a long run in `web-research` whose
report lands as a **sourced draft** (D-99), with its citations checked against
the pages the run actually opened.

**Because.** `web_search` and `fetch_page` answer a *question*. A brief is
different — forty sources, twenty minutes, a written report with a bibliography
and an explicit account of what could not be established. It is also the shape of
work Cleo is best placed for and had no way to be asked for: the unattended kind,
run overnight.

**The citation check is the part that is not just a longer prompt.** Anything can
write a confident essay with plausible URLs under it, and a fabricated citation
makes a report look *better* sourced than an honest one. No amount of asking a
model to be careful surfaces it, because the model is the thing being asked
about. So the check is arithmetic between two records made in different places:
the report is prose written by a profile reading the open web, and the list of
pages opened is written by `fetch_page` and `browse_page` **on the host**, where
no page's text can reach (D-02). A cited URL absent from that list is a page the
run never opened, and the host can say so without judging anything.

**Nothing new crosses the boundary to make this work.** `url` and `title` are
already bounded fields of `PageExtract`. `page_reads` records what crossed; it
does not widen what may cross (Concerns §2).

**Two sections are required by name and checked for by name.** A report with no
bibliography is an essay; one that never says what it failed to establish is an
essay pretending to be exhaustive. Both are asked for in `brief()` and tested for
in `checkReport()` — deliberately in the same file, because asking for one shape
and judging against another is exactly how that pairing rots.

**The profile is stated, not inferred.** A run that will open forty pages must be
one that cannot act on this machine, so `web-research` is passed explicitly
rather than left to the router.

**A sourced draft revises where the reading happened.** This is the sharp edge.
By the time a report is in a draft it looks exactly like the owner's own writing,
and revising it is an ordinary-looking action that would otherwise hand
page-derived prose to whatever profile the router picked — which, for "tighten
this", is the one that executes on this machine. `reviserFor()` decides it, and
the **boundary suite** asserts it, because a conditional inside a route handler
is not where a D-02 control belongs.

**Every page opened is kept, not only the cited ones.** What a run read and did
not use is part of what it did, and it is the only way to tell "found nothing"
from "did not look".

**Sources are shown as addresses, never as links.** The report is something a
stranger wrote; opening one of its links is the owner's own decision.

### D-101 — Something worth listening to for ten minutes **[settled]**

**Decision.** `channels/briefing.ts` — `aloud()`, `listeningMinutes()`,
`script()` — plus `render()` in `speak.ts` and `POST /api/briefing`. The morning,
what is waiting to be read, and optionally one draft become a spoken briefing
saved to the Library.

**Because.** Cleo has had a voice since D-23 and it reads a *note*, capped at
1,200 characters — which is what makes it a note. What she could not do is turn a
body of material into ten minutes worth listening to, and that is the only form
in which any of this reaches somebody who is walking.

**The cap was never the difference.** Prose written to be read is not prose that
works aloud. `render()` exists precisely so a briefing does not go back through
`speakable()` and silently come out as the first twenty seconds.

**Addresses are named, not spelled.** "on example.com" carries everything a
listener can act on; forty characters of path and query carry nothing and are
unbearable. A markdown link keeps its words and loses its target. A table is
skipped — there is no good reading of pipes and rules.

**Parts are announced.** First, then, finally. On a walk there is no screen to
glance at, so that is the entire structure available — and a single-part briefing
does not say "first", because announcing a structure it does not have is worse
than none.

**It is budgeted, and it says what it left out.** Whole parts are dropped and
named in the briefing itself. A briefing that ran out of time mid-sentence is one
you cannot trust to have told you everything, and you find that out by noticing
it stopped oddly.

**The first part is spoken whatever it costs**, and the overrun is admitted.
Refusing to speak because one section ran long would make the briefing useless on
exactly the day there is most to say.

**Reading titles only, never bodies.** What is waiting to be read is untrusted
page text, and it has no business being spoken into somebody's ear in Cleo's
voice. A title is what a listener can act on.

**A file, not a player.** It lands in the Library as a WAV and opens in whatever
the owner already uses — the same bargain the rest of the Library makes.

**No voice is a state, not a failure** (D-36). A machine with no installed voice
gets a plain answer saying so.

### D-102 — Where anything urgent would actually land **[settled]**

**Decision.** `channels/reach.ts`, `OwnerNotifier.where()`, a `notify.nowhere`
audit entry, and a line at the top of the capability list saying what would
happen if something urgent happened now.

**Because.** `notify()` loops the adapters, skips the ones that are not running,
and returns what it delivered. With nothing configured it returned an empty array
— **successfully**. A watch fires at three in the morning, the alert reaches
nobody, and no screen in the product said so. Every monitoring feature Cleo has
is worth exactly what that line is worth, and it did not exist.

**It never claims a phone.** The obvious version says "reaches your phone". This
machine cannot know whether the owner has Telegram installed, has notifications
enabled, or is carrying that phone, and a false assurance about delivery is worse
than none — it is the one kind of failure discovered by having missed something.
So the distinction drawn is **this machine or somewhere else**: a desktop toast
is monitoring you find out about when you next sit down. Where "somewhere else"
goes is the owner's business, and they are the only one who knows.

**`canReach()` was already there and is a boolean.** A boolean cannot answer the
question that matters at three in the morning, which is not "does anything work"
but "does anything reach me where I am".

**The count comes from the ledger, not from memory.** This machine restarts
roughly weekly, and a count of alerts that reached nobody is worthless if it
resets each time she comes back up.

**Length, never content** — `notify.nowhere` records that something went nowhere
and how long it was, on the same rule as the delivery entry beside it
(Concerns §10).

**This is the half of survey item #51 that needs no decision.** Web Push itself
still does: it routes through a browser vendor's push service, which is a third
party in the path on a product whose whole argument is that your machine is
enough. That remains the owner's call and is recorded below as such.

### D-103 — Kinds of record the owner invents **[settled]**

**Amends D-78.** That decision fixed the set at seven and argued: *"a type nobody
has filled in is a form; seven types that already know what a warranty is are a
product."* The argument was about the **first** move and it was right. The first
move has been made — ten types exist, they are filled in — and what is now wrong
is the ceiling: "plant", "client", "instrument", "bike part" each needed a code
change and a release, so none of them ever happened.

**Decision.** `record_types` (migration 53), `checkType()` and `mergeTypes()` in
`packages/shared/src/record-types.ts`, and a designer on the Things screen. The
built-ins stay in code, so the product still arrives knowing what a warranty is.

**A custom type can never take or shadow a built-in id.** A custom `person`
would shadow the type the keep-in-touch sweep reads; the sweep would ask for
`cadenceDays`, get a type that has never heard of it, and go quiet. Nothing would
error. Enforced in `checkType` and again in `mergeTypes`, because a row written
into the table by hand must not be able to do it either.

**`expires` is refused on anything that is not a date.** This is the contract the
whole feature turns on. Every sweep in the product — the expiry pass, the morning
digest, the trip dossier — reads that flag and parses the field as a date. On a
text field it is `NaN` in the digest every morning, on a record the owner will
never connect to a checkbox they ticked once. Refused on the server, and the
checkbox only rendered on a date field so the mistake cannot be made.

**Field keys and type ids are slugs.** They go into URLs, tool arguments and
query clauses. The owner never types one — "Bike part" becomes `bike-part`.

**A kind with records behind it cannot be deleted.** It is not a definition at
that point, it is those records: removing it leaves rows whose `type` names
nothing, invisible to every list and every sweep. The count is reported and the
owner deals with them first, which is a smaller job than finding them later.

**The MCP argument stopped being an enum.** `z.enum` is frozen at module load, so
a kind added on Tuesday would be one the dashboard offers and the tool refuses
until the next restart.

### D-104 — A question you can ask of records **[settled]**

**Decision.** `record-query.ts` in `@cleo/shared` — `runQuery`, `sayQuery` — with
`POST /api/records/query`, saved views in `record_views` (migration 54), a
`find_records` tool, and a query builder on the Things screen.

**Because.** D-78 opened by arguing that "the question an owner actually asks
about their own life is a query, and prose cannot be queried" — and then shipped
one verb. `list_records(type)` filters by kind and `records_due` runs a fixed
expiry sweep. "Which documents expire before the trip", "which appliances cost
over 500", "what have I not filled in" are the questions the fields exist for and
none could be expressed.

**A field nothing carries is named, not silently empty.** The one failure that
looks like an answer: `expirey` for `expires` returns an empty list, which reads
as "nothing is lapsing", and the owner believes it. `unknownFields` comes back
from the query, the screen says it, and the tool attaches a warning telling the
model the same thing.

**Structured, not a language.** A text DSL needs a parser, and a parser needs an
error message for every way a person can mistype — most of the work, done badly.
A condition is a field, an operator and a value: three controls, nothing to get
wrong syntactically.

**Every condition holds; there is no "any".** An OR of two filters is two
queries, and a some/all toggle is a control nobody is ever sure of the state of.

**A past date is inside every `within` window.** "Expiring in the next 30 days"
that hides the one which expired last week is the exact failure D-78's sweep was
built to avoid.

**Numbers and dates are parsed, never coerced.** `about £200` is not 200 and
`soon` is not a date; both are left out of the result rather than read as zero or
as the epoch. As strings, "1400" sorts before "120", which is the whole reason
the numeric operators exist.

**A saved view carries its count.** "Eleven things are lapsing" is the entire
answer, and a count that is not current is worse than none.

### D-105 — Records joined to each other **[settled]**

**Decision.** `record_links` (migration 54), `/api/records/:id/links`, and a
panel on the record editor.

**Because.** Notes have linked since D-97 — `[[wiki links]]`, backlinks, a
neighbourhood you can walk. Records did not. The appliance, its warranty document
and the shop it came from are three rows with no edge between them, so the
appliance's own page cannot show you its paperwork.

**A table, not a field, and undirected.** The edge is read from both ends: the
document wants to say which appliance it belongs to just as much as the appliance
wants its warranty. So `label` belongs to the line — "warranty", "bought from" —
rather than to a side, and both records show it.

**A record cannot be joined to itself**, and an edge cannot be drawn from a
record that does not exist yet — an edge with one end renders as a thing being
its own neighbour, which is never what anybody meant.

### D-106 — A sheet of records, brought in whole **[settled]**

**Decision.** `library/record-import.ts` and `POST /api/records/import`, with a
preview before anything is written.

**Because.** To-dos import from Markdown and CSV; records import from nothing.
Forty appliances typed by hand is the reason most people never start, and a store
nobody fills answers no questions — which makes this the cheapest thing that
could make D-78 pay off.

**A column it cannot place is named.** The headings in a spreadsheet are the
owner's words, not the type's field keys. An importer that silently drops the
three it did not recognise produces forty records that look imported and are
missing the one column anybody cared about, discovered weeks later if at all.

**A `Name` column is required rather than assumed.** Taking the first column is
how a sheet that begins with a date produces forty appliances called
`2026-09-01`, deleted one at a time.

**Tabs as well as commas.** A paste out of a spreadsheet is tab-separated.
Requiring the owner to know that and convert it is exactly the friction that
makes an import feature go unused.

**A blank cell is left out, not stored as an empty string.** An empty string in a
date field parses as `NaN` everywhere downstream — the same reasoning as
`RecordBook.clean`.

### D-107 — Search reaches the five kinds built after D-55 **[settled]**

**Decision.** `record`, `todo`, `fact`, `highlight` and `draft` join `ResultKind`,
and `search-everything.test.ts` gains a block that asserts each one.

**Because.** This is D-55's bug, at D-55's location, behind newer features. That
decision fixed a box which said "everything the owner keeps" and meant nine kinds
of fourteen. Since then five more kinds shipped — records (D-78), to-dos, facts,
highlights, drafts (D-99) — and every one of them was outside the box. The Things
screen held a passport's expiry date that search could not find; an afternoon's
draft was reachable only by remembering it existed.

**The guard is the point, not the fix.** The fix is fifty lines. What stops it
happening a third time is that the regression suite now has a section named for
the failure, so a new kind of thing the owner keeps is not finished until a test
there proves it is findable.

**A record matches on its field values, not only its name.** The serial number is
what people actually search for, and it is a value rather than a title.

**Archived records stay out.** Last year's passport is kept on purpose (D-78) and
is not what "find my passport" means — the same rule every other screen applies.

**A fact says whether it is still true.** `valid_until` is the first thing anyone
asks of a fact they have just found, so it is in the snippet rather than behind
a click.

### D-108 — A time you can search for **[settled]**

**Decision.** `store/when.ts` reads a time out of the query itself, and `search`
gained an `until` bound to go with `since`.

**Because.** The `days` filter is a number the caller has to know about and
convert to. A date was not something you could search **for** — and approximate
time is how people remember: "the boiler quote from March", "what was I doing
last week".

**It only strips a phrase it is sure about.** The failure here is specific and
nasty: "march of the penguins" quietly becoming a search for "of the penguins"
inside March returns plausible results for a question nobody asked, and nothing
in the output would say so. A month is read as a date only in `in march` or at
the end of a query, a bare number is a year only in a range a person's own
records could cover, and **a phrase is never stripped if nothing would be left to
search for** — "march" alone is a search for the word.

**A month with no year means the most recent one that has happened.** In August,
"in October" is last October; the one in six weeks has nothing in it yet.

**What was understood is said back.** A genuinely empty March and a query whose
month name was eaten produce identical results, so the screen prints the window
and the text it actually searched for.

### D-109 — A copy of the page, kept **[settled]**

**Amends the note in `links.ts` that said only a boolean survives the sandbox.**

**Decision.** `link_snapshots` (migration 55). The rot check already fetches the
page; when it succeeds, the text is kept. `GET /api/links/:id/copy` reads it, and
a dead link's row offers **Read the copy**.

**Because.** Link rot has been detected since D-60 — `reachable`,
`last_checked_at` — and nothing was ever kept. So the one moment an archive pays
for itself, the page you saved being gone, is the exact moment Cleo has nothing
to show you. She tells you the thing is lost, having thrown away the copy she
held in her hands a week earlier.

**What the old rule got right and what it got wrong.** "A verdict is the
narrowest typed extract there is" is correct about what may reach a **run**. It
was wrong about what is worth keeping for the **owner**: the fetch already
happened and the text was already in this process.

**The replacement rule is stricter about where the text goes than about whether
it exists.** Concerns §2 forbids untrusted content reaching a profile that can
act on this machine; it does not forbid the text existing on the host —
`deliverPage` has held it since Phase 1. So the snapshot is **display-only**: no
MCP tool reads the table, it is deliberately absent from `search`, and nothing
composes it into a prompt. There is no path from a run to it at all.

**Asserted, not assumed.** `snapshot-boundary.test.ts` proves the copy's text is
unreachable through `search` — which is the realistic leak, because search fans
out over the whole database and its results are read by people and composed into
prompts elsewhere. Nobody would wire a tool to this table on purpose; they would
add a kind to search.

**Shown as a quotation, with the date it was taken and a line saying whose words
they are.** A copy that renders like the rest of the UI is one somebody reads as
Cleo talking.

**One copy per link, capped.** A copy is a convenience; an archive of every
version of every page is a different product with different problems.

### D-110 — A copy you can read without her **[settled]**

**Decision.** `library/export.ts` and `POST /api/export`, writing Markdown and
CSV into `exports/<stamp>/` in the Library, with a `README.md` index.

**Because.** The state repo (D-40) backs up a SQLite file. That is a **restore
path, not an exit** — the answer to "what if I stop using this" was "learn the
schema", and a personal workspace whose data cannot be read without itself has
quietly become a hostage. For a product whose whole argument is that this is
*your* machine and *your* data, that is the wrong shape.

**No archive format and no viewer.** A folder that opens in a file manager, CSVs
that open in a spreadsheet, Markdown that opens in anything. The same bargain the
Library already makes, and the reason there is no new dependency.

**Headings are field labels, not field keys.** The person opening the file has
never seen a field key and never should.

**Quarantined memory is not exported.** It is derived from pages Cleo did not
write, and a folder the owner may one day hand to somebody else is the last place
untrusted text should sit under her name.

**A `README.md` names every file.** Without it, an export found in five years is
a directory of CSVs whose provenance nobody can establish — most of the way back
to the problem it solved.

### D-111 — The page for whoever comes after **[settled]**

**Decision.** `sheetFor()`, `GET /api/sheet`, a button in Settings, and a copy in
every export.

**Because.** "Where the documents are, which accounts exist, who to call, what
recurs" is the highest-value sheet a household can hold. Cleo already holds every
part of it — documents with `where`, people with `relationship`, subscriptions
with `renews` and `cancelAt`, vehicles with three legal dates — and could not put
them on one page. It was the most valuable document in the product and the one
that did not exist.

**It contains no passwords, and says so on the page.** This sentence is load
bearing. Without it the obvious next move for anybody reading it — the owner
included — is to add them, and a sheet meant to be printed and left in a drawer
becomes a credential store. Saying it out loud is what keeps the document safe to
leave lying about, which is the only way it is any use.

**Ordered by what somebody actually needs first**: where the paperwork is, then
who to call, then what keeps taking money.

**It invents nothing.** Every line is a record the owner typed. A page like this
that contains a guess is worse than no page.

**An empty section is omitted.** A heading over nothing reads as "there are none
of these" when it means "this kind is not used".

**Its own endpoint as well as a file in the export**, because it is the one
document somebody other than the owner may need, and asking them to find it
inside a folder of CSVs is asking too much.

### D-112 — Being asked, rather than being shown **[settled]**

**Amends the reasoning in `library/highlights.ts`.** That file rejects a graded
scheduler because "it needs the owner to grade a recall they were not
attempting". That is exactly right about a *review* — and it is an argument for
**attempting one**, not against grading.

**Because.** As built, the Leitner box advanced on `keep`, which means on having
been looked at. A passage the owner has forgotten completely climbs to the
sixty-day interval by being scrolled past six times, so the things they know best
and the things they have never retained end up on the same schedule. That is the
exact failure the boxes exist to prevent.

**Decision.** `library/cloze.ts` — `cloze()` blanks one span, `afterRecall()`
moves the box up when they knew it and **down when they did not**. Two new verbs,
`knew` and `forgot`. `keep` and `retire` are untouched.

**It only hides something worth guessing at.** A figure first, then a name, then
the longest ordinary word — the order in which people actually forget things.
Never the first word: a passage opening with a blank leaves the reader no anchor
and is a harder puzzle than the one intended. Long-but-empty words ("something",
"however") are excluded, which a test caught by preferring a nine-letter word
that carries none of the passage's meaning.

**Every occurrence is blanked**, or the answer is still on the page.

**When there is no fair question, there is no question.** `cloze` returns null
for anything too short or too ordinary, and the passage is shown exactly as it
was before. A question with no fair answer is one the owner stops attempting,
which costs the review queue itself rather than only this feature.

**Revealing is a separate press from answering.** A blank whose answer is already
on screen is not a recall, and self-grading after seeing it is how spaced
repetition quietly stops working.

### D-113 — The paperwork that belongs to a thing **[settled]**

**Decision.** `record_files` (migration 56) and `/api/records/:id/files`, with a
panel on the record editor.

**Because.** A record's `fields` holds strings. The warranty PDF for the
appliance, the photo of the serial plate, the receipt — all of them were already
in the Library and unconnected to the record they are about, so the appliance's
own page could not show you its paperwork. Two features that were built for each
other, four decisions apart, and never joined.

**A path, never a copy.** The file stays where the Library put it, so one
document can belong to two records without being duplicated — and D-114 does not
then report the product's own behaviour as a duplicate.

### D-114 — The same document, kept twice **[settled]**

**Decision.** `library/duplicates.ts` and `GET /api/library/duplicates`, surfaced
as a **Kept more than once** panel.

**Because.** Nothing noticed that the bank statement was filed in January and
again in March under a different name. The Library grows, the duplicate is found
only by a person scrolling, and the pile that makes is why people stop trusting a
document store.

**It proposes and never removes.** A file wrongly called a duplicate and deleted
is unrecoverable, and the whole argument for the Library is that it is where
things are safe. Removal stays the armed button it already was (D-58), and the
panel says so on the page — a tidying tool with a delete-all is one that
eventually takes somebody's only copy of something.

**Only identical text is `certain`.** Several thousand characters do not
coincide. The same size, or the same name in two folders, is *worth a look* and
labelled that way — presenting the second kind as the first is exactly how this
class of tool does damage.

**Empty files and zero-byte matches are excluded.** Every image and every unread
format has no extracted text, so without that rule the first run would bury its
real findings under every file in the Library matching every other one.

**Three copies are one finding with three paths**, not three findings. A list
that reports the same document twice is one nobody reads to the bottom of.

### D-115 — Reading a picture again **[settled]**

**Decision.** `POST /api/library/reread`.

**Because.** Capture reads an image through the vision model at the moment it
arrives. If no model was loaded that day the picture is kept and never read; if a
better model arrives next year, nothing goes back over what is already there. A
photograph is the most expensive thing in the Library to reproduce and the only
one that was read exactly once.

**The new reading is returned, not written over the old one.** A different model
is not a better model, so the owner sees both and keeps what they want.

**No vision model is a state, not a failure** (D-36).

### D-116 — Money knows what unit it is in **[settled]**

**Decision.** `readMoney` / `sayMoney` in `library/money.ts` return and print an
amount **with its currency**. `readAmount` in `ledger.ts` stays for the CSV path
it was written for.

**Because.** `readAmount` reads `£12.30`, `1,234.56` and `(12.30)` and treats
every figure as the same unit. One trip abroad, or one client paid in another
currency, and every total silently becomes fiction.

**This is `meals.ts`'s problem again, and it gets the same answer.** Two hundred
grams and one cup is not anything; £340 and 120 PLN is not 460 of anything.
Figures combine when the unit matches and are listed separately when it does not
— untidy on the page, and the only truthful thing to print.

**A bare number has no currency, rather than the owner's.** Defaulting is how a
column of dollars silently becomes pounds. `null` hands the decision to the
caller, where it is a decision rather than an assumption nobody made.

### D-117 — What is still coming **[settled]**

**Decision.** `cashflow()` and `GET /api/money`, with a **What is coming out**
panel on the Things screen.

**Because.** The ledger (D-93) reports what *changed*, which is useful and is not
the question anybody asks before a payday. Cleo has known the subscriptions,
their renewal dates and their amounts since D-78 and could not add them up
against a date — so "three renewals and the insurance land in the same week", a
sentence she had every part of, was never said.

**One total per currency.** See D-116.

**The clustering, not the total.** "£560 this month" is a number; "three of them
land in the same week" is the thing that changes what somebody does about it.

**A dated thing with no amount is named.** A hole in a total is a hole; a total
with an unmarked hole in it is worse than no total.

**Something already overdue is included, with negative days.** It has not been
paid, and leaving it out makes the figure smaller than the truth — the one
direction a money figure must never be wrong in.

### D-118 — A budget with rollover **[settled]**

**Decision.** `budget()`, allowances in a setting, and the lines returned by
`POST /api/ledger/read`.

**Because.** Categorising transactions tells you what happened. It never tells
you what is *allowed*, and without that a budget is a report.

**Rollover is the whole difference.** Without it an underspent month is forgotten
and an overspent one is a fresh start — exactly the accounting that makes people
stop believing a budget.

**A month with no entries carries nothing forward.** Caught by a test: that is a
month with **no data**, not a month where nothing was spent, and rolling a full
unspent allowance out of the month before the owner started would hand them a
windfall the software invented — the same class of mistake as reading a bare
figure as pounds.

**Only categories the owner set an allowance for.** A budget line nobody chose is
a number invented by the software.

**Computed on the ledger read, not stored.** The ledger is stateless on purpose
(D-93): the CSV is read and reported, never kept. The only moment the spending
exists is that request, so a budget living anywhere else would be a budget with
no spending in it.

### D-119 — A receipt, photographed, as lines **[settled]**

**Decision.** `readReceipt()` and `POST /api/receipt`, taking a photograph or
pasted text.

**Because.** Capture takes a photograph and reads it (`seeing.ts`); the ledger
takes a CSV (D-93). There was no path from the first to the second, so the
receipt in somebody's hand was typed in or lost — and the **itemised** detail,
the one thing a bank export never has, was lost either way.

**Nothing is written.** OCR of a crumpled till receipt is wrong often enough that
writing straight into a ledger would poison it quietly. The lines come back for
the owner to look at.

**The receipt checks itself.** The items are summed against the printed total,
and a disagreement is reported — a misread line is otherwise invisible, and this
is the only check available anywhere in the process. `null` when there was no
total to check against, which is not the same as passing.

**Totals are not items.** A bank export already knows the total; it is the part
the owner already knew.

### D-120 — What you paid last time **[settled]**

**Decision.** A `purchase` record type, `paidBefore()` and `sayPaid()`.

**Because.** Price watches follow a *page*'s price over time (D-80). What the
owner actually paid, for something they buy repeatedly, was recorded nowhere — so
"this is dearer than usual" was a question about their own spending that only the
shop could answer.

**The `purchase` type carries the two dates nothing else could hold.** The return
window is the most perishable date a household has — a fortnight, sometimes
thirty days — and it was the only one Cleo could not raise. The warranty is the
long one, wanted three years later when the thing breaks and nobody can find the
receipt. Both are marked `expires`, so the sweep that already exists reads them.

**Never compared across currencies.** £24 then 31 PLN is not a rise; it is two
different questions, and the sentence says so instead of computing one.

**Nothing is said with one purchase.** There is no last time.

### D-121 — The evening **[settled]**

**Decision.** `jobs/evening.ts` — `shutdown()` — and `GET /api/evening`, with a
**This evening** panel on the To-do screen.

**Because.** Everything proactive in Cleo is one day wide and points forwards:
the digest at breakfast, the planner, the overdue sweep. There was no moment
where a plan gets **corrected**, and `checkins` records how the day *felt* rather
than what became of it.

**It reports; it does not grade.** No score, no percentage, no "only". A review
that tells somebody they managed two of nine is one they stop opening — and the
correcting moment goes with it, which costs more than the feature. A test asserts
the sentence contains none of those words.

**"Still open", never "not done".** The first is a state; the second is a verdict
about the person.

**Slipped is what was *meant* for today**, not every open task. Counting the
backlog would mark everything as slipped every evening, which is the version
people close after two days.

**A blank evening says so.** "Nothing on the list moved today" is a result; an
empty panel reads as the feature having failed.

### D-122 — Whether the estimates are any good **[settled]**

**Decision.** `estimateHabit()`, shown in the evening panel.

**Because.** `todos` has carried `estimate_minutes` and `completed_at` since the
table was created and **nothing ever compared them**. "You think these take forty
minutes and they take ninety" was available, unasked, from two columns that
already existed.

**Nothing is said below five measured tasks.** Two data points is an anecdote,
and the entire value of the line is that it is true.

**A task finished on a different day is excluded.** Elapsed time across a night
is not how long something took, and one task left open over a weekend would
swamp every other measurement.

### D-123 — The week, not the day **[settled]**

**Decision.** `weekAhead()` — seven days from today, with what falls on each.

**Because.** The week is the horizon at which something can still be *moved*.
Everything Cleo showed was today, which is the horizon at which it can only be
done or not done.

**Anything overdue lands on today, not on the day it was due.** A week view
showing an empty Monday while three things are overdue is one that lies by
omission.

### D-124 — When it is due, against when you will do it **[settled]**

**Decision.** `todos.do_on` (migration 57) and `dueVsDo()`.

**Because.** `due_at` was one date doing two jobs. A tax return due on the 31st
that you intend to sit down with on the 12th is two different facts, and
collapsing them is why every to-do list eventually shows a wall of things "due
today" that are not — after which the date stops meaning anything.

**NULL keeps the old behaviour**, which is every to-do to date: no day chosen, so
the due date stands in for one.

**The one genuinely wrong combination is named.** A do-date after the due date is
a plan that cannot work, and nothing could notice it while there was a single
field.

### D-125 — Things that come round and are not events **[settled]**

**Decision.** A `chore` record type and `comesRound()`, folded into the existing
attention sweep.

**Because.** The bin, the meter reading, the filter, the quarterly return.
Reminders (`remind_me`) are one-off; habits are for behaviour. A recurring
*obligation* with no calendar behind it had nowhere to live.

**Shaped like `supply`, deliberately.** Last done plus an interval, and the same
arithmetic as `runningLow` — so the sweep that already exists reads it and there
is no second mechanism to keep correct.

**A chore never done is left alone.** There is nothing to count from, and
inventing a first date would put something in the morning digest that the owner
has not started yet.

### D-126 — Not now **[settled]**

**Decision.** `digest_snoozes` (migration 58), `awake()`, and a **not this week**
control beside every topic in the morning.

**Because.** Watches snooze and reminders snooze. Nothing the *digest* raised
could — so "your passport expires in 60 days" arrived every morning for sixty
mornings, which is precisely how a person learns to skim the one message that
mattered.

**Different from "less of this" (D-72).** That is a permanent judgement about a
subject. This is a date, and it passes. Collapsing them would mean the only way
to quieten something for a week is to quieten it for ever.

**A snooze always ends.** `until` is NOT NULL on purpose: a suppression with no
end date is a deletion the owner did not know they were making, and the thing
they snoozed in March is exactly the thing they need in June.

**Applied to the composed digest, not inside the composer.** `composeDigest`
stays a pure function of what is *true*; this is a question about what the owner
wants to hear. Two different things, very hard to separate again once merged.

**A digest emptied by snoozes becomes quiet** — recorded, not sent, which is the
same rule an ordinary empty morning already gets.

### D-127 — What she raised and you never acted on **[settled]**

**Decision.** `ignored()` over the stored digests, shown on the Mornings screen.

**Because.** `digest_feedback` records "less of this" only when the button is
pressed. The item somebody **silently never acted on** is the commoner signal
and the more informative one, and nothing was looking at it.

**The point is not to nag harder.** A line repeated five mornings and never acted
on is telling you one of three things — it does not matter, it is badly worded,
or it cannot be acted on from where it is read. All three are worth surfacing and
none of them were visible.

**Three mornings, not two.** Twice is not a pattern, it is Tuesday and Wednesday.

**A topic already answered is left out.** Pressing "less of this" *is* acting on
it, and reporting it again would be the product complaining that its own feedback
button was used.

**Twice in one morning is once.** The same subject raised by two sweeps is not
two pieces of evidence about the owner.

### D-128 — How sure she is, and being told she is wrong **[settled]**

**Decision.** An optional `sure: 'guess'` on a digest item, and a `corrections`
table (migration 58) surfaced on any memory proposal about the same subject.

**Because.** Every proactive line arrived in the same voice at the same weight,
whether it was a date read off a passport or an estimate of how long a bottle
lasts. `records.ts` already described `runningLow` as *"an estimate, and
presented as one"* — and the presenting never happened. The instinct exists in
exactly one feature (D-80's verdict going quiet below four readings).

**Absent means firm**, which is every item to date.

**And the gate only ever controlled what went in.** Memory writes are approved
(D-06); there was no path for "that is wrong" afterwards and no record of
corrections, so the same wrong thing could be proposed again next week and
approved again by a tired person.

**A correction is evidence, never a rule.** It is shown beside the diff so the
approval is made knowing it — the software does not refuse on the owner's behalf.

**It is never handed to a model.** "You were wrong about X" inside a prompt is a
sentence a hostile page would very much like to write.

### D-129 — A retrospective longer than a day **[settled]**

**Decision.** `retrospective()`, over records, finished to-dos, kept passages and
mornings.

**Because.** On this day shows a slice; the digest shows today. "What actually
changed this year" is a report the store could always have produced and nothing
ever asked it for.

**The quiet mornings are counted alongside the rest.** "Eleven of fourteen had
nothing worth saying" is the difference between monitoring that works and
monitoring that is noise — and a retrospective that counted only the loud ones
would be flattering rather than useful.

### D-130 — A folder on this machine, watched **[settled]**

**Decision.** A `folder` watch mode and `jobs/watch-folder.ts`.

**Because.** Every other watch mode is a URL. The inbox sweep (D-86) is a
scheduled scan rather than a watch, so "tell me when something lands in this
folder" was unavailable on **the one machine Cleo actually runs on** — which is
the machine the scanner, the browser and everything else put files onto.

**Names and counts, never contents.** A file dropped into a watched folder by
anything other than the owner is untrusted content, and a watch that read one
would be a channel straight past D-02 — one that fires on a schedule, with no
prompt for anybody to inspect. Reading a file stays `read_document`, behind the
tiers, exactly as it already was.

**Confined to the workspace**, by the same `confineToRoot` a `workspace:` watch
already uses. A watch cannot be pointed at the rest of the disk.

**Only appearances fire.** A file the owner filed or deleted themselves setting
off an alert is the watch reporting their own actions back at them, which is the
fastest way to make somebody turn a watch off.

**Nothing fires on the first look**, or a folder with two hundred files in it
announces all of them the moment the watch is made.

**A missing folder is a failure, not an empty folder.** Treating it as empty
would fire on every file the moment it came back.

### D-131 — What normal looks like for this page **[settled]**

**Decision.** `rhythm()` in `jobs/watch-normal.ts`, on the watch history panel.

**Because.** A page that changes twice a day and a page that changes twice a year
fired the same alert. `watch-history.ts` already does exactly this reasoning for
*numbers* — "the lowest it has been in 40 days" — and change **frequency** had no
baseline at all, so nothing could say "that is unusual for this one".

**The median gap, not the mean.** One page rebuilt three times in an afternoon
should not make a monthly page look daily, and a median is unmoved by exactly
that.

**Unusual means sooner, not merely different.** A page that changes *late* is a
page that has been quiet, which is D-133's question and gets its own sentence.

**Silent below five changes.** A claim about what is usual, drawn from three data
points, is a guess with a number on it — the same instinct D-80 already applies
to readings.

### D-132 — It always changes in January **[settled]**

**Decision.** `seasonal()`.

**Because.** A watch firing every January at renewal season is doing its job and
reads as noise. The history had the shape and nothing looked for it.

**Three years, not two.** The same month twice is a coincidence; three times is a
season. And every change has to fall in that month, or it is not a season — it is
a page that changes often and happened to change in January too.

### D-133 — Tell me when it stops **[settled]**

**Decision.** `wentQuiet()`.

**Because.** Every watch fires on a change. The opposite alarm — the blog that
has not posted in six months, the supplier who has gone quiet, the page that
stopped updating — is often the more meaningful signal and could not be expressed
at all.

**A failing watch is excluded entirely.** A watch that has been erroring for a
month has not observed silence; it has observed **nothing**, and reporting that
as "gone quiet" is a lie about the world drawn from a fact about Cleo.

**Three times its own rhythm.** Well past coincidence, and still soon enough to
be worth saying while it can be acted on.

**Silence needs a habit to be silent against**, so this requires a rhythm first.

### D-134 — Air, pollen and the sun **[settled]**

**Decision.** `Weather.air()` and `sayAir()`, from Open-Meteo's air-quality host.

**Because.** `weather.ts` asked for a weather code, temperatures, precipitation
and wind. The **same account-free service** serves air quality, pollen and UV,
and none of it was asked for — which for anybody with hay fever or a condition is
the part of the forecast that actually matters.

**No `advice` field.** The one thing air-quality APIs love to return is a
sentence of guidance, and a sentence is exactly the smuggling channel
`defineExtract` exists to refuse (Concerns §2). Numbers only.

**The worst of the pollens.** The owner reacts to one of them and this cannot
know which, so reporting the highest is the safe direction to be wrong in.

**Silent when everything is ordinary.** A line every day is one nobody reads by
March, and then the day it matters is the day it gets skipped — the same instinct
`worthSaying` already applies to the forecast.

**One sentence, not three.** Air, pollen and UV are the same subject; three
separate mentions of the outdoors reads as nagging.

### D-135 — It is dark by four now **[settled]**

**Decision.** `Weather.light()` and `sayDaylight()`.

**Because.** No sunrise, no sunset, no daylight length — so "leave by 15:30 if
you want to walk it in the light" was a proactive sentence Cleo could not form,
and the seasonal collapse of daylight is one of the few environmental facts that
reliably changes what people do.

**Silent through the long half of the year.** "It gets dark at 21:40" in June is
a line nobody needs, and printing it daily is how the November one stops being
read. Silent after sunset too — the owner can see that it is dark.

**Local times as the service returns them**, with no timezone arithmetic here.
This is the one place a calculation would silently be an hour wrong for half the
year.

### D-136 — A delay somebody told her about **[settled]**

**Decision.** `departures(busy, minutes, delay)` and `PUT /api/planner/delay`.

**Because.** `leaveBy` was a static estimate, so "leave at 08:20" was confidently
wrong on exactly the days it mattered. Cleo **cannot** know that a line is down:
there is no transit API without an account, and D-24 forbids logging into one.

**So she holds what she is told and applies it.** Set by the owner, or by an
automation whose last step reads a status page — which is a composition of things
that already exist rather than a new capability. That is the half of the problem
that was actually solvable, and it was missing.

**It expires at the end of the day.** A delay left standing is a planner
permanently twenty minutes pessimistic, and nobody would ever connect that to a
line they typed in three weeks ago.

**The reason travels with it.** An earlier departure with no explanation is one
the owner overrides.

**It moves the journey, not the appointment.**

### D-137 — Something on its way **[settled]**

**Decision.** A `parcel` record type.

**Because.** A tracking number is the most common short-lived thing anybody wants
watched, and it had no type, no record and no watch mode.

**`expected` is the expiry.** A parcel is the one thing in the record system that
**ends**, and past its date it is something to chase rather than something to
keep waiting for — which is exactly what the sweep already knows how to say.

**No carrier integration.** Tracking APIs need accounts, and the shape that works
without one is a date the owner writes down and a sweep that raises it.

### D-138 — A list you run again **[settled]**

**Decision.** A `checklist` record type, `stepsOf()`, and
`POST /api/records/:id/run`.

**Because.** The trip packing list is generated from the forecast (D-88) and
thrown away. "Before we leave the house", "when someone stays over", "closing up
for winter" — a list you *keep* and re-run — had no form at all, and
`import-todos` reads a markdown checklist once, after which it is just to-dos.

**Running it makes to-dos rather than ticking boxes in place.** A checklist you
tick inside its own record is one you have to remember to open; the to-do list is
the thing the owner already looks at.

**Amends D-78's "every type has a date" rule, and names the exception.** A
checklist is a template: it has no date by nature, and running it produces the
dates. It is not a folder because it *does something*. The exception is listed by
name in the test rather than the rule being loosened — so the next dateless type
is an argument somebody has to make out loud.

**Bullets and checkboxes are stripped.** That is how everybody writes a list, and
requiring a bare line would be a rule to learn before the feature worked.

### D-139 — Servicing by distance **[settled]**

**Decision.** `mileage`, `servicedAt` and `serviceEvery` on `vehicle`, plus
`dueByDistance()` in the attention sweep.

**Because.** The vehicle record held MOT, insurance and tax — three dates that
are illegal to miss. A **service** is due at a distance travelled, and the record
system could only ever express a date in the future.

**No default interval.** Twelve thousand is a plausible guess and a wrong one for
a van, a motorbike or anything electric — and a guess here costs an engine. A
vehicle with no interval written down is left alone.

**A reading older than the last service is ignored.** That is an odometer
somebody forgot to update, not a service that is overdue.

### D-140 — What the house costs to run **[settled]**

**Decision.** A `bill` record type carrying `usage` beside `amount`, and
`sameQuarterLastYear()`.

**Because.** A bill was a document with a number on it. "This quarter is 40%
above the same quarter last year" needs the *reading*, and neither had anywhere
to go.

**Usage, never the amount.** A bill up 30% on a tariff that rose 30% says nothing
about the house; the units say whether anybody actually changed anything. **A
bill with no reading is not compared at all** — reporting a tariff rise as a
change in how somebody lives is worse than saying nothing.

**Below 10% is measurement noise**, not a change in the house.

### D-141 — The shelf, photographed **[settled]**

**Decision.** `POST /api/supplies/read`.

**Because.** Supplies (D-78) are typed by hand, which is the reason a household
inventory gets started once and never finished. She can already read a photograph
— the shelf is the one input method anybody sustains.

**Nothing is written.** A vision model reading a cupboard is confidently wrong
often enough that writing straight to the store would fill it with things nobody
owns. The names come back to choose from.

**No quantities are guessed.** A photograph shows what is on a shelf, not how
much is in the packet, and a supply record with an invented `typicalDays` puts a
guess straight into the morning digest.

### D-148 — Twelve surfaces cut, and the rail is eleven **[settled]**

**Decision.** Removed from the product on 2026-09-25 — code, routes, tables,
tests and screens, not hidden behind a flag:

- **Light mode.** The papyrus theme, its tokens, the toggle and the first-paint
  script. Obsidian is the one theme.
- **Side by side** (D-98) and the council behind it.
- **Things** — the typed records (D-78, D-103 to D-106, D-113) and every
  record-backed decision with them: trips (D-88, D-95), the person timeline
  (D-89), meals (D-94), the household bills and supplies (D-139 to D-141), what
  is still coming and what was paid before (D-117, D-120), the pile (D-142 to
  D-144), the sheet for whoever comes after (D-111), the inbox's record and
  the meeting prep built on person records (D-85, D-86).
- **Projects** (D-46, D-66) and **Repos** with the multi-agent crew (D-44).
- **Drafts** (D-99) and the research run that landed in one (D-100).
- **Capture** and the share target; the palette and the creation manager keep
  everything they could do.
- **Search** (D-107, D-108) with the meaning index (#109), the saved searches
  (#114), the document-text index (#118, #121) and the run journal (D-50)
  behind it.
- **Activity** — the screen, the task queue view, the Undo list and the steer
  box (D-55, D-71). `/undo` in chat stays.
- **Watches** as a screen, with the per-watch history, readings, normal-range
  text, hours, cadence and channel (D-62, D-64, D-65, D-80, D-96, D-131 to
  D-133, #139, #143, #145).
- **Reading** — the feed inbox (#120, D-101's "waiting to be read").
- **Memory** — the markdown stores and the proposal gate (D-06's plaintext
  tier), dreaming, facts (#110, #111), the writing voice (#130), corrections
  (D-128) and the memory half of the export (D-110).
- **OmniRoute**, D-42's second engine, with `cleo connect omniroute` and the
  `omniroute.*` secrets.

**Because.** Each was low-value in daily use and had a better alternative
outside the product: an editor for drafts, a notes app for records, Claude Code
itself for repository work, the operating system for search. What is left is
what the three nouns of D-49 actually need — automate, monitor, reach — and the
places things are kept: Chat, To do, Approvals, Tools, Jobs, Mornings, the
Library, Links and Logs.

**What stayed, and where it moved.** Monitoring is unchanged as a mechanism:
a watch is made from the creation manager, the palette, a link's menu or the
`watch_for` tool, is swept by the `watches` job, and is listed, paused, snoozed
and dropped on **Jobs** — which is where "moved to automations" lands. Home
still raises a broken watch. The `recall` tool and the episodic archive stay;
only the agent-written memory documents went, so the context block is now the
clock and the skills. A note still lands on today's page in the Library through
the creation manager (`POST /api/daily`). The money ledger (D-93, D-116,
D-118, D-119) and the Library's reread (D-115) stay.

**Costs.** Migration 59 drops the tables only the removed features read;
`projects` stays as an empty foreign-key target for `conversations` and
`todos`, and the `project_id` columns stay unwritten. A pin to a removed
screen is dropped on read rather than taking the rest of the pins with it. A
stored `engine.mode` of `omniroute` falls back to the subscription. The
automation templates that promised records, feeds or watch review are gone.

**Supersedes.** D-20's count; the decisions named above wherever they describe
a screen, route, table or tool that no longer exists. Their reasoning stands
as history and is not repeated here.

---

### D-149 — Workflows are bounded programs on the owner's machine **[settled]**

**Decision.** A **workflow** is a graph of typed nodes that runs on the
owner's PC, deterministically, with typed inputs, from four places: a
terminal (`cleo run imagegen --prompt "…"`), the Workflows screen, a schedule,
and chat (`create_workflow`, `run_workflow`). It is built on an n8n-style
canvas — nodes joined by edges, one parameter panel per node, per-node results
after a run — or authored as JSON and pushed with `cleo workflow put`.
Owner decision, 2026-09-25; the spec that argued it was folded into this entry.

The shape, in one place (`packages/shared/src/workflow.ts`, the only validator):

- **Nodes:** `start`, `shell` (PowerShell or cmd through `HostExec`), `script`
  (Python or Node in `cleo-exec`), `tool` (a generated tool), `prompt` (one
  Claude turn with an explicit profile — `host`, `web` or `sandbox`, never
  sniffed from the text), `http` (a registered endpoint by name), `notify`,
  `artifact`, `wait`, `repeat`, `if`. Forty at most.
- **Edges** leave a port: `out`; `if` has `true`/`false`; `repeat` has
  `each`/`done`. The graph is a DAG plus `repeat`, whose body is what `each`
  reaches minus what `done` reaches — closed, entered only by `each`, and never
  nested. Every node is reachable from Start.
- **Conditions are typed checks**, never expressions: ok, failed, contains,
  lacks, above, below, input, and changed (round 3: the output differs from
  the last run where that node worked, true on the first, so a watch says
  something only when it is new). **Templates are references only** —
  `{{ inputs.x }}`, `{{ nodes.<id>.output }}`, `{{ nodes.<repeat>.outputs }}`,
  `{{ now }}` — and a reference to a node that does not run first is a problem
  named at save. This is the readability D-92 asked for, kept.
- **A node's failure stops the run** unless it says `onError: continue`, in
  which case it fires `out` with `ok: false` and a condition can test `failed`.

**Trust, by data flow (invariant 1 kept exact).** `http` output and the
answer of a `web` or `sandbox` prompt are untrusted; a `script` or `tool` that
reads one is too; a `repeat` is as trusted as what it collects. **A `shell`
node or a `host` prompt may never reference an untrusted value** — the save is
refused with the node named, the book re-validates the stored spec on every
load, and the engine re-checks the whole spec before it walks, so a caller
that skipped the book still cannot run it. An `artifact` that keeps a file
`from` an untrusted node is untrusted too. A condition
may test an untrusted output because the result is a boolean, the argument
D-92 already accepts for `said`. Taint is stamped on results by the engine
from the static analysis; a runner has no say in it.

**Approve on save, for the exact text.** A `shell` node the danger list marks
tier 3, or a non-GET `http` node, whose text contains no template gets one
cartouche when the workflow is saved, carrying the script verbatim. Approval is
a **standing grant** keyed to a hash of that text, honoured on every run until
the text changes — and an edit, any edit, is a new question. A node whose text
contains a template is classified on the *rendered* text at run time; tier 3
parks the run at `awaiting-approval` and it resumes at that node when the
owner decides. Each node is its own cartouche; there is no approve-all
(invariant 4). A node inside a `repeat` cannot wait — it blocks the run with a
sentence saying to make its text static.

**The CLI reaches the running gateway.** `<state>/operator.token`, written at
every start and rotated, is honoured only on `/api/workflows*` and
`/api/workflow-runs*`, only from loopback, in constant time. It adds no trust
the owner-only state directory does not already carry, and it never joins the
run-token routes: a spawned run must not be able to write a program that runs
on the host. `cleo run <name>` therefore lands in the same ledger, cards and
approvals as a run from the screen; `cleo run "a prompt"` keeps its old meaning.

**The schedule lives on the Start node**, materialised as the automation
`wf-<name>` so it appears on Jobs and pauses there; the job book's floor and
cap land on Start as problems before anything is stored. A scheduled run needs
every required input to have a default.

**The screen.** A twelfth destination, `g w`. The canvas is `@xyflow/react`
12.12.0, pinned exact, restyled completely on base CSS — the one library the
Control UI has taken, because pan, zoom, drag and connect are the part of a
canvas that is all edge cases. An **outline** beside it lists the nodes in
walk order, Tab-reachable, with a "Then" field per port, so every action the
mouse can do has a keyboard path (Design §6). Nothing model-authored is
rendered as markup; a script is text in a control.

**Because.** The owner had three things they wanted their PC to do for them —
sample a sensor for two minutes and report, generate an image through a local
model from a one-line prompt, and run either from a terminal with arguments —
and the product's automate pillar offered a prompt on a timer. A prompt is
non-deterministic, spends quota per run, cannot sample for two minutes inside
a turn cap, and cannot be approved in advance because the model chooses its
commands at run time. What was needed was a program, and a program the owner
can read at a glance is a graph of typed nodes, not a language.

**Supersedes.** D-49's sentence that "a chain that can branch is a workflow
engine, and D-49 orders effort away from becoming one", and `job-book.ts`'s
echo of it. The three nouns stand; this *is* automate. D-92 is narrowed, not
reversed: its refusal of an expression language is why conditions are typed
and templates are references. D-31's tool list and D-38's CLI surface each
grow, and the tech stack's dependency table takes one more row.

**Costs.**
- Two things can sit on a schedule, a prompt or a workflow. The Jobs screen
  shows both in one list, which is what keeps it legible.
- A `prompt` node whose Claude turn raises an approval of its own ends the run
  as `blocked`, naming the pending approval. Threading a resumed session back
  into a walk is real work and is not built; saying so beats a run that
  silently hangs.
- A run does not survive a restart: at boot every `running` row becomes
  `failed: the gateway restarted`. Honest, and cheaper than checkpointing a
  half-run script.
- A scheduled run that parks for an approval is delivered as that sentence
  and is not counted as a failure; the result of the resumed run then arrives
  as a workflow notification rather than through the job's own delivery. Real,
  and small.
- `.superpowers/` joined `.gitignore`: the plan workspace is scratch.

**Round 2 (2026-09-26).** The owner asked for workflows that scale, can be
shaped to any job, and do more. What was added, each with a test that failed
first:

- **Calls.** A `workflow` node runs another workflow with templated inputs;
  its result is the node output. Trust follows the call both ways: a call is
  outside content unless nothing in the called workflow is untrusted, and an
  argument carrying outside content marks that input as outside content
  inside the child, where a script or host prompt may not use it. The book
  judges saves with what the stored workflows imply; the engine checks the
  child again as it is when called. At most three deep, no loops.
- **Side by side.** `limits.concurrency` (1–4, default 1) lets independent
  nodes overlap; one is the old walk exactly. A failure that ends the run
  stops its siblings; a question waits for them.
- **Extract.** One value out of an earlier output by JSON path or pattern,
  nothing run, as trusted as its source. A pattern runs under a 250 ms `vm`
  budget, so one that backtracks forever cannot freeze the gateway.
- **Retries** (0–5, with a delay) on nodes that talk to the world; never on
  a question or a block.
- **Repeat bounds from inputs**, **http paths and query values** (encoded,
  confined to the endpoint's origin and path, the fixed parts approved on
  save), **history** (the last thirty saves; look at one, restore one through
  the ordinary save), **run up to a node** and **retry from a node** of a
  finished run of the current save.
- The canvas gained undo and redo, arrange, duplicate, import and export, a
  minimap and zoom controls; the list filters and marks a stored workflow
  that no longer validates.
- A bug of the first round, found while testing calls: the template regex
  was global and `hasTemplates` left its `lastIndex` past a match, so after
  any workflow with a template was validated, later scans could miss a
  reference, including an untrusted one reaching a script. Every scan now
  builds its own regex; a regression test pins it.
- **The card shows what will run.** A step's approval payload no longer
  carries the grant hash, which the card printed verbatim and nobody could
  check. The grant row keeps the hash; a run-time approval is matched on its
  whole payload, which holds every input to the hash and the language too.
  An approval raised before this keeps its hash and is honoured for the same
  text only (ledger #319).
- **A schedule that will not fire says so.** The trigger reads "switched off
  on the Jobs screen" or "paused with everything else" instead of the bare
  schedule (ledger #318).

Migration 61 adds `workflow_versions` (seeded from the current rows) and a
`plan` on runs.

**Tested by running eight real workflows (2026-09-26).** Saved on the owner's
Workflows screen, run from `cleo run`, the screen and a schedule: PC health,
a to-do from the terminal, a GitHub release watch, five pings in a repeat, a
three-minute timer, a morning brief that calls PC health and asks the local
model, sandbox arithmetic, and a pipe that waits for approval. What it found:

- **A workflow says what it hands back.** A top-level `result` template,
  rendered when the run ends, is what a calling workflow, a scheduled
  delivery and `cleo run` get. The brief called PC health and was handed
  "false", the last node in order being an if; the model then wrote a
  cheerful status out of it. Without a result it is still the last node that
  said something, but never an if. A result is checked like any template and
  may read any node outside a repeat.
- **A check says what a save would.** `cleo workflow validate` and the
  editor's check now name a missing endpoint, tool or called workflow and a
  scheduled input with no default; a call to a workflow that is not there
  says so, rather than that its result "came from outside".
- **`cleo run`** prints what the workflow handed back, names steps that
  failed and were carried past, prints nothing but the run with `--json`,
  and sets its exit code instead of calling `process.exit`: Node 25 on
  Windows aborted in libuv (exit 127) when a run ended at once.
- **`-Format` is not formatting a disk.** The danger list read any word
  "format" as destroying data; it now takes a drive given to format.com,
  `Format-Volume` or `Clear-Disk` (the last was not caught before).
- An overlay step that writes to a panel the owner closed says so; weekday,
  weekend and day-list schedules read in words; the runs under the canvas
  scroll in their own space and the graph is fitted again into what is left;
  a run still going when a workflow is opened is shown.

**What was deliberately not built.** Resuming a prompt node's own approval
inside a run (it still ends `blocked`); an open-links node kind. Each is a
ledger row. (The overlay node exists since D-150.)

### D-150 — Overlays are panels the owner keeps, drawn by one native host **[settled]**

**Asked for.** The third item of the owner's first list: overlays shown over
other apps, draggable, resizable, with adjustable transparency and live
content, made by typing "create an overlay with a todo list containing …"
and kept to open again.

**Decided.**

- **One host process, native, no new dependency.** Windows PowerShell 5.1
  and WPF, started with `child_process` (D-26) when the first overlay opens,
  holding every open panel: frameless, always on top, out of the taskbar. It
  draws its own windows and never touches another program's. Electron was
  not taken: a browser engine on the desktop for four kinds of text is a
  supply-chain surface (Concerns §14) with nothing to show for it. A browser
  window in app mode cannot be kept on top without handling another
  program's window handle, which D-26 bans.
- **Typed content, never markup.** A to-do list, a note, a list, or metric
  rows (`label: value`), bounded to fifty lines of two hundred characters
  (a note, four thousand). Drawn with native text controls: a line can say
  anything and run nothing.
- **The gateway owns the data.** Migration 64 keeps each overlay's title,
  content, frame (position, size, opacity from a fifth to one) and whether it
  is open. The host reads what is open every 700 ms or so, reports a move, a
  resize or a new transparency once it settles (without bumping the revision
  it redraws on), ticks a to-do, and closes a panel. It cannot create, edit
  or delete.
- **Its own token, nothing else.** Held in memory, new at every start,
  handed over in the environment, honoured on `/api/overlay-host/*` from
  loopback only. It is not a session, a session is not the host, and it
  never joins the run-token routes (D-01, D-02).
- **Its own life.** It leaves when nothing is open or the gateway has not
  answered for fifteen seconds. The gateway starts it again when something
  opens, at most three times a minute, and restores what was open at boot.
- **Made from chat, the screen, or a workflow.** `create_overlay`,
  `update_overlay`, `list_overlays` and `show_overlay` are host-work tools
  only (a page that could write here would put its words above every window,
  all day) and answer with typed fields and counts. The Overlays screen
  makes, shows, hides, edits, puts back in view and deletes. A workflow's
  `overlay` node writes rendered lines to a panel, made the first time; it
  shows text and runs nothing, so it needs no approval and outside content
  may reach it, as it may a notification.
- **Previews and tests never draw.** `CLEOPATRA_OVERLAYS_HEADLESS=1` gives a
  stand-in host. The real script is tested in a self-test mode that builds
  every panel without showing it, reports through the real routes, and can
  render its own panels to pictures (never the screen) for review.

**Deliberately not built.** Click-through panels; panels on another machine
(the host draws on the PC that runs Cleopatra); markup of any kind.

### D-151 — A workflow is made and changed from a prompt, and saved only by the owner **[settled]**

**Asked for.** "Create a workflow that will: check music charts → give a top 10
songs of the day", a prompt in and a whole workflow out; and on a workflow's
page, a box: "this workflow runs too often, update it to run once a week".

**Measured first.** On the only engine signed in (local qwen3:14b), the whole
JSON schema as the prompt was 12,859 tokens and 171 s, and the answer did not
validate: hyphenated ids, an invented endpoint, path and field. A change with
the rules alone was 42 s and exact. So the design is about making creation
reliable on a small model, and safe on any.

**Decided.**

- **An author with no tools.** `workflows/author.ts` asks one model — Claude on
  the `router` profile (no tools, reads nothing untrusted) when signed in and
  the engine is not set to local, otherwise the local model through
  `LocalModel`, one request asking for JSON. The model gets the owner's words,
  the owner's own lists (endpoints with addresses, tools, workflows) and, for a
  change, the owner's workflow; never a run's output or anything fetched. D-02
  and invariant 3 are untouched.
- **A brief, not the schema.** One line per node kind (a `Record<NodeKind, …>`,
  so a new kind does not compile until it is described), the rules, what
  exists, and five public JSON sources checked to answer with no key and no
  redirect. 2,614 prompt tokens; the chart workflow in 29–40 s, one round.
- **Mend what has one right answer; send back what needs judgement.** Ids and
  the name made valid with every reference rewritten, labels, layout, a path
  the endpoint's address already has. Then the same check a save runs, with
  proposed endpoints counted as registered, and its problems sent back — three
  rounds at most. A draft that still fails opens anyway, its problems marked.
- **Proposed endpoints are GET, used, and registered by Save.** Kept only when
  an http node uses them, http(s), not a registered name at another address;
  listed on the draft with Try; registered through the ordinary session route
  when the owner saves, before the workflow.
- **What changed is computed.** A change keeps its name, lands on the canvas as
  one undo step, and lists what differs by comparing the two — never the
  model's account of what it did. Assumptions the model made are listed.
- **Drafts in the background, on the session only.**
  `POST/GET/DELETE /api/workflow-drafts`: one at a time, narrated on an activity
  card. Outside the operator token's prefixes and the run-token set; they save
  nothing. *Since round 3:* kept by the server (`workflow_drafts`) until saved
  or dismissed, listed at the top of Workflows while being made and once made,
  and one being made when she stops is kept as stopped. Describing one is the
  first field of the New workflow form, not a box of its own: a refresh closed
  the box and the draft finished with nothing to show it.
- **An extract can go through a list.** `each` renders every item of the list
  a JSON path reads (`{#}`, `{.}`, `{a.b}`), up to fifty lines; nothing runs.
  That is what turns a chart into "1. Song — Artist" without a script, so
  without Docker.

**Found by the live run, and fixed.** The result kept a hyphenated id the mend
had rewritten elsewhere, and nothing flagged it: a `{{ … }}` that starts like a
reference and is not one is now a problem on its field. Apple's feed never
answers HEAD, so Try (D-68) said "no answer" about a working address: a HEAD
with no answer is asked again as a GET whose body is cancelled unread. A saved
workflow that no longer validated could not be opened to be fixed: the
refusal now carries its spec and the editor opens it with its problems marked.

**Found by the branch review, and fixed.** A repair round forgot the endpoint
and assumptions of the round before, since the model remembers nothing between
rounds: they are carried and repeated to it. A Save that registered an
endpoint and then failed on the workflow left every later Save refused: Save
skips one already registered at the same address, and proposals no longer go
when the note is dismissed. A change that still had problems said "Nothing
changed" over a replaced canvas. A change laid out the whole canvas when one
node had no place: it keeps the owner's positions and places only new nodes. A
later round that failed threw away the earlier draft. A draft made while the
box was closed was unreachable and blocked the next: the box picks it up, or
offers it when ready, and the card's Stop reaches drafts (and, found on the
way, workflow runs, whose Stop on Home had always answered 409).

**Costs.** A draft on the local model is a minute or so; a second one waits for
the first. The public sources in the brief are a list someone must keep true.
A draft is only as good as the model, which is why nothing it writes is saved
or run until the owner has looked.

**From chat, since (round 3).** `change_workflow` (host-work, tier 2) takes the owner's words and a workflow's name, drafts through the same author, saves a new version, says what changed and can be undone. A change that needs a new endpoint is refused there and sent to the page, where the address is listed with Try before Save. `build_workflow` makes a new one the same way, from the owner’s words, and is undone by deleting it; `create_workflow`, which asks the chat model for the whole spec against the whole schema, is kept for a model that has one in hand. One that needs a new endpoint goes to Describe a workflow.

**Deliberately not built.**
`cleo workflow draft` from a terminal; asking questions before drafting (the
owner chose "assume and say so"). Each is a ledger row.
