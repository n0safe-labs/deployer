# 04 — Component system

Wave 2 already decided *which* primitives are canonical (`proposals/30`) and proved the
state vocabulary (`proposals/50`). What is still missing is a **contract**: each primitive
owns one job, a closed set of variants, and a prop surface small enough that a call site
cannot invent a second look. This slice is that contract, plus the forks it kills.

## 1. Modern direction — instrument panel, not component sampler

One product language, five rules:

1. **One surface.** `Surface` is the only box. Structure comes from a hairline ring and
   whitespace, never from stacked borders, shadows or blur. Elevation exists only on
   overlays (dialog, sheet, popover).
2. **Four sizes, four radius roles.** Type: `page-title / section-title / body / label /
   mono`. Radius: surface `lg`, control `md`, inset `sm`, chip `full`. No fifth step, no
   call-site arithmetic on alpha (`/30`, `/50`, `/85` are not vocabulary).
3. **Anatomy before props.** Every primitive is `<root data-slot data-density data-state>`
   with named slots. Variants are data attributes, not boolean cascades: `size`,
   `tone`, `density`, `state`. One `pending` boolean, one `aria-busy` derivation.
4. **A primitive announces nothing by default.** `role="status"` and `role="alert"` belong
   to the page, not to a chip, skeleton or freshness line (`proposals/50` §4).
5. **The default screen is the decision.** Every component presents the smallest state
   that still lets the operator act; detail is one disclosure away.

### Interaction details that are part of the component, not a later pass

| Concern | Rule |
|---|---|
| **Density** | `data-density="comfortable\|compact"` on `<html>`, persisted like theme. Row `40 → 32px`, control `36 → 32px`, gap `12 → 8px`; type unchanged. `@media (pointer: coarse)` raises hit targets to 44px regardless. Tables drop low-priority columns via `data-priority`, never horizontal scroll on phones. |
| **Focus** | One `--ring` token. `:focus-visible` only; never `:focus` styling. Ring draws *inside* scroll regions and overlays (`-outline-offset-2`) so it is not clipped. Dialog opens on Cancel, returns focus to the trigger. Form fields never `autoFocus`. Table scroll region is focusable once; per-row actions use a roving tabindex, not 40 tab stops. |
| **Loading** | Skeletons match the final geometry (real row height, real column count) — never header bones. Refetch keeps the rows and sets `data-pending` (dim to 60%) + `aria-busy` on *one* region. Above 1s, a text hint ("Still loading…") appears inline; no spinner replaces content. Optimistic mutations render the pending value, not a toast. |
| **Motion** | 120ms state, 180ms overlay. `data-state` transitions only (`open/closed`, `pending/settled`); width/layout never animates. Reduced motion degrades to opacity and keeps the progress signal. |
| **Empty / failed** | Every primitive that can be empty takes `empty: ReactNode` (never a sentence in a stretched cell) and `error` + `onRetry`. A failed read renders `—` + retry, never `0`. |

## 2. Component organisation — the canonical inventory

Owner = the only file allowed to define the shape. Consumers are counts in this worktree.

| # | Component | Purpose | Variants | Forks to delete |
|---|---|---|---|---|
| 1 | **`Surface`** (absorbs `Card` + `Panel`) | The one box: page sections, toolbars, instrument bands | `plain` · `inset` (`bg-card/40`, no ring) · `chrome` (sticky/blurred) · `instrument` (hairline + signal rail) · `danger` | `app/dashboard/_components/panel.tsx` (5 refs), 7 `bg-card/` alphas, 4 `rounded-2xl`, 46 ad-hoc `border … rounded-xl` boxes |
| 2 | **`PageHeader` / `PageFrame`** | Title contract and first-paint geometry at every route | `page` (h1) · `section` (h2, dense) · `shell` (layout-owned) · `frame` (`shape: table\|cards\|detail\|split`, `rows`, `strip`) | `PageSkeleton` header bones, `PageLoadingState`, 9 dead pre-PPR loaders, hand-rolled `h1 text-2xl` blocks |
| 3 | **`DataTableShell`** | The one list renderer: states, sticky header, row actions, expansion | `table` · `compact` · `selectable` · `sticky` · `grouped`; `isLoading` / `isFetching` / `error` / `empty` / `filtered` | 41 raw `shadcn/table` importers, per-route sort/filter chrome, `?? 0` cells, `StatusBadge` duplicated inside cells |
| 4 | **`StatStrip` / `Metric` / `MetaChip`** | Inline figures and compact evidence, never a KPI grid | `strip` (row) · `metric` (`label value hint tone delta`) · `chip` (`muted\|semantic`, icon optional) | `platform-status` evidence `<p>`, `RedeployNeededBadge`, `env-badge`, `ScopeLabel`, inbox severity chip, freshness dot |
| 5 | **`Status` (`StatusBadge`/`StatusDot`/`StatusLabel`)** | One semantic status table for every resource and stream | size `sm\|md`; form `dot\|badge\|text`; `pulse` (stream only) | `statusToneFrom`, `STATUS_VARIANT`, `TONE_DOT` (×2), `ContainerStatusBadges`, `ENV_META` in `environment-view.tsx` |
| 6 | **`FormField` / `FormSaveBar`** | One field unit and one commit point | `text\|textarea\|select\|switch\|secret\|number` · `inline` (edit-in-place) · `readonly`; save bar with `dirtyCount`, `disabledReason` | `settings/node/_components/field.tsx`, `admin/providers/_components/text-field.tsx`, remaining `Label + Input + p.text-destructive` triples |
| 7 | **`DecisionDialog` / `FormSheet`** | Modal = decision; sheet = form or detail. Never a form in a modal | confirm `none\|consequence\|typed`; sheet `right\|bottom`, `form\|detail`, `dirtyGuard` | `projects/_components/ConfirmDialog.tsx`, `docker-confirm-dialog.tsx`, `containers-action-confirm.tsx`, 2 `alert-dialog` sites, form-in-`Dialog` call sites |
| 8 | **`CommandPalette`** | The keyboard: navigate, act, find a record, change scope | `navigate · action · search · scope`; result rows carry `type`, `scope`, `disabledReason`; recent per user | palette's own nav catalogue (already flat), `SearchTrigger` forks, shortcuts modal acting as a pseudo-palette |
| 9 | **`LogConsole`** | One log/terminal surface, one theme switch | `read\|stream\|terminal`; toolbar `follow\|pause\|wrap\|search\|download`; ANSI in terminal only | 5 viewers (`atomics/logs`, `docker/logs`, `deployment-logs-viewer`, `service-output-tab`, `terminal-viewer`) and the per-pane `logDarkMode` toggle |
| 10 | **`Timeline`** | One ordered-fact list: what happened, when, by whom | `run` (deploy lifecycle) · `audit` (event) · `incident` (alert→recover); item state `done\|active\|failed\|skipped\|pending` | 4 hand-rolled `<ol><li>` timelines with their own `DOT` maps (`deployment-timeline`, `deployment-run-detail`, `docker-image-pull-progress-panel`, both `security-tab`s) |

### API contract (prop surface, abbreviated)

```ts
// components/dashboard/surface.tsx
Surface({ as, surface = 'plain', tone, className, children })
  // data-surface = plain | inset | chrome | instrument | danger
SurfaceHeader({ title, description, actions, ruled })   // ruled = the border-b header
SurfaceBody · SurfaceFooter

PageHeader({ eyebrow, title, badge, description, actions, tabs, size = 'page' })
PageFrame({ ...PageHeaderProps, shape, rows = 6, strip = true, contentClassName })

DataTableShell<T>({ label, rows, columns, rowKey, density?, stickyHeader?,
  isLoading?, isFetching?, error?, onRetry?, empty, filtered?, selection?,
  rowActions?, subRow?, onRowOpen? })                  // no router reads inside

StatStrip({ label, bare?, trailing?, children })
Metric({ label, value, hint?, tone?, loading?, delta?, title? })
MetaChip({ tone = 'muted', icon?, children, title? })

Status({ status, form = 'badge', size = 'md', pulse?, label? })

FormField({ label, children, help?, error?, required?, inline?, id? })
FormSaveBar({ dirtyCount, onSave, onDiscard, pending?, disabledReason? })

DecisionDialog({ level, title, objectName, confirmLabel, consequence?,
  blockedReason?, error?, pending?, onConfirm, onOpenChange })
FormSheet({ open, onOpenChange, title, side, describe?, footer, children })

CommandPalette({ mode, scope?, onRun })                // one mount, per-page mode
LogConsole({ mode, lines, follow, onFollowChange, toolbar?, empty?, reconnect? })
Timeline({ variant, items, empty? })                    // item: { id, at, label, state, meta? }
```

## 3. Destructive actions

| Delete | Evidence | Replaced by | Risk / prerequisite |
|---|---|---|---|
| `Panel` + its 5 call sites | `app/dashboard/_components/panel.tsx`; `Surface inert` | `Surface surface="instrument"` + `SurfaceHeader ruled` | The command center's look must survive the port; screenshot it first |
| 41 raw `Table` call sites | `grep -rl shadcn/table` = 41 vs 3 `DataTableShell` importers | `DataTableShell` (`compact`, `selectable` added) | Migrate the 8 busiest list pages first; a raw table stays legal only inside `DataTableShell` |
| 3 old confirm forks | `projects/_components/ConfirmDialog`, `docker-confirm-dialog`, `containers-action-confirm` | `DecisionDialog` (`consequence` level) | Typed-confirmation copy is worth keeping; step-up re-auth is still unrendered |
| Form-inside-`Dialog` | 49 files import `Dialog`, `0` import `Sheet` | `FormSheet` for anything with >2 fields | Sheet must own dirty-guard + focus return before the first migration |
| 5 log viewers + per-pane theme toggle | `bg-[#070b14]` in 5 files; `logDarkMode` in the scan panel | `LogConsole` on `--terminal-*` tokens | Terminal may stay always-dark by identity; the token still owns the value |
| `statusToneFrom`, `TONE_DOT`, `STATUS_VARIANT`, `ENV_META` | `status.tsx`, `freshness.tsx`, `environment-view.tsx` | one `semantic-colour.ts` (`status`, `environment`, `severity`, `provider`) | 18 `statusToneFrom` call sites; migrate by codemod, then delete |
| 4 timelines with local DOT maps | `deployment-timeline.tsx:9-17` and peers | `Timeline variant="run\|audit\|incident"` | Audit view needs actor/scope columns; size them before migrating |
| Remaining sub-12px text, `rounded-2xl`, `bg-card/*` | 16 files use `text-[10px]/[11px]`, 4 use `rounded-2xl` | `text-label`, `rounded-lg`, three alphas | Lint rule lands first, otherwise the fix regrows |

## 4. New system capabilities

| # | Capability | User value | Data / API | Effort |
|---|---|---|---|---|
| C1 | **Manifest** — `docs/design-system/INVENTORY.md` generated from the barrel + an `@owner` JSDoc tag; CI fails on an export with no row or `status: dead` | "Canonical or fork?" has one answer at review time | static | S |
| C2 | **Gallery as a contract test** — extend `/dev/components` (already exists) to every variant × 2 themes × 375/1440; screenshots are the visual-regression baseline | A designer and an engineer can agree on "correct" without reading 500 files | fixtures | M |
| C3 | **Token lint** — ban raw palette, `text-[<12px]`, `bg-card/(30\|50\|75\|85)`, `rounded-2xl`, deep `@/components/dashboard/*` imports, `role="status"` inside `*State*`/`*Skeleton*` | The next fork is a red check, not a review argument | `tooling/eslint` | S |
| C4 | **Density preference** — `data-density` on `<html>`, account toggle, coarse-pointer override, `Metric`/table/control read it | Laptop operators and phones stop sharing one density | client only | M |
| C5 | **Primitive contract tests** — one `.test.tsx` per primitive: accessible name, role, focus order, `aria-busy`, keyboard dismiss, disabled reason announced | Catches the a11y regressions token tests cannot | vitest + happy-dom | M |
| C6 | **Prop-surface snapshot** — exported prop types snapshotted; a widening (new boolean, new arbitrary string union) fails review | Stops the "just one more variant" drift that produced `Card` vs `Panel` | TS API extractor | S |
| C7 | **Fork budget** — a component may not gain a second consumer without moving into `components/` in the same PR; CI checks `INVENTORY.md` consumer counts | Deletion stays the default | repo tooling | S |

## 5. Implementation plan

**P0 — surface and tokens (1 PR).** `Surface` with `surface`/`tone`/`ruled`; port `Panel`'s
5 sites; delete 7 alphas, 4 `rounded-2xl`, dead shadow/radius tokens. Acceptance: `rg
'panel\|bg-card/(30\|50\|75\|85)\|rounded-2xl' apps/web/src` → 0.

**P1 — header and table (2 PRs).** `PageHeader size`/`tabs`; `PageFrame shape detail|split`;
`DataTableShell` gains `compact`, `selectable`, `onRowOpen`; migrate the 8 busiest lists.
Acceptance: no route paints header bones; the 8 pages render all five states from the shell.

**P2 — semantics and facts (1 PR).** `semantic-colour.ts`; `Status` size/form; `MetaChip`;
`Timeline` three variants; migrate 4 timelines and 6 chip dialects. Acceptance: one status
table, one env map, zero local `DOT` maps.

**P3 — forms and overlays (2 PRs).** `FormField` into 2 existing views and the 2 local field
forks; `FormSaveBar` adoption; `FormSheet` + dirty guard; migrate 3 confirm forks.
Acceptance: `Sheet` has ≥3 consumers and `AlertDialog` 0; no multi-field form opens in `Dialog`.

**P4 — palette and log console (1 PR).** Palette modes + disabled reasons; `LogConsole` on
`--terminal-*`; delete 5 viewers and `logDarkMode`. Acceptance: one log surface, theme switch
reaches it, `#070b14` gone.

**P5 — the gates (1 PR + CI).** C1/C2/C3/C5/C6; gallery baselines committed. Acceptance:
a deliberate `text-[10px]` and a `bg-emerald-500/10` each fail lint.

## 6. Acceptance criteria

1. Exactly one surface primitive exists; `Panel`, `rounded-2xl` and the five non-canonical
   `bg-card` alphas have zero references.
2. Every list page renders loading, refetch, error, empty and filtered-empty through
   `DataTableShell`; raw `Table` imports exist only inside the shell.
3. `semantic-colour.ts` is the sole definition of status, environment, severity and provider
   tones; `statusToneFrom`, `TONE_DOT`, `ENV_META` are gone.
4. A refetch dims the rows to `data-pending` and never replaces them with a skeleton; one
   `aria-busy` region per page.
5. `data-density="compact"` changes row/control height without changing type size, and a
   coarse pointer yields ≥44px targets.
6. Focus ring is visible inside scroll regions and overlays, dialog focus starts on Cancel
   and returns to the trigger, and no primitive sets `role="status"`.
7. Every primitive has a row in `INVENTORY.md` and a contract test; the gallery renders
   every variant in both themes at 375 and 1440.
8. No primitive exposes a raw colour, radius, or spacing class in its API.

## Cross-slice notes

- Slice 02 (layout) owns the page template that composes `Surface` + `PageHeader`; this slice
  owns only the contract, not the grid.
- Slice 06 (data display) extends `DataTableShell` with charts and filter bars; slice 22 of
  wave 2 remains the authority on column config.
- Slice 07 (forms) owns progressive disclosure and diff/save semantics; `FormSheet` is the
  container it needs, not a second form system.
- Slice 20 (logs) owns follow/pause policy; `LogConsole` is the only surface it may style.
- `Tile`/`KPI card` is deliberately absent: the top-of-page metric grid stays banned
  (`apps/web/AGENTS.md`), and `Metric` inside `StatStrip` is the sanctioned form.
