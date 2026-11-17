# 26 — Accessibility programme redesign

## Verdict

Accessibility here is not a page-level problem: the same defects
(13-accessibility A1–A17, 12-states S-05/S-07, 14-responsive R2/R3/R4, 15-forms F-04)
reappear everywhere because they are decided in **nine shared primitives** —
`SidebarInset`, `SidebarContent`, `Command`, `Table`, `DataTable`'s header row,
`DataTableColumnHeader`, `Card`/`CardTitle`, `Field`/`FieldLabel`, `DialogContent` — plus
one CSS file. Page-by-page fixers re-introduce them; `containers-table.tsx` is the only
correct table after fifteen slices of audits.

The target is a **programme, not a pass**: one landmark model, one heading model, one title
source per route, one announcement channel per app, one field primitive that cannot be
misused, guards that fail CI on regression. The operator served is keyboard-only or
screen-reader, mid-incident: jump to main, hear where they landed, know their row, and not
be interrupted every five seconds.

## Target design

### Landmark and heading model

```
<body>                                     app/layout.tsx — lang, theme, no landmarks
├─ public  (app)/layout.tsx
│   ├─ <a href="#main-content">Skip to main content</a>   ← NEW, first focusable
│   ├─ <nav aria-label="Site">             MainNavigation (link = the control, A11)
│   └─ <main id="main-content" tabIndex={-1}>             ← id + tabIndex NEW
├─ dashboard (dashboard/layout.tsx)
│   ├─ <nav aria-label="Main">             ← NEW, wraps SidebarContent (A4)
│   ├─ <div data-slot="sidebar-inset">     ← was <main> (A3)
│   │   ├─ <header> → banner               breadcrumbs nav, scope, status, ⌘K
│   │   ├─ <main id="main-content" tabIndex={-1}> → h1 · h2 · h3
│   │   └─ <div aria-live="polite" sr-only>            ← the one announcer
├─ auth   (auth)/layout.tsx — NEW: <main id="main-content">, h1 = card title
└─ setup  setup/page.tsx — <main id="main-content">; h1 = wizard, h2 = step
```

| Context | Landmarks | h1 owner | Budget |
|---|---|---|---|
| public | `nav[aria-label="Site"]`, `main` | the page | 1 main, 1 nav |
| dashboard | `nav[aria-label="Main"]`, `banner`, `main`, `nav[aria-label="Breadcrumb"]` | `PageHeader`, once (entity layout) | 1 main, ≤1 banner, ≤3 nav |
| auth | `main` only | `CardTitle as="h1"` | 1 main, 0 nav |
| setup | `main`, `nav[aria-label="Setup steps"]` | `SetupWizard` title | 1 main, 1 nav |

Exactly one `main` per document; `h1` once (project/service tabs render no second
`PageHeader`); no level skips (`CardTitle` renders `h2`, A16); every `<nav>` is named and
its active link carries `aria-current="page"` (A4, A12) — `SectionNav.tsx:45-62` is the
reference implementation.

### Focus order contract

Skip link → `#main-content` (or the first wizard step); rail links (mobile sheet needs a
real close control, R4); breadcrumbs → scope → ⌘K — `HeaderLiveStatus` leaves the tab
order, it is a read-only indicator with no action (A10); page actions → content.
`main[tabIndex=-1]` is what the skip link lands on, and setup focuses the step heading on
change (A9). Dialogs keep Radix's trap and return.

### Document titles

`lib/page-metadata.ts` + the nearest server `layout.tsx` is already the pattern and 28/37
layouts use it — the audit's "74/79 ship as Deployer" is stale. What is missing is
ownership and enforcement:

| Surface | Source (one owner) |
|---|---|
| section page | `pageMetadata('Deployments')` in the section `layout.tsx` (exists) |
| `/dashboard` root | `pageMetadata('Command center')` in `dashboard/layout.tsx` — absent today, falls to `Deployer` |
| entity detail | `generateMetadata` in `[projectId]`/`[serviceId]` layouts, reading the same cached `findById` the loader uses; fallback `Project`/`Service` |
| leaf under a section (`/nodes/capacity`) | its own `layout.tsx` (`network/dns` pattern) |
| auth / setup | new `auth/layout.tsx` default + per-page title; existing setup `metadata` |

A page may not declare a title its layout already owns; the Acceptance test enumerates
the tree and fails a leaf with no title source within two levels.

### Live regions: one channel, not one per primitive

`role="status"` appears in 24 files, 9 of them primitives/skeletons (`PageFrame`,
`PageSkeleton`, `TableSkeleton`, `LineSkeleton`, `Freshness`, `StatStrip`,
`HeaderLiveStatus`, `EmptyState`, `MeshPulse`), so a Nodes page has ~6 regions and
`Freshness` re-announces on a 5 s clock (S-05). Primitives go silent; the app gets one
polite channel:

- `components/dashboard/announcer.tsx` — one `aria-live="polite" aria-atomic="false"`
  sr-only node in `dashboard/layout.tsx` plus `announce(message)` from a module store,
  throttled to one message per 2 s.
- Per-page *call sites* decide what is worth saying: filter result count ("12 nodes
  match"), bulk selection ("3 selected"), stream lost/restored, palette count, a save with
  no visible focus target.
- `role="alert"` stays only on the four surfaces that **replace** content (`RouteError`,
  `PageErrorState`, `InlineError`, `QueryErrorFallback` — A7); setup keeps its own polite
  region for tasks and progress because the announcer is not mounted there (A9).

### Names and form association

One `Field` that cannot be misused: `Field` provides context (`id` from `useId`,
`invalid`, `required`, `error`); `FieldControl` is a `Slot` injecting `id`,
`aria-describedby`, `aria-invalid`, `aria-required` into its single child; `FieldError`
renders `role="alert"` and owns the `-error` id; `FieldLabel` reads `htmlFor` from
context. Target: the measured 39/148 `<Label>` and 105/115 `<FieldLabel>` without
`htmlFor` (F-04). Promote `admin/providers/_components/text-field.tsx` for the
`textarea`/`select` variants, then delete both route-local copies (F-03).

### Contrast targets (computed, audit method reused)

| Token | Theme | Now | Target | Proposed | Result |
|---|---|---|---|---|---|
| `--border` | light | 2.26:1 (2.44 on card) | ≥3 | `oklch(0.62 0.055 293)` | 3.09 / 3.33 |
| `--border` | dark | 1.26:1 | ≥3 | `oklch(0.47 0.045 294)` | 3.02 |
| `--status-danger` | light | 4.19 on badge-over-bg | ≥4.5 | `L .53 → .48` | 5.09 / 5.45 on fill |
| `--status-busy` | light | 4.43 on `--info-bg` | ≥4.5 | `L .51 → .48` | 4.97 |
| `--ring` / `--control-border` | both | 4.36/7.34, 3.43/3.36 | ≥3 | unchanged | pass |

Also delete `StatStrip`'s `tone → bg-status-*` mapping (A15): `tone` selects
`text-status-*`; status fills belong to dots and bars.

### Target sizes

2.5.8 (24 px) is met by every `Button` size (24/28/32) and by the 16 px checkbox via its
`after:-inset` area (32 px tall). The floor for a console driven from a phone mid-incident
is 44 px: one `@media (pointer: coarse)` block raising `[data-slot=button]`,
`[role=checkbox]` and nav rows — never per-page padding (R3) — plus the two real misses, the
~20 px project-tree "New" link and 12 px replica rows (R3, R10).

## Primitive changes

| File | Change | IDs | Blast radius |
|---|---|---|---|
| `shadcn/sidebar.tsx:325` | `SidebarInset` renders `div`; `aria-current` on the active rail link | A3, A4 | 65 pages |
| `dashboard/layout.tsx:87` | `main` gets `tabIndex={-1}`; rail wrapped in `nav aria-label="Main"`; announcer mounted; `QueryErrorBoundary` removed | A3, A4, S-07 | all dashboard |
| `shadcn/command.tsx:74` | `<Command label={title}>`; `label` required by `CommandDialog` | A5 | ⌘K |
| `data-table/column-header.tsx:55` + `data-table.tsx:1505` | drop the `focus-visible:ring-0*`; `aria-hidden` sort icons; "Sort ascending/descending" items; `aria-sort` on `TableHead` from `column.getIsSorted()`; label on `<table>`, not the div | A6, A13 | images, scan findings, every DataTable |
| `shadcn/table.tsx:16` | `Table` requires `label` → sr-only `<caption>`; scrollport `tabIndex={0}` + `aria-label`; `TableHead` defaults `scope="col"`; add `TableRowHeader` | A13, R2 | ~30 tables |
| `shadcn/field.tsx` | `Field`/`FieldControl`/`FieldError` wiring | A8, F-04, F-12 | 139 labels |
| `shadcn/card.tsx:36` + `dialog.tsx` | `CardTitle` renders `h2` with an `as` prop; `DialogContent` takes optional `title`/`description` so no dialog ships unnamed | A16 | every card/dialog |
| `globals.css:441` | universal reduced motion (keep `.animate-spin`), contrast tokens, coarse-pointer block | A14, A17, R3 | whole app |

## Order of remediation (blast radius, not severity)

Tokens and CSS first (one file, every page), then the shell (one component, 65 pages), then
names in the tables and palette (three files, ~30 tables), then forms (one primitive, 10
forms), then auth/setup (8 routes), then titles, announcements, and detail pages — P1–P8 below.

## Destructive actions

1. **Delete `role="status"`/`aria-atomic` from the 9 primitives.** Keep the announcer and
   the four alert surfaces (A10, S-05). Risk: `PageFrame` stops announcing loading — the
   frame keeps `aria-busy` and paints the real header, so nothing is lost.
2. **Delete `QueryErrorBoundary` from `dashboard/layout.tsx:88`.** Every route below it has
   `error.tsx`; `RouteError` survives (S-07). Prerequisite: `QueryErrorFallback` gets
   `role="alert"` first.
3. **Delete both route-local field primitives** after one is promoted (F-03, A8); keep
   `useSimpleForm`'s blur-gated messaging or forms shout on first paint.
4. **Delete the reduced-motion class allow-list** for the universal rule (A17), and the two
   `it.fails` markers in `a11y.e2e.spec.ts:78-91` — an `it.fails` that still "passes" after
   a fix is a false green.

## New capabilities

| # | Capability | Value | Surface | Effort | Dependency |
|---|---|---|---|---|---|
| 1 | Focus mode | collapse rail + sticky header into content-first reading for long tables/logs; skip links unaffected | `KeyboardShortcutsProvider` + persisted flag | S | sidebar state |
| 2 | Skip map | skip to main, page tools (`#page-tools` from `PageHeader`), the table region | all layouts | S | P2 |
| 3 | Announcement channel | `announce()` + one polite region, per-page call sites | dashboard, setup | S | P5 |
| 4 | Chart alternatives | `ChartFrame` requires a `summary` sentence or a `<table>`; ≤30 buckets below `md` or a table swap | analytics, monitoring, topology | M | R15 |
| 5 | Reduced-motion variants | `data-motion="reduced"` honoured by logs, charts, step transitions | logs, charts, setup | S | P1 |
| 6 | High-contrast theme | `data-contrast="more"`: `border .52/.50`, `muted-foreground .38`, 2 px ring, no translucent fills | theme provider + settings | M | P1 |
| 7 | Keyboard table cursor | row cursor + `aria-activedescendant`, Enter opens; `enableKeyboardNavigation` on by default | `DataTable` | M | P2 |
| 8 | Accessibility preferences | motion, contrast, coarse targets, announcement verbosity; `localStorage` like theme (a user preference, not URL state) | Settings → Account | S | 5, 6 |

## Implementation plan

**P0 — guards.** Land the three guard files first, failing on violation:
`src/e2e/a11y.e2e.spec.ts`, `src/__tests__/a11y-contract.spec.tsx` (shell, table, field),
`packages/ui/src/styles/contrast.spec.ts`. Accept: they fail on today's tree.
**P1 — tokens and motion (S).** `globals.css`: four token values, universal reduced motion,
`@media (pointer: coarse)`. Accept: contrast spec green; no change beyond borders.
**P2 — shell + names (S).** `SidebarInset` `div`, `main tabIndex`, rail `nav`, skip link,
`Command label`, `aria-sort`, `Table` label/scope/scrollport, `aria-hidden` sort icons.
Accept: one `main`/`banner`/`nav[aria-label="Main"]`; `/` and `/auth/signin` expose `main` +
`h1`; the `⌘K` field is named.
**P3 — auth and setup (S).** `auth/layout.tsx` with `<main>`; `CardTitle as="h1"`; setup
`<main>`; wizard h1, step focus, task list region, progressbar name, "Start over" ring.
Accept: 7 auth routes + `/setup` pass; a step advance announces once.
**P4 — forms (M).** `Field`/`FieldControl`/`FieldError`; migrate settings/account, the
environment dialog, service configuration general+network, roles, node config. Accept: zero
unassociated labels there; an empty required submit yields `aria-invalid`,
`aria-describedby` and an in-field `role="alert"`.
**P5 — announcements (M).** Announcer, delete the 9 primitive regions, wire call sites.
Accept: zero `role="status"` in `components/dashboard/*`/`data-table/*`, one filter change →
one announcement.
**P6 — titles (S).** `pageMetadata` in `dashboard/layout.tsx`; `generateMetadata` for
project/service; a walk of `app/**` asserting every leaf has a title source. Accept:
`/dashboard` is not `Deployer`; a 5-route sample's `<title>` prefix equals its `h1`.
**P7 — capabilities (M).** Focus mode, skip map, `ChartFrame`, motion variants, high-contrast
theme, keyboard table cursor, preferences panel. Accept: focus mode leaves `main` one Tab
away; a chart without `summary`/`table` fails to compile; `data-contrast="more"` clears 7:1.
**P8 — enforcement (S).** Install `@playwright/test` + `@axe-core/playwright` (the only new
deps; `playwright/journeys/a11y-responsive.pw.ts` exists and skips) and gate 12 routes —
auth, setup, nodes, deployments, docker images, services, settings/users, audit, analytics —
at `serious`+. Accept: zero serious axe violations, job required in CI.

## Acceptance criteria

1. Every document has one `main`, one `h1`, ≤1 `banner`, every `<nav>` named; asserted by
   a rendered-markup test for `/`, `/auth/signin`, `/setup` and the shell.
2. `PageFrame`, `Skeletons`, `Freshness`, `StatStrip`, `EmptyState`, `MeshPulse`,
   `HeaderLiveStatus` contain no `role="status"`; one filter change yields one announcement.
3. `--border` ≥3:1 and every status/badge pair ≥4.5:1 in both themes, asserted from the
   literal token values — the audit's four failing pairs green, nothing else regressed.
4. The two `it.fails` markers are ordinary `it`s and pass; `⌘K`'s field name is non-empty.
5. Every `<Table>` is named, every column header has `scope`, sort headers carry
   `aria-sort`, and a clipped scrollport is keyboard-focusable and labelled.
6. No `<Label>`/`<FieldLabel>` in a migrated form lacks `htmlFor`; an empty required field
   is announced from inside the field, not from a toast.

## Open questions

- Is `--border` the structural edge (raise it globally, visibly darker tables in both
  themes) or is `--control-border` structural and `--border` decorative? The programme
  assumes the former; the latter lets 2.26:1 stand and needs every table/card to opt in —
  the drift that produced A14.
- Does the console commit to a phone as a supported target? If yes, the coarse-pointer
  layer and R2's card tables are mandatory; if the floor is a 768 px tablet, 44 px targets
  are a nicety and better scroll affordances suffice.
- Auth/setup: is a shared `(auth)/layout.tsx` with a real `<main>` acceptable under the
  edge-to-edge card, or must the `h1` be visually hidden? Both pass; only one keeps the
  composition.
- `Field` migration: hard cutover (drop `Label` from the export list) or incremental with a
  source check that can be bypassed?
