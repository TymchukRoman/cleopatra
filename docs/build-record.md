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
| 2 | 8 | Memory and continuity | Built |
| 3 | 11 | Hands, gated | Permission-escape suite passes |
| 4 | 7 | Quality and orchestration | Built |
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
- **OmniRoute reaches no provider.** Measured, not guessed — it reports
  `degraded` and nothing depends on it.
- **The crew has never run a live frontier task end to end.** Every path is
  tested against scripted and tool-using agents, and the e2e suite drives real
  `repo_*` tools against a real git repository, but no real task has been spent
  through the orchestrator (D-44).
- **Local qwen is verified on a trivial prompt only.** The engine handshake is
  confirmed live — MCP config intact, no `--bare` — but not a tool-using run at
  40k context, which is where `LOCAL_CAPS` earns its keep or turns out wrong
  (D-42).

---

## What the building taught

Kept because each one cost real time to learn and would cost it again.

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

**One view's crash took the whole dashboard down.** An `undefined.length` during
render unmounted the tree and left a blank page — no navigation, nothing to
click, nothing naming the failure. Views are inside an error boundary now.
