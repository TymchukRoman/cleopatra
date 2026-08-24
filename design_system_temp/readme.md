# Cleopatra Design System

Design system for **Cleopatra**, a premium modern SaaS app (fictional product fiction: contracts, treasury, council management). Direction: *Ancient Egyptian royalty × modern luxury × minimalist product design* — regal, sophisticated, mysterious, minimal. Principles: modern first, Egyptian second; luxury through restraint; symbolism over decoration; gold as accent, never overload.

**Sources:** built from a written brief only (pasted in chat). No codebase, Figma, fonts, or logo files were provided. Fonts load from Google Fonts CDN; the brand mark was designed here because the brief explicitly requested a brand identity.

## Content fundamentals
- Voice: calm authority. Short, declarative sentences. Second person ("Your council awaits"). No exclamation marks, no emoji, ever.
- Casing: sentence case everywhere — headings, buttons ("Save changes", "Draft contract"), tabs. ALL-CAPS is reserved for tiny labels (`.clp-caps`) and the wordmark.
- Product nouns carry the theme quietly: Ledger, Treasury, Council (team), Oracle (AI insights), Scribe/Consul/Sovereign (plan tiers), "seal" (confirm). The chrome copy stays plain SaaS: Settings, Notifications, Export, Cancel.
- Numbers and dates in IBM Plex Mono with `tnum`: `$2,847,210.44`, `24 Aug, 14:32`, `12 Sep 2026`.
- Empty states: one calm sentence + one action ("Contracts you draft will appear here.").
- Flavor is allowed one wink per screen (e.g. "Alexandria · Est. MMXXVI"), never in functional copy.

## Visual foundations
- **Themes:** dark obsidian is primary (`:root`); light papyrus via `[data-theme="light"]`. Both warm-tinted, never pure black/white.
- **Color:** obsidian charcoals for backgrounds; ivory→stone text ramp; **royal gold `#C2A05A`** is the single accent (brushed gradient `--gold-brush` on primary buttons). Nile blue, faience turquoise, terracotta are supporting accents used sparingly; terracotta doubles as danger. Semantic ok/warn/danger/info are desaturated, theme-adjusted.
- **Gold budget:** one gold-filled element per view (the primary action). Everything else gold appears as text, hairlines, or 10% washes.
- **Type:** Marcellus (display serif, brand + hero moments, `.clp-display`; wordmark = uppercase + `.32em` tracking via `.clp-brand`); Outfit (all UI, 300–700); IBM Plex Mono (data). Body 15px/1.55.
- **Spacing:** 4px scale (`--sp-1…12`), generous whitespace, 1200px content max, 264px sidebar, 64px topbar. Compositions symmetric and architectural.
- **Radii:** 2–12px mostly (`--r-sm` 4 for controls, `--r-lg` 12 for cards); `--r-xl` 20 rare; **chamfer 12px** cut corners for the signature Cleopatra frame.
- **Cleopatra frame** (`Frame` / `.clp-frame`): 1px gold-gradient border + chamfered top corners (pylon silhouette). Reserve for one premium moment per view.
- **Borders:** 1px ivory-alpha hairlines (`--border-1/2/3`); gold border at 50% alpha for focus/premium; gradient gold hairlines (`--line-gold-fade`) as dividers and card top-lines.
- **Shadows:** warm, soft, low (`--shadow-sm/md/lg`); gold glow only for focus ring (`--glow-gold`) and primary-button hover (`--glow-gold-soft`). No colored drop shadows.
- **Backgrounds:** flat surfaces; optional 5% noise texture (`.clp-texture`) on hero/brand panels only. No photos, no gradients except the gold brush and faint gold washes.
- **Hover:** surfaces get 4.5% ivory wash (`--hover-wash`); outlines warm to gold; cards lift 2px + shadow-md. **Press:** 1px translate down, gold darkens to `--accent-down`. **Focus:** 2px gold ring, always visible.
- **Motion:** slow and ceremonial — 150ms micro / 280ms state / 480ms entrance / 900ms ceremonial; `--ease-out (.22,1,.36,1)`. Entrances rise 8px + fade (`clp-rise`); loading = water flow (`clp-flow`) or light sheen (`clp-sheen`). No bounces, no spins except spinners.
- **Transparency/blur:** topbar (86% bg + 12px blur) and modal scrim (62% + 6px blur) only.

## Iconography
- UI icons: minimalist 24px-grid stroke icons, 1.75px stroke, round caps — Lucide-compatible style. The kit's set is hand-authored inline SVG in `ui_kits/app/icons.jsx` (`window.ClpIcons`); for new icons use [Lucide](https://lucide.dev) at `stroke-width:1.75`.
- Motif glyphs (`assets/motifs/`: sun, lotus, eye, pylon; 1.5px stroke, drawn in gold) are **decorative accents only** — empty states, brand panels, premium frames — never functional UI icons.
- No emoji, no icon fonts. One unicode glyph in use: ◆ as breadcrumb separator.
- Assets: `assets/mark.svg` (sun-over-Nile mark), `app-icon.svg`, `favicon.svg`. No real-world logo existed; the mark was designed per the brief.

## Accessibility & responsive
- Text ≥12px; body 15px. Ivory-on-obsidian ≥ 12:1; gold-300 text on obsidian ≥ 7:1; `--on-accent` on gold ≥ 8:1. Focus ring never removed. Hit targets ≥32px desktop, 44px touch.
- Breakpoints: sidebar collapses to icons <1100px, drawer <760px; stat grids 4→2→1; settings grids 2→1. (UI kit demonstrates desktop 1440.)

## Index
- `styles.css` — global entry (imports everything below)
- `tokens/` — colors, typography, spacing, borders, shadows, motion, base element styles, fonts
- `components/` — React primitives + per-group showcase cards:
  - `actions/` Button, IconButton · `forms/` Field, Input, Textarea, Select, Checkbox, Radio, Switch, Slider, DateInput · `feedback/` Alert, Toast, Badge, Tag, Tooltip, Progress, Spinner, Skeleton, EmptyState · `navigation/` Tabs, Breadcrumbs, Pagination, SideNav, TopBar · `surfaces/` Card, Frame, Modal, Menu · `data/` Avatar, Stat, Table, Chart
- `guidelines/` — specimen cards (colors ×6, type ×4, foundations ×5, brand ×3)
- `ui_kits/app/` — interactive app recreation (login → dashboard → settings)
- `assets/` — mark, app icon, favicon, motif glyphs
- `SKILL.md` — agent skill entry point

**Intentional additions:** none beyond the brief; the brief itself enumerated the component inventory. Chart is intentionally minimal (bar/line only).

**Caveats:** fonts are CDN stand-ins chosen for the brief's direction (Marcellus ≈ monumental Trajan-like serif; Outfit = geometric sans; IBM Plex Mono for data) — swap in licensed brand fonts by editing `tokens/fonts.css`. All product content (names, numbers, plans) is fictional demo copy.
