# Vendored design system

Copied from `design_system_temp` — the Cleopatra design system as supplied.

**That directory is no longer in this tree.** It was deleted once these files
existed, which is the outcome D-45 was written for: vendoring was chosen so the
product would not depend on a path named "temp". Re-vendoring means obtaining
the system again and diffing it against this directory.

**Do not edit these files to change the app.** They are the system; app-specific
composition belongs in `../app.css` and `../shell.css`. Re-vendoring should be a
visible diff, which is why this is a copy rather than a path reference to a
directory named "temp".

## Changed from the original

`tokens/fonts.css` only. The original loads Marcellus, Outfit and IBM Plex Mono
from the Google Fonts CDN; this one is self-hosted from `public/brand/fonts`.
Cleopatra runs on the owner's own machine, so a CDN font would tell a third party
every time the dashboard is opened and fall back to Times New Roman whenever the
network is down.

Outfit is a variable font and its `@font-face` declares a weight **range**
(`300 700`). Collapsing that to single values renders one instance for every
weight the UI asks for.

## What is not vendored

The React wrappers in `components/*/`, the guidelines, and the `ui_kits` demo.
The app has its own typed components; the CSS classes (`clp-*`) are the contract
between them.

## Amendments to the system as supplied

Recorded here as well as in D-45, because the next person to re-vendor this
needs to re-apply them.

1. **Fonts are self-hosted** rather than loaded from the Google Fonts CDN.
   Cleopatra is a local-first personal agent: a CDN font tells a third party
   every time the owner opens the dashboard, and falls back to Times New Roman
   whenever the network is down.

2. **`.clp-sidenav__label` uses `--text-2`, not `--text-3`.** As supplied it
   fails WCAG AA in the papyrus theme: `--text-3` on `--bg-sunken` measures
   **2.93:1** against a 4.5 floor. Dark passes at 4.77, which is why it was
   invisible until an axe run in a browser defaulting to light. `--text-2` gives
   8.67 dark and 5.42 light.

3. **The "no emoji, ever" rule is scoped to the interface.** Chat cartouches
   keep their leading glyph — a Telegram message competes for attention in a
   feed of ordinary messages, which is not the problem a dashboard has.

4. **Four status tones darkened or lightened for the soft badge.** `--soft` sets
   `background: color-mix(currentColor 11%, transparent)`, so a tone is read
   against a wash of itself — always worse than the same tone on the bare
   surface, and never the number anyone checks. As supplied: papyrus `ok` 3.94,
   `warn` 3.79, `info` 4.40; obsidian `danger` 4.01. Now `ok #356B54` (4.95),
   `warn #82591E` (4.93), `info #38617D` (5.27), obsidian `danger #CE7259`
   (4.72).

5. **`--text-3` raised in both themes.** obsidian `#847C68` → `var(--stone-300)`,
   papyrus `#8B8270` → `#686051`. The muted tone is used for timestamps, hints
   and provenance — all of which carry information, so the 4.5 floor applies. It
   was below it on most grounds in obsidian and on every ground in papyrus.
