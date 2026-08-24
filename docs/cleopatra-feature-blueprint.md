# Cleopatra — Feature Blueprint

The full feature surface of **Cleopatra**, a single-user, self-hosted personal AI
agent, distilled from the field: the open-source wave (OpenClaw and its docs,
ClaudeClaw, NanoClaw) and the 2025–2026 platform generation — ChatGPT (Pulse →
Scheduled Tasks, agent mode), Anthropic Managed Agents & Claude Code, Gemini
(Scheduled Actions, Gemini for Home), and Alexa+. Section 10 surveys the modern
platforms; their best ideas are folded into sections 1–9. Cross-references like
**(→ Concerns §7)** point at `cleopatra-security-concerns.md`; all UI/UX
requirements live in `cleopatra-design-requirements.md`. Binding choices — host,
isolation posture, stack, storage, scope cuts — are recorded with their reasoning in
`cleopatra-decisions.md`, and **that file wins** wherever it overrides this one.
`cleopatra-tech-stack.md` says how it is built.

**Scope note — one release.** Everything in this document ships in Cleopatra's
initial version; there are no MVP/v1/v2 tiers. The only tag is **[excluded]**,
marking features of other products deliberately left out. Section 11 orders the
work into phases purely as an implementation sequence — the release is done when
all phases are.

**Engine.** Claude Code (the official `claude` CLI / Claude Agent SDK) is
Cleopatra's primary and default reasoning engine for every task; other providers
exist only as explicit, configured fallbacks. Cleopatra decides for herself, per
task, which Claude model tier and how much reasoning effort to spend — within
hard ceilings the harness enforces (§7). She runs on a **Claude subscription**, so
those ceilings are denominated in turns, tokens, wall-clock and share-of-quota-window
rather than dollars: under subscription auth there is no per-task price to enforce,
and a budget you cannot measure is a comment, not a control. (→ Decisions D-08)

**Host.** Cleopatra runs as a **native Windows service** on the owner's primary
machine so she can drive `cmd`/PowerShell and locally installed applications, with
Docker providing an ephemeral sandbox tier she reaches into for anything that
touches untrusted content. The isolation boundary is therefore between *runs*, not
around the process — which makes the read/act split of Concerns §2 load-bearing
rather than belt-and-braces. (→ Decisions D-01, D-02; Tech-stack §1)

---

## 1. Core architecture — the skeleton everything hangs on

- **Gateway / control plane.** One always-on process that is the single source of
  truth for channels, sessions, routing, and events. Channels, schedulers, and UIs all
  plug into it; the agent runtime sits behind it. This one design decision is why
  OpenClaw could bolt on 20+ channels without rewriting anything.
- **Claude Code as the primary engine.** The gateway talks to a runner interface
  whose default and primary implementation is the official Claude Code CLI in
  headless mode (`claude -p`, sessions, scoped `--allowedTools`), later optionally
  the Claude Agent SDK for tighter integration. Other providers plug into the same
  interface strictly as fallbacks (§7) — never as co-equal defaults. Keeping the
  interface swappable is an engineering hedge, not a product feature.
- **Task queue + scheduler.** Every piece of work — inbound message, cron job,
  polled trigger — becomes a task with an ID, status, usage (turns, tokens,
  wall-clock), and result. Queued, deduplicated, retried with backoff, logged.
  (→ Concerns §12)
- **Layered state store.** Config / durable memory / task state / logs as separate
  stores with separate write rules, split by what it costs to lose them: **SQLite**
  holds everything operational under a single writer, human-editable documents live
  as files, and — **optionally** — a private git repo carries both off the box, with
  documents in plaintext so their history is reviewable as diffs and transcripts and
  snapshots encrypted. With no repo configured, everything stays local and nothing is
  broken; backups are a feature you switch on, not a prerequisite. Ephemeral working
  state is never backed up, on purpose.
  (→ Concerns §9; Decisions D-05, D-06, D-07; Tech-stack §4)
- **Event bus.** Internal pub/sub ("page.fetched", "task.finished",
  "approval.needed") so features subscribe to events instead of calling each other.
  Keeps the codebase sane past ~5 features.

---

## 2. Channels — the front door

- **Two chat channels, both first-class.** Telegram and Discord ship together
  against one shared channel interface, neither a degraded mirror of the other.
  Building two adapters from day one is also the only way to know the interface is
  real — a channel abstraction with a single implementation is an untested
  assumption. Both connect **outbound-only** (long-polling / gateway websocket),
  never webhook mode, because a webhook needs a public endpoint and §9 forbids one.
  (→ Decisions D-10, D-13; Concerns §3)
- **Slash commands that bypass the model.** `/status`, `/jobs`, `/approve <id>`,
  `/deny <id>`, `/pause`, `/killswitch` handled directly by the harness — deterministic,
  injection-proof, and they work even when the model endpoint is down. (→ Concerns §16)
- **Streaming/chunked replies** for long outputs, plus typing indicators. Small
  touch, huge perceived quality.
- **Media in and out.** Receive images (vision), documents, and voice notes with
  automatic transcription so a voice note is a first-class message; send back images and
  files. OpenClaw treats transcripts as the message body so even mention-detection and
  slash commands work on voice notes — steal that.
- **Approval UI in-channel.** Tier-3 actions (→ Concerns §7) arrive as a message
  showing the exact payload with inline Approve/Deny buttons. This is the single most
  important UX feature of the whole product.
- **Group-chat support with mention gating.** The agent stays silent in groups
  unless explicitly mentioned by an allowlisted sender. Default off. (→ Concerns §3)
- **Additional channels** (Slack for work, Signal, WhatsApp). The gateway design
  makes each one an adapter, not a rewrite.
- **WebChat + dashboard chat** for desktop use without a phone.
- **Voice, output only.** She can read a digest or a reply aloud on demand — in the
  Control UI via the browser's speech synthesis, and as an audio note pushed to
  Telegram or Discord via the offline Windows speech API. **She cannot listen.** No
  wake word, no microphone, no two-way talk, no outbound calls, no speech-to-text.
  This deletes the voice-authentication problem rather than mitigating it: with no
  spoken input there is nothing for the tier-3 voice rule to govern, and no surface
  for anyone in earshot, a recording, or a television to exploit. (→ Decisions D-23;
  D-16 is preserved on the record should voice input ever return.)
- **[excluded] Twenty channel integrations at launch.** OpenClaw supports ~25; its own
  community mostly uses four. Each channel is attack surface and maintenance.

---

## 3. Proactivity — what makes it Cleopatra and not a chatbot

- **Cron jobs**, timezone-aware, both recurring and one-shot ("remind me Thursday
  09:00"), each mapped to a named task profile with its own tool scope. (→ Concerns §7)
- **Morning digest.** One scheduled job that pulls calendar, watch-list changes,
  follow-ups falling due, weather, and yesterday's agent activity into a single
  message — and renders simultaneously as the top card on Home. The killer demo of
  the whole category, and it's read-only. Include the ops footer: jobs run, tokens
  used, failures. (→ Concerns §13; Design §8)
- **Heartbeat.** Periodic "anything need my attention?" check-ins on a configurable
  interval with quiet hours — the agent scans its watch-list (calendar deltas, tracked pages,
  reminders) and messages you only if something clears a threshold. Configurable
  silence is what keeps this from becoming spam.
- **External triggers, pulled not pushed.** External events start tasks: RSS, CI
  results, price alerts, home-automation events, filesystem watches. Every one is
  **polled or pulled** rather than received on a public webhook — nothing in this
  build may require an inbound HTTPS endpoint (§9, → Concerns §6, Decisions D-13).
  Any payload that arrives this way is untrusted content and enters through the
  sandboxed read profile like everything else. (→ Concerns §2, §3)
- **Follow-up tracking.** "Nudge me if X doesn't reply by Friday" — a first-class
  reminder object with a target, condition, and deadline, checked by the heartbeat.
- **Monitoring tasks (notify-on-change).** The 2026 refinement of cron, from
  ChatGPT's Scheduled Tasks: a job that checks something on schedule but messages you
  *only when there's something to report*. Silence is a feature; most checks should
  end in no message.
- **Natural-language scheduling.** Creating an automation should be a sentence in
  chat ("every Monday 8:00, summarize AI news from my feeds"), confirmed back as a
  structured job you can list/edit/pause — the Gemini Scheduled Actions / ChatGPT
  pattern. Loose time windows ("morning") beat exact times for non-urgent jobs.
- **Feedback-curated briefings.** ChatGPT Pulse's best idea before it was folded
  into Tasks: end each digest with "want more/less of this tomorrow?" and thumbs
  signals that actually adjust the next run. A briefing that doesn't learn becomes
  noise within two weeks.
- **Auto-pause ignored automations.** If you haven't opened a recurring job's
  output in N runs, pause it and say so — self-cleaning proactivity, borrowed from
  ChatGPT Tasks. Also cap active recurring jobs (Gemini caps at 10; a personal build
  should feel that same pressure to prune).
- **Location/context triggers** from a paired phone ("when I get home…"). Powerful,
  privacy-heavy; do it late and deliberately. (→ Concerns §10)

---

## 4. Memory & context — what makes it *yours*

- **Efficiency as a hard requirement.** Cleopatra assembles the *smallest* context
  that answers the task: retrieve relevant slices, never whole stores; summarize
  aggressively at every boundary (session → episodic, episodic → durable); enforce
  per-store size budgets with scheduled compaction; and log context size per task so
  bloat is visible. Memory quality is measured in signal per token, not volume.
  (→ Concerns §9, §11)
- **Standing profile.** A human-edited file the agent always sees: who you are,
  preferences, writing voice, standing rules ("never schedule before 10:00"). You write
  it; the agent only reads it. (→ Concerns §9)
- **Session model.** Per-conversation isolated sessions with continuity across
  turns (capture/resume session IDs); a long-running "main" session for DM small talk,
  fresh sessions for jobs. Auto-expire and summarize idle sessions to control cost.
- **Learned-preferences store, review-gated.** The agent may *propose* memory
  writes ("noted: you prefer aisle seats — save?"); they land only after your approval.
  This one gate prevents both junk-memory drift and memory-poisoning attacks.
  (→ Concerns §2, §9)
- **Time awareness.** Timestamp every message in context; give the agent "now",
  your timezone, and elapsed-time hints so it understands delays and daily rhythm.
- **Episodic recall.** Searchable archive of past tasks and conversations
  ("what did we decide about the server move?") — full-text search is enough; embeddings
  are optional polish.
- **Self-maintaining memory ("dreaming").** Anthropic's Managed Agents formalized
  what home-builders were hand-rolling: a scheduled offline job that reviews recent
  session transcripts and memory stores, extracts patterns (recurring mistakes,
  workflows that keep recurring, stable preferences), and rewrites memory to stay
  high-signal — with a toggle between auto-apply and review-before-landing. For a
  personal build: a weekly "dream" job whose diff you approve in chat. Keep the review
  gate; unreviewed self-writes are also a poisoning path. Because memory documents
  are plaintext files under git (§1), that diff is a **literal git diff** with real
  history behind it — the review surface comes for free rather than being
  reimplemented. (→ Concerns §2, §9; Decisions D-06)

---

## 5. Capabilities — hands and eyes

Every tool below is opt-in per task profile, never globally on, and each profile is
pinned to one side of the trust boundary — a profile that reads untrusted content
has no host-execution tool bound to it *at all*. (→ Concerns §7; Decisions D-02)

- **Web search + page fetch** with readable-content extraction (HTML and PDF).
  Runs inside the sandboxed read profile with no credentials; its output leaves as a
  **structured extract**, never as raw text handed onward. Read-only, and the single
  largest source of untrusted content in the product. (→ Concerns §2, §5)
- **Workspace file operations.** Read/write inside Cleopatra's own workspace is
  tier-1. Reads elsewhere on the host are tier-1; writes elsewhere are tier-2;
  deletes and overwrites outside the workspace are tier-3. (→ Concerns §5)
- **Host command execution and launching local applications.** She can run
  `cmd`/PowerShell, scripts and CLI tools, and open files in installed applications
  — the capability that makes her an assistant on *your* machine rather than on a
  server. Gated by the tier engine against an enumerated danger list (→ Decisions
  D-03), never available to any profile that has read untrusted content, and every
  invocation lands in the audit ledger with its full command line.
  **No GUI automation** — no synthetic clicks, no keystroke injection, no
  UIAutomation. Every permitted action is a command line, which is the only form
  that can be logged verbatim and shown *exactly* in an approval card; "she will
  click near here" is not a payload a human can approve. (→ Decisions D-26;
  Concerns §7, §13)
- **Calendar read/write.** Read for the digest; event creation and modification as
  tier-2 with clear reporting and a Revert. The only cloud personal-data integration
  in the product, so it is also the only one whose outage matters. Invite text is
  untrusted content like anything else. (→ Decisions D-22; Concerns §2)
- **Sandboxed code execution.** Python/Node inside a per-task ephemeral container —
  this is what turns "assistant" into "does real work" (data crunching, file
  conversion, quick scripts). Distinct from host execution above: this is where code
  runs when the *data* is untrusted. (→ Concerns §5; Tech-stack §5)
- **Agent-initiated messaging to you.** A `notify(owner)` tool so any task can
  reach you. Messaging *anyone else* is a separate tier-3 tool.
- **MCP as the extension bus.** New integrations (home automation, task manager,
  finance feeds, media server) arrive as MCP servers with their own credentials and
  container — one uniform way to add capabilities instead of bespoke glue each time.
  (→ Concerns §8)
- **Browser automation, never authenticated.** A headless browser for sites without
  APIs, in its own container with a throwaway profile: reads pages, follows links,
  fills public forms, screenshots. It **logs into nothing** — not your accounts, and
  not accounts made for her. Logged-in sessions are exactly what attackers want, so
  removing every credential removes the prize: a hostile page that fully owns the
  browser container gets a disposable profile and a scratch volume. Tier-3 still
  applies to any submit that has real-world effect. (→ Decisions D-24; Concerns §1, §7)
- **Image generation / richer media understanding** if your use cases want them.
- **Paired-device powers** (camera snapshot, screen context, notifications from
  your phone as input). High utility, high privacy cost; each device permission is its
  own decision. (→ Concerns §10)
- **[excluded] A password-manager integration.** The popular ecosystem has one. Giving the
  model your vault collapses every trust boundary you built. Secrets go to tools via
  the harness environment, never through the model. (→ Concerns §4)

---

## 6. Skills & extensibility — teaching it workflows

- **Skills as instruction packs.** Markdown playbooks ("how I like trip planning
  done", "weekly review procedure", "how I want research memos structured") loaded into the prompt
  per task type. Cheap to write, huge behavior payoff — this is the highest-leverage
  customization surface the popular tools discovered.
- **Sub-agents / delegation.** Specialized profiles (researcher, coder, scheduler)
  with their own prompt, tool scope, model tier, and workspace; a coordinator routes to
  them. Isolation between them is a security feature, not just tidiness. (→ Concerns §5)
- **Outcomes: rubric + independent grader.** The most stealable idea from Managed
  Agents: for any recurring deliverable (weekly report, drafted reply, research memo),
  write a short rubric of what "good" looks like; a *separate* model call — fresh
  context, so it isn't swayed by the worker's own reasoning — grades the output and
  sends it back for another pass until it clears the bar or hits an iteration budget.
  Anthropic measured ~10-point task-success gains from the loop alone. Cheap to
  implement on your own queue; also your natural quality gate before anything reaches
  a tier-3 approval.
- **Plugin architecture** with a manifest (what it adds, what it needs) if the
  codebase grows — but for a personal tool, "a folder of skills + MCP servers" covers
  90% of it.
- **[excluded] A public skills marketplace / auto-installing community skills.** This is
  the exact mechanism behind the largest real-world agent attack. Your skills are
  files in your git repo, reviewed by you. (→ Concerns §8)

---

## 7. Model layer — Cleopatra decides, the harness enforces

- **Autonomous model + effort selection.** Cleopatra chooses, per task, which Claude
  model tier to use (fast/cheap ↔ frontier) *and* how much reasoning effort to spend
  (quick answer ↔ extended thinking, iteration count, whether to fan out subagents).
  Nobody hand-picks models per job.
  - The **router step itself is cheap and bounded**: a single fast-model call (or
    heuristics for obvious cases — small talk, known job types) that classifies the
    task and emits `{model, effort, caps}` before the real run starts. Both halves
    map onto real flags — `--model` and `--effort low|medium|high|xhigh|max` — so
    this is buildable as specified rather than approximated. (→ Decisions D-29)
  - **Escalate on evidence, not vibes:** start at the router's choice; step up model
    or effort only when the grader (§6 outcomes) or explicit failure signals demand
    it, and record why. Never silently retry a failure on a 10× more expensive
    configuration.
  - **The harness has the last word.** Router output is a request, not authority:
    per-task ceilings on **turns, tokens, and wall-clock** apply regardless of what
    the router asked for, and every task record stores the routing decision and the
    actual consumption so miscalibration is auditable. (→ Concerns §11)
  - **Routing inputs are owner-controlled.** The router sees task metadata — job
    profile, trigger, channel, the owner's own words — and never the untrusted
    content being processed. Otherwise a hostile web page can route itself onto the
    frontier model and burn the week's quota. (→ Concerns §11)
- **Quota governance, not cost accounting.** On a subscription there is no per-task
  price, so the governor works in units that exist: consumption per rolling window,
  turns, tokens, wall-clock, tasks per window. It **warns while there is headroom
  and refuses only when a window is spent** (D-09 as amended, 2026-08-24 — the
  reserve floor was withdrawn because it was never computed: the CLI reports a
  status and a reset time, and no remaining-quota number to take a share of). The
  concern it existed for — an overnight run rate-limiting the owner's morning — is
  answered by choice instead: the local engine spends no window at all, and the
  owner switches to it manually. Only an exhausted window queues anything, and
  **she says so in
  chat when she defers something**: silent deferral is indistinguishable from a bug.
  (→ Decisions D-08, D-09; Concerns §11)
- **Claude-first fallback chain.** Claude Code is primary (subscription-authed on
  this machine); on outage or exhausted window, fail over to a configured secondary
  (Claude via API key, then optionally a local model for degraded-mode basics) —
  and *say so* in the reply. Fallbacks inherit the same tool scopes and ceilings.
- **Per-job usage accounting** captured from the runner's JSON output into the task
  record; feeds the digest, the anomaly alerts, the governor, and the router's own
  calibration over time. Anomaly baselines are token- and turn-based: a job that
  normally takes 4k tokens suddenly taking 60k is a bug or an attack, and that
  signal survives the absence of dollar figures. (→ Concerns §11, §13)
- **Context budgeting.** Explicit token budgets per task type; compaction and
  summarization when history outgrows them — the memory-efficiency rules of §4 are
  what make the router's cheap tiers actually viable.

---

## 8. Operations & owner UX

- **Install in one command, run with nothing configured.** `git clone` →
  `npm run setup` → `cleo start` → the UI is up at `127.0.0.1:8787`. **No credential
  is required to reach that point** — no Claude token, no bot tokens, no GitHub
  account, and no file to hand-edit. Cleopatra starts, serves the UI, and reports
  exactly what she can and cannot do yet. (→ Decisions D-36, D-38)
- **`cleo`, one global CLI.** `start`, `stop`, `status`, `doctor`, `run`, `secret`,
  `logs`, `service install|uninstall`. Everything the UI can configure, the CLI can
  configure, and vice versa. (→ Decisions D-38, D-39)
- **Capability registry.** Every feature declares what it needs and reports its own
  state — `ready`, `unconfigured`, `degraded`, `failed`. The UI renders from it,
  `cleo status` prints it, and `cleo doctor` audits it. Nothing anywhere decides
  independently whether a feature is usable, which is what keeps "runs with nothing
  configured" true as features are added. (→ Decisions D-37)
- **Service-grade runtime.** Installed as a **Windows Service** by the setup script,
  with restart-on-failure and backoff, a health endpoint, a watchdog ping, and a
  named-mutex single-instance lock. (→ Concerns §12; Tech-stack §6)
- **`cleo doctor` command.** One command that audits the deployment: the listening
  bind set is exactly loopback plus the Tailscale interface and nothing else, NTFS
  ACLs on the secret store, allowlists non-empty, dangerous flags absent, versions
  pinned, `age` key present and its backup acknowledged, restore-from-clone
  verified — and, specific to this host, **that the power plan will not sleep the
  machine**, which is the likeliest way for a proactive agent on a personal PC to die
  quietly. Run it in CI and on every start. The popular tools added a doctor only
  *after* their exposure disasters; build it in from day one. (Named under our own
  CLI because `claude doctor` already exists — → Decisions D-29.)
  (→ Concerns §5, §6; Tech-stack §6)
- **Remote access over Tailscale.** The Control UI reaches the owner's phone and
  laptop from anywhere over WireGuard, with nothing publicly exposed. UI auth and
  origin checks still apply — "it's on my tailnet" is the same bad argument as "it's
  on localhost". (→ Decisions D-27; Concerns §6)
- **Control UI (localhost/VPN-only).** Sessions, task history with cost, memory
  browser/editor, config, log tail, approval queue. Behind auth even locally.
  (→ Concerns §6, §13)
- **Onboarding wizard — the front door, not an afterthought.** Because Cleopatra
  starts with nothing configured, the wizard *is* the first thing you see. One
  decision per step, every step explaining why: set a UI password (mandatory first
  step — until it exists, the gateway binds loopback only), connect Claude (reusing
  an existing machine login if there is one), pair Telegram and Discord, optionally
  enable calendar, optionally point at a private state repo for encrypted backups,
  and finish on `cleo doctor` with green/amber/red. Every step is skippable except
  the password; skipping simply leaves that capability `unconfigured`.
  (→ Decisions D-36, D-39, D-41; Concerns §5 "assume-compromise plan")
- **Credentials are never a file you edit.** Each one has two equivalent paths — the
  Connections page in the UI, and `cleo secret set <name>` — both writing to the same
  DPAPI-backed store. There is no `.env` to fill in, and therefore none to commit by
  accident. (→ Decisions D-39; Concerns §4)
- **Steerable long-running tasks.** The ChatGPT-agent interaction model, worth
  copying at small scale: while a long job runs you can ask for a progress summary,
  inject a clarification it picks up without losing progress, pause, or stop with
  partial results — and it pings your phone when done. Concretely: task status in the
  queue, a per-task note queue for mid-flight steering, checkpointed partial output.
- **Completion webhooks/events.** Fire an event when a task finishes so other
  systems (or other jobs) can react — the Managed Agents pattern that turns isolated
  automations into pipelines.
- **Multi-device pairing** (laptop app, phone node) via the gateway, each device
  with explicit, minimal capabilities.

---

## 9. Anti-features — popular, but leave them out

- **Public exposure of anything.** No public web UI, no port-forwarded gateway, no
  "temporary" tunnel. (→ Concerns §6)
- **Auto-installed / auto-updating third-party skills and plugins.** (→ Concerns §8)
- **One mega-agent with every tool enabled.** The flagship tools' default posture, and
  the root cause of most of their incidents. Profiles + tiers instead — and under the
  relaxed isolation of Decisions D-02 this stops being tidiness and becomes the only
  thing standing between a hostile web page and your shell. (→ Concerns §7)
- **Multi-user service on your subscription.** Friends get their own accounts; anything
  shared belongs on an API key. (→ Concerns §17)
- **Browser with your real logged-in profile / password manager.** (→ §5 above)
- **Unreviewed memory self-writes.** (→ §4 above)
- **Email, in any form.** Not deferred — cut. Reading, drafting, sending, and push
  triggers are all out of scope. (→ Decisions D-12)
- **Voice input.** No microphone, no wake word, no speech-to-text, no outbound
  calls. She speaks; she does not listen. (→ Decisions D-23)
- **GUI automation.** No synthetic clicks, no keystroke injection, no UIAutomation
  or AutoHotkey. If an action cannot be expressed as a command line, she cannot do
  it — because a payload a human cannot read exactly is a payload they cannot
  approve. (→ Decisions D-26)
- **Any browser login.** Not the owner's, and not accounts created for her.
  (→ Decisions D-24)
- **A `.env` you fill in by hand.** Credentials go through the UI or the CLI into an
  OS-protected store. A file of secrets in the working tree is a file that gets
  committed. (→ Decisions D-39)
- **Requiring a GitHub account to run.** The state repo is optional; local-only is a
  fully supported mode, not a degraded one. (→ Decisions D-40)

**Knowingly traded away, not forgotten.** Concerns §5's "not on your primary machine"
and its blanket containerisation are not on this list — they were deliberately given
up so Cleopatra can drive the owner's actual machine (→ Decisions D-01, D-02). The
compensating control is the read/act split, which is now the entire defence rather
than one layer of several. That is a real cost, recorded on purpose.

---

## 10. Ideas from the 2026 platform generation — survey

What each modern solution does well, and the transferable lesson for your build.

### ChatGPT: Pulse → Scheduled Tasks, and agent mode
- Pulse ran research **overnight, asynchronously** — synthesizing memory, chat
  history, feedback, and opt-in Gmail/Calendar into 5–10 scannable morning cards with
  a "curate for tomorrow" loop. OpenAI then sunset it (mid-2026) and folded proactive
  output into **Scheduled Tasks**: a sidebar hub of one-off, recurring, and
  *monitoring* jobs with time windows, notify-on-change semantics, auto-pause when
  ignored, and an ~hourly frequency floor.
- **Lesson:** proactive ≠ a separate product. A great scheduler with monitoring
  semantics and a feedback loop *is* the proactive assistant. Also: overnight batch
  work + a morning delivery beats real-time everything, both for cost and for calm.
- **Agent mode** gives ChatGPT its *own* virtual computer (browser + terminal +
  connectors) and makes long tasks interruptible, steerable, and resumable, with a
  push notification on completion. **Lesson:** the agent acts on *its* machine, not
  yours — same conclusion NanoClaw reached from the security side.

### Anthropic: Managed Agents + Claude Code
- The platform abstraction — **agent** (model + prompt + tools + skills), 
  **environment** (container template), **session**, **events** — with sandboxing,
  state that survives interruptions, scoped permissions, and step-level execution
  tracing in a console. **Lesson:** these four nouns are a very good schema for your
  own gateway's data model.
- **Dreaming** (scheduled memory consolidation, auto or reviewed), **outcomes**
  (rubric + independent grader loop, ~10-pt success gains, ~6× completion on one
  legal-drafting customer), **multiagent orchestration** (lead agent + up to ~20
  specialist subagents in parallel with per-step visibility), and **webhooks**. All
  four are folded into §§4, 6, 8 above as buildable patterns.
- Claude Code itself keeps absorbing the category: scheduled loops/heartbeats,
  auto-memory, Telegram/Discord channels. **Lesson:** track its releases — features
  you planned to build may arrive in the engine for free.

### Gemini: Scheduled Actions, personal context, and the home
- **Scheduled Actions**: automations created conversationally, managed on one page,
  hard-capped (10 active), prepared in the background before delivery time, and able
  to draw on Workspace context (Gmail, Calendar, Docs) — the cleanest consumer
  implementation of "cron for a model."
- **Gemini for Home**: household-level context (family names and relationships usable
  in queries), natural-language search over camera history ("when did the nanny get
  home?"), an on-demand spoken **"Home Brief"** of what happened while you were out,
  and multi-command utterances. **Lesson:** context about *people and places* is a
  distinct memory type worth first-class treatment — and "what happened while I was
  away" is a killer digest variant if you have home sensors/cameras.

### Alexa+: the consumer agent benchmark
- Genuinely conversational multi-turn flow ("book a table Saturday" → "make it
  Italian, near my office"), **service execution through partner integrations**
  (rides, restaurants, home services, tickets) with self-directed web navigation as
  fallback, purchase/preference memory plus "remember this", presence-aware Echo
  behavior, and one interaction pattern worth stealing verbatim: go do the legwork,
  then **"come back only with a follow-up"** — options first, confirmation before
  commitment.
- Cautionary tales included free of charge: memory that drops context mid-task
  erodes trust fastest; and Alexa+ now ships **agentic ads** and removed local
  voice-privacy options — a reminder of why you're self-hosting. Your build's whole
  moat is: no ads, no upsell, your data on your disk.

### NanoClaw: the security-first counterpoint (open source, 2026)
- **Container/microVM per agent session** (Docker Sandboxes, Apple Containers):
  ~15-file auditable core; each agent group gets its own instructions, memory,
  credentials, and mount allowlist; sessions are disposable; bash runs in the
  container, never the host; credentials live in a vault and never enter the
  container; threat model openly assumes "whoever reaches the agent owns that
  container — so the container must contain it."
- Extension by **skills instead of features** (`/add-telegram` merges vetted code
  into *your* fork), per-agent-group model provider (Claude default; Codex, OpenCode,
  local models drop-in), and agent **swarms** on the Agent SDK.
- **Lesson:** this is the closest existing project to the build this blueprint
  describes — read its source before writing yours, and steal the vault + mount
  allowlist + per-group isolation trio wholesale. (→ Concerns §4, §5)

### Agentic browsers (OpenAI Atlas, Perplexity Comet, Claude in Chrome)
- The browser itself as the agent surface: a sidebar assistant with page context,
  "browser memories," and an agent mode that acts inside your logged-in session.
  Convenient, and the maximally dangerous version of §5's browser-automation entry —
  your real cookies plus untrusted web content in one place. **Lesson:** if
  Cleopatra ever browses, it uses its own contained browser profile, never your daily
  one. (→ Concerns §1, §5)

---

## 11. Implementation sequence — one release, six phases

All of it ships in Cleopatra's initial version; the phases below are only the order
of construction (each layer depends on the previous), plus the gates that must pass
before moving on. The release exists when **Phase 5's** gate is green — not before.

**Phase S — the spike (throwaway, on purpose).** One message end to end: Telegram →
numeric-ID allowlist → `claude -p` → reply, with a SQLite task row and a structured
log. No queue durability, no Discord, no tiers, no sandbox, no scheduler. Its job is
to expose the runner's real behaviour — output shape, session handling, latency,
subscription-auth quirks — while reacting to surprises is still cheap.
**Hard rule: the spike gets no tools at all.** Empty `--allowedTools`, no host
execution, no writes. The tier engine does not exist yet, and this is precisely the
moment of maximum temptation to "just let it run one command to see if it works". A
spike that can only talk cannot hurt anything. *Gate:* none — it is deleted, not
promoted. Phase 0 rebuilds it to meet Phase 0's gate. (→ Decisions D-28)

**Phase 0 — skeleton:** gateway + **both** channel adapters (Telegram, Discord) +
numeric-ID allowlist + slash commands + durable SQLite queue + Windows Service with
single-instance lock + structured JSONL logs with redaction + the git sync layer.
No model calls yet; echo bot. Boring on purpose — this is the part that must never
break. *Gate:* survives a week of uptime, a restart storm, and a sleep/resume cycle;
`cleo doctor` green including the power-plan check.

**Phase 1 — engine, read-only:** Claude Code runner (headless, scoped tools) with
the model/effort router and the **quota governor** (§7) live from day one + the
sandboxed read profile (`cleo-fetch` container) + web search/fetch + morning digest
+ cron + monitoring tasks. Everything read-only, and the trust boundary exists
before anything crosses it. *Gate:* injection suite passes; **boundary suite passes**
— no path exists by which raw fetched text reaches a host-capable run; canary secret
planted and monitored. (→ Concerns §2, §15; Tech-stack §10)

**Phase 2 — memory & continuity:** standing profile, session resume, time awareness,
review-gated preference store, episodic search, the weekly "dreaming" consolidation
job as a git diff you approve, quarantined untrusted namespace, and the
context-efficiency budgets of §4. *Gate:* context-size logging shows stable, bounded
per-task token use; restore-from-clone verified end to end.

**Phase 3 — hands, gated:** the tier engine and the cartouche, in both channels and
the Control UI + **host command execution and local-app control** against the
enumerated danger list (→ Decisions D-03) + calendar writes (tier-2 with Revert) +
sandboxed code execution + first MCP server + follow-up tracking + heartbeat +
steerable long tasks. *Gate:* red-team pass on the approval flow; permission-escape
suite passes; no tier-3 action reachable without the cartouche; every host command
appears in the audit ledger with its full command line.

**Phase 4 — quality & orchestration:** outcomes rubric + grader loop on every
recurring deliverable, sub-agents, skills library, completion events, feedback-
curated digests, auto-pause of ignored automations. *Gate:* grader demonstrably
blocks a below-bar output end-to-end, and the grader's own iterations are visible in
the quota accounting rather than hiding inside a task's total.

**Phase 5 — surface completion:** Control UI to the full spec in
`cleopatra-design-requirements.md` — Home with the presence orb and the neon system,
both themes, the cartouche, tasks/jobs/memory/logs — plus the onboarding wizard,
Tailscale remote access, spoken output (→ Decisions D-23), the Claude-first fallback
chain, and — in its own container with a throwaway, never-authenticated profile —
browser automation (→ Decisions D-24). *Gate:* the design acceptance checklist and
the full concerns launch checklist both pass. That is the release.

**A note on ordering.** All four of the owner's workload categories are in scope
(→ Decisions D-30), and two of them — dev work on this machine, personal ops and
file wrangling — sit entirely behind the tier engine and host execution in Phase 3.
Half of what Cleopatra is *for* is therefore gated on Phase 3, which should be read
as the centre of gravity of this sequence rather than its midpoint.

---

*Pairing rule of thumb: every feature in this file names the concerns-doc section that
governs it. If you add a feature that doesn't map to one, that's a signal to add a
section there first.*
