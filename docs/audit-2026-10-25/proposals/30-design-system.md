# 30 — Design system & component inventory

## Verdict

The token layer is good and the component layer is not a layer at all. `globals.css`
defines a six-step type scale, a five-role status family, table heights and a
`--control-border`, and the app consumes exactly one of those: `--status-*`
(`01-design-system.md`, Systemic 1). Everything else is re-invented per call site:
**7 distinct `bg-card` alphas, 9 distinct `bg-background` alphas, 26 `backdrop-blur-xl`,
35 `text-[10px]`, 42 raw-palette status classes in 26 files, 6 hard-coded terminal hex
backgrounds.**

The design system is not "small and inconsistent"; it is **unpriced**. Nothing tells a
contributor which of two boxes to use, so both get used: `Card` in 107 files and `Panel`
in 5, `rounded-lg` 144 times beside `rounded-xl` 59 times and `rounded-2xl` 7 times.

Job of this slice: make the component layer **a product with a manifest, a gallery, a
lint gate, and a delete list** — so the next fork is a lint failure, not a review
argument.

## Decisions

| # | Decision | Because |
|---|---|---|
| D1 | **`Card` wins. `Panel` is deleted.** One surface: `bg-card ring-1 ring-foreground/10 rounded-lg`, with `data-surface="inset"` (`bg-card/40`, no ring) for the command center's instrument look. `CardHeader` gains `ruled` (the `border-b` header rule) and `CardTitle` gains `as="h2"\|"h3"` (A16). | 107 vs 5 consumers; `Panel`'s only edge is `border-border/70`, and `--border` is 1.26:1 in dark (A14) — the panel edge is invisible in the primary theme. The command center's *look* survives as a variant; the second primitive does not. |
| D2 | **Radius is 4 steps with meaning: surface `lg` (12px), control `md` (8px), inset `sm` (4px), chip `full`.** `rounded-2xl/3xl/4xl` are deleted from the theme. | `rounded-lg` is already the plurality on surfaces (144) and is `Card`'s current radius, so choosing it is a zero-diff decision; the 7 `rounded-2xl` sites are drift. |
| D3 | **Three alphas, as theme keys, not call-site arithmetic:** solid `bg-card`, `bg-card/40` (inset), `bg-background/60` (sticky/blurred chrome). Everything else is deleted. | 7 + 9 ad-hoc alphas is a vocabulary, not a value. Three covers every observed real use (surface, inset, chrome). |
| D4 | **Elevation is for overlays only.** Shadow steps collapse to `sm` (control), `md` (popover), `lg` (dialog/sheet); `--shadow-2xl` is re-pointed to `lg`; `Card`/`Panel`-replacements get no shadow. | `--shadow-2xl` is currently *smaller* than `--shadow-sm` (F8) and has one consumer; surfaces in this app are flat by design. |

## Target token contract

### Wired into `@theme` (becomes typeable, gets consumers)

| Token | Value / source | Replaces |
|---|---|---|
| `--text-page-title` … `--text-mono` (with `--text-*--line-height`) | the six literals already in `globals.css:288-293` | the duplicate `@utility text-*` blocks (`:408-436`) — one mechanism, not two |
| `--spacing-row` / `--spacing-head` | `2.5rem` / `2.25rem`, `[data-density=compact]` → `2rem` / `2rem` | `--table-row-height` / `--table-head-height` (0 refs) and `table.tsx`'s hard-coded `h-9`/`h-10` |
| `--color-terminal-bg` / `-fg` / `-border` | new, both themes | the six `bg-[#070b14]` log/terminal files (F12) |
| `--shadow-sm` / `md` / `lg` | existing ramps, `2xl` aliased to `lg` | the 6 unreferenced `--shadow-x/-y/-blur/-spread/-opacity/-color` |

Component bases then read the scale: `Card` → `text-body`, `Table` → `text-body`,
`Button`/`Badge` → `text-small`/`text-label`, `Input` → `text-body`. Today the same line
is 12px in `Card`, 13px in package `Button`, 14px in the **local** `Button` fork and
14px in `Input`.

### Deleted from the token file

`--shadow-x`, `--shadow-y`, `--shadow-blur`, `--shadow-spread`, `--shadow-opacity`,
`--shadow-color` (declared, never referenced; ramps are literals) · `--radius-2xl/3xl/4xl`
(2 consumers of `2xl`, 0 of the others) · `--font-serif` (0 uses) · the literal
`--font-sans: Inter, …` in both themes (F6: it shadows next/font's `--font-sans`; rename
to `--font-geist-sans` and reference it from `@theme inline`).

Kept and declared canonical: the 5 `--status-*`, the 5 role triples, `--control-border`,
`--border` (dividers only — surfaces use the ring), `--chart-1..5`.

## Target inventory

Owner = the only file allowed to define the component. Consumers = files importing it.

| Component | Owner | Consumers | Status |
|---|---|---|---|
| `Button`, `Input`, `Select`, `Badge`, `Table`, `Tabs`, `Dialog`, `Sheet`, `DropdownMenu`, `Tooltip`, `Label`, `Skeleton`, `Switch`, `Checkbox`, `Progress`, `Popover`, `Command`, `Sidebar` | `vendor/packages/ui/src/components/shadcn/*` | 5–90 each | **canonical** |
| `Card` (+`Header/Title/Description/Action/Content/Footer`) | `vendor/packages/ui/src/components/shadcn/card.tsx` | 107 | **canonical**, gains `data-surface` + `CardTitle as` |
| `DataTable` | `vendor/packages/ui/src/components/data-table/*` | 3 | **canonical**, but see slice 22 — 3 consumers for 1.9k lines |
| `PageHeader` / `PageFrame` | `components/dashboard/PageHeader.tsx` | 35 / 23 | **canonical** |
| `StatStrip` / `StatStripItem` | `components/dashboard/StatStrip.tsx` | 96 / 75 instances | **canonical**, fix F1 first |
| `StatusBadge` / `StatusDot` | `components/dashboard/status.tsx` | 41 / 3 | **canonical**, must own `STATUS_META` only (F2) |
| `EnvironmentBadge` | `components/dashboard/env-badge.tsx` | 9 | **canonical**, becomes the only `ENV_META` (F4) |
| `EmptyState` / `FilteredEmptyState` | `components/dashboard/EmptyState.tsx` | 50 / 15 | **canonical** |
| `PageSkeleton` / `TableSkeleton` / `LineSkeleton` | `components/dashboard/Skeletons.tsx` | 21 / 2 / 3 | **canonical** |
| `PageErrorState` | `components/dashboard/PageStates.tsx` | 13 | **canonical** (the *only* thing left in that file) |
| `Freshness` / `StreamReconnectBanner` / `formatTimeAgo` | `components/dashboard/freshness.tsx` | 9 / 7 | **canonical**; `formatTimeAgo` absorbs `mesh-pulse-model.ts:9` |
| `SectionNav` | `components/dashboard/SectionNav.tsx` | 3 | **canonical**, adopt everywhere a tab strip exists (R7) |
| `ScopeLabel` | `components/dashboard/ScopeLabel.tsx` | 9 | **canonical** |
| `CommandPalette` / `SearchTrigger` / `HeaderLiveStatus` | `components/dashboard/*` | 1 each | **canonical** |
| `ConfirmDialog` | `components/dashboard/ConfirmDialog.tsx` (new) | 0 → 5 | **extract** from 5 forks |
| `FormField` (`TextField`) | `components/dashboard/FormField.tsx` (new) | 0 → 100+ | **extract** from `admin/providers/_components/text-field.tsx` + `docker/_components/create-container-modal/form-primitives.tsx` (A8) |
| `LogSurface` | `components/dashboard/LogSurface.tsx` (new) | 0 → 6 | **extract** from the 6 viewers; tokenised, one theme switch |
| `Panel` / `PanelHeader` | `apps/web/src/app/dashboard/_components/panel.tsx` | 5 | **delete** (D1) |
| `DashboardLoadingSkeleton` / `Spinner` / `Branded` | `components/dashboard/DashboardLoadingSkeleton.tsx` | **0** | **dead** |
| `PageLoadingState` | `components/dashboard/PageStates.tsx` | **0** | **dead** |
| `StatusMetric` | `components/dashboard/status.tsx:308-372` | **0** | **dead** |
| local `Button` / `Spinner` | `apps/web/src/components/ui/*` | 1 / 1 | **fork**, delete |
| `map.tsx` | `apps/web/src/components/ui/map.tsx` | 1 | **move** to `components/map/` (not a UI primitive) |

## Destructive actions — delete list

| Path | What | Evidence | Risk / prerequisite |
|---|---|---|---|
| `apps/web/src/assets/css/tailwind.css` | 95-line stale Tailwind fork | never imported; `rg 'assets/css'` finds only `xyflow.css` (F14) | none — verify no `@import` |
| `apps/web/src/assets/css/tw-animate.css` | 625-line animate fork | same; `tw-animate-css` is the patched, imported one | none |
| `apps/web/src/components/ui/button.tsx` | local `Button` fork (`rounded-lg`, `text-sm`, `ring-3`, `Slot` from `radix-ui`) | 1 import (`app/setup/_component/ErrorScreen.tsx:12`); package Button is `rounded-md`, `text-[0.8125rem]`, `ring-2` | rewire 1 import to `@n0safe-labs/ui/components/shadcn/button` |
| `apps/web/src/components/ui/spinner.tsx` | local `Spinner`, `aria-label="Loading"` | 1 import (`app/setup/loading.tsx:1`); package version takes a `label` prop | rewire 1 import; pass `label="Loading setup"` |
| `components/dashboard/DashboardLoadingSkeleton.tsx` | 3 exported skeletons, 9.2 KB | **0 consumers** outside the file | none |
| `components/dashboard/PageStates.tsx:20-96` (`PageLoadingState`) | third page-loading surface | **0 consumers**; `PageSkeleton` covers 21 | delete the function, keep the file for `PageErrorState` and rename it `PageErrorState.tsx` |
| `components/dashboard/status.tsx:308-372` (`StatusMetric`) | bento tile | **0 consumers**; still exported from the barrel | delete `StatusMetric` + its barrel line |
| `components/dashboard/status.tsx:55-108` (`statusToneFrom`) | second status table | `exited` = danger here, neutral in `STATUS_META` (`:198`); `queued/starting/restarting` = busy vs warning (F2) | add `tone` to `StatusMeta`, derive; 1 remaining caller (`_components/activity-feed.tsx:14`) |
| `app/dashboard/_components/panel.tsx` | second surface primitive | 5 consumers, all in `app/dashboard/_components/`: `activity-feed`, `needs-you`, `onboarding-checklist`, `platform-status`, `vitals-panel` | prerequisite: `Card data-surface="inset"` + `CardHeader ruled` |
| `app/dashboard/projects/[projectId]/services/[serviceId]/configuration/environment/environment-view.tsx:70-75` | local `ENV_META` | contradicts `env-badge` (preview sky vs violet; dev emerald vs blue) (F4) | import the one map |
| 4 confirm dialogs: `projects/_components/ConfirmDialog.tsx`, `projects/[projectId]/deployments/_components/confirm-dialog.tsx`, `nodes/_components/confirm-dialog.tsx`, `docker/_components/docker-confirm-dialog.tsx` (+`cluster/_components/confirm-node-change-dialog.tsx`) | 5 near-identical destructive-confirm frames | identical Dialog+Footer skeletons, drifting prop shapes | prerequisite: slice 23's confirmation policy; keep the best copy semantics |
| `components/dashboard/mesh-pulse-model.ts:9` (`formatAgo`) | second relative-time helper | `freshness.tsx:30` is the canonical one; 4 more bespoke `Intl.RelativeTimeFormat` sites (3 in devtools, excluded) | re-export from `freshness` |
| `vendor/packages/ui/src/components/shadcn/{accordion,alert-dialog,form,radio-group,scroll-area,slider,toggle-group}.tsx` | 7 primitives, 0 app imports | counted: 0 consumers each, no internal import | `bun x shadcn add <x>` regenerates; exclude `calendar` (used by `calendar-date-picker`) and `input-group`/`sheet`/`spinner` (internal to `command`/`sidebar`/`button`) |
| `--radius-2xl/3xl/4xl`, `--font-serif`, `--shadow-{x,y,blur,spread,opacity,color}`, `--table-{row,head}-height` | 10 tokens with no consumers | `rg` counts in this slice | codemod 7 `rounded-2xl` → `rounded-xl` |

Total: **~900 lines of dead CSS/TSX deleted, 2 primitives reduced to 1, 6 colour
vocabularies reduced to 1, 5 duplicate frames reduced to 1.** This is the largest
deletion-per-effort in wave 2.

## New system capabilities

| # | Capability | User value | Data / API | Effort |
|---|---|---|---|---|
| C1 | **Component gallery as a route** — `/dashboard/dev/components`, dev-gated. Every canonical component, every variant, every state, both themes, side by side. | The only place a designer and an engineer can agree on "correct" without reading 548 files. Doubles as the visual-regression fixture. | static | S |
| C2 | **Token lint** — `no-restricted-syntax` on string literals in `apps/web/src/**/*.tsx`: ban raw palette (`(text|bg|border|ring|from|to)-(red|amber|emerald|sky|violet|rose|green|blue|slate|zinc)-\d{2,3}`), `text-\[\d+px\]`, `bg-(card|background)/\d+` outside `/40` and `/60`, `rounded-2xl`. | Ends F7/F10/F15 and D3 at the gate instead of in review. | `tooling/config-eslint` | S |
| C3 | **Import boundary** — `apps/web` may import `@n0safe-labs/ui/**` and `@/components/dashboard` (barrel only); `@/components/ui/*` and deep dashboard paths fail lint. | No second `Button`, no `../../../panel`. | same config | S |
| C4 | **Visual regression** — Playwright screenshots of C1 at 2 themes × 2 widths (375 / 1440), diffed against committed baselines. | Catches the single-line regressions that token tests cannot: F1's painted figure, F3's invisible banner. | CI job | M |
| C5 | **Contrast gate, component-level** — extend `__tests__/styles/contrast.test.ts` to render each `[data-slot]` in both themes and assert computed fg/bg pairs; fail on the 4 known failing pairs in `13-accessibility.md` until fixed, then forbid new ones. | Turns A14 from a prose warning into a red check. | node + happy-dom | M |
| C6 | **Dark/light parity test** — in the same render pass, assert no element under `components/dashboard` resolves to a literal `rgb(` value that is not in the token set (catches `bg-[#070b14]`, `text-amber-100`). | Prevents F3/F12 class of bug permanently. | same harness as C5 | S |
| C7 | **Density modes** — `data-density="comfortable\|compact"` on `<html>`, driving `--spacing-row`/`--spacing-head` and control height; one switch in account settings, persisted like the theme. Plus `@media (pointer: coarse)` raising interactive minimums to 44px (R3). | Operators on 1440p laptops and phones stop sharing one density. | client-only | M |
| C8 | **Inventory manifest** — `docs/design-system/INVENTORY.md`, generated from the barrel + a `@owner` JSDoc tag; CI fails when an exported component has no row. | The "canonical vs fork" question gets one answer, in one file, at review time. | static | S |

## The contribution rule (stops the next fork)

1. **Two import roots.** `@n0safe-labs/ui/components/shadcn/*` for primitives,
   `@/components/dashboard` for product primitives. `@/components/ui` does not exist
   after this slice. (Lint: C3.)
2. **A component earns a file at its second consumer.** First use is local; second use
   is a move into `components/dashboard` **in the same PR, deleting the first copy**.
   No "deprecate later": the fork is removed or the PR is rejected.
3. **No new visual value without a token.** A colour, radius, shadow, alpha or size that
   is not in the token table is added to `globals.css` in the same PR, or the PR fails
   C2. Same rule for status/environment/severity colour: it comes from
   `semantic-colour.ts`, never from a component (systemic 3).
4. **Every export has an owner row** in `INVENTORY.md` (name, owner path, consumers,
   status ∈ `canonical | fork | deprecated | dead`). C8 enforces the shape; a reviewer
   enforces the status.
5. **Dead code is deleted with its replacement, not after it.** `StatusMetric` sat
   exported with 0 consumers for a release; that is the failure mode the manifest and
   C2 exist to prevent.

## Implementation plan

**P0 — tokens, no visual change (1 PR).** Wire `--text-*` + `--spacing-row/head` +
`--terminal-*` into `@theme`; delete the 10 dead tokens and the six `--shadow-*`
helpers; alias `--shadow-2xl` → `lg`; rename the font vars. Acceptance: `globals.css`
has no token without a consumer or a documented role; `styles/README.md` gains the
radius/alpha/elevation table from D2–D4.

**P1 — the delete list (1 PR, no feature work).** Remove everything in the table above
except the extracted components (`ConfirmDialog`, `FormField`, `LogSurface`). Rewire the
2 local-primitive imports. `git rm` the 720 CSS lines. Acceptance: `rg
'components/ui/(button|spinner)|assets/css/(tailwind|tw-animate)|StatusMetric'` → 0.

**P2 — one surface, one status table (1 PR).** `Card` gains `data-surface` +
`CardHeader ruled` + `CardTitle as`; delete `Panel` at its 5 sites; add `tone` to
`StatusMeta` and delete `statusToneFrom`; point `environment-view` at `env-badge`.
Acceptance: no `Panel` import; `statusToneFrom` gone; `rg 'ENV_META'` → 1 definition.

**P3 — the gallery and the gates (1 PR + CI).** C1 route, then C2/C3/C6, then C4/C5
baselines, then C8 manifest generated from the now-clean barrel. Acceptance: a
deliberate `text-[10px]` and a `bg-emerald-500/10` both fail lint; the gallery renders
every canonical component in both themes at 375px and 1440px.

**P4 — the three extractions (spans slices 21/23/42).** `ConfirmDialog` (5→1),
`FormField` (from the providers text-field, A8), `LogSurface` (6→1, consuming
`--terminal-*`). Each lands with its consumers migrated and its forks deleted.

## Acceptance criteria

1. `globals.css` contains no token without a consumer: the audit list of 10 dead tokens
   is gone and `styles/README.md` documents every remaining one with a use.
2. Exactly one surface primitive exists (`Card`), with three documented alphas and four
   documented radius roles; `Panel` and `rounded-2xl` have 0 references.
3. `rg 'StatusMetric|PageLoadingState|DashboardLoadingSkeleton|components/ui/(button|spinner)' apps/web/src` → 0 matches.
4. Lint fails on `text-[10px]`, on a raw palette status class, and on a deep
   `@/components/dashboard/*` import — demonstrated by three committed fixtures.
5. `/dashboard/dev/components` renders every row of the inventory table in both themes
   at 375px and 1440px, and its screenshots are the visual-regression baseline.
6. `INVENTORY.md` lists ≥ 25 components with owner, consumers and status, and no entry
   has status `dead`.

## Open questions

- Is `DataTable` (1.9k lines, 3 consumers) a design-system component or a slice-22
  product component? It decides whether C4's baseline covers it.
- Does the gallery ship in production behind a role gate (useful for design QA on real
  data) or stay dev-only (smaller bundle, no accidental exposure)?
- Density: is `compact` a user preference, or a device inference (`pointer: coarse` →
  comfortable)? Two switches for one concern is how F14 happened.
- Is the terminal *always* dark by identity (F12 open question)? If yes, `--terminal-*`
  gets one theme value and C6 must allow-list the log subtree.
