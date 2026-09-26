# Build record

What was built, what is still open, and what the building taught. This replaces
the three execution plans (`superpowers/plans/`) and the `ideas.md` wishlist, all
of which described work that is now done — a plan that has been carried out is a
worse description of the system than the system.

**This is a record, not an instruction.** Binding decisions live in
`cleopatra-decisions.md` and win on any conflict.

---

## Phases

All seven are built. Numbering is kept because code comments cite it
(`roadmap 5.9`), and a reference that resolves to nothing is worse than a long
document.

| Phase | Steps | What it was | State |
|---|---|---|---|
| S | 7 | Spike: learn how the runner really behaves, capture `stream-json` fixtures | Findings and fixtures kept; spike code deleted rather than promoted (D-28) |
| 0 | 14 | Skeleton, install, first run | Fresh clone → working UI with zero credentials, executed |
| 1 | 10 | Engine and boundary, read-only | Boundary, injection and canary suites pass |
| 2 | 8 | Memory and continuity | Built; the memory stores were later removed (D-148) — sessions, time and recall remain |
| 3 | 11 | Hands, gated | Permission-escape suite passes |
| 4 | 7 | Quality and orchestration | Built **except its own gate** — the rubric-and-grader loop was written, never wired, and is now cut (D-67) |
| 5 | 12 | The surface | Built |

Items cited from code:

| Item | What |
|---|---|
| 5.3 | The presence orb (Design §2) |
| 5.9 | Offline voice — `cleo say` (D-23) |
| 5.10 | Browser automation, contained and never authenticated (D-24) |
| 5.12 | The accessibility browser pass |

---

## Still open

Each needs an account, a file, or elapsed time — not code.

- **No workflow has been run against real hardware.** The engine, the runners
  and the routes are unit- and browser-tested with fake sensors; the
  pc-temperature template's WMI line and the imagegen template's ComfyUI
  endpoints have not been exercised on this machine (D-149, ledger #313).
- **No live Discord token has ever been used.** Telegram is verified live,
  Approve/Deny buttons included. Discord runs the same interface and is
  unconfigured by choice.
- **Phase 0's endurance gate is elapsed time.** Sleep is disabled (`cleo doctor`
  confirms); `scripts/soak.mjs --report` says how far along the week is.
- **Calendar needs a Google OAuth project.** Written, tested, and — since the
  D-49 audit — actually reachable: `calendar_read` and `calendar_add` are
  registered to `host-work`, and the capability is probed. Until an OAuth project
  exists it reports `unconfigured` and the tools answer `available: false`. Doing
  the OAuth dance now unblocks something, which it previously would not have.
- **Inbound transcription needs a whisper.cpp model on disk.** Same shape.
  Outbound voice works.
- **The one-off automation has never fired late.** `oneOffState` returns `due`
  for a moment missed while the machine was off, and that path is unit-tested
  and has not been watched happening (D-60).
- **The link sweep has never run against a real collection.** It is weekly, and
  the boolean-only extract is asserted by nothing but reading (D-60).
- **No capability has been seen going degraded in the wild.** The paths are unit
  tested and the band is silent on a preview where everything is merely
  `unconfigured` — which is correct, and means the alarm itself has never fired
  for real (D-57).
- **Voice notes have never been transcribed live.** The Telegram branch is
  wired and the owner check runs before the download, but no voice note has been
  sent through it and no whisper model is on this machine (D-56). Discord's
  equivalent is not built.
- **The catch-up sweep has never run against a week of real downtime.** It is
  tested, and it was watched doing the right thing on a seeded preview with two
  stale jobs (D-52). What is untested is the shape of a machine that was off for
  seven days: five jobs due at once, sequentially, on a laptop that has just
  booted.
- **ollama autostart is verified on a machine that already had ollama.** The
  `not-installed` and `given-up` paths are unit-tested and have never been seen
  live (D-51).
- **Local qwen is verified on a trivial prompt only.** The engine handshake is
  confirmed live — MCP config intact, no `--bare` — but not a tool-using run at
  40k context, which is where `LOCAL_CAPS` earns its keep or turns out wrong
  (D-42).

---

## What the building taught

Kept because each one cost real time to learn and would cost it again.

**A native module is built for one Node, and `nvm` can point at another.**
The first baseline run of the suite failed 567 tests in 57 files with one
cause: `better-sqlite3` was compiled for Node 25 (the one the running gateway
uses) while the shell's `nvm` selection was 23.5. Nothing in the repository
was wrong. Rebuilding for 23 would have broken the running gateway on its next
restart; the fix was to run the tests with the installed 25 on PATH and touch
nothing global. A dirty baseline is a finding, not a starting line (D-149).

**"Reachable from `each`" swallows the leak it exists to catch.** A repeat
body defined as everything its `each` port reaches includes a node that
`done` also reaches — which is the leak — so the leak was never reported. The
body is what `each` reaches *minus* what `done` reaches. Found by the test
that planted a leak and watched nothing happen (D-149).

**Test data can fail the rule before it reaches the rule.** Four boundary
cases named their workflow `x`, one character, and the name rule refuses one
character — so every case was refused for the wrong reason and two of them
still passed, on the presence of *a* problem. The planted-failure step
(disable the taint check, watch the cases fail) is what showed the cases were
not testing taint at all (D-149).

**An empty body with a JSON content-type is a 400 before any route runs.** A
test helper that always sent `content-type: application/json` made every
bodyless DELETE and POST look like a broken route. The header travels with a
body or not at all (D-149).

**A ceiling checked between steps is not a ceiling.** The wall clock was
tested after each node returned, so a one-minute clock over a node with an
hour's timeout ran the hour; Stop had the same shape, reaching only the two
runners that happened to listen. The fresh review caught both. The deadline
is now a timer that aborts the run's signal, the walk races every runner
against that signal, and the signal reaches `execFile` and the container —
a run settles even when a runner ignores it (D-149).

**What the row keeps is what a resume reloads.** The run row keeps the first
8 KB of each output, with the rest in the run directory; a resume that
rebuilt its results from the row handed every later template the 8 KB,
silently. Anything that trims for storage needs the untrimmed path on the
way back in (D-149).

**A global regex remembers where it stopped.** `.test()` on a `/g` regex
leaves `lastIndex` past the match, and `matchAll` starts from a copy of it.
The workflow template scan shared one global regex, so after any workflow
with a template was validated, later taint scans could start mid-string and
miss a reference, including an untrusted one reaching a script. Found only
because a calls test validated two workflows in a row. Build the regex per
scan (D-149, round 2).

**Node quotes an argument only when it has a space.** `cmd /c start "" <path>`
opened Library files, and cmd reads `&` as "and then run", so a file named
`a&calc` in a folder without spaces ran calc when the owner pressed Open.
Proven with `cmd /c echo a&ver`. A path now travels in an environment
variable to `Invoke-Item -LiteralPath`; `Start-Process` has no `-LiteralPath`
in Windows PowerShell 5.1, which `-WhatIf` showed before anything shipped.

**A pid proves nothing across a reboot, and neither does the wall clock.**
The instance lock trusted any live process with the recorded pid; Windows
reuses them, so a crash, a reboot and an unlucky pid meant no gateway at
logon and nothing on screen. The first fix called a lock older than the boot
stale, with the boot time taken as now minus uptime, and a clock corrected
forward (a dual-boot machine is enough) made a live lock look older than the
boot: two gateways, worse than none. Found by rereading the fix, shown by a
test, replaced the same day. Compare two times from one clock taken a moment
apart: the holder's creation time against the lock's own (Concerns §12).

**A cap applied before a sort keeps the wrong things.** The Library walk
stopped at five hundred files per root in directory order and sorted
afterwards, so a big vault showed its alphabetically first notes and could
hide today's. Found by a test that asked for the newest two of six.

**A socket can open before it is refused.** The gateway accepts the chat
upgrade and then closes with 1008, so the client's "never opened" branch,
which held the sign-in sentence, never ran for a real expired session. And a
browser test of the reconnect passed against the old code: landing on
`#/chat` mounts the view twice, which opens a second socket with no
reconnect at all. The test now drops the connection that is live once the
page has settled.

**Measure the model before designing around it.** The first probe of the
workflow author handed qwen3 the whole JSON schema: 12,859 tokens, 171 s, and
an answer that invented an endpoint. A one-line-per-kind brief with the
owner's real endpoints and five checked public sources was 2,614 tokens and
29–40 s, and chose the real chart feed. What the model got wrong with one
right answer (hyphenated ids, a path its endpoint already had) is mended in
code rather than sent back for another minute; only what needs judgement goes
back to it. The live run still found three things the tests did not (D-151).

**Use the thing, not only its tests.** Every workflow unit and route was
green, and eight real workflows run on the owner's PC found a dozen things
the suite could not: `cleo run` exiting 127 after a run that ended at once
(Node 25 aborts in libuv when `process.exit` lands while a keep-alive socket
is closing; setting the exit code instead ends as fast), a called workflow
handing back an if's "false", a validator that said "valid" to what the save
then refused, and `Get-Date -Format` read as formatting a disk. None was a
test gap you could have listed in advance; each needed the real graph, the
real terminal or the real screen (D-149, 2026-09-26).

**A desktop window can be tested without appearing.** The overlay host is a
WPF script, and a suite that opened real windows would put panels on the
screen of whoever ran `npm test`. It has a self-test mode instead: it builds
every panel without showing it, drives the real routes with the real token,
writes what it built and exits. For looking at a panel, it renders its own
visual to a PNG, which shows the panel and nothing behind it, where a screen
capture would have taken the owner's other windows too (D-150).

**The fail-closed toolset assertion caught a real leak.** Four CLI tools that no
capture contained and no deny list had named. The check that seemed paranoid was
the one that paid.

**Twice, a path resolved against `process.cwd()` silently disabled a security
control.** Anchor paths to their module.

**A promise about a container is not a property of a container.** The spec test
confirmed "one explicit writable volume" for weeks while that volume was owned by
root and unwritable. It happened again with the browser: `cleo-browser` had an
image, an agent and a profile, and had never been run — Chromium cannot start
without a writable `/tmp` and died before rendering anything.

**A checklist audits what somebody remembered to add to it.** The audit reported
"0 built but unwired" for as long as the browser was unreachable, because it had
no line for the browser. Its sweeps are now *derived* from tables the product
declares — sandbox images, profile tool lists, navigation destinations — so a new
image, tool or screen comes under audit whether or not anyone remembers.

**Typecheck the UI.** Vite strips types with esbuild and does not check them.
Half the product went unchecked until 2026-08-24, and the first run found a
component reference deleted three commits earlier: the sign-in screen had been
throwing a `ReferenceError` for anyone signed out.

**A test whose target can be deleted without it noticing is decoration.** Two
spacing checks spent Playwright's full timeout finding an element that no longer
existed, then measured the wrong view and reported green — for 30s each, twice,
because the click was wrapped in `.catch(() => {})`.

**A message describing a mechanism that does not exist is worse than no message.**
The quota governor said it was "keeping 30% in reserve" for months. There was no
reserve: the field appeared in the interface, the constructor and the string, and
in no comparison anywhere (D-09).

**A mechanism that reads its own process's history cannot see the past.**
`healthOf` asked croner `previousRun()` — the last time *that object* fired,
`null` for one built at boot. Every job read as healthy for one interval after
every restart and a weekly job for a week, so the overdue badge was wrong
exactly when the owner had most reason to trust it. Worse, the catch-up sweep
written to use it runs *at boot*, when every cron is freshly constructed: it
would have found nothing, every time, forever. It was caught by seeding a
thirty-day-stale job into the preview and noticing the screen stayed calm.

**The clock is an input.** The first `isOverdue` took a `now` argument and then
read the wall clock anyway, through `nextRun()`. Its tests passed because "now"
in the test and "now" on the machine were the same afternoon; they would have
started failing the next day. A pure function that consults a global is not
pure, and its test suite has an expiry date nobody wrote down.

**A feature can expose a bug without introducing one.** Chatting began opening
a cmd window per run, and the change that "caused" it had touched nothing in the
spawn path. `buildSpawnOptions` had never set `windowsHide`, and it had never
mattered: she was always started from a terminal, and the child inherited that
console. Start-at-logon runs her detached, which on Windows means *no* console —
and a console-less parent spawning a console app makes Windows create a visible
one. Nine other spawn sites already set the flag. The one that did not was the
one that runs on every single chat (D-54).

**The decision you are about to overrule may already have been overruled.**
Three documents told the owner to install a whisper model; `Transcriber` was
referenced by one file and wired to nothing. D-23 and blueprint §9 both read as
"no speech-to-text", so deleting the code looked obviously right — and D-35
[resolved] had already narrowed D-23 in as many words. The stale document was
the blueprint, not the code. Reading the *later* decision before acting on the
earlier one is the whole of the lesson (D-56).

**A capability with no way to reach it fails the same way a broken one does.**
A scan found fourteen: undo reachable only from chat, steering with two server
entry points and no screen, endpoints with a full API and no page, a credential
that could be written and not removed, a watch that could only be deleted. Each
had passing tests. The rule already written here — *a mechanism is not finished
when it works, only when something calls it and a surface shows it* — had been
applied to features and never to the affordances around them (D-55).

**A control that is present and errors is worse than one that is absent.** The
new credentials list offered "Remove" on `ui.password`, which the server refuses
by design. Caught by opening the screen, not by a test — the same way the
`cleo-browser` image was caught.

**The alarm you build for one kind of failure is not the alarm for all of them.**
Jobs watched themselves, watches watched themselves, and capabilities — the
layer *underneath both* — watched nothing. Docker stopping surfaced days later
as broken watches, which is the symptom reported as the cause. Written the day
after adding an attention band that covered jobs, watches and the pause, and
left capabilities out of it (D-57).

**A comment claiming two things cannot disagree is not a mechanism.** `keys.ts`
said the `g` table was "derived from the same source the help sheet renders".
They were two literals side by side; adding seven destinations to one made the
help sheet advertise keys that did nothing. The fix is one line of derivation
and a test — but the comment had been standing in for both.

**The third one was found by looking for the second one.** `setupHref` was
removed because it was computed and drawn nowhere; the sweep that found it was
then run across every wire type and found `checkedAt`, which times the request
and calls it the check. Neither was hurting anyone yet. Both would have, at the
moment somebody rendered them and believed the name (D-55, D-59).

**A ledger that claims undone work is worse than no ledger — and it happened
twice.** Fourteen rows were marked `done` in one pass; one of them, the
people-and-places namespace, had not been written. The next scan found a second:
row 32, watch time windows, marked `done` with a note describing row 36's work.
Both were caught by re-reading, not by any test, and both went back to `open`
with the reason. Bulk-marking rows from memory at the end of a session is the
mechanism; the fix is that a row is marked by the change that does it. The
statuses are the only thing making `docs/tasks.md` different from the `ideas.md`
that was deleted; a single false `done` removes that difference.

**A change that fixes one surface can break its neighbour.** Excluding paused
trackers from `open()` was right for the sweep and silently removed paused
watches from the screen that would resume them. `watches()` now builds on
`all()` for exactly that reason (D-60).

**The newest code is the best place to look for defects.** A scan run the day
after fifteen items shipped found five bugs *in those fifteen items* — a false
schedule sentence, a Resume that did nothing, and three routes with no way to
reach them, all written while fixing exactly those shapes. Fresh code has the
most seams nothing has crossed yet; a scan that treats it as trusted ground is
looking everywhere except where the bugs are (D-62).

**A field is not added until every reader of it knows.** `paused` was filtered
in `open()` and ignored by `due()`, so a held reminder went on firing from a row
that had vanished off the screen. `outcome` was written to a column nothing
sent. Both were added carefully, with the neighbouring reader left untouched —
and the same mistake had already been caught once, for `watches()`, in the same
commit. Grep for every caller of the thing you are filtering, not just the one
you are looking at (D-64).

**A rule that has to be applied by hand will be forgotten by hand.** D-63 said a
deliberately slow test states its own budget, and it was applied to the one file
where the problem had surfaced. It came back twice more, each time as a timeout
that read like a broken feature. The rule was right and its scope was wrong: the
budget belongs in the config, where the slowness is (D-65).

**Making something visible is half a feature.** D-60 and D-64 surfaced a dead
link and a watch's last value, and neither could be corrected — the repair was
delete and re-add, losing the tags and the history. Seeing a problem you cannot
fix is worse than not seeing it, because now you know.

**A decision can describe a mechanism that does not exist, exactly like code
can.** D-06 said restore-from-clone was a `cleo doctor` check; there was no such
check, and no restore path at all. The backup had been running for months,
writing an encrypted snapshot nothing could read. The prose-against-mechanism
probe was only ever pointed at source comments — the decisions doc needed it
more (D-68).

**Scanning your own recent work has diminishing returns.** Three scans in a row
hunted the previous scan's code and kept finding week-old mistakes. The fourth
probed modules no scan had touched and found the grader wired to nothing and the
backup unrestorable — both older, both larger. Rotate the target.

**A control stated about content has to be carried through to transport.**
`http_request` was careful about the response body — delimited, labelled
untrusted — and followed redirects, so the address it fetched was not
necessarily the one the owner registered. The reasoning was right and stopped
one layer short (D-69).

**A script written to fix a problem does not fix it until something runs it.**
`build-images.mjs` describes the exact failure it was written for — a fresh
clone with every sandboxed capability quietly broken — and no setup step,
package script or document ever called it. The networks were worse: declared in
a compose file, called "the security model" in its own header, created by
nothing at all. Both were present here only because someone made them by hand
once (D-70).

**Assert every anchor, or the edit that did not apply looks like the edit that
did.** Half of the network work above silently failed to land because a string
replace did not match and nothing checked. It was caught by deleting a real
network and watching the script not recreate it — running the thing, not reading
the diff.

**One view's crash took the whole dashboard down.** An `undefined.length` during
render unmounted the tree and left a blank page — no navigation, nothing to
click, nothing naming the failure. Views are inside an error boundary now.

**A guard that stops you and makes you write down why is worth more than one
that passes.** `skills-subagents.test.ts` asserts the exact list of methods on
`SkillLibrary`, so any addition fails until someone comes to that test and
explains it. Adding `write` broke it, exactly as designed, and the paragraph
that unblocked it is now the clearest statement in the tree of where the line
between "the owner writes a playbook" and "a playbook arrives from elsewhere"
actually sits (D-72).

**Fixtures answer questions about the engine that guessing cannot.** Forking a
conversation turns entirely on what `--resume` does to a session id, and the
answer was already on disk: `long-stream` and the `resume` capture taken from it
report the *same* id, so resuming continues one session rather than branching
it. Two conversations sharing a session key would have interleaved into one
upstream thread — a bug that only shows up as a conversation quietly containing
someone else's turns. It cost one `grep` (D-72).

**"Last seen" is not "last request".** The dashboard polls on a timer whether or
not a person is at it, so a brief that measured absence from the last request
would never have appeared once. The signal that means a person did something is
a *mutating* request; reads are the poll (D-72).

**A shell heredoc ate a backslash and the regex matched nothing.** `new
RegExp(\`\b(...)\b\`)` arrived in the file as a backspace character, so
"friday at 9" fell through to the bare-clock rule and landed a day early — no
error, no warning, a plausible wrong answer. Regex literals do not have this
problem; a fixed-clock test is what caught it (D-72).

**The finalize pass caught a false claim written in the same session as the
pass that catches false claims.** D-72's `seen.at` hook, the decision entry, and
the finalize skill itself all said the dashboard "polls on a timer, so last
seen would always be four seconds ago". It does not poll: `useResource` fetches
once per mount, live updates arrive over one `EventSource`, and the two
`setInterval`s tick a clock for relative times and fetch nothing. The *design*
was right for a better reason — a read can be a reconnect or a remount with
nobody in the chair, and a write cannot — but the sentence was the D-09 shape
exactly. Verify a claim about a mechanism against the code that implements it,
not against a plausible memory of it.

**Two static checks read comments as code, and one of them hid the other.** A
new test asserting every `var(--token)` resolves went green for the wrong
reason: the comment recording the fix mentioned `--surface-1`, and the naive
scan counted that as a definition. Fixing it exposed the same flaw in the
existing token-discipline check, where a comment citing "ledger #107" parsed as
a three-digit hex colour. Strip comments before parsing a stylesheet — and when
a probe's own fix makes it pass, check *why* it passed.

**An undefined CSS custom property fails silently and completely.** No warning,
no fallback: the declaration is dropped and the element renders with nothing.
`.act-reversible` asked for `var(--surface-1)` when the scale is `--surface` /
`-2` / `-3`, so Undo shipped with no background and nothing — type, build, or
review — had an opinion. `ui/test/tokens.test.ts` now fails on any `var()` with
no fallback naming a token nothing defines.

**The one growing table an untrusted profile can write to had neither control
its neighbours have.** `offer_options` is in `web-research` by design, and
`option_sets` joined neither the weekly retention sweep nor any ceiling. The two
halves are not the same mechanism: answered shortlists age out on the shared
cutoff, and unanswered ones are *capped* rather than pruned, because an
unanswered shortlist is a question and a timer that deletes questions is worse
than a table that grows.

**A guard is worth more when it stops you than when it passes.** Three did, in
one scan: a new destination with no keyboard route, a gold `primary` button in
the file the design contract keeps filled buttons out of, and `putTracker`'s own
comment warning that a field added to `Tracker` and not to the mapper is
silently never stored. All three were complied with rather than relaxed (D-73).

**Two routes with the same path is a boot failure, not a silent winner.** A
second `/api/watches/:id/history` — added without checking whether one already
existed — made Fastify refuse to start and three e2e suites fail. Merging the
aggregation into the original was the right fix and left one request where there
would have been two disagreeing ones.

**A hash answers "did it change" and nothing else.** Storing two counts beside
it turned "something is different" into "twelve lines added", and cost nothing
at the boundary because a count is computed here. The general lesson: when a
control forbids carrying content, carry a *number about* the content instead —
it is usually the part that was actually useful.

**A gate that destroys the data it was gating is the wrong shape.** The first
voice profile returned zeros for a sample too short to trust, throwing away the
measurements along with the confidence in them. Measure always; report
sufficiency separately.

**The shell mangles `\b` and `\n` inside heredocs, and it will keep doing it.**
Six more regexes and three string literals were silently corrupted this scan —
a `\b` becomes a literal backspace and matches nothing, a `\n` becomes a real
newline and breaks the parse. The parse errors are cheap; the backspaces are not,
because the code still compiles. Named constants (`NEWLINE`, `LINE_BREAK`,
`NAMED_DAY`) and a sweep by character code after each batch are the only
reliable defences.

**A layout bug hides in the gap between two "obviously fine" rules.** The rail
had no overflow rule and `.app` hid its overflow, which is unremarkable in both
files. Together they meant the twenty-first row was not scrolled but deleted from
the screen, and `margin-top: auto` on the foot made **Sign out** the first
casualty — so the failure mode was "the owner cannot leave the screen they are
stuck on". The general shape: when a container hides overflow, every descendant
that can grow is its problem, and nothing in the descendant's own file says so.

**A visual guard must measure against the box that clips, not the box that
contains.** The first version of `tests/e2e/rail.test.ts` compared each row to
the rail and passed with twelve pixels hanging off the list — because
`getBoundingClientRect` reports where an element is *laid out*, and a row hidden
by a scroll container is laid out exactly where it would be if nothing hid it.
The bug was invisible until a twenty-first destination was planted deliberately
to make the guard fail. **Plant the failure.** A guard written against a bug you
have already fixed has never been observed to fail, and this one would have
shipped as decoration.

**The stale number in a document is the one nobody re-reads.** Design §4 said
"eight destinations" while the rail carried twenty, and it also said "Settings,
pinned bottom" — which had never been true in the code. Two claims, both written
once and never checked, and the second described exactly the control that went
missing. A specification that is not tested decays into folklore at the rate the
product changes.

**A design system you do not use is a design system you do not have.** The
tooltip, the icon button and the overflow menu had shipped in
`design/components.css` from the day it was vendored, and appeared in no `.tsx`
in the tree. Meanwhile every list row spelled its actions out as text buttons
and the worst of them carried five. Nobody decided that; it happened because
`clp-btn` was the first thing anyone reached for and it always worked. Worth
grepping a vendored stylesheet for what it offers that the app has never once
asked for.

**Replacing text with a glyph fixes the width and introduces the classic
failure.** A button that reads "Delete" needs no help; a bin icon needs an
accessible name, and the name and the tooltip must not be allowed to drift.
`IconAction` takes one `label` and uses it for both, which is not a convenience
— it is the only version of the component in which the two cannot disagree.

**An explanation is read once and read past forever.** Eleven screens opened
with two or three lines saying what they were for, and between them they pushed
the content below the fold on a laptop. The fix is not deletion: it is an `ⓘ`.
The paragraph is still there for the first visit and costs nothing on the four
hundredth.

**A regex over a stylesheet is not a refactor.** Culling the CSS for markup that
no longer existed took two rules with it that were still in use, because the
pattern matched a selector that shared a prefix. Found by grepping the `.tsx`
for every class the cull reported removing. Any bulk deletion needs that second
pass — the confidence of "I checked it was dead" is exactly what makes the
mistake invisible.

**Deleting a form deletes everything the form had learned.** The endpoint form
and the watch form each carried a "try it" probe added by a later decision
(D-68, D-62). Neither was in the list of things being moved; both would have
gone quietly, and their absence would have read as a feature that never existed
rather than one that was removed. Before deleting a component, list what it
does rather than what it is for.

**A parser that acts on its own guesses has permanent mistakes.** "Just say it"
returns proposals and the screen renders them. That single decision is what
makes a heuristic parser safe to ship: everything it gets wrong costs one click,
and the one thing it must never do — invent a date — is visible on the row that
would have carried it.

**A comment that records what was true becomes a lie at the speed the product
changes.** `chooseProvider` read a literal whose comment said "only the
subscription is configured today". That was true when it was written and stopped
being true when the local engine shipped, and nothing connected the two — so a
machine with no Claude at all refused every chat while Settings correctly
reported ollama as ready. The dangerous comments are not the wrong ones; they
are the ones that *were* right and quietly stopped being.

**Two mechanisms that decide the same thing will disagree.** `pickEngine`
decided what would answer; `chooseProvider` decided whether anything could
start. Neither was wrong on its own. The fix was not to make them agree but to
make there be one question: the gate is now asked about the engine that was
already chosen.

**An audit is only as good as the names it greps for.** The third search for
missing `windowsHide` reported the tree clean while `speak.ts` spawned
PowerShell through `const run = promisify(execFile)`. The guard that replaced it
follows what a file imports from `node:child_process` and the local names it
binds them to. Any "I checked every call site" is worth the question: *what
would a call site look like if it had been renamed?*

**Making a probe lazy can expose the placeholder it was hiding.** The voice
capability's initial value was `degraded: "checking…"`, which was invisible
while an eager probe replaced it within a second. Moving the probe to first read
made that value the answer — and Home reads `degraded` as a problem, so the
dashboard opened with "Voice has stopped working". A placeholder is a value that
will be shown eventually; picking one that is merely plausible is picking a bug
with a delay on it.

**A control whose job is to show a state must read that state.** The pin button
started every mount at `idle` and only learned otherwise by being pressed, so a
pinned item showed "Pin" and pressing it removed the pin. It fetched the list on
click and discarded it. If a control renders differently depending on something,
it has to read that something before it renders — not when it is used.

**An ornament that makes a claim is a bug wearing a costume.** The topbar's
civil date is arithmetic, and arithmetic in a decoration is the kind that can be
wrong every single day without anyone checking — nobody audits a flourish. The
first test anchor written for it said Coptic New Year 1740 fell on 11 September
2023, which is what most sources repeat; the implementation said the 12th, and
the implementation was right, because 2023 precedes a leap year and the year
before a leap year starts a day later. **The decoration was more rigorous than
the source.** Anything decorative that computes needs the same tests as anything
that does not.

**A gauge must never be given a number nobody measured.** The nilometer wanted a
fraction, and the obvious move was to derive one from the quota window. The code
already had the answer, in a comment on the plain dot beside it: the stream
carries a status and a reset time and *deliberately not a percentage*, and
inventing one was the mistake the dot existed to undo. The gauge reads three
heights instead. A picture asserting precision the data does not have is worse
than a word, because nobody argues with a picture.

**A repeated ornament is only ornament while you can still see what one of them
is.** The khekher frieze at a 10px tile was a row of tick marks; at 22px it is a
bundle of reeds. The same drawing, and the difference between a border and dirt
on the screen. Repeats have a floor, and it is bigger than it looks in the SVG
editor.

**A component that renders nothing for a bad input is right, and is exactly why
it needs a guard.** `GlyphMark` returns null for an unknown sign, because a
missing flourish must never be a blank screen. That also means `mark="wedjatt"`
would be invisible forever — no error, no warning, just a slightly plainer empty
state than intended. Same shape as the token test next door: a name that
resolves to nothing is invisible in review, invisible to the type system, and
visible only to whoever opens that screen in that state.

**Photographing a thing is a way of using it.** The engine popover surviving a
navigation had presumably been true since it was written, and was found because
a screenshot script opened it, navigated, and caught it sitting over Settings.
Nobody had noticed because nobody had *watched* the app do two things in a row.

**The migration list is the feature log, and nothing else in the tree is.** A
survey of what this product was missing inventoried the nav, the tools, the jobs
and the capabilities, and got nine features wrong — every one of them shipped,
every one of them documented in a `store.ts` migration comment saying what had
been missing and why it was added. Forty-five migrations, each with a paragraph.
It is the only place where every shipped feature wrote down what it replaced,
and it costs one `awk` to read. Any question of the form "do we have X" should
start there.

**A false absence outlives a false alarm.** The scan skill has said this for
three rounds and it took committing the error at scale to feel it: "this is
broken" is corrected the moment somebody opens the file, while "this is missing"
survives review, survives planning, and is only discovered by the person who has
already built the second copy. The asymmetry is not a nicety — it is the reason
verification belongs *before* the list, not after it.

**Two halves that never met is a whole class of gap.** The most valuable things
built this round were not features so much as joins: the check-ins had never
been read against the activity record, and the per-run cost had never been read
against the thing that spent it. Both halves had existed for months. When
looking for what to build, "what does this product already hold twice over
without ever putting the two together" is a better question than "what does it
lack".

**A gauge must be handed a reading, not a number to convert.** Repeating D-77's
lesson because it came up again the same week: the spend report cannot treat an
unpriced local run as free, and the only way to guarantee that is to never let
`null` and `0` meet. Runs, priced-runs and total travel as three fields, and the
formatter that prints "not priced" is shared, because three formatters is three
chances to print `$0.00` for something nobody was charged for.

**A limit a person is told about has to be the one that actually fires.** Image
capture got a 12MB ceiling with a readable message, behind a 16MB request body —
and base64 is four thirds of what it encodes, so the body limit capped the
decoded image at exactly 12MB and the readable message was unreachable. Every
oversized photograph would have died at the socket with an error about bytes.
Two limits on the same thing need a *gap* between them, or the inner one is
decoration.

**An opacity on top of a colour chosen to just pass is a contrast bug with an
extra step.** `--text-3` was raised in both themes specifically so the muted
tone clears 4.5:1, and `.artifact__path` multiplied it by .8. Nothing about that
line looks like a colour decision, which is exactly why it survived — the fix
for the palette did not think to look for the places that modify it afterwards.

**A test that writes outside its temp directory fails somewhere else.** A
capture test left a daily note in the real workspace; the *accessibility* suite
then listed it in the Library and tripped a contrast check three files away.
The bug it found was real and pre-existing, which is the only reason this reads
as luck rather than as a lesson — clean up what you write, and prefer a fixture
directory to the one the product actually uses.

**Choose the character that needs no escaping.** A backslash inside a SQL string
inside a TypeScript string, in a file edited through a shell, was silently
turned into something else twice in one session — once in `watcher.ts` and once
in `store.ts`, and on the first occasion it happened again *inside the comment
explaining the hazard*. The fix is not more care. It is picking `~` as the LIKE
escape and `String.fromCharCode(10)` for a newline, so there is nothing for any
layer to mangle. When a value has to survive three parsers, choose one that
looks the same to all of them.

**A record made in one place can check prose written in another.** The deep
research feature (D-100) works because the report and the list of pages opened
come from different sides of the D-02 boundary: one is prose written by a
profile reading the open web, the other is written by `fetch_page` on the host
as it runs. Holding them against each other is arithmetic, and it catches the
one failure a model cannot report about itself — a citation to a page it never
opened. The general shape is worth remembering: **where a component cannot be
trusted to describe its own behaviour, look for a record of that behaviour made
somewhere it could not influence.**

**Two features about "what changed" both had the same bug, ten decisions apart.**
`memory/proposals.ts` compares line *n* with line *n*, and the watch readings
chart spaced points by index. Both are the same mistake: **treating position as
if it were meaning.** Insert one paragraph and every line after it reports as
changed; check a page forty times in an afternoon and a fortnight of silence
draws the same width. Neither was wrong about its own arithmetic and both were
wrong about the document.

**A function is where a security control belongs; a route handler is not.** D-100
put page-derived prose into a draft, and by the time it is on screen a draft
looks exactly like the owner's own writing — so revising one is an
ordinary-looking action that would hand untrusted text to whatever profile the
router picked. Written as a conditional inside the route it would have been
correct and untested. Written as `reviserFor()` it is asserted in the boundary
suite, where a future profile gaining `hostExec` fails the build.

**The heredoc truncates around 178 lines.** Two long shell heredocs in one
session were silently cut mid-content, producing `unexpected EOF while looking
for matching quote`. This is the same family as the escaping hazard above and
has the same answer: for anything long, write the file directly rather than
pushing it through a shell.
