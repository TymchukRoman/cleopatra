# Tasks

Every task a scan has proposed, and how each one ended. Written by
`cleopatra-task-scan`; updated by whatever change does the work.

**This is a ledger, not a wishlist.** Nothing is deleted from it and `open` is
not a terminal state. A row marked `rejected` with a reason is the point: it is
what stops the next scan proposing the same thing. `ideas.md` was deleted from
this repo because it accumulated intentions nobody closed — the statuses are the
difference.

| Status | Means |
| --- | --- |
| `open` | Proposed, not yet acted on. |
| `done` | Shipped. Note cites the decision or the file. |
| `cancelled` | Dropped without a decision — a false positive, superseded, or no longer true. |
| `rejected` | Decided against. Also in the decisions doc's "deliberately not built" list. |

Numbered in the order found; newest scan first. A row lives in the section of
the scan that raised it and never moves — the Status column is what says whether
it is still live. To see the work: `grep '| open |' docs/tasks.md`.

---

## Asked for by the owner — 2026-09-25 (workflows)

| # | Task | Kind | Status | Note |
|---|------|------|--------|------|
| 306 | A workflow builder: typed nodes on a canvas, run from CLI, screen, schedule and chat | feature | done | D-149 |
| 307 | Resume a prompt node's own approval inside a workflow run | gap | open | D-149 costs; the run ends `blocked` today |
| 308 | "Run to this node" on the canvas | feature | done | D-149 round 2: run up to a node, from the panel |
| 309 | Endpoint URL templates, so a poll for `/history/<id>` is one node | feature | done | D-149 round 2: an http path and query values, encoded and confined to the endpoint |
| 310 | Bind a repeat's bounds to inputs | gap | done | D-149 round 2: times, forSeconds and everySeconds may read a number input |
| 311 | Concurrent branches in a run | feature | done | D-149 round 2: limits.concurrency, 1 to 4, default 1 |
| 312 | Workflow version history, reusing `custom_job_versions`' shape | feature | done | D-149 round 2: the last thirty saves, look and restore; migration 61 |
| 313 | The pc-temperature template's sensor line has not been run on this machine | check | open | D-149; WMI thermal zone may need a vendor tool |
| 314 | The branch review's seven findings: the wall clock and Stop did not reach a running node, file inputs were never decoded, a resume read 8 KB-truncated outputs, condition and artifact references went unchecked at save, a new workflow silently replaced an existing one, a scheduled run that parked was booked as a failure | gap | done | D-149; all seven fixed on the same branch, each with a test that failed first |
| 315 | The same review's sixteen minor findings (no BOM on `.ps1`, the running pulse rarely fires, no polling while awaiting approval, `wf-` not reserved in the job book, stale D-49 comments, an artifact's `from` not tainted, and the rest) | polish | done | D-149 round 2: fourteen fixed; paused-on-Jobs and the hash on the cartouche remain, rows 318 and 319 |
| 316 | Workflows call workflows, with trust followed both ways | feature | done | D-149 round 2 |
| 317 | A global template regex let a taint check miss a reference after any workflow with a template was validated | gap | done | D-149 round 2; each scan builds its own regex; regression test |
| 318 | A paused workflow schedule still reads as live on the Workflows screen | polish | done | D-149 §8; round 2: the trigger says switched off on the Jobs screen, or paused with everything else |
| 319 | The grant hash shows on the approval card as noise | polish | done | D-149; round 2: the hash left the payload, the grant row keeps it, and a run-time approval is matched on the whole payload |
| 320 | Overlays over other apps: draggable, resizable, transparent, live content, made from chat and kept (item 3 of the first list) | feature | done | D-150 |
| 321 | A workflow keeps an overlay up to date | feature | done | D-150; the overlay node, replacing or adding each run |
| 322 | A workflow says what it hands back (a called pc-health handed back an if’s "false") | bug | done | D-149; top-level result template |
| 323 | `cleo workflow validate` says everything a save would; a missing called workflow is named as missing | bug | done | D-149 |
| 324 | `cleo run` exits 127 after a run that ends at once; prints no result; `--json` is not only JSON | bug | done | D-149; exit code, not process.exit |
| 325 | `Get-Date -Format` asked for approval as a command that deletes data; Clear-Disk was not caught | bug | done | D-03 danger list |
| 326 | The runs under the canvas pushed the page into a scroll and left the graph out of view; a run in progress was not shown on open | bug | done | D-149 |
| 327 | Make a workflow from a prompt ("check music charts → top 10 songs of the day") | feature | done | D-151; Describe a workflow |
| 328 | Change a workflow with a prompt from its page ("runs too often, make it weekly") | feature | done | D-151; Change with AI |
| 329 | An extract turns a JSON list into lines (`each`), so a chart needs no script and no Docker | feature | done | D-151 |
| 330 | A saved workflow that no longer validates could not be opened to be fixed | bug | done | D-151; the refusal carries its spec |
| 331 | Try the address said "no answer" about a server that never answers HEAD | bug | done | D-68; a GET follows, body unread |
| 332 | A `{{ … }}` that tries to read and cannot passed every check and printed its braces | bug | done | D-149 |
| 333 | Change a workflow from chat through the author | feature | done | D-151; change_workflow, host-work, tier 2 with Undo; a new endpoint goes to the page |
| 334 | `cleo workflow draft "<prompt>"` from a terminal | feature | open | D-151, not built in the first version |
| 335 | Stop on a workflow run’s card on Home answered 409 | bug | done | D-149; routed by task id prefix |
| 336 | Each Claude round of the workflow author is kept as an episode that `recall` returns | bug | open | D-151; a turn flag not to remember, when Claude is signed in to test it |
| 337 | Workflow templates that run on a fresh install (top songs, PC health, weather, release watch, Hacker News, network check) | feature | done | D-149; they bring their read-only endpoints |
| 338 | Home’s day facts stalled the gateway 0.26 s a visit (a locale formatter built per activity row) | bug | done | performance audit, round 3 |
| 339 | A shell step that timed out, or a stopped run, left its script running on the PC | bug | done | error-safety audit, round 3; the whole tree is ended |
| 340 | A long repeat kept every pass’s output in its run row, rewritten on each save | bug | done | performance audit, round 3 |
| 341 | One corrupt workflow run row stopped every start | bug | done | error-safety audit, round 3 |
| 342 | A conversation past 500 messages showed its oldest, never the newest | bug | done | performance audit, round 3 |
| 343 | /api/approvals searched 200 activities per approval; /api/capabilities probed everything twice | bug | done | performance audit, round 3 |
| 344 | The process guards went on after start, so a rejection during start was unlogged | bug | done | error-safety audit, round 3 |
| 345 | Every activity event re-rendered the shell and the open screen | bug | done | performance audit, round 3; the count lives in the top bar’s orb |
| 346 | The overlay host re-read and re-validated every open overlay every 700 ms | bug | done | D-150; ETag and 304, slower when idle |
| 347 | After a restart from the UI or CLI, nothing restarted her if she crashed | bug | done | `cleo start --supervise`; verified live |
| 348 | The backup ran git synchronously and froze the gateway while it pushed | bug | done | error-safety audit, round 3 |
| 349 | Held notifications are released to Telegram and Discord only, never to the desktop or Slack sinks, so a sink-only owner loses quiet-hours alerts | bug | open | notifier.ts flushHeld; belongs with the sinks work in progress |
| 350 | Chat re-renders and re-parses every message on each streamed token | bug | open | Chat.tsx and Markdown.tsx are mid-edit; memo the message and the Markdown parse |
| 351 | The backup repository grows by the whole encrypted database every night; no history is trimmed | gap | open | about 1.5 MB a night today; keep N snapshots or one squashed commit (a policy choice) |
| 352 | The digest reads the last 500 audit rows, so a busy day loses some of its last 24 hours | bug | done | counted by time on the `(action, at)` index; pruning the ledger stays a decision (Concerns §13) |
| 353 | episodic, tasks, page_reads and decided approvals are never pruned; housekeeping can be switched off | gap | open | small today (110 episodes in a month); add to housekeeping when they matter |
| 354 | Discord rejections write two rows each with no limit | gap | open | Discord is not configured here; count per sender per day |
| 355 | Start-up decrypts each secret in its own PowerShell call (about 0.2 s each) | gap | done | one call for all at start: 221 ms for the six live secrets, against 1,246 ms; each checked identical to its single decrypt |
| 356 | Make a new workflow from chat in the owner’s words, through the author | feature | done | D-151; build_workflow, host-work, tier 2 with Undo; create_workflow asked a local model for the whole spec |
| 357 | Run a workflow from Telegram or Discord without a model, and get its result back there | feature | done | D-149; `/run`, answered at once, the result to the same chat; a step needing approval still parks |
| 358 | A workflow run from chat answered "it is running" and its result went nowhere the owner would see from their phone | bug | done | D-149; run_workflow answers with the result within a minute, else it comes as a reply-kind message |
| 359 | The slash commands were listed nowhere in Telegram | gap | done | Concerns §16; set as the bot’s command menu at start, an entry Telegram would refuse left out |
| 360 | A watch workflow could not tell a new value from the one it saw last time, so it repeated itself every run | gap | done | D-149; the changed check, compared whole even past the 8 KB the row keeps; release-watch uses it |
| 361 | No Docker call had a timeout: a stalled Docker Desktop held a sandbox run forever, and every later firing of that job was skipped as still running | bug | done | round 3 audit; ping 5 s, calls 30 s, a container’s end its limit plus 15 s, one capability ping at a time |
| 362 | A turn that could not write its run config left its run token valid | bug | done | round 3 audit; revoked before it is thrown |
| 363 | A decision made while its approval card was being sent left the card kept forever, its buttons live | bug | done | round 3 audit; settled when it arrives |
| 364 | ApprovalBook keeps every approval ever raised in memory, all loaded at boot; a grant for a workflow step is never consumed | gap | open | round 3 audit; approvals.ts is mid-edit (decided(), D-62): keep the recent decided ones decided() shows, drop older ones and unused grants |
| 365 | RevertBook never removes a finished or expired handle | gap | open | round 3 audit; revert.ts is mid-edit (D-71); one handle per undoable action, small |
| 366 | The desktop toast sink has no kill timer, and the heartbeat waits for notify: a hung PowerShell would stop the heartbeat | bug | open | round 3 audit; sinks.ts is new and uncommitted; bound it like host-exec |
| 367 | A Discord voice-note download has no timeout (Telegram’s has 60 s) | bug | open | round 3 audit; in the uncommitted voice code in discord.ts: AbortSignal.timeout(60_000) |
| 368 | Three source files held raw NUL bytes, so grep skipped them and git showed approvals.ts as binary | gap | done | written as escapes; approvals.ts normalised to LF with it |
| 369 | Describing a workflow was a box of its own that a refresh closed; a draft finished with nothing to show it, and was forgotten after thirty minutes | bug | done | D-151; the first field of the New workflow form; drafts kept by the server (migration 65) and listed in Workflows until saved or dismissed |
| 370 | A chat reply or a tool result still being made was lost to a page that reloaded mid-way | bug | done | chat turn and tool run named on their activity from the start; the tool keeps its last result |
| 371 | Tooltips went under the top bar on every screen | bug | done | drawn over everything, at the side of the control with room |
| 372 | The workflow page: text toolbar, thirteen add-node buttons, an outline that led with the kind in capitals | gap | done | icon toolbar; one small add form (type, name, Add after the selected node); name first in the outline |
| 373 | Save to the Library, run after run, and the files a workflow made on its page | feature | done | the file node renamed, with replace / append / a new dated file each run; content defaults to the node it follows |
| 374 | Only setup made the workspace; without it every shell step failed with exit code 1 | bug | done | made at start; the preview keeps its own |

## Removed — 2026-09-25 (D-148)

Not rows: a note about the rows. Light mode, Side by side, Things, Projects,
Repos and the crew, Drafts and research, Capture, Search and its indexes, the
Activity screen with the journal and Undo list, the Watches screen and its
per-watch settings, Reading, Memory (stores, proposals, dreaming, facts, voice,
corrections) and OmniRoute were all removed on 2026-09-25 — see D-148 for the
full list and where each thing moved. Every `done` row below about one of them
is history: it shipped then and is not in the product now. A scan must not
propose any of them back; the reasoning is in the decision.

## Second competitive survey — 2026-08-26

Fifty rows, in `docs/competitive-gaps-2.md`. Not enumerated here: the ledger's
own rule is that `open` is not terminal and a list of unbuilt intentions rots,
which is why `ideas.md` was deleted. Rows arrive here as work starts on them,
the way the first survey's did (#241–#264).

| # | Task | Kind | Status | Note |
|---|------|------|--------|------|
| 265 | Second competitive survey — 50 rows on ground the first pass did not walk | new | done | `docs/competitive-gaps-2.md`; inventory-first, six candidates died in the check |
| 266 | Record types are a hard-coded ten, so "plant" needs a release | new | done | D-103 — amends D-78; `expires` refused on a non-date field |
| 267 | The store was built for queries and shipped one verb | new | done | D-104 — `runQuery`; an unknown field is named, never silently empty |
| 268 | The list you want on Monday has to be rebuilt every Monday | new | done | D-104 — `record_views`, each carrying its current count |
| 269 | Notes link and records do not | new | done | D-105 — `record_links`, undirected, label on the edge |
| 270 | Forty rows of inventory is a morning of typing | new | done | D-106 — CSV/TSV import with a preview; unplaced columns named |
| 271 | Search reached fifteen kinds and missed the five built since D-55 | defect | done | D-107 — records, to-dos, facts, highlights, drafts; guard added to the D-55 suite |
| 272 | A date could be filtered to but never searched for | new | done | D-108 — `when.ts`; "march of the penguins" stays whole |
| 273 | Link rot is detected and nothing is kept | new | done | D-109 — the rot check keeps the page; display-only, asserted absent from search |
| 274 | A backup is a restore path, not a way out | new | done | D-110 — Markdown and CSV in a folder, with an index that explains itself |
| 275 | She holds every part of the emergency page and cannot produce it | new | done | D-111 — `sheetFor()`; no passwords, and it says so |
| 276 | The Leitner box advanced on having been looked at | defect | done | D-112 — `cloze()` asks; a forgotten passage now drops a box |
| 277 | A record's paperwork lived in the Library, unconnected to it | gap | done | D-113 — `record_files`; a path, never a copy |
| 278 | Nothing notices the same document filed twice | new | done | D-114 — candidates only; only identical text is certain |
| 279 | A picture is read once, at capture, and never again | gap | done | D-115 — re-read returns a second reading rather than overwriting |
| 280 | Every figure was treated as the same currency | defect | done | D-116 — `readMoney`; a bare number has no currency rather than the owner's |
| 281 | The ledger looks backwards only | new | done | D-117 — `cashflow()`; the clustering, not the total |
| 282 | Categorising says what happened, never what is allowed | new | done | D-118 — rollover, and nothing carried from a month with no data |
| 283 | A photographed receipt could not become lines | new | done | D-119 — `readReceipt()`; the receipt checks itself against its own total |
| 284 | What you actually paid was recorded nowhere | new | done | D-120 — a `purchase` type with a return window, and a price history |
| 285 | There is a morning and no evening | new | done | D-121 — `shutdown()`; it reports and never grades |
| 286 | Two columns existed since the start and were never compared | gap | done | D-122 — `estimateHabit()`; silent below five measured tasks |
| 287 | Everything proactive is one day wide | gap | done | D-123 — `weekAhead()`; overdue lands on today, not in the past |
| 288 | One date was doing two jobs | defect | done | D-124 — `todos.do_on`; a do-date after the due date is named |
| 289 | A recurring obligation with no calendar had nowhere to live | gap | done | D-125 — a `chore` type on the same arithmetic as supplies |
| 290 | Nothing the digest raised could be snoozed | gap | done | D-126 — a date rather than a judgement, and it always ends |
| 291 | Only the pressed button was recorded, never the silent ignore | gap | done | D-127 — `ignored()`; three mornings, not two |
| 292 | Every line arrived in the same voice at the same weight | gap | done | D-128 — `sure: 'guess'` on estimates, and a corrections log |
| 293 | Nothing looked back further than a day | gap | done | D-129 — `retrospective()`; the quiet mornings counted too |
| 294 | Every watch mode is a URL, on the machine she runs on | gap | done | D-130 — a `folder` mode; names and counts, never contents |
| 295 | Two pages with different rhythms fired the same alert | gap | done | D-131 — `rhythm()`; median gap, silent below five changes |
| 296 | A yearly renewal change reads as noise | gap | done | D-132 — `seasonal()`; three years, not two |
| 297 | Every watch fires on a change and none on silence | gap | done | D-133 — `wentQuiet()`; a failing watch has observed nothing |
| 298 | The same free API serves air, pollen and UV and none was asked for | gap | done | D-134 — silent unless there is something to say; no advice field |
| 299 | No sunrise, no sunset, no daylight length | gap | done | D-135 — silent through the long half of the year |
| 300 | "Leave at 08:20" is wrong on exactly the days it matters | gap | done | D-136 — she holds a reported delay; it expires at end of day |
| 301 | A tracking number had no type, record or watch mode | gap | done | D-137 — a `parcel` type whose expiry is when to chase it |
| 302 | The packing list is generated and thrown away | gap | done | D-138 — a `checklist` type; amends D-78's date rule, exception named |
| 303 | A service is due at a distance and only dates could be expressed | gap | done | D-139 — no default interval; a guess here costs an engine |
| 304 | A bill is a number with no reading beside it | gap | done | D-140 — usage, never the amount; no reading means no comparison |
| 305 | Supplies are typed by hand, so the inventory is never finished | gap | done | D-141 — read the shelf; nothing written, no quantities guessed |

---

## Building the survey out — 2026-08-26 (sixteenth batch)

| # | Task | Kind | Status | Note |
|---|------|------|--------|------|
| 252 | Supplies knew what ran out; nothing turned meals into a list | gap | done | Recipes, scaled, cupboard subtracted; units never merged; D-94 |
| 253 | An escaped line break was mangled a fourth time | defect | done | A `LINE_BREAK` constant, as `watch-spec.ts` already keeps |

---

## Building the survey out — 2026-08-26 (fifteenth batch)

| # | Task | Kind | Status | Note |
|---|------|------|--------|------|
| 251 | No way to see what spending changed, and a bank feed is ruled out | gap | done | A CSV the owner feeds; nothing stored; D-93 |

---

## Building the survey out — 2026-08-26 (fourteenth batch)

| # | Task | Kind | Status | Note |
|---|------|------|--------|------|
| 250 | An automation could chain and fall back, but never choose | gap | done | Six rules, read in order, no expression language; D-92 |

---

## Building the survey out — 2026-08-26 (thirteenth batch)

| # | Task | Kind | Status | Note |
|---|------|------|--------|------|
| 247 | The plan was written once and wrong from the first overrun | gap | done | `replan` — forwards only, and what went by is reported; D-91 |
| 248 | The rail was the owner's and Home was not | gap | done | Panels hideable and orderable; `now` and `firstSteps` are not |
| 249 | Home's panels are structurally placed, so ordering is partial | gap | open | Full rearrangement is a layout rewrite, not a preference |

---

## Building the survey out — 2026-08-26 (twelfth batch)

| # | Task | Kind | Status | Note |
|---|------|------|--------|------|
| 246 | Standing instructions had to be retyped every conversation | gap | done | Personas: preference, never permission; D-90 |

---

## Building the survey out — 2026-08-26 (eleventh batch)

| # | Task | Kind | Status | Note |
|---|------|------|--------|------|
| 244 | A person had standing details and no history | gap | done | `aboutPerson`, whole-word matched; D-89 |
| 245 | A backslash escape was mangled twice by a shell round-trip | defect | done | `~` as the LIKE escape — it needs escaping nowhere |

---

## Building the survey out — 2026-08-26 (tenth batch)

| # | Task | Kind | Status | Note |
|---|------|------|--------|------|
| 241 | A trip was eleven confirmations and nothing joined them | gap | done | Dossier, countdown, packing prompt; D-88 |
| 242 | A passport expiring mid-trip was invisible on every screen | defect | done | The trip's expiry check is anchored on the end date, not on now |
| 243 | A destination forecast is a different request from the owner's own | gap | done | D-95 — `place()` + `forDays()` + `outlook()`; a name out, two numbers back |
| 255 | The readings chart spaced points by index, so silence drew as steady checking | defect | done | D-96 — `spread()` places each reading by when it happened |
| 256 | The note graph was derived on every request and rendered nowhere | defect | done | D-97 — a neighbourhood panel in the Library, plus hubs and broken links |
| 257 | Side by side shows two answers and leaves finding the disagreement to you | new | done | D-98 — `council.ts` finds contested figures; no model adjudicates |
| 258 | Revising a long piece returns the whole piece, so the change is invisible | new | done | D-99 — Drafts: a document that stays, and a real aligned diff |
| 259 | A brief cannot be handed over — only a question | new | done | D-100 — research into a sourced draft, citations checked against pages opened |
| 260 | She can read a note aloud but cannot make a briefing worth listening to | new | done | D-101 — `briefing.ts`: addresses named, parts announced, budget that admits what it cut |
| 261 | A notification that reached nobody returned success and said nothing | defect | done | D-102 — `reach.ts` + a `notify.nowhere` ledger entry, on the Settings screen |
| 262 | Inbound triggers, so something outside can say "this happened" | new | rejected | Owner, 26 Aug 2026 — the secret makes it a credentialed endpoint (Blueprint §9), not the binding |
| 263 | Track what the owner actually spent the day on | new | rejected | Owner, 26 Aug 2026 — Cleo watches the world, not its owner |
| 264 | Web Push, so alerts reach a phone with no chat channel | new | rejected | Owner, 26 Aug 2026 — a vendor push service in the path; D-102 built the honest half |

---

## Building the survey out — 2026-08-26 (ninth batch)

| # | Task | Kind | Status | Note |
|---|------|------|--------|------|
| 240 | Nothing found the recurring charges, and a bank feed is ruled out | gap | done | Inferred from the filed paper instead; D-87 |

---

## Building the survey out — 2026-08-26 (eighth batch)

| # | Task | Kind | Status | Note |
|---|------|------|--------|------|
| 239 | The text of a scan was reachable and nothing filed anything | gap | done | `inbox/` sweep, filed by the document's own date; D-86 |

---

## Building the survey out — 2026-08-26 (seventh batch)

| # | Task | Kind | Status | Note |
|---|------|------|--------|------|
| 238 | Nothing answered "who is this and what did I promise them" | gap | done | `meeting-prep`, fired by the calendar; no model involved; D-85 |

---

## Building the survey out — 2026-08-26 (sixth batch)

| # | Task | Kind | Status | Note |
|---|------|------|--------|------|
| 236 | A new fact closed an old one and said nothing | gap | done | `conflicts` / `assertReporting`; D-84 |
| 237 | No way to compare things against criteria the owner weighted | gap | done | `shared/matrix.ts` + `compare_options`; says when it is close |

---

## Building the survey out — 2026-08-26 (fifth batch)

| # | Task | Kind | Status | Note |
|---|------|------|--------|------|
| 234 | A located event was planned around as though it were a call | gap | done | Travel padding and "leave at 08:20"; D-83 |
| 235 | The survey also claimed time blocking and focus time as missing | defect | cancelled | Both in `planner.ts`, wired to `/api/plan`. Rows 11 and 12 |

---

## Building the survey out — 2026-08-26 (fourth batch)

| # | Task | Kind | Status | Note |
|---|------|------|--------|------|
| 230 | An automation's prompt could only be changed by deleting it | gap | done | Version history + an edit path; migration 48; D-82 |
| 231 | Every watch needed an address, so you had to know where to look | gap | done | `search` mode — the `what` is the query |
| 232 | The record of one day was spread across six screens | gap | done | `store.dayPage`, `GET /api/day/:day` |
| 233 | An escaped newline was mangled twice by a shell round-trip | defect | done | `String.fromCharCode(10)`, as `watch-spec.ts` already does |

---

## Building the survey out — 2026-08-26 (third batch)

| # | Task | Kind | Status | Note |
|---|------|------|--------|------|
| 225 | Every automation had identical licence, whatever it was for | gap | done | Effort ceiling and tool narrowing per job; migration 47; D-81 |
| 226 | The only way to test an automation was to schedule it | gap | done | Dry run: tier-1 tools only, nothing delivered |
| 227 | The commonest way anything is captured on a phone was unsupported | gap | done | Capture takes an image; transcription to quarantine |
| 228 | `.artifact__path` failed contrast, and had all along | defect | done | `opacity: .8` on a tone raised to just clear 4.5 |
| 229 | Fastify's 1MB body limit would reject any real photograph | defect | done | 20MB on that route only, with room for the handler's message |

---

## Building the survey out — 2026-08-26 (second batch)

| # | Task | Kind | Status | Note |
|---|------|------|--------|------|
| 217 | A price watch knew the price and never the price history | gap | done | State kept per check; migration 46; D-80 |
| 218 | A watch on /blog never fired when a post appeared | gap | done | `pages` mode — a set of addresses, not a page hash |
| 219 | Nobody writes a second automation, because the page is blank | gap | done | Eight templates that land as ordinary automations |
| 220 | Years of the owner's own record, only ever read forwards | gap | done | `store.onThisDay` — the one query that looks sideways |
| 221 | No object for an intention that outlives a week | new | done | `goal` record type, with the expiry sweep behind it |
| 222 | Decisions were made and their assumptions never written down | new | done | `decision` record type, with a review date |
| 223 | A morning could be sent on nothing but a nice memory | defect | done | Garnish topics do not make a digest un-quiet |
| 224 | The survey also claimed visual diff as missing | defect | done | `appearance` mode is exactly that. Tenth false row; D-79 amended |

---

## Asked for by the owner — 2026-08-26 (the gap survey, and acting on it)

A survey of comparable products, then an instruction to build all of it. The
survey was wrong about nine rows; the correction is D-79. Building started with
the compounding item.

| # | Task | Kind | Status | Note |
|---|------|------|--------|------|
| 207 | The check-ins were read only against themselves | gap | done | `jobs/patterns.ts` — two averages and many refusals; D-78 |
| 208 | Cost on every run since D-49, and no answer to "what is expensive" | gap | done | `quota/spend.ts` + `store.costedRuns`; `null` never counted as free |
| 209 | Prose cannot be queried, so nothing about what the owner owns could be | new | done | Typed records: 7 kinds, 3 sweeps, screen, 3 tools, digest lines |
| 210 | Nothing raised a warranty, MOT or passport before it lapsed | new | done | The expiry sweep, in the morning — the only surface that reaches anybody |
| 211 | No way to say "I want to speak to this person quarterly" | new | done | Cadence on the person type; only ever nags where one is set |
| 212 | Supplies ran out without warning | new | done | Last-bought plus typical-days, presented as the estimate it is |
| 213 | The rail stopped fitting at twenty-one destinations | defect | done | Group labels gave up 4px each; caught by D-76's guard |
| 214 | The survey claimed nine features that already exist | defect | done | D-79; `competitive-gaps.md` corrected to 46 |
| 215 | Watch conditions, habits, resurfacing, temporal facts reported missing | defect | cancelled | All shipped — migrations 12, 32, 34, 40. False positives |
| 216 | The scan gate never read the migration list | defect | done | Added to `cleopatra-task-scan` Step 1 as a required source |

---

## Asked for by the owner — 2026-08-26 (stylisation)

"Stronger idea and stylization, more easter eggs that link to ancient Egypt or
Cleopatra herself." Researched first, then held to one rule: a borrowed thing
has to name something the product already does. D-77.

| # | Task | Kind | Status | Note |
|---|------|------|--------|------|
| 193 | The signs in Home's brain are eleven decorations nobody can name | gap | done | Each carries its gloss on hover; `ui/egypt.ts` |
| 194 | The product is named after her and never shows her name | gap | done | The eleven Bankes-obelisk signs, on the gate |
| 195 | Twenty empty screens, one sun between them | defect | done | Seven now carry the sign that means their own subject |
| 196 | A quota window is a number nobody has a feeling about | new | done | A nilometer; reads the status, never an invented fraction |
| 197 | An automation had no object to be | gap | done | The shabti, a twelfth glyph, and the Jobs empty states |
| 198 | Nothing in the product tells you what any of the marks are | gap | done | **The signs**, folded at the foot of Settings |
| 199 | The clock says the time and nothing else | new | done | The civil calendar — 12×30+5, three seasons, 36 decans |
| 200 | The five days that belong to no month go unremarked | new | done | Named for the god whose day it is; five days a year |
| 201 | The greeting divides the day in three and says nothing about it | new | done | Khepri, Ra, Atum — one `title`, no space |
| 202 | Egyptian numerals existed and the app had no use for them | new | done | An ornament on a number, never instead of one |
| 203 | A `mark="…"` typo renders nothing, silently, forever | defect | done | A scan of every use against the glyph set, like the token test |
| 204 | The frieze tiled by stretching, so each bundle became a dragonfly | defect | done | Pattern in screen units, no `viewBox` |
| 205 | The nilometer's first draft read as a window frame | defect | done | Water as a filled body against cut steps |
| 206 | The engine popover survived a navigation | defect | done | Closes on `hashchange` and Escape, like the palette |

---

## Reported by the owner — 2026-08-26 (round three)

Two bugs and six pieces of unfinished business from the previous round.

| # | Task | Kind | Status | Note |
|---|------|------|--------|------|
| 178 | Settings says the local model is ready; chat says no model could be reached | defect | done | `chooseProvider` ignored the chosen engine and read a hard-coded list; D-75 |
| 179 | The provider list said "only the subscription is configured today" and had for a year | defect | done | Derived from the engine registry now, which is what Settings reads |
| 180 | A `windowsHide` audit grepped for `execFile(` and could not see `promisify(execFile)` | defect | done | `util/hidden.ts` + `hidden-spawn.test.ts`, which follows import aliases |
| 181 | The one capability that answers by starting a process did so during startup | defect | done | Voice is probed on first read |
| 182 | Making it lazy put "Voice has stopped working" on Home | defect | done | The placeholder was `degraded`, which Home reads as a problem |
| 183 | ollama on PATH as a `.cmd` was reported as not installed | defect | done | Node refuses to spawn one without a shell since CVE-2024-27980 |
| 184 | No way to start ollama, and no way to tell "down" from "absent" | new | done | `POST /api/engine/ollama/start`; Settings polls every ten seconds |
| 185 | The pin button never knew whether it was pinned | defect | done | `pins.tsx` reads once and shares; the icon is lit when it is on Home |
| 186 | Pin, and buttons like it, were text in rows with no room for text | defect | done | `IconAction` throughout; D-76 |
| 187 | Tags are a comma-separated string with no sight of the vocabulary | defect | done | `TagPicker` — chips, suggestions from tags in use, Backspace removes |
| 188 | The chat row's `⋯` is always visible and the pin takes width it has not got | gap | done | `⋯` on hover and on focus; the row carries the pinned state |
| 189 | The rail shows twenty destinations whether or not you use them | new | done | `/api/nav`; Home and Settings cannot be hidden |
| 190 | A reply ends in two rows of furniture, one a full-width read-aloud button | defect | done | One lane: the receipt left, an icon action right |
| 191 | Projects is a grid of cards for something you return to rather than browse | defect | done | Rows, newest-touched first, active/all filter |
| 192 | The project page is two 540px columns each holding a list and a form | defect | done | Full width, main reads and aside attaches, forms folded away |

---

## Reported by the owner — 2026-08-26 (UI patterns)

Not a scan. The owner named four things: rows packed with data and actions, page
layouts that bury their content, inline creation forms, and too much prose in a
voice that called the product "she".

| # | Task | Kind | Status | Note |
|---|------|------|--------|------|
| 163 | The design system ships a tooltip, an icon button and a menu, and the app used none of them | defect | done | `ui/controls.tsx`; D-74 |
| 164 | A chat row carries five text buttons in a 260px column | defect | done | Title, pin, `⋯` — the pin stays because it shows state |
| 165 | Links rows carry six controls, two of them for problems the row does not have | defect | done | `⋯` menu; Fix-the-address is disabled rather than absent |
| 166 | Todos gives more height to adding a task than to the tasks | defect | done | Form is the creation manager; one list, one filter |
| 167 | Todos splits into two lists, the second behind a Show button | defect | done | `Segmented`: To do · Finished · All |
| 168 | Memory sets its data, its filenames and its prose in one grey paragraph | defect | done | Sections, titled panels, monospaced records |
| 169 | Memory's Save is the design system's quietest button | defect | done | `--secondary`, and it says why it is disabled |
| 170 | Watch cards carry four form controls and five buttons on one row | defect | done | Settings behind a disclosure; two inline actions |
| 171 | Jobs carries 420 lines of inline form above its lists | defect | done | `AutomationAdd` and `TrackerAdd` retired into the manager |
| 172 | Every screen opens with a paragraph nobody reads twice | defect | done | `PageHead` + `InfoTip` on eleven screens |
| 173 | There is no one place to make anything | new | done | `create/CreationManager.tsx`; `+` in the topbar, `c` anywhere |
| 174 | Nothing turns a sentence into things to do | new | done | "Just say it" — parses locally, proposes, never creates unasked |
| 175 | The interface calls Cleopatra "she" throughout | defect | done | "Cleo", or "it"; the two wordmarks keep the full name |
| 176 | Retiring the endpoint and watch forms would have deleted their "try it" | defect | done | `EntityForm.probe`; the watch probe shares `watchSpec` with the submit |
| 177 | The dead-CSS cull removed two rules still in use | defect | done | Caught by grepping the tsx after; restored |

---

## Reported by the owner — 2026-08-26

Not a scan. The owner said the sidebar had outgrown the screen, which was true and
understated: it was not scrolling, it was being cut off.

| # | Task | Kind | Status | Note |
|---|------|------|--------|------|
| 160 | The rail is 960px tall and clips its last five destinations on a laptop | defect | done | D-20 amended twice; three bands in `Shell.tsx`, layout in `app.css`, measured by `tests/e2e/rail.test.ts` |
| 161 | Settings is specified "pinned bottom" and rendered at the end of a list | defect | done | `pinned` in `nav.ts`; it and Sign out sit outside the scroll region |
| 162 | The first rail guard passed while twelve pixels hung off the list | defect | done | Measured against the rail rather than the box that clips; caught by planting a 21st destination |

---

## Scan 11 — 2026-08-26 (competitive gap list)

From researching what comparable products ship that she does not: the self-hosted
assistants closest to her, the proactive flagships, the dedicated monitors she
competes with, and the tools that own the habits around her. Every row was checked
against the tree before it was filed — three candidates were dropped on inspection
because they already exist, and eight more are held back because they collide with a
standing invariant and need a decision first.

| # | Task | Kind | Status | Note |
|---|------|------|--------|------|
| 109 | Search finds the word you typed, never the thing you meant | gap | done | `store/semantic.ts` + `engines/embed.ts`; literal hits keep their order, meaning is appended, keyword-only with no model |
| 110 | People, places and projects are documents with nothing linking them | gap | done | `memory/facts.ts` — triples walked both ways; `between()` answers what two things share |
| 111 | A fact she learned is true forever, with no way to expire it | defect | done | `valid_until` closes rather than deletes, so last year's notes stay readable; `about(subject, {at})` |
| 112 | An answer never says which memory or file shaped it | gap | done | `agent/provenance.ts` — collected during assembly, never inferred; empty is a real answer |
| 113 | Nothing in the Library refers to anything else | gap | done | `library/notelinks.ts` — wiki and relative links, backlinks derived on read so nothing goes stale |
| 114 | Every question is retyped; a query cannot be kept | gap | done | `saved_queries`; filters saved with the text, chips under the box, ordered by what is actually used |
| 115 | Capture has no daily page to land on | new | done | `library/daily.ts`; capture appends to the day, amending D-72 in place |
| 116 | You can keep a document but not the passage that mattered | new | done | `library/highlights.ts` — passage plus the owner's note, kept against its source |
| 117 | Everything kept is written once and read never | new | done | Leitner boxes; retires itself past the last interval, panel on the Library, invited in the morning |
| 118 | A video link is a link; the hour behind it is invisible | new | done | `library/transcript.ts` — published captions, so a fetch and a parse rather than a model call |
| 119 | A photographed or scanned document cannot be read at all | new | done | `capabilities/seeing.ts` — a local vision model, typed extract, no free-running description |
| 120 | She watches feeds and gives you nowhere to read them | new | done | `feed_items` + a Reading screen; titles and links only, no summaries and no model reads it |
| 121 | Library search skips PDFs and EPUBs, the ones worth searching | gap | done | `library/extract-text.ts` — parsed once on an hourly sweep, never on the query path; unchanged files cost a stat |
| 122 | Nothing holds an image, so screenshots have no home | new | done | Images join the extraction sweep, so a screenshot is found by what it says |
| 123 | A long run cannot be seen or edited before it spends the time | new | done | `tiers/plans.ts` + `propose_plan`; steps are editable in place, and a rejected edit never approves the old ones |
| 124 | A CSV is a file; a workbook is not something she can produce | new | done | `make_table` — CSV and an Excel-readable HTML, with formula injection defused |
| 125 | Nothing goes from “summarise this” to something presentable | new | done | `make_deck` — one self-contained page, one slide per printed page |
| 126 | Numbers she holds are rendered only as text and lists | new | done | `make_chart` — inline SVG; the all-zero week draws rather than NaN |
| 127 | Chat renders markdown; a table or diagram must become a file | new | done | Markdown renders tables; the separator row is required so a shell pipeline is not one |
| 128 | A run that needs one fact guesses instead of asking | new | done | `tiers/questions.ts` + `ask_user`; suggestions never close the answer space, declining ends the wait |
| 129 | Two engines cannot answer the same question side by side | new | done | `/api/compare` and a Side by side screen; both run at once and neither is the answer of record |
| 130 | Nothing learns how the owner writes | new | done | `memory/voice.ts` — measured into an instruction, never pasted samples; carries no word of them |
| 131 | No translate path, in a workspace used across languages | new | done | `translate` tool on both working profiles, answered by the local model so the text stays here |
| 132 | Reminders fire and vanish; there is no list of open work | new | done | `jobs/todo.ts`, three priorities, own routes and tools, overdue in the morning |
| 133 | Free time is read, never filled | new | done | `jobs/planner.ts` — free slots, estimates only, unplaced named not dropped |
| 134 | A recurring reminder fires whether or not the hour exists | new | done | `habits` table; a habit moves to the next real gap where a reminder would just fire |
| 135 | Nothing defends a block of the day | new | done | Focus is claimed first, before anything else can erode the morning |
| 136 | A meeting starting or ending fires nothing | new | done | A five-minute sweep over the day; each event prepared exactly once, remembered across a restart |
| 137 | The digest names an event and nothing about who is in it | new | done | `prepFor` — who they are and what is open with them, from her own record, never the invite text |
| 138 | Work tracked anywhere else is invisible here | new | done | `import-todos.ts` — a checklist or a CSV, previewed before it lands; an unreadable date is left absent, never guessed |
| 139 | A watch spec is typed, never pointed at | new | done | `pick` mode lists candidates with selectors built from structure, never from page text |
| 140 | Watches hash text, so a layout or image change is invisible | gap | done | An `appearance` mode; a digest and a size cross, never the image |
| 141 | An alert says a page changed and never shows what | gap | done | `pagediff.ts`; the watch state carries counts beside the hash, so the delta is numbers and never page text |
| 142 | A number watch has no idea what a price is | new | done | `price` and `stock` modes — crossings, proportional moves, and restock read from the phrases shops use |
| 143 | Alert conditions are structured, never spoken | new | done | `watch-words.ts` — quoted phrase wins over inferred rules; refuses rather than guessing |
| 144 | A page behind a banner cannot be watched | gap | done | `WatchSteps` — click and wait only; there is no verb that types, so a login cannot be expressed |
| 145 | Every check is stored and can only be read one at a time | gap | done | A fourteen-day density chart above the tick strip; quiet days are drawn, not skipped |
| 146 | There is one briefing, at one time, about one thing | new | done | `jobs/briefings.ts` — narrows the same facts the morning uses, so ranking, cap and silence all still hold |
| 147 | Every proactive message reports; none of them ask | new | done | An evening job that asks, silent once answered; `record_checkin` lands a channel reply |
| 148 | She tracks jobs and links, and nothing about the owner | new | done | `checkins` — one row per day, mood and energy out of five, corrections replace |
| 149 | Nothing reads back across the record to find the pattern | new | done | `reflect()` — refuses to average a week it barely has, and compares against the one before |
| 150 | A follow-up is satisfied and forgotten; nothing counts | new | done | `streakOf()` — today being unanswered does not break it, since the ask is in the evening |
| 151 | Weather is neither in the digest nor available as a condition | new | done | `capabilities/weather.ts` — Open-Meteo numbers through a typed extract, silent on an ordinary day |
| 152 | A failed automation is reported and that is all | gap | done | `on_failure` — notify, pause after three in a row, or fall back to another automation |
| 153 | Every automation is a leaf; shared steps are copied | new | done | `then_run` — one level only; a chain that can branch is a workflow engine (D-49) |
| 154 | You are told what the week cost, never what is left | new | done | `quota/forecast.ts` — refuses to extrapolate early, silent unless it will actually run short |
| 155 | Capture was built for a share sheet that does not exist | gap | done | A web manifest with a `share_target`, and a Capture screen it lands on; the router stripped the query it was silently losing |
| 156 | Being told anything requires a third-party chat app | new | done | `DesktopSink` — a Windows toast from the machine she already runs on; text on stdin, never in the command |
| 157 | Notes taken elsewhere and notes she holds are two piles | new | done | A vault folder as a third Library root — read, indexed and searched; deleting there is refused outright |
| 158 | The fastest path to her is slower than a sticky note | new | done | `g n` and a one-field screen — Enter sends, Shift+Enter is a new line |
| 159 | The adapter design anticipates channels she does not have | gap | done | `SlackSink` — an owner-pasted incoming webhook, output only and named that way; not D-61's automatic event |

---

## Finalize pass — 2026-08-26

Found by `cleopatra-finalize` over the Scan 10 diff. Filed rather than fixed:
a finalize pass does not change behaviour, and folding an unrelated fix into
one is how a cleanup becomes unreviewable.

| # | Task | Kind | Status | Note |
|---|------|------|--------|------|
| 106 | `option_sets` grows forever, and an untrusted profile can write to it | defect | done | `pruneOptionSets` joined the weekly sweep; `MAX_OUTSTANDING` caps unanswered ones, which are never pruned because a question is not a record |
| 107 | The Undo panel has no background | defect | done | `var(--surface)`; `ui/test/tokens.test.ts` now fails on any `var()` with no fallback naming a token nothing defines |
| 108 | The away brief's gathering was untestable, inline in a route | gap | done | `gatherAway` moved to `jobs/away.ts` with six cases; the route went 27 code lines to 12 |

---

## Scan 10 — 2026-08-26

| # | Task | Kind | Status | Note |
|---|------|------|--------|------|
| 97 | The digest's feedback weighting is built, tested and wired to nothing | defect | done | D-72 — items carry a topic, `digest_feedback` stores the signal, `suppressedTopics` applies it |
| 98 | A fact she has learned cannot be forgotten | new | done | D-72 — the owner writes as `owner`; the review gate was always about her, not them |
| 99 | A skill can only be taught by dropping a file into a folder | new | done | D-72 — `SkillLibrary.write`, session-only routes, an editor on Tools |
| 100 | Nothing goes and finds options, then comes back before committing | new | done | D-72 — `offer_options`, a typed shortlist, and a choice that resumes the run |
| 101 | Quiet hours have no "not today" and no "until Friday" | new | done | D-72 — `quietUntil` in `preferences.ts`, honoured by the notifier, set on Settings |
| 102 | Nothing answers "what happened while I was away" | new | done | D-72 — `away.ts`, `/api/away`, a panel on Home that renders only after a real gap |
| 103 | A conversation cannot be forked to try a different direction | new | done | D-72 — `ChatBook.fork`, own session key, transcript handed over once |
| 104 | The Library, Memory and chats cannot be pinned | gap | done | D-72 — `Pins` widened, buttons on all three, `pins.test.ts` |
| 105 | A captured thought becomes a reminder, so keeping means being nagged | new | done | D-72 — `capture-when.ts` splits them; a thought is kept as a document, a reminder gets a real time |

## Scan 9 — 2026-08-26

| # | Task | Kind | Status | Note |
|---|------|------|--------|------|
| 89 | The sandbox images are built by a script nothing runs or mentions | defect | done | D-70 — `npm run setup` runs it; a warning, not a failure, when Docker is down |
| 90 | The sandbox networks are declared in a compose file nothing runs | defect | done | D-70 — created by the same script, `--internal` asserted rather than assumed |
| 91 | `cleo doctor` calls Docker fine without checking images or networks | defect | done | D-70 — a `sandbox-ready` check naming what is missing and what to run |
| 92 | Undo dies on restart and nothing says so | decision | done | D-71 — a closure cannot be persisted; the empty list now says since when |
| 93 | The activity ledger is never pruned | gap | done | D-70 — swept on the journal clock; a running row is never touched |
| 94 | A watch cannot follow a registered endpoint by name | new | done | D-70 — `endpoint:name`, fetched by name with redirects refused |
| 95 | Nothing can watch a file in the workspace | new | done | D-70 — `workspace:path`, confined to the workspace root |
| 96 | The morning never says what the week cost | new | done | D-70 — in the morning, above a cent, never a gate |
## Scan 8 — 2026-08-26

| # | Task | Kind | Status | Note |
|---|------|------|--------|------|
| 81 | The grader is built, tested, and called by nothing | defect | done | D-67 — cut, not deferred; the loop needs a second model call per deliverable |
| 82 | There is no way to restore a backup | gap | done | D-68 — `restoreSnapshot` and `cleo restore`, refusing to overwrite |
| 83 | `cleo doctor` has no restore check, though D-06 says it does | defect | done | D-68 — a `backup-restore` check that decrypts in memory and writes nothing |
| 84 | An activity that was a chat cannot open that chat | gap | done | D-68 — the row opens its conversation through `ref` |
| 85 | Search does not look inside an artifact | new | done | D-68 — the plain formats only; `read_document` stays the parser |
| 86 | An endpoint cannot be tried before it is registered | new | done | D-68 — a HEAD and the status, like `tryWatch` |
| 87 | A generated tool's code cannot be rewritten, only replaced | gap | done | D-68 — `regenerate` under the same name; the original wording was too broad, `PATCH` already revised inputs and description |
| 88 | A watch spec can be set on a reminder | defect | done | D-68 — `setSpec` refuses a non-watch; the route answers 409 |
## Scan 7 — 2026-08-26

| # | Task | Kind | Status | Note |
|---|------|------|--------|------|
| 71 | A reminder ignores the channel column its own row carries | defect | done | D-65 — the heartbeat reads `tracker.channel` too |
| 72 | The Settled list sorts by creation and shows the fire time | defect | done | D-65 — `settledAt` recorded; `endedAt()` reads for both the sort and the row |
| 73 | An automation that produced nothing records an empty answer | defect | done | D-65 — an empty answer updates `lastRunAt` and adds no history row |
| 74 | A dead link's address cannot be corrected | gap | done | D-65 — `retarget()`, inline, clearing the stale verdict |
| 75 | A rejected memory proposal and its reason are recorded and unreadable | gap | cancelled | False positive — the reason goes to the audit ledger (`proposals.ts:106`) and renders on Logs; the proposal Map is in-memory by design, so a decided list would empty on restart |
| 76 | A watch's spec cannot be changed after it is created | gap | done | D-65 — a number watch's threshold, revised in place |
| 77 | A finished one-off stays in the automations list forever | gap | done | D-65 — swept on the journal clock; the answer stays in the run history |
| 78 | A kept link cannot become a watch in one step | new | done | D-65 — "watch it" on the link row, through the existing handoff |
| 79 | What a week cost has no answer | gap | done | D-65 — `spendByDay`, on Activity; local runs excluded, never a gate |
| 80 | A project cannot hold a watch or an automation | decision | rejected | D-66 — D-49 orders effort away from projects and nothing here is broken; naming plus search already finds them |
## Scan 6 — 2026-08-25

| # | Task | Kind | Status | Note |
|---|------|------|--------|------|
| 60 | A paused reminder still fires | defect | done | D-64 — `due()` honours `paused` |
| 61 | A paused reminder vanishes from Jobs with no way to resume it | gap | done | D-64 — `outstanding()` on the wire, with a Hold/Resume control |
| 62 | Done and Never mind are recorded and can never be seen | gap | done | D-64 — `settled()` and a Settled list on Jobs |
| 63 | The watch window says "the gateway's timezone" and uses the machine's | defect | done | D-64 — resolved through `minutesInZone`, the same reader quiet hours uses |
| 64 | A watch cannot send to one channel, though an automation now can | gap | done | D-64 — a per-watch channel, alerts and outage reports alike |
| 65 | Keeping a conversation twice in a day overwrites the first | defect | done | D-64 — a suffix rather than an overwrite |
| 66 | The morning never mentions a dead link or an endpoint that stopped answering | new | done | D-64 — one `unreachableKept()` reader, said in the morning |
| 67 | An automation keeps only its last answer, never a history | new | done | D-64 — an `automation_runs` table, swept on the journal's clock |
| 68 | What a watch last saw is stored and never sent | gap | done | D-64 — `lastValue` sent and shown on the watch row |
| 69 | A one-off cannot be rescheduled before it runs | gap | done | D-64 — `reschedule()`, refused once it has run |
| 70 | Home raises a broken watch but not a dead link or endpoint | gap | done | D-64 — the same reader, raised on Home as one row |
## Scan 5 — 2026-08-25

| # | Task | Kind | Status | Note |
|---|------|------|--------|------|
| 46 | `links.check` has a route and a client helper and no button | gap | done | D-62 — a per-row `check` on the Links screen |
| 47 | A one-off automation displays a recurring schedule that is false | defect | done | D-62 — "once, at Wed 27 Aug 17:00" |
| 48 | Resume on a finished one-off appears to work and does nothing | defect | done | D-62 — a finished one-off shows "ran once" and no control |
| 49 | The `people` namespace never reaches the Memory screen | gap | done | D-62 — it was missing from the `/api/memory` list; the view already grouped correctly, so the original wording was wrong |
| 50 | A registered endpoint is never checked, unlike a kept link | new | done | D-62 — same weekly sweep as links; HEAD only, verdict stored |
| 51 | An endpoint can be registered from the dashboard but not removed | gap | done | D-62 — Remove on each endpoint; the helper existed, the button did not |
| 52 | A reminder cannot be snoozed | new | done | D-62 — Snooze 1h; clears `firedAt` so the new time is real |
| 53 | A watch cannot be given its own cadence | new | done | D-62 — a per-watch minimum interval, same decision |
| 54 | An automation goes to every channel or none | new | done | D-62 — a per-automation channel; null stays "everywhere" |
| 55 | The run journal is not searchable | new | done | D-62 — a `journal` search kind, joined to the run it belongs to |
| 56 | A watch spec cannot be tested before it is saved | new | done | D-62 — Try it now: fetches once, creates nothing |
| 57 | Activity cannot be narrowed by date, though Search now can | gap | done | D-62 — Today / Last week chips, client-side over the capped feed |
| 58 | Past approvals are recorded and never shown | gap | done | D-62 — `decided()` and an Already-decided list, shown even when nothing is pending |
| 59 | A conversation cannot be kept as a document | new | done | D-62 — kept into `workspace/conversations`, an ordinary artifact |
## Scan 4 — 2026-08-25

| # | Task | Kind | Status | Note |
|---|------|------|--------|------|
| 35 | "Run now" is offered for built-in jobs but not for your own automations | gap | done | D-60 — the button was the only missing part |
| 36 | A watch can be deleted but never paused | gap | done | D-60 — `pause()`, and `watches()` still lists them |
| 37 | The profile a run chose is never shown | gap | done | D-60 — "Ran as" on the receipt |
| 38 | "Drop" both cancels a follow-up and marks it satisfied | gap | done | D-60 — Done vs Never mind, recorded separately |
| 39 | Nothing can be scheduled to run once | new | done | D-60 — `oneOffState`, survives a restart |
| 40 | A run finishes in silence if you closed the tab | new | done | D-60 — notified past 90s |
| 41 | The morning digest cannot be previewed without sending it | new | done | D-60 — composes and sends nothing |
| 42 | A kept link is never re-checked, so dead ones stay | new | done | D-60 — weekly sweep, boolean only leaves the sandbox |
| 43 | Search cannot be narrowed by when | new | done | D-60 — a filter, never an operator |
| 44 | People and places have no first-class memory | new | done | D-60 — a reviewed `people` namespace; `remember` targets it |
| 45 | Nothing fires an event when a task finishes | decision | rejected | D-61 — a standing unattended outbound channel; `http_request` is the explicit form |

## Scan 3 — 2026-08-25

| # | Task | Kind | Status | Note |
|---|------|------|--------|------|
| 22 | `checkedAt` timed the request, not the probe | defect | done | D-59 |
| 23 | "Auto — she decides" never chooses the engine | defect | cancelled | Manual by design — `EngineSwitch.tsx` header |
| 24 | Fall back to the local model when the window is spent | new | rejected | "Manual, deliberately" — decisions.md:390 |
| 25 | D-09 still describes a 30% reserve floor | defect | cancelled | Not stale — amended in place below the original text |
| 26 | A cap on the number of automations | new | cancelled | Already built — ten, `jobs/job-book.ts:36` |
| 27 | Natural-language scheduling for automations | new | cancelled | Built via `create_automation`; the narrower gap is #31 |
| 31 | The dashboard automation form demands a cron expression | new | done | D-60 — words or cron, refusing what it cannot read |
| 32 | A watch cannot be told to only check during certain hours | new | done | D-62 — `dueForCheck`, honoured by the sweep |
| 33 | The morning digest cannot be tuned by what you actually read | new | done | D-60 — per-source switches in Settings |
| 34 | Discord voice notes are ignored | new | done | D-60 — owner check before the download, as Telegram |

## Scan 2 — 2026-08-25

| # | Task | Kind | Status | Note |
|---|------|------|--------|------|
| 15 | Nothing reports a capability that breaks after setup | defect | done | D-57 |
| 16 | The chat never says which model answered | defect | done | D-57 |
| 17 | An automation's last answer is recorded and shown nowhere | gap | done | D-57 |
| 18 | The bind addresses never reach the screen | gap | done | D-57 |
| 19 | An artifact can be created and never removed | gap | done | D-58 |
| 20 | Seven of sixteen screens have no keyboard shortcut | gap | done | D-57 |
| 21 | Library retention has never been decided | decision | done | D-58 — a button, never a tool |
| 28 | Capabilities missing from the Settings list | defect | cancelled | False positive — rendered generically by `caps.map` |
| 29 | `SETUP_HELP` keyed inconsistently | defect | cancelled | False positive — two correctly-keyed tables |
| 30 | The watches job is skipped when Docker is down | defect | cancelled | False positive — the watcher is always constructed |

## Scan 1 — 2026-08-25

| # | Task | Kind | Status | Note |
|---|------|------|--------|------|
| 1 | Inbound transcription is documented and wired to nothing | defect | done | D-56 |
| 2 | Every watch made from the dashboard is the noisy whole-page kind | defect | done | D-55 |
| 3 | `setupHref` is computed everywhere and points at routes that do not exist | defect | done | D-55 |
| 4 | Search promises "everything" and covers nine kinds of fourteen | defect | done | D-55 |
| 5 | The digest can pause itself and no screen says so | defect | done | D-55 |
| 6 | Undo has no dashboard surface | gap | done | D-55 |
| 7 | A running task cannot be steered from the UI | gap | done | D-55 |
| 8 | Endpoints have a full API and no screen | gap | done | D-55 |
| 9 | Nothing shows what quiet hours are holding | gap | done | D-55 |
| 10 | A broken watch can only be deleted, not re-checked | gap | done | D-55 |
| 11 | Stored credentials can be written but never removed | gap | done | D-55 |
| 12 | Sign-ins cannot be seen or revoked | gap | done | D-55 |
| 13 | Conversation rename is built and unreachable | gap | done | D-55 |
| 14 | Which is true about voice — D-23, or the setup instructions | decision | done | D-56 — D-35 narrows D-23 |
