# Cleopatra — Design Requirements (UI / UX)

Design requirements for every surface a human touches: the Control UI (dashboard),
WebChat, the approval cards, the onboarding wizard, and how Cleopatra presents
herself inside chat channels (Telegram, Discord). Companion to
`cleopatra-feature-blueprint.md`, `cleopatra-security-concerns.md`,
`cleopatra-decisions.md` (which records why the visual direction changed), and
`cleopatra-tech-stack.md` (which says how the effects are built).

Everything here is part of the initial release — there is no "later" tier.

---

## 1. Design principles

1. **Presence, not calm.** Cleopatra works while you're not looking, and the UI's
   job is to make that legible and alive — something is running, something is
   watching, something is thinking. She should feel *awake* when you open the tab.
2. **Luminous, but precise.** Glow is the surface; the grid underneath is exact.
   Neon over sloppy spacing reads as a template, not a product — the discipline of
   the 8px grid, the type scale, and the token system matters *more* under this
   treatment, not less.
3. **Every glow is attached to a fact.** Decoration is welcome; dishonesty is not.
   Every number on screen is real telemetry with a source you can click through to.
   No invented metrics, no numbers that exist to fill a tile.
4. **Transparency is a design feature.** What Cleopatra did, why, and what it cost
   is always one interaction away — collapsed, never hidden.
5. **Speed is part of the aesthetic.** Instant navigation, streamed responses,
   optimistic updates where safe. A beautiful UI that feels slow has failed.
6. **The cartouche outshines everything.** The one moment she formally asks your
   permission is the brightest, most deliberate object in the product. Nothing else
   competes with it.

---

## 2. Visual identity — the neon system

Grounded in the name, not in generic "AI product" styling. The reference point is
antiquity rendered in light: lapis and gold, the two pigments the actual Cleopatra's
world spent fortunes on, treated as emissive rather than painted.

**The failure mode to avoid is anonymity.** Cyan-on-purple with a glowing orb is
what every AI dashboard looks like. The discipline below is what stops this from
being one of them.

### Two emissive hues, and nothing else

- **Lapis** — `#4C6FFF` core. Cleopatra's own presence: her messages, active
  states, primary actions, the orb at rest, data strokes.
- **Gold** — `#F5C24B` core. Attention and consequence: the cartouche, quota
  pressure, anything awaiting a human.
- **Status** — success green, warning amber, danger red. Used only for status.

No third saturated hue. No cyan, magenta, or purple anywhere in the system. Two
glows used with restraint reads as designed; five reads as a screensaver.

### Effect vocabulary

Each of these is a named token, never an ad-hoc value (see §11 and tech-stack §7).

| Effect | What it is | Where it's used |
|---|---|---|
| **Aura** | Layered halo behind an element | Active nav item, focus ring, the orb, the cartouche border, primary buttons |
| **Bloom** | Large soft radial gradient on the background layer | Two per screen maximum — one lapis, one gold, at opposing corners |
| **Sweep** | Slow gradient travelling across a fill | Quota meter, progress bars, running-task rows |
| **Grid** | Faint perspective grid on the void layer | Home only, at very low opacity |
| **Grain** | Fine noise overlay, ~3.5% opacity | Global on dark theme — kills gradient banding on 8-bit panels |
| **Pulse** | One soft expansion, then still | A new approval arriving. Never loops |

**Aura goes behind, never on.** Glow is painted underneath content; the text and its
background still meet contrast on their own (§6). A halo that makes text hard to
read is a bug regardless of how it looks in a screenshot.

### The presence orb

The signature element, and the one piece of decoration that does real work: a
breathing sphere whose appearance encodes Cleopatra's actual state, readable from
across the room.

| State | Appearance |
|---|---|
| Idle | Slow lapis breath, 4s cycle, soft aura |
| Thinking | Faster pulse, inner rotation, gold flecks rising |
| Awaiting you | Gold, steady 2s pulse — matched to the cartouche |
| Failed | Danger red, **still** — stillness reads as wrong, which is the point |
| Paused / offline | Desaturated, static, no aura |

The orb is large on Home, small in the header everywhere else, and the header
instance is a live link to whatever it currently reflects.

### The cartouche

The approval card, and the most luminous object in the product. A gold aura, a
subtly rounded border echoing the oval that framed royal names, and a bloom that
lifts it off the page. Nothing else in the app may use gold aura at this intensity.

The visual escalation is deliberate and is a safety mechanism, not a flourish: an
irreversible action should be impossible to scroll past.

### Typography

- **Display — Cinzel.** Classical Roman capitals. Used *only* for the wordmark and
  major panel titles, uppercase, `0.12em` tracking, with aura. This is what makes
  the product look like Cleopatra rather than like a synthwave template.
- **UI — Inter.** 15px base, line-height 1.5, reading measure 65–75ch.
- **Data — JetBrains Mono.** Logs, code, IDs, token counts, payloads, stat values —
  anything that must be read exactly.

All three self-hosted; no CDN request leaves a private dashboard.

Scale: six sizes (12 / 13 / 15 / 20 / 28 / 44) and two weights (regular, semibold).
Bold is information — "this changed", "this needs you" — never decoration.

### Iconography

One line-icon set (Lucide), 1.5px stroke. Icons may take an aura; they may not be
mixed with emoji in the UI chrome. Emoji live in chat content only.

### Voice of the brand

Composed, precise, lightly dry. Never cutesy, never obsequious. The interface may be
theatrical; the writing may not. Microcopy rules in §10.

---

## 3. Theming — one theme

- **Obsidian is the only theme (D-148).** A light theme shipped fully designed,
  was used by nobody, and was removed: its token blocks are gone from
  `packages/ui/src/design/tokens/`, nothing sets `data-theme`, and there is no
  toggle. Design dark, once.
- **Semantic tokens only.** Components reference roles — `--surface`,
  `--text-1`, `--accent` — never raw hex, and *never* an ad-hoc `box-shadow`.
- **Contrast floors:** body text ≥ 4.5:1, large text ≥ 3:1, interactive
  boundaries and focus indicators ≥ 3:1 (WCAG 2.2 AA), verified against the
  tokens in `tests/e2e/accessibility.test.ts` and in a browser by
  `tests/e2e/axe.test.ts`.

---

## 4. Layout, spacing, typography

- **Grid & spacing:** 8px base unit (4px half-step); one scale
  (4/8/12/16/24/32/48/64) used everywhere. No arbitrary values.
- **Navigation:** left rail, collapsible to icons, **eleven destinations in two
  groups** (see decision D-20, amended three times; D-148):
  - *Overview* — Home · Chat · To do · Approvals · Tools
  - *Ledger* — Jobs · Mornings · Library · Links · Logs
  - *Settings*, pinned bottom — in the rail's **foot**, outside the scrolling
    list, beside Sign out. The two controls you reach for when a screen has gone
    wrong must never be the two the screen will not show you.

  Rows are 32px and the group label sits in an 8/4 band. On a short panel the
  middle band scrolls and the foot does not; the rail brings the active
  destination into view on arrival. `tests/e2e/rail.test.ts` measures all of
  this in a real browser — the rail's height is the sum of the rendered rows
  against a viewport, and no static check can see it.

  The active item carries a lapis aura. No nesting deeper than two levels anywhere.
- **Responsive:** desktop-first workspace degrading gracefully to tablet and phone
  (rail becomes a bottom bar; tables become cards; bloom and particle layers drop on
  small screens for battery). Nothing requires hover.
- **Density:** default comfortable; Logs offers a compact toggle. Chat is never
  compact.
- **Rows:** one `.row` layout for every list — an optional lead control, a body
  that shrinks (`min-width: 0`, which is what makes truncation fire at all),
  chips that drop away below 760px, and the actions. **At most two inline
  actions; everything else behind `⋯`.** An inline action earns its width by
  being frequent *and* by showing state. An icon control always carries a
  `label` that becomes its accessible name and its tooltip, from one string
  (D-74).
- **Page headers:** a title, the explanation behind an `ⓘ`, and the one thing
  the page makes. No screen opens with a paragraph.
- **Creating things:** one modal, reached by `+` in the topbar and by `c`
  anywhere. Pages do not carry inline creation forms.
- **Borders & radius:** one subtle border token per theme, plus a glow-border token
  for active states. Radius 6px (controls) / 10px (cards) / full (pills, avatars).
  The cartouche uses 16px.
- **Layer order**, back to front: void → bloom → grid → surfaces → aura → content →
  grain. Grain sits on top of everything and is `pointer-events: none`.

---

## 5. Interaction & UX practices

- **Every view has three designed states:** loading (skeletons mirroring the final
  layout, with a lapis sweep — spinners only for waits under 300ms), empty (one
  sentence of orientation plus the single most useful action), and error (plain
  language: what happened, what to do next; technical detail behind a collapsible
  "Details"). No view ships without all three.
- **Feedback for every action.** Controls respond within 100ms; results confirm
  visibly. Toasts use the same verb as the control: "Publish" → "Published."
- **Undo and Revert are different things** (decisions D-14) — one action, one verb,
  as §10 requires:
  - **Undo** — for what *you* do in the UI while present. Executes immediately,
    offers a 5–10s Undo, then commits.
  - **Revert** — for tier-2 actions *Cleopatra* took unattended. She reports what
    she did and attaches a **Revert** control that stays live for as long as the
    action is technically reversible, not for ten seconds. It appears on the chat
    message, the task row, and the audit entry. A 3 a.m. calendar write has nobody
    watching a toast.
- **Confirmation** is reserved for genuinely irreversible acts that are *not* tier-3
  (tier 3 goes through the cartouche instead). Destructive confirmations name the
  object — "Delete the job 'Morning digest'?" — with the destructive button in the
  danger color, never pre-focused.
- **Approval expiry** (decisions D-15): default 24 hours of *waking* time; the clock
  **pauses during quiet hours** and resumes after. Expiry always resolves to
  **deny** — there is no setting that expires into approval. The card edits itself to
  "⌛ Expired — not sent" and offers one-tap **Re-request**. A task may declare a hard
  deadline that overrides the pause, shown as an absolute time on the card.
- **Latency honesty.** Model responses stream token-by-token; long tasks show a live
  step list (what tool is running now) with elapsed time and a Stop control.
  Progress bars only when progress is genuinely measurable — the sweep animation
  indicates activity, never fake progress.
- **Keyboard-first:** every action reachable by keyboard; focus rings visible in
  both themes (2px accent + aura, 2px offset); `⌘K` command palette covering
  navigation, actions, and settings; `Esc` closes the top-most layer; shortcuts
  discoverable in the palette, never required.
- **Forms:** inline validation on blur, sensible defaults, settings autosave with a
  saved-state indicator. No Save buttons for preferences.
- **Notifications are a budget.** Per channel: decisions (approvals) push
  immediately; completions batch; FYIs land in the digest. Quiet hours are global
  and respected by every surface. Badge counts show only items needing action.
- **Interruptible everywhere.** Any running task can be paused, steered (send a note
  it picks up mid-run), or stopped with partial results — from the UI and from chat.

---

## 6. Accessibility (non-negotiable, and the aesthetic yields to it)

The visual direction is a preference. These are not.

- WCAG 2.2 AA across both themes: contrast floors (§3) verified with glow composited,
  focus order following visual order, no keyboard traps.
- Semantic HTML and ARIA labels on all controls; live regions announce streaming
  responses and task-state changes to screen readers.
- **`prefers-reduced-motion` collapses all ambient motion** — orb breathing,
  particles, sweeps, blooms, pulses — to static states. There is now far more motion
  to collapse than in a restrained design, which makes this implementation
  load-bearing rather than polite. The orb still encodes state; it just stops moving.
- Touch targets ≥ 44×44px on touch devices; hit areas may exceed visual bounds.
- Status is never encoded by color or glow alone; icons and text carry the same
  information. The orb's state is always also written in words beside it.
- All functionality usable at 200% zoom and 320px viewport width.
- Particle and bloom layers are `aria-hidden` and never contain information.

---

## 7. Motion

Ambient motion is now part of the identity, with limits that keep it from becoming
a screensaver.

- **Ambient** (continuous): orb breathing, background bloom drift, meter sweeps,
  grain. Slow — 3–8s cycles — low amplitude, GPU-composited, and paused when the tab
  is hidden.
- **Reactive** (one-shot): state changes, panel entrances, the cartouche pulse on
  arrival. 120–240ms, ease-out for entrances, ease-in for exits.
- **Nothing bounces, nothing autoplays media, nothing loops attention.** The
  cartouche pulses **once** on arrival and then holds still; a permanently pulsing
  approval is pressure styling, which §12 forbids.
- Streaming text remains the product's primary animation. Ambient motion must sit
  far enough back that it never competes with a response being written.
- Every ambient layer has an off switch in Settings, independent of reduced-motion,
  for people who want the identity without the movement.

---

## 8. Key surfaces

**Home** — the centerpiece, and the reason the visual direction exists.
Full-bleed void with two blooms and a faint perspective grid; grain over everything.
Top: the CLEOPATRA wordmark in Cinzel with aura, a live status dot, ⌘K. Left: the presence orb at hero scale with its state written beneath it.
Right: four stat tiles — **quota window consumed**, **tasks today**, **active
jobs**, **uptime** — every one real telemetry, every one clicking through to its
source. Below: the live activity rail (steps streaming from running tasks), a 7-day
run sparkline with a lapis glow stroke, and the **Awaiting you** stack where any
open cartouche sits, gold and unmissable. Footer strip in small mono: jobs run,
tokens used, failures, last sync.

Home also *is* the digest surface — the morning digest renders here as the top card
and is sent as a message simultaneously.

**Chat (WebChat + Control UI).** User messages neutrally aligned; Cleopatra's carry
a 2px lapis accent bar with a faint aura. Markdown subset (headings, lists, code,
tables). Tool activity renders as a collapsed row — "worked for 42s · 3 tools · 4.2k
tokens" — expanding to the step log. Timestamps on hover; day separators.
Cleopatra-initiated messages (heartbeat, digest) carry a provenance glyph so you
always know why she spoke.

**The cartouche (approval card).** Shows the **exact** payload — full recipient,
full text, full command — never a summary; diffs render as diffs. Buttons:
**Approve / Deny**, equal visual weight (decisions D-11 removed Edit; to change a
payload, deny and re-instruct). Deny is never dimmer, smaller, or gray-on-gray.
Shows expiry as an absolute time, her one-line rationale behind a disclosure, and
the tier and profile that produced it. Approving takes one deliberate action.
Bulk-approve does not exist.

**Jobs.** Scheduled automations as *definitions* — create, edit, pause, run-now,
and see the next fire time in your timezone. Natural-language creation lands here as
a structured job you confirm. Shows each job's recent run history and flags any job
auto-paused for being ignored.

**Logs.** Monospace, level-colored per theme, timestamped, filterable, tail-follow
toggle; correlation-ID click-through from any task row.

**Onboarding wizard — the first screen anyone ever sees.** Cleopatra starts with
nothing configured (decisions D-36), so this is the front door, not a settings
sub-page. One decision per step, progress visible, every step explaining *why*:

1. **Set a UI password.** Mandatory and first — until it exists the gateway binds
   loopback only and refuses the tailnet (D-41). This step cannot be skipped.
2. **Connect Claude** — reuse an existing machine login if `claude auth status`
   finds one, otherwise walk `claude setup-token` with its output streamed into
   the page.
3. **Pair Telegram and Discord** — each optional and independent.
4. **Calendar**, optional.
5. **Backups**, optional — point at a private state repo, or stay local-only, which
   is presented as a legitimate choice and never as an unfinished state (D-40).
6. **`cleo doctor`** with green/amber/red results.

Every step but the first is skippable, and skipping leaves that capability
`unconfigured` rather than broken. Ends by sending a first message to whichever
channel was paired — or, if none were, by saying so plainly.

**Connections.** The standing counterpart to the wizard: every credential, its
state, and how to set or replace it. Mirrors `cleo secret set` exactly (D-39).
Secret values are write-only in the UI — enterable, replaceable, never displayed
back, not even masked-with-a-reveal.

**Capability states are a first-class visual.** Every surface that depends on an
unconfigured capability shows the same treatment: the feature dimmed, one sentence
saying what it needs, and a direct link to the step that configures it. An
unconfigured Cleopatra should read as *new*, never as *broken* — no error styling,
no danger colour, no empty-state apology (decisions D-37).

**Read aloud.** Digest cards and Cleopatra's chat messages carry a small speak
control that reads them via the browser's speech synthesis. Output only — there is no
microphone anywhere in the product (decisions D-23) — so the control is a play
affordance, never a listening state, and must never render as one.

**Phone.** The dashboard is reachable over Tailscale, so the responsive breakpoints
in §4 are a primary surface rather than a courtesy: the phone view is where the
morning digest and any open cartouche actually get read.

---

## 9. Presence inside chat channels (Telegram, Discord)

- **Short first.** Lead with the answer or a ≤ 4-line summary; details behind expand
  affordances rather than walls of text. Respect each platform's formatting limits
  and degrade gracefully where markdown isn't supported.
- **Approvals as native components** — Telegram inline keyboards, Discord message
  components — mirroring the cartouche's **Approve / Deny**. Button taps are
  acknowledged by editing the original message to its resolved state
  ("✓ Sent 14:02", "✗ Denied", "⌛ Expired — not sent") so chat history reads
  truthfully after the fact.
- **Provenance markers:** scheduled and heartbeat messages are visually prefixed
  ("🕘 Morning digest") so you always know why Cleopatra spoke.
- **Emoji restraint:** functional markers only, not decoration.
- **Quiet hours** = platform-native silent notifications, non-urgent output held for
  the next digest, and approval expiry clocks paused (§5).
- **Typing indicators** during generation; long tasks acknowledge immediately
  ("On it — ~3 min, I'll ping you") instead of going dark.
- **Both channels are equal.** Telegram and Discord ship together against one shared
  channel interface (decisions D-10); neither is a degraded mirror of the other.

---

## 10. Microcopy & voice

- Plain verbs, sentence case, no filler, no exclamation inflation. Specific beats
  clever. The visuals are theatrical so the writing doesn't have to be.
- Name things by what you control, not how the system is built ("Morning digest",
  not "cron job #3"; "Connections", not "OAuth grants").
- One name per action across the whole product; the button's verb is the toast's
  verb. Undo and Revert are different actions precisely so they can keep different
  verbs (§5).
- Errors state what happened and what to do — no apology theater, no blame, no
  "Oops!".
- Cleopatra says "I" for things she did ("I drafted that — review?") and never
  claims certainty she doesn't have. Durations, token counts, and quota impact are
  stated plainly.
- Empty states direct ("No scheduled jobs yet. Create one by telling me what to do
  and when."), never mood pieces.

---

## 11. Design tokens

The tokens are the vendored design system's, in
`packages/ui/src/design/tokens/` (D-45): one `:root` block per file — colours,
shadows, spacing, typography, motion — and no second theme block (D-148).
Token names are the contract. Values may be tuned, but only through the tokens
and only with the contrast checks re-run. **A raw hex or an ad-hoc `box-shadow`
in a component is a review failure**; that discipline is what keeps the surface
coherent across two hundred elements.

---

## 12. Hard "no" list

Short by design. The original anti-pattern list was mostly aesthetic preference and
has been replaced (decisions D-17); what remains is safety, honesty, and access.

- **Dark patterns in the cartouche.** Pre-selected consent, dimmed or shrunken Deny,
  countdown-pressure styling, a permanently pulsing approval. Approve and Deny keep
  equal weight. This is the one place the aesthetic yields, without argument.
- **Numbers that aren't real.** No invented metrics, no placeholder telemetry, no
  tile that exists because the row looked empty. Every value has a source you can
  click through to.
- **Contrast below the floors**, with or without glow behind it. Unreadable neon
  is just unreadable.
- **Motion that ignores `prefers-reduced-motion`**, or that can't be turned off in
  Settings.
- **Mixed icon families**, a third saturated hue.
- **Engagement mechanics** — streaks, gamification, confetti, unread inflation,
  infinite feeds. Glow is fine; manipulation is not.
- **Chat walls-of-text** in channels; unprovenanced proactive messages.

---

## 13. Acceptance checklist

- [ ] Every token pair passes AA contrast, **with glow layers composited**;
      automated check in CI
- [ ] Every view demonstrates designed loading / empty / error states
- [ ] Full app operable by keyboard; focus visible everywhere; ⌘K palette complete
- [ ] `prefers-reduced-motion` collapses **all** ambient motion — orb, particles,
      sweeps, blooms, pulses — and ambient motion has an independent off switch
- [ ] Orb state is readable in words as well as color and motion
- [ ] Every stat tile and meter traces to a real source and clicks through to it
- [ ] Cartouche shows exact payloads; Approve/Deny equal weight; expiry shown as an
      absolute time; pulses once and holds
- [ ] Undo and Revert exist as distinct mechanisms with distinct verbs
- [ ] Screen reader pass on chat streaming, approvals, orb state, and task states
- [ ] 320px-width and 200%-zoom walkthrough completed; bloom/particle layers drop
      cleanly on small screens
- [ ] Channel rendering verified on **both** Telegram and Discord (formatting,
      native buttons, resolved-state edits, silent hours)
- [ ] Microcopy review: one verb per action, no system jargon user-side
