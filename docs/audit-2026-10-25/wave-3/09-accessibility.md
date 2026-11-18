# 09 — Accessibility rework

Baseline: wave-1 [13](../13-accessibility.md), wave-2 [26](../proposals/26-accessibility-programme.md)
and [50](../proposals/50-states-resilience.md), plus `src/e2e/a11y.e2e.spec.ts`. Wave 2 landed the
single `<main tabIndex={-1}>` per shell, skip link, inlined `SidebarInset` `div`, rail `aria-current`,
sign-in `h1` and `scope="col"`. What remains lives in `CardTitle`, `Command`, `Table`,
`DataTableColumnHeader`, `Field` and one CSS block, so every page inherits it. Contrast is computed
from the OKLCH tokens in `vendor/packages/ui/src/styles/globals.css`.

## 1. Modern direction

**One cursor, one voice, one edge.** The console is an instrument driven from a keyboard
mid-incident, so accessibility *is* the interaction model, not a checklist appended to it.

- **One cursor.** 2 px opaque `--ring` at ≥3:1, 1 px offset, never removed; the row cursor is a
  left hairline plus a 10 % tint, not a second ring.
- **One voice.** One shell-owned polite region, fed by intent ("12 nodes match"), never by render.
- **One edge.** Every boundary that carries meaning (input, table frame, focused row, selected tab)
  clears 3:1; decoration does not need to.
- **Floors.** 12 px / 1.45 text, 4.5:1, 24 × 24 targets (44 × 44 coarse), motion ≤120 ms and
  removable, no information by colour alone.

These are also *modes*: focus mode, high contrast and reduced motion are preferences, not stylesheets
bolted on. The operator is keyboard-only or screen-reader, deciding whether to roll back.

## 2. Page organisation: the semantic layer

### Landmarks and headings

```
body
├─ public  (app)/layout.tsx      a[#main-content] · nav[Site] · main
├─ shell   dashboard/layout.tsx  banner · nav[Main] · main#main-content[tabIndex=-1]
│       ├─ header (banner)  breadcrumbs[aria-label] · scope · ⌘K · attention
│       ├─ main#main-content → h1 · h2 · h3, no skips
│       └─ div[aria-live=polite].sr-only            ← the one voice
├─ auth    auth/layout.tsx       main only; h1 = card title
└─ setup   setup/page.tsx        main · nav[Setup steps]; h1 wizard, h2 step
```

Budgets: one `main`, ≤1 `banner`, ≤3 named `nav`; `PageHeader` owns the single `h1` per entity layout,
auth's card title is its `h1`, `SetupWizard` owns setup's; no tab renders a second `PageHeader`; no
level skips. `CardTitle` is a `div` (`card.tsx:36`), so analytics, settings and security cards
contribute no headings: make `h2` the default with an `as` prop. Every `<nav>` is named with
`aria-current="page"` on its active link (`SectionNav.tsx:45-62`); the rail is still `SidebarContent`
in a `div` (`DashboardSidebar.tsx:209`) and `service-config-subnav.tsx:59` is unnamed.

### Focus order and traps

Skip link → `main` → rail → breadcrumbs → scope → ⌘K → page actions → content. A route change today
keeps focus on the last click and announces nothing: focus the new `h1` and announce the title once.
`HeaderLiveStatus.tsx:75-77` is a read-only indicator in the tab order; remove it. Traps stay
Radix-owned: trap, Escape, labelled title, return to trigger. No hand-rolled trap.

### Keyboard coverage: every action

| Action class | Today | Target |
|---|---|---|
| Navigate, search | `g` chords, `⌘K`, cmdk | named `Command` field, result count announced |
| Table cursor | handler on a non-focusable `div`; opt-in only (`table-config.ts:67`) | focusable rows, `j/k`, `Enter`, `x`, `/`, `Esc`, row announced |
| Row actions | pointer only | `a` opens the focused row's menu |
| Destructive | click only | typed confirmation; **no shortcut confirms** |
| Forms | none | `⌘Enter` submits, focuses first invalid |
| Streams | none | `p` pauses follow, announces buffer count |

If a pointer can do it a key can reach it; if a key can destroy it, the key leads into confirmation.
Every binding registers in the one registry (39), including the table cursor.

### Forms and error association

`FormField` already injects `aria-invalid`/`aria-describedby`
(`components/forms/form-field.tsx:49-60`) and `FieldError` is `role="alert"`. The rest is coverage and
one rule: **an error lives in the field, never in a toast**. Required fields get `aria-required` plus a
visible marker; submit focuses the first invalid; `select`/`textarea` come into `FormField`, then
`admin/providers/_components/text-field.tsx` and `docker/.../form-primitives.tsx` are deleted. A save
bar may report outcome; it may not be the only place a field explains itself.

### Tables

Name every table (sr-only `<caption>` or `aria-label` on the `<table>`), default `scope="col"` on
`TableHead`, make the identifying cell `<th scope="row">`, put `aria-sort` on sortable headers, and
give a clipped scrollport `tabIndex={0}` plus a label. Three regions need it: `nodes-table.tsx:92-101`,
`deployments-table.tsx:73-102`, and every `DataTable` (`data-table.tsx:1502` labels a `div`, not the
table). `aria-selected` on a `<tr>` (`data-table.tsx:1792,1870,1944`) is invalid for role `row`: use
`data-state` plus a selection announcement. `containers-table.tsx:60-84` is the model.

### Charts

A chart is a picture of a table. `ChartFrame` requires a `summary` sentence **or** a data table, and
the table toggle is a real control, not a hover affordance. Only `deployment-activity-card.tsx:104-105`
qualifies; `reports-panel.tsx` and `docker/.../overview-tab.tsx` have neither. `Sparkline` stays
`aria-hidden` with its value as text. No chart ships as canvas-only colour.

### Live regions: one channel

One `aria-live="polite" aria-atomic="false"` sr-only node in the shell plus `announce()`, throttled to
one message per 2 s. Primitives go silent; call sites decide what is worth saying: filter result count,
bulk selection, palette count, stream paused/lost, a save with no visible focus target. `role="alert"`
stays only where content is **replaced**. Logs are `role="log"` and pause on `p`. 44 files still declare
`role="status"`; delete the primitive ones (`HeaderLiveStatus.tsx:75-76`, `PageHeader.tsx:111`,
`StatStrip.tsx:107`, `freshness.tsx:88`, `Skeletons.tsx:37,85,130`, `PageStates.tsx:44`).

### Contrast targets (computed)

Text 4.5:1, boundaries/focus 3:1, high contrast 7:1 text and 6:1 edges. Tinted fills composite the
token at 10–12 % over the surface behind them.

| Theme | Pair | Now | Result |
|---|---|---|---|
| light | `--border` / bg · card | **2.26 · 2.44** | `.62` → **3.09 · 3.33** |
| light | danger on 10 % fill / bg · card | **4.19 · 4.50** | `.53→.48` → **4.92 · 5.29** |
| light | busy on 12 % info fill / card | **4.40** | `.51→.48` → **4.95** |
| light | chart-3 / card | **2.93** | `.655→.62` → **3.37** |
| dark | `--border` / bg · card | **1.26 · 1.24** | `.24→.48` → **3.15 · 3.10** |
| dark | ring; chart-1…5 | 7.22; 4.59–7.22 | pass |
| HC light | border `.46`; muted-fg `.38`; ring `.48` | — | **6.04 · 8.47 · 6.68** |
| HC dark | border `.62`; muted-fg `.86`; ring `.80` | — | **5.57 · 13.58 · 9.77** |

Correction to wave 2: dark `--border` `.47` is 2.97:1 on `--card`, not 3.02; `.48` is the floor. HC
muted-fg on `--muted` (5.87) stays on background/card. `StatStrip`'s `tone → bg-status-*` mapping is
the same class of bug and becomes `text-status-*`.

### Reduced motion and target sizes

`globals.css:441-463` converts transitions universally but gates `animation-duration` on `[data-state]`,
so entrance classes (`animate-in fade-in slide-in-from-left-1` on every setup log line) still play and a
slow `animate-spin` is still a spinner. Use universal `animation-duration: .01ms`,
`animation-iteration-count: 1`, `animation-delay: 0s`, honour `data-motion="reduced"` from OS **or**
preference (03). `xs` 24, `sm` 28, default 32, `icon-xs` 24, checkbox 16 with a 40 × 32 hit area pass
2.5.8, none suit a phone. One `@media (pointer: coarse)` block raises buttons, checkbox areas and nav
rows to 44; sub-24 targets (project-tree "New", inline `text-xs` row actions) are fixed there.

## 3. Destructive actions

| Delete | Evidence | Replaced by |
|---|---|---|
| `role="status"`/`aria-atomic`, `tabIndex={0}` on chrome and primitives | `HeaderLiveStatus.tsx:75-77`, `PageHeader.tsx:111`, `StatStrip.tsx:107`, `freshness.tsx:88` | `announce()` + one shell region; read-only text |
| `aria-label="Data table"` on the scroll `div`; `enableKeyboardNavigation: false` | `data-table.tsx:1502`, `table-config.ts:67` | label on `<table>`; row cursor default-on |
| `focus-visible:ring-0 focus-visible:ring-offset-0` | `column-header.tsx:55` | inherited ring + `aria-sort` |
| `CardTitle` rendering a `div` | `card.tsx:36` | `h2` default + `as` prop |
| Route-local field primitives, toast-only validation | `admin/providers/_components/text-field.tsx`, `docker/.../form-primitives.tsx` | shared `FormField` |
| Regex-over-served-HTML as the only a11y guard | `src/e2e/a11y.e2e.spec.ts` | rendered-markup assertions + axe |
| Reduced-motion allow-list and `animate-spin` slowdown | `globals.css:441-463` | universal suppression + `data-motion` |
| Colour-only active section; unnamed nav; `Button` inside `Link` | `service-config-subnav.tsx:59-84`, `MainNavigation.tsx:54-63` | named `<nav>`, `aria-current`, `buttonVariants` on `Link` |

## 4. New capabilities

| # | Capability | Value | Surface | Effort | Depends |
|---|---|---|---|---|---|
| 1 | Focus mode | rail + header collapse; one Tab from content to page tools | shell, persisted flag | S | sidebar state |
| 2 | Skip map | jump to main, `#page-tools`, table region, result list | all layouts | S | landmarks |
| 3 | Announcement channel | `announce()` + one polite region, 2 s throttle | shell, setup | S | states slice |
| 4 | Keyboard table cursor | `j/k`, `Enter`, `x`, `/`, `Esc`, row announced | `DataTable` | M | table semantics |
| 5 | High-contrast theme | `data-contrast="more"`: tokens above, 2 px ring, opaque fills | theme provider | M | token pass |
| 6 | Accessibility preferences | motion, contrast, targets, verbosity; `localStorage` like theme | Settings → Account | S | 3, 5 |
| 7 | ChartFrame + table view | every chart has a summary and a toggleable table | analytics, docker | M | charts |
| 8 | Keyboard action layer | focused row/section exposes its actions without the menu button | tables, cards | M | 4 |

## 5. Implementation plan

The kit is `@n0safe-labs/ui`; `vendor/` is a generated mirror, so primitives change upstream and the
shell inlines them until a release ships (the `SidebarInset` precedent).

1. **Contracts (P0, S).** Rendered contract test for shell, table and form; replace the regex spec.
   Accept: it fails on today's tree.
2. **Tokens, motion, targets (P1, S).** Border light `.62` / dark `.48`, danger and busy `.48`, chart-3
   `.62`, universal motion suppression, coarse-pointer block, `data-contrast`/`data-motion`.
   Accept: computed-pair test green.
3. **Semantics (P2, S).** `CardTitle` → `h2`; `Table` label, `scope`, row header, focusable scrollport;
   `Command label`; `aria-sort`; rail `<nav>`; named subnav; one tab stop per nav item. Accept: one
   `main`, named tables, named ⌘K field.
4. **Focus (P3, S).** Route-change focus + title announcement; setup step focus; first-invalid focus;
   header indicator out of tab order. Accept: a client navigation focuses `h1` once.
5. **Announcements (P4, M).** Announcer + call sites (filters, selection, palette count, stream paused);
   delete primitive regions. Accept: none in primitives; one change → one message.
6. **Forms (P5, M).** `FormField` covers `select`/`textarea`; migrate settings, environment dialog,
   service config, roles, node config. Accept: no toast-only validation.
7. **Charts (P6, M).** `ChartFrame` with required summary + table toggle; convert the three unlabelled
   surfaces. Accept: no chart without a text alternative.
8. **Capabilities + gate (P7, M).** Focus mode, skip map, prefs, keyboard cursor, HC theme; add
   `@playwright/test` + `@axe-core/playwright` (only new deps) and gate 12 routes at `serious`+.
   Accept: zero serious violations in CI.

## 6. Acceptance criteria

1. One `main`, one `h1`, ≤1 `banner`, every `<nav>` named with `aria-current`; asserted for
   `/auth/signin`, `/setup`, `/dashboard/nodes`.
2. A client navigation focuses the new `h1` and announces the title once; the header indicator
   announces nothing on refetch.
3. Every `<Table>` has a name, `scope`, `aria-sort` on sortable columns and a row header; a clipped
   scrollport is focusable and labelled.
4. An empty required submit yields `aria-invalid`, `aria-describedby` and an in-field `role="alert"`,
   with focus on that field — no toast.
5. Every chart renders a summary and a reachable table; reduced motion suppresses all entrance
   animation including setup log lines.
6. `--border` ≥3:1 on background and card in both themes; every status/badge pair ≥4.5:1; HC ≥7:1
   text, ≥6:1 borders and ring; no target under 24 px, none under 44 px at coarse pointer.

## Cross-slice notes

- **03 motion** owns timings; this slice owns the guarantee that they can be removed.
- **06 data display** owns table/chart layout; the semantics contracts are defined here.
- **07 forms** owns field layout; the association rules here are binding.
- **08 states** owns the announcer; this slice deletes the primitive `role="status"`s.
- **10 mobile** owns the 44 px layer; the coarse-pointer block is its only home.
- **39 power-user** owns the binding registry; new bindings (table cursor, `p`) register there.
