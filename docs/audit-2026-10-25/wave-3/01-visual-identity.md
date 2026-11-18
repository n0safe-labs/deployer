# 01 — Visual identity

Scope: `vendor/packages/ui/src/styles/globals.css` (the only global sheet), the shadcn primitives the
app imports, `apps/web/src/app/layout.tsx`, shared dashboard primitives. Builds on wave-1
`01-design-system.md`; assumes the wave-2 route cut.

## The direction: **Bench Instrument**

The console is a measuring instrument, not a website. The chassis is matte and hairline, the data is
the lit part, one lamp at a time tells you the state. Nothing glows unless it reports something. That
sentence decides each disagreement below.

1. **Hairline chassis, no glass at rest.** 1px low-chroma border; translucency only for layers that float.
2. **One lamp per surface.** One saturated fill per viewport region; saturation is signal, not decoration.
3. **Figures are read, identifiers are scanned.** Numbers: display face, tabular figures. Ids and tags: mono.
4. **State is never a hue you must remember.** Every colour is paired with a word, and nothing moves
   unless the data moved.

### Palette

Keep the identity that exists — 295° chassis, 304° accent, five status hues — and spend it more carefully.
The defect is the chroma budget: dark neutrals carry `0.045–0.050` chroma, so the chassis is purple *and*
the status hues lose separation. Cut it ~3× and the lamps work.

| Role | Light | Dark | Notes |
|---|---|---|---|
| `--background` | `oklch(0.962 0.008 295)` | `oklch(0.130 0.015 293)` | chassis |
| `--card` | `oklch(0.988 0.005 297)` | `oklch(0.175 0.014 294)` | one step above bg, never glass |
| `--foreground` | `oklch(0.205 0.030 292)` | `oklch(0.930 0.014 296)` | |
| `--muted-foreground` | `oklch(0.470 0.030 292)` | `oklch(0.720 0.026 296)` | AA on card |
| `--border` | `oklch(0.885 0.012 293)` | `oklch(0.285 0.012 294)` | hairline, always 1px |
| `--control-border` | `oklch(0.620 0.030 293)` | `oklch(0.500 0.030 294)` | 3:1, WCAG 1.4.11 |
| `--primary` | `oklch(0.530 0.200 304)` | `oklch(0.735 0.180 305)` | interaction only |
| `--status-live` | `oklch(0.480 0.130 152)` | `oklch(0.790 0.145 156)` | unchanged |
| `--status-pending` | `oklch(0.490 0.115 68)` | `oklch(0.825 0.135 82)` | unchanged |
| `--status-danger` | `oklch(0.530 0.200 22)` | `oklch(0.770 0.145 20)` | unchanged |
| `--status-busy` | `oklch(0.510 0.145 252)` | `oklch(0.770 0.125 246)` | unchanged |
| `--status-idle` | `oklch(0.430 0.045 292)` | `oklch(0.750 0.034 296)` | unchanged |
| `--mesh` | `oklch(0.600 0.120 185)` | `oklch(0.780 0.140 185)` | membership only |
| `--leader` | `oklch(0.700 0.145 65)` | `oklch(0.800 0.150 70)` | role marker, not status |
| `--terminal-bg` | `oklch(0.130 0.015 293)` | `oklch(0.085 0.012 293)` | logs always dark |

The five `--status-*` stay verbatim: contrast-tested, correct in both themes, 96 call sites.

**Environment is not a status.** `production` borrows `--status-danger` today, so "Production" and "Failed"
are the same red (wave-1 open question 4). An environment is a place, not a verdict: mono uppercase chip
(`PRD`/`STG`/`DEV`), neutral hairline, weight 600 for prod.

**Charts use the status family.** `--chart-1..5` is a lavender ramp whose series are indistinguishable;
alias them to `live / pending / busy / mesh / idle`.

### Type — three roles, two files

Two faces, not four: **Space Grotesk** display, **Geist** body, **JetBrains Mono** mono. Inter goes — it is
declared twice (`:root`, `.dark`), which is why F6 cannot decide which face renders; `--font-serif` goes too.

| Role | Face | Size / line | Weight / tracking | Applied to |
|---|---|---|---|---|
| `display-1` | Space Grotesk | 28 / 1.15 | 600 / −0.02em | page title, one per page |
| `display-2` | Space Grotesk | 20 / 1.2 | 500 / −0.01em | figure values, queue items |
| `title` | Space Grotesk | 15 / 1.35 | 600 / 0 | panel and table headings |
| `body` | Geist | 14 / 1.55 | 400 / 0 | prose, form labels, row text |
| `data` | Geist tnum | 13 / 1.4 | 500 / 0 | numeric cells, deltas |
| `label` | Geist | 12 / 1.3 | 500 / +0.06em upper | column heads, chips, eyebrows |
| `mono` | JetBrains Mono | 12 / 1.5 | 400 | ids, IPs, image tags, logs |

Floor is **12px and enforced** (wave-1 F7: 50 sites at 10/11px, one at 8px); a tighter cell means tighter
padding, never smaller type. Numeric cells tabular and right-aligned, units in muted `label`; relative
durations in tables ("3m 12s"), ISO absolute in detail; identifiers wrap in mono, truncated in the middle so
the discriminating tail survives; logs mono 12/1.6. A figure is never filled with a status colour.

### Density

4px base, 8px rhythm, three steps: 8 within a row, 16 within a panel, 24 between panels. Page gutter 24, panel
padding 16. Tables 40px rows, 32px under `data-density="compact"` on `<html>`, persisted like theme; only
tables and the queue obey it, and forms never shrink a target below 24px.

### Radius, elevation, borders

`--radius: 0.5rem`; four steps, one meaning each: `sm` 4px (inset, code, cell chips), `md` 6px (every
control: button, input, select, segment), `xl` 12px (panel, dialog, popover — the only surface radius),
`full` (chips, dots, avatars). Elevation is three hairline levels: 0 chassis (`border` only), 1 popover/⌘K
(`shadow-md`), 2 modal (`shadow-lg`). Delete `--shadow-2xs`/`xs` (byte-identical) and `--shadow-2xl`, a 1px
shadow below `sm` (F8). `backdrop-blur` only on levels 1–2, where it says the layer floats.

### Iconography

Lucide only (231 files import it). Three sizes, one meaning: 12 inline in a chip, 14 inside a control, 16
standalone or in rail navigation. Stroke 1.5 everywhere, 1.75 for the 16px nav glyph. Icons inherit
`currentColor` and mean nothing without a word; no icon-only actions outside toolbars. Delete `badge.tsx`'s
`[&>svg]:size-3!` — a caller passing 14px is stating intent.

### The signature element: **the Signal Rail**

A 2px vertical rail on the leading edge of any row, panel or card that reports state: chassis colour full
height, a 12–40px segment filled with the status hue, the status word in `label`. The only place a saturated
fill occupies a rectangle. It already exists in `platform-status.tsx`; promote it from one command-center
panel to the console's single recognisable device: no status banners, no tinted rows, no coloured headers.

## 2. Where the language lands

| Surface family | Chassis | The lamp | Type emphasis |
|---|---|---|---|
| Command center | flat 1px panels, no blur | rail per queue item | `display-2` figures, `data` deltas |
| Lists / tables | one surface, hairline rows | rail on the first cell | `label` heads, `data` figures |
| Detail / workspace | panel + inset (`sm`) | rail on the state panel | `display-1`, `title` sections |
| Configuration | panel, one column, 24 gap | none — config has no state | `body`, `label` fields |
| Logs / terminal | `--terminal-*`, always dark | rail classifies error/warn | all mono |

Motion (owned by 03, per the maxim): 120ms state, 180ms layers, `ease-out`, opacity + 2px, never layout.

## 3. Destructive list

| Remove | Replaced by | Why |
|---|---|---|
| `Inter` on `--font-sans` (both themes) | Geist via next/font | token shadowing (F6) |
| `--fail`, `--fail-foreground`, `--font-serif` | `--status-danger` / — | duplicate red; dead face |
| `--chart-1..5` ramp; `--shadow-2xs`, `xs`, `2xl` | status aliases; `shadow-sm` / `lg` | indistinguishable series; `2xl` below `sm` (F8) |
| `Panel` **or** `Card` | one surface primitive | two surface languages (F8) |
| 6 surface alphas (`/30 /40 /50 /60 /85`) | `/40` inset, solid card | gradients of "a box" |
| `backdrop-blur-xl` at rest (26 sites) | levels 1–2 only | glass is not structure |
| `rounded`, `rounded-2xl`, bare steps; 10/11/8px type (50 sites) | the 4 named steps; `label` / `mono` | no meaning (F9, F7) |
| `[&>svg]:size-3!` in `badge.tsx` | caller-set size | silently overrules intent (F13) |
| Coloured env chips (2 tables, `ENV_META`) | one mono chip map | preview = violet and sky (F4) |
| Raw palette classes (`text-emerald-500`…) | semantic tokens | 15+ files, 3 "healthy" greens |
| Landing's 5-hue icon grid; dead CSS + forks (F14) | `muted-foreground`; — | no surface match; 720 dead lines |

## 4. New features & system capabilities

| # | Capability | Value | Surface / data | Effort | Depends on |
|---|---|---|---|---|---|
| 1 | **`/design` gallery** (dev-only, no Storybook) | Every token, role pair and primitive rendered twice side by side: light/dark, comfortable/compact, motion/reduced | `apps/web/src/app/design/*`, `NODE_ENV`-gated, real components | M | none |
| 2 | **Identity lint gate** | Bans raw palette, arbitrary `px` type, glass at rest, `motion-reduce:animate-none` on spinners; log-viewer allow-list | `tooling/eslint` + `apps/web` config | S | #1 |
| 3 | **Token contract test** | Fails when a declared role has no consumer or a consumer uses no role — makes F5/F10 non-recurring | `__tests__/styles/*`, extends `contrast.test.ts` | S | tokens |
| 4 | **Theme contract** | `data-theme` + `data-density` on `<html>`, cookie-persisted, inline pre-hydration script (no FOUC); honours `prefers-color-scheme`, `prefers-reduced-transparency` | `layout.tsx` + one client provider | S | #2 |
| 5 | **Screenshot baselines** | 8 surfaces × 2 themes; a token change that breaks a surface is caught before review | Playwright `toHaveScreenshot` | M | #1 |
| 6 | **Semantic colour module** | One import for status, severity, environment, provider; deletes the four owner tables (wave-1 systemic 3) | `packages/ui/src/lib/semantic-colour.ts` | S | env chip |
| 7 | **Terminal tokens** | Logs follow `--terminal-*` in both themes; the private theme toggle goes | 5 viewers, `globals.css` | S | none |

Skipped: a token JSON pipeline and Figma sync — the CSS file is the source of truth, and duplicating it recreates the second table this slice deletes.

## 5. Implementation plan

Tokens, then binding, then primitives, then call sites, then gates. Each step green alone.

1. **Rewrite token blocks** in `globals.css`: neutrals, radius, shadow ramp, type scale, `--terminal-*`,
   chart aliases; delete every §3 row. Run the `@n0safe-labs/ui` contrast suite.
2. **Bind the scale** in `@theme inline` (`--text-display-1`, `--text-data`, `--text-label`), replacing the
   `@utility text-*` blocks with generated keys so `text-display-1` is typeable — F5's root cause.
3. **Fix font identity** in `layout.tsx`: `--font-geist-sans`, `--font-geist-display`,
   `--font-jetbrains-mono`; drop Inter; `font-display` on `PageHeader` h1.
4. **Primitives**: one surface (`Card`), radius/role assignment, badge svg override, row height from
   `--table-row-height`, mono data cells.
5. **Codemod call sites**, three mechanical passes: raw palette → semantic; arbitrary px type → role;
   radius normalisation. Log viewers are the allow-list.
6. **Terminal + env + gates**: 5 viewers to `--terminal-*`, drop `logDarkMode`, one mono env map,
   `environmentLabel('')` → `'Unknown'`; then eslint rule, contract test, `/design`, screenshot baselines,
   and retirement of the shadowed files. Write the radius/type/elevation tables into `styles/README.md`.

## 6. Acceptance criteria

- `rg 'text-\[(\d+)px\]' apps/web/src` returns 0 outside the log-viewer allow-list; every remaining size is
  a named role. `rg '(text|bg|border|ring)-(red|amber|emerald|sky|violet|rose|green|blue)-\d'` returns 0.
- Computed `fontFamily` on `<html>` contains `Geist`, not `Inter`; exactly three families load.
- `--shadow-*` is three values, no fourth referenced; no `backdrop-blur` outside overlays; the contract test
  fails on an unused role or an unroled colour, and the contrast suite passes AA for every declared pair,
  including status text on its 12% tint.
- `/design` renders every token and primitive in both themes with no console error; an unchanged build shows
  < 0.1% screenshot delta. Theme/density switch: no reload, no flash, no shift; `prefers-color-scheme` and
  `prefers-reduced-transparency` honoured before first paint.
- Any page screenshot has ≤ 1 non-neutral fill outside rails, dots and primary actions; Production and
  Failed are distinguishable in greyscale.

## Cross-slice notes

- **02**: the 24/16 spacing and two table densities are declared here; 02 owns the grid.
- **03**: the 120/180ms and opacity+2px rules are identity; 03 owns streaming and status.
- **04**: consumes §3's surface, radius and icon rulings; "one surface" removes the `Panel`/`Card` fork.
- **06 / 09**: inherits the `data` role and tabular rule and may not add a third number style; the 12px floor
  and 3:1 control border are asserted here, verified there.
