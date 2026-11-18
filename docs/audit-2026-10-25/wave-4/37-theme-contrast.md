# 37 — Theme and contrast, surface by surface

Baseline: `vendor/packages/ui/src/styles/globals.css` (491 l, 65 light / 86 dark
declarations), its own audit tool `vendor/packages/ui/scripts/contrast.ts` (212 l,
`__tests__/styles/contrast.test.ts`), the six log viewers and three chart files.
Every ratio is computed, not quoted: OKLCH → linear sRGB (gamut-clipped) → WCAG 2.x
luminance, alpha composited in linear space by `mix()`; re-run with
`bun vendor/packages/ui/scripts/contrast.ts`.

Settled upstream, cited not reopened: `wave-3/REWORK.md` §1.1 (palette, five
`--status-*` verbatim, chart ramp aliased to status), `wave-3/01-visual-identity.md`
§1 (hairlines not boxes, one lamp) and §3 (delete `--chart-1..5`, `--fail`, raw
palette), `wave-3/09-accessibility.md` §2 floors (4.5 / 3 / HC 7-6) and §5 step 2
(border `.62` light / `.48` dark).

## 1. Scope & method

Enumerated: **63 routes** (`app/**/page.tsx`), **50 files** mounting a dialog or
sheet, **43** importing `<Table`, **3** chart files (`sparkline.tsx`,
`deployment-activity-card.tsx`, `container-detail-modal/tabs/overview-tab.tsx`),
**289** `<Badge` call sites, **6** log viewers, **57** `bg-card` sites, **16** files
carrying `dark:` (72 occurrences; 37 are the devtools panel).

The set is **65 light / 86 dark** tokens; the suite asserts **28 pairs per theme**
— 13 text, 4 boundary/focus, 15 status. Outside it: `--border`, `--input`,
`--accent`, `--accent-foreground`, `--popover`, `--chart-1..5`,
`--sidebar-border` and every disabled/placeholder composite — **0 assertions, 4
failures**. Census behind §4: **252 raw-palette class occurrences in 40 files**, **62
hex literals in 12 files**, **0 `--terminal-*` tokens**, **0 consumers of
`--control-border`** against **5 of `border-input`**, **0 `text-accent`**, **7 `bg-accent`**.

## 2. Current state — computed pairs

| Token pair | Light | Dark | Req | Verdict |
|---|---|---|---|---|
| `foreground` / `background` | 15.41 | 17.44 | 4.5 | pass |
| `card-foreground` / `card` | 16.25 | 16.65 | 4.5 | pass |
| `muted-foreground` / `background` | 6.86 | 9.30 | 4.5 | pass |
| `muted-foreground` / `card` | 7.40 | 9.15 | 4.5 | pass |
| `muted-foreground` / `muted` (row) | **4.75** | 9.04 | 4.5 | light by 0.25 |
| `border` / `background` | **2.26** | **1.26** | 3 | **fail ×2** |
| `border` / `card` | **2.44** | **1.24** | 3 | **fail ×2** |
| `border` @60 % / `card` (the hairline) | **1.55** | **1.14** | 3 | **fail ×2** |
| `control-border` / `background` | 3.35 | 3.43 | 3 | pass, **0 consumers** |
| `input` as border / `card` | **1.32** | **1.01** | 3 | **fail ×2**, 5 consumers |
| `ring` / `background` · `card` | 4.36 · 4.70 | 7.34 · 7.22 | 3 | pass |
| `ring` @50 % / `card` (button default) | **1.65** | 4.11 | 3 | **light fail** |
| `ring` @60 % / `card` (badge) | **1.90** | 4.73 | 3 | **light fail** |
| `primary-foreground` / `primary` | 5.52 | 7.73 | 4.5 | pass |
| `primary` as text / `background` | 4.97 | 7.93 | 4.5 | pass |
| `primary` / `muted` (link on row) | **3.44** | 7.71 | 4.5 | **light fail** |
| `primary` on `primary`/10 over `card` | 4.92 | 4.64 | 4.5 | pass |
| `primary` on `primary`/10 over `muted` | **3.20** | 4.61 | 4.5 | **light fail** |
| `accent-foreground` / `accent` | 6.96 | 14.42 | 4.5 | pass, **0 consumers** |
| `accent` as text / `background` | **1.78** | **1.14** | 4.5 | **fail ×2** |
| `secondary-foreground` / `secondary` | 9.59 | 15.41 | 4.5 | pass |
| `destructive-foreground` / `destructive` | 5.05 | 6.57 | 4.5 | pass |
| `status-live` / `-pending` / `-danger` / `-busy` / `-idle` on `background` | 4.82–6.86 | 9.30–12.04 | 4.5 | pass ×5 |
| `status-*` on own 12 % tint / `card` | 4.69–6.63 | 4.63–5.15 | 4.5 | pass |
| `status-danger` on 12 % / `background` | **4.43** | 4.66 | 4.5 | **light fail** |
| `status-busy` on 12 % / `background` | **4.36** | 4.84 | 4.5 | **light fail** |
| `status-danger` / `muted` (badge on row) | **3.39** | 9.05 | 4.5 | **light fail** |
| `status-idle` vs `muted-foreground` | **1.00** | **1.00** | 1.3 | **identical colour** |
| `card` / `background` | 1.08 | 1.02 | 1.2 | **no surface step** |
| `popover` / `background` | 1.08 | **1.00** | 1.2 | **no surface step** |
| `sidebar-foreground` / `sidebar` | 16.97 | 15.71 | 4.5 | pass |
| `sidebar-border` / `sidebar` | **1.21** | **1.07** | 3 | **fail ×2** |
| `muted-foreground` @50 % / `card` (disabled) | **1.76** | 5.07 | 4.5 | **light fail** |
| `muted-foreground` @60 % / `card` | **2.08** | 5.89 | 4.5 | **light fail** |
| placeholder = `muted-foreground` (full) | 7.40 | 9.15 | 4.5 | pass |
| `chart-3` / `card` | **2.93** | 5.49 | 3 | **light fail** |
| chart series, closest pair | **1.05** (1v4) | **1.02** (2v5) | 3 | **fail ×2** |
| log `slate-100` / `slate-200` / `green-300` (stdout) | 17.97 · 15.96 · 14.02 | same | 4.5 | pass |
| log `red-300` / `amber-300` | 10.37 · 13.65 | same | 4.5 | pass |
| log `slate-500` placeholder · `border-slate-700` | **4.14 · 1.90** | same | 4.5 / 3 | **fail ×2** |
| ANSI 0 `#6b7280` / bg | **4.07** | 4.07 | 4.5 | **fail** |

The log block is theme-invariant (`#070b14`; 20 hex in `terminal-viewer.tsx`, 17 in
`ansi.ts`), so its two columns are one number; 15 of 16 ANSI colours clear 4.5
(7.12–19.68), index 0 does not.

### Per-surface, dark mode

| Surface | What the dark theme does | Measured | Consequence |
|---|---|---|---|
| Console (6 viewers) | near-black box on a near-black chassis; border `slate-700` | 1.90, ANSI0 4.07 | the box disappears into the page; dim log lines vanish |
| Chart | 5 neighbouring purples, `--chart-*` never aliased | closest pair 1.02 | two series read as one; legend is the only channel |
| Badges (289) | status/10 tints pass on `card`, not on `muted` | 3.39 vs 9.05 | a failure badge on a hovered row is red-on-red |
| Chips | `StatStrip` uses `bg-card/30` | 1.02 step | chip has no edge; only its text exists |
| Tables | sticky head `bg-card`, rows have no fill | 1.02 head/page | header text floats over scrolling rows |
| Dialogs | `--popover` 0.075 vs `--background` 0.068 | **1.00** | a modal has no surface; shadow is the only cue |

## 3. Target specification

**3.1 Floor.** Text 4.5 (body 7), non-text boundary/focus 3, HC 7/6 — unchanged
from `09` §2. What changes is *where* it is asserted: every text token is checked
against its **worst** eligible surface (background, card, muted, own tint, selected
row). Passing on `card` and failing on `muted` is a fail.

**3.2 Border correction.** Both themes fail today; wave 3 fixed one value only.

| Token | Now | Set to | Light | Dark |
|---|---|---|---|---|
| `--border` | `0.70/.055` · `0.24/.045` | `.62/.055` · `.48/.030` | **3.09 · 3.33** | **3.17 · 3.11** |
| `--sidebar-border` | `.245` · `.155` | same rule | ≥3.0 | ≥3.0 |
| `--input` as a border | `1.32 · 1.01` | delete use; `--control-border` (`3.35 · 3.43`) is the only control edge | 3.35 | 3.43 |

`.62` reproduces wave-3's 3.09 · 3.33 exactly; `.48` gives 3.17 · 3.11 against the
3.15 · 3.10 predicted. Usage must clear the floor too: `border-border/60` (1.55 ·
1.14) and `ring-ring/50|/60` (1.65 · 1.90) may not sit on a meaning-bearing boundary.

**3.3 The log console token group.** Logs stay dark in both themes; the group is
new and replaces 62 hex literals in 12 files:

| Token | Value | On `--terminal-bg` |
|---|---|---|
| `--terminal-bg` | `oklch(0.085 0.012 293)` | — |
| `--terminal-fg` | `oklch(0.900 0.010 296)` | 15.36 |
| `--terminal-dim` | `oklch(0.640 0.015 296)` | 6.14 |
| `--terminal-ok` / `-warn` / `-err` / `-info` | `--status-*` values | 11.37 / 11.96 / 9.25 / 10.11 |
| `--terminal-border` | `oklch(0.48 0.015 294)` | 3.16 |

The six viewers read only this group; the ANSI 16 map targets these tokens and
**remaps any colour below 4.5 to the nearest member** (index 0, 4.07 →
`--terminal-dim`); `<html data-surface="terminal">` keeps density/contrast
variants from repainting it.

**3.4 Accent on accent.** `--accent` is a fill (`oklch(0.77 0.085 309)` light) and
measures **1.78 / 1.14** as text, so it can never carry text. One sentence: *a
fill token may not be used as a text colour, and a tint may not be a text
background unless the pair clears 4.5 on the worst surface it can land on.* So
`text-accent` is lint-banned, interactive text is `--primary`, and
`--accent-foreground` (**0 consumers**) is deleted unless a `bg-accent` adopts it.

**3.5 Disabled and placeholder get tokens.** `opacity-50` is not a colour: it
composites to **1.76 light**. Add `--disabled-foreground` (`oklch(0.53 0.040 292)`
— `.55` measures 4.42, so `.53` is the ceiling) plus `--disabled-surface`;
disabled = token + `data-disabled`, never `opacity`. Placeholder stays
`--muted-foreground` (7.40 / 9.15); the terminal one moves from `slate-500` to `--terminal-dim`.

## 4. Defect ledger

| # | Defect | Evidence | Consequence |
|---|---|---|---|
| D1 | `--border` below 3:1 in **both** themes; wave 3's fix never landed | `globals.css:130,209`; 2.26 · 1.26 | no structural edge survives a projector or daylight; dark mode is a flat field |
| D2 | `border-border/60` is the declared hairline and measures 1.55 · 1.14 | `globals.css`; 4 sites (`web-app-view.tsx:128,474`, `GraphNodes.tsx:77`, `gallery.tsx:95`) | the "hairlines, not boxes" language renders as *no* line in dark |
| D3 | Control boundary uses `--input` (1.32 · 1.01); `--control-border` has **0 consumers** | `searchable-select.tsx:94`, `button.tsx:15`; token at `globals.css:132` | every field and outline button fails 1.4.11 while a compliant token sits unused |
| D4 | `--muted` row is a colour, not a surface: 4.75 in light, and anything coloured on it collapses | `muted-foreground` 4.75; `status-danger` 3.39; `primary` 3.44 | a failure word or link on a hovered row is unreadable — the row it is on is the bug |
| D5 | Status tints used as text backgrounds without a surface contract | `freshness.tsx:121`, `gallery.tsx:328`; 4.84 on card, **4.43** on background | the same "Stale" pill passes on one page and fails on the next |
| D6 | Accent is a fill named like a text token; `accent-foreground` is dead | 1.78 · 1.14; 0 `text-accent`, 0 `text-accent-foreground`, 7 `bg-accent` | the next author writes `text-accent` and ships 1.78:1 |
| D7 | Chart series indistinguishable | closest pair **1.05** light / **1.02** dark; `chart-3` 2.93 | two lines/segments are one line; the legend is doing all the work |
| D8 | Disabled text unreadable in light | `button.tsx:8` + 8 more `disabled:opacity-50`; **1.76** | "you cannot do this" renders as "this does not exist" |
| D9 | Focus ring halved by alpha | `button.tsx:8` `ring-ring/50` 1.65; `badge.tsx` `ring/60` 1.90; `globals.css:24` `outline-ring/50` | keyboard focus is faint on the most-used control, in the theme with a light chassis |
| D10 | Log console bypasses tokens entirely | 6 viewers, `bg-[#070b14]`; `terminal-viewer.tsx` 20 hex, `ansi.ts` 17, `map.tsx` 15, `build-graph.ts:285` | theme flip does nothing for logs; `slate-500` 4.14 and `slate-700` 1.90 ship as-is |
| D11 | `--status-idle` **is** `--muted-foreground` | separation 1.00 / 1.00 | the "no signal" lamp and the "secondary text" ink are the same colour; an idle node looks like a caption |
| D12 | Three reds, 2 % apart | `--destructive` 0.55 (25 bg), `--status-danger` 0.53 (5 text), `--fail` 0.62 (2) | "delete" and "failed" differ by a hue nobody can name |
| D13 | Surfaces have no step: card 1.08 · 1.02, popover 1.00 | `--card`, `--popover` | panels and dialogs are defined only by a border that fails D1 — in dark, a modal is a shadow |

## 5. New features & actions

| # | Capability | Value | Surface / data | Effort |
|---|---|---|---|---|
| 1 | **`TintedLabel`** — computes its own foreground from the tint behind it, choosing between `text-status-*` and `text-foreground` by measured ratio at render | kills D4/D5 by construction; no author judgement | `packages/ui`, consumes `semantic-colour` | S |
| 2 | **Token liveness report** — declares which tokens have 0 consumers and which pairs have 0 assertions; fails on a *new* dead token | D3/D6 exist because dead tokens invite the wrong one | `scripts/contrast.ts` extension, CI | S |
| 3 | **ANSI clamp** — every colour the log parser emits is remapped to the nearest `--terminal-*` member when below 4.5 | hostile container output cannot produce unreadable text or an unlabelled hue | `logs/_lib/ansi.ts` | S |
| 4 | **Grayscale token gate** — two tokens that differ only in hue must differ ≥1.3 in ratio; render the token table in greyscale | D11/D12 are invisible in colour review, obvious in greyscale | extends wave-3's /design gallery | S |
| 5 | **Surface-contrast matrix** — a route-level assertion that every text node's computed pair clears 4.5 against its actual painted background (`axe` cannot see composites) | catches D4 on the row that uses it, not in a token table | Playwright + `@axe-core/playwright`, 12 routes | M |

## 6. Acceptance criteria

1. `--border` ≥3:1 on background and card in **both** themes (≥3.09 light, ≥3.11
   dark); `border-border/60` is not used on any meaning-bearing boundary;
   `--control-border` has ≥1 consumer and `border-input` has 0.
2. Every text pair clears 4.5 on **card, muted and its own tint**; the 28-pair
   suite grows to the full token cross-product, and the pairs listed as failing in
   §2 all measure ≥4.5 after the change.
3. `--terminal-*` exists in both themes, 6 viewers read it, `rg 'bg-\[#|text-slate-|text-green-300'`
   returns 0 outside `ansi.ts`'s clamp table; every ANSI colour on `--terminal-bg`
   ≥4.5.
4. `rg 'text-accent\b'` returns 0 and cannot be reintroduced (lint rule); no fill
   token is used as a text colour.
5. Disabled controls render `--disabled-foreground` and `data-disabled`; computed
   contrast ≥4.5 in both themes; `disabled:opacity-50` returns 0.
6. No two chart series closer than 3:1 and none below 3:1 on `card`;
   `--status-idle` and `--muted-foreground` differ by ≥1.3, and the token table is
   legible in greyscale.

## Cross-slice notes

- **31 (status vocabulary) / 32 (status marks)** own the words and the second
  channel; this slice supplies the floor those words must clear and D11's
  identical idle/ink pair.
- **36 (keyboard and focus)** owns tab order; D9 is why the cursor is faint, so
  the ring repair lands here and the traversal there.
- **13 (analytics) / 10 (deployments)** own the chart and log surfaces; the
  `ChartFrame` and `LogConsole` primitives take the groups in §3.3. **26 / 23**
  import `--chart-*`; aliasing to the status family is wave-3 §1.1 — §3 only adds
  the measured minimum.
- **21 (tables) / 17 (dialogs)** own the anatomy; D13 is why a dialog needs a real
  surface token before it can be given one.
