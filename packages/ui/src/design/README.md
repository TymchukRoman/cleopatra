# Vendored design system

Copied from `design_system_temp` — the Cleopatra design system as supplied.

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
