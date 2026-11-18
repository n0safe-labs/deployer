# 06 — Data display: lists, tables, charts, timelines

Baseline: wave-2 22 (list & table system) and 43 (analytics), wave-1 15 and 09. Two wave-2
deliverables landed: `components/data-table/DataTableShell.tsx` (users, audit) and the analytics
`range`/`compare`/`markers` utils. The rest is pre-wave-2: 38 routes render `<TableHead` directly,
`use-docker-data-table.ts` has three callers, `vendor/.../data-table/` holds 10 files plus
`exceljs`, `--table-row-height`/`--table-head-height` (`globals.css:294-296`) sit unused, and
seven tables set `sticky top-0` on `<thead>` where nothing can stick.

## 1. Modern direction
The console is a **ledger instrument**: numbers are the content, chrome is hairlines.

- **Type.** Numbers are `tabular-nums`, right-aligned; identifiers (service, node, short
  container id, deployment id) are mono at `--text-mono`, one weight lighter than the name;
  names are body 14, no bold except the primary column.
- **Structure.** One hairline per row, no zebra, no row card, no vertical cell borders. A section
  is one `Card` holding filter bar + table + pager, never a card per row group.
- **Colour.** Semantic only: `--status-*` for status and success/failure series, `--chart-1..3`
  for neutral series; `--chart-4/5` (326°/345°, `globals.css:135-139`) sit 20° from chart-1 and
  are retired from data display.
- **Motion.** Row insert fades 120 ms; sort never animates positions; expand is a 160 ms reveal;
  series animate on range change only.
- **Density is a setting, not a page prop.** `data-density="compact|default|roomy"` on `<html>`,
  persisted beside the theme: `--table-row-height` 2 / 2.5 / 3rem, head 2 / 2.25 / 2.5rem.
  Default is **compact** (32px) because the job is scanning 100+ rows; padding derives from those
  tokens, never `h-10`/`h-9` (`vendor/.../shadcn/table.tsx:94,107`).

### Row anatomy and priority columns
Priority is declared per table: **1** name (always, sticky left, truncated with `title`, carries
the row link) and **2** status (always, badge + text, never colour alone); **3–4** scope
(project/env/role) and when (relative, absolute UTC on `title`) at ≥ `md`; **5** one decision
metric (duration, replicas, size) at ≥ `lg`, `align: end`, tabular-nums; **6–7** actor and
id/raw enum/JSON, hidden by default. Ids and enums are never columns — they belong to row detail.

Hard cap **7 columns** at `lg`, 5 at `md`, 3 facts on a card. A table needing 12 (the node
allocation fleet tab had 12) is two tables or one detail panel. Columns 5–7 are opt-in via
`?cols=` with defaults computed from the priority list, so a new column cannot silently widen
every table.

### Filters and saved views
One filter object per route, declared beside the columns, feeding URL + list query + export
(22's `defineFilters`). Wave 3 adds the missing half:

- **Chip bar.** Active filters render as removable chips under the search input (`field: value`
  + `×`), with `Clear all` at the end. One visible filter equals one chip.
- **Saved views.** A named param map (`{status, env, cols, sort}`), per user in localStorage,
  **max 5**, selected via `?view=<slug>`; editing a param detaches it ("modified · Save as view").
  Every view is also a copyable link, so sharing never needs storage.
- **Search and selection.** One server-side input where the API filters, 300 ms debounce,
  `placeholderData` keeping rows during fetch — never a client filter over 100 rows labelled "no
  results". `?sel=` caps at 50 ids, rendered as a bar above the pager with count, actions and
  `Clear`; ids the actor cannot act on are rejected, not silently skipped.

### Row detail: a rule, not a preference
**Inline `subRow`** for a read-only payload ≤ 5 lines compared with siblings (audit JSON, scan
finding). **Route-backed sheet** for object detail with 3–6 facts and 1–3 actions (deployment run
at `?deploymentId=`, user, volume). **Full route** when the object has its own chart, log stream
or timeline, or reading takes > 20 s (service health, node workspace, container).

Non-negotiable: **if the URL cannot reproduce it, it is not detail.** The container modal is a
`DialogContent` at `w-[96dvw] h-[85dvh]` (`container-detail-modal-content.tsx:130`) with tabs and
scrolling tables — a page wearing a dialog. It becomes `…/docker/containers/[id]`, a sheet ≥ `md`
(480–640px) and a route below. Inline expansion is only `subRow`; a nested `overflow-x-auto`
inside a row is banned.

### Charts
Four kinds, one unit each, declared once in `MetricChart` over `ChartContainer`: **count**
(0…max integers, `42`), **percent** (fixed 0–100, `88%`), **rate** (0…max, `formatBytes` + `/s`),
**duration** (0…max, `formatDuration`).

- **Axes.** Y starts at 0 for count/percent, one unit, never dual-axis; 3 horizontal grid lines
  max, no vertical grid or border; X ticks follow the derived bucket, printed in words above the
  plot. Percent never auto-scales.
- **Series and markers.** Line for trend, bar for counted buckets, stacked only when parts sum to
  a whole; colour always paired with dash or point shape. Deploy/rollback ticks come from
  `planRunMarkers`, each a focusable button with an accessible name; runs outside the window are
  dropped, never clamped.
- **Comparison and gaps.** Dashed previous-period series plus one delta chip (`+12% vs prev 7d`);
  no prior data says so, never −100%. `number | null` renders a dotted band with a caption, never
  `0`.
- **Reading without sight.** The chart's sentence plus keyboard-reachable `<details>` data table
  (already `deployment-activity-card.tsx:49-80`) is the primitive; below `md` the table is the
  chart.

### Timelines
One `Timeline` primitive (extract from `deployment-timeline.tsx`): ordered steps, state dot
(done / active / failed / cancelled / pending), optional absolute time and elapsed,
`no timestamp recorded` when a step has no time. Vertical for run and audit history, horizontal
for a run's duration bar; never invent an event to fill a gap, and a surface with only "now" is a
status panel.

### Mobile card transformation
Family is declared where the table is written, not inferred from column count. **A (entity)** —
containers, images, volumes, networks, domains, nodes, users, projects, services, roles,
allocations — becomes a card with name, status, ≤ 3 facts and a `⋮` sharing the row actions and
`rowHref`; filters collapse to one button showing the active count. **B (journal)** — deployments,
audit, activity, approvals — becomes a card with subject, status, scope, relative time, actor,
Load older, no pager. **C (inspector)** — scan findings, container tabs, image layers — keeps a
labelled focusable scroll region inside the sheet, because a card per CVE is worse than a scroll.
Target: no page-level horizontal scroll at 375px, status visible without opening the card.

## 2. Page organisation
No route moves here; 05 owns paths. This slice owns the surface *type*: entity lists
(`docker/containers`, `network/domains`, node fleet, allocations) get family A; journals
(`deployments/*`, audit, docker activity, approvals) get one family B shell with cursor paging;
`settings/users`, `projects`, `services` ×2, `roles` and `secrets` ×3 get server filters and merged
duplicate views; `docker/images` flattens tags to one row per repository with a tag popover;
`analytics` and service health are chart pages with a health panel. `DataTableShell` already owns
loading/empty/filtered/error; wave 3 adds sort heads, filter serialization, selection, column
chooser, mobile cards and route-backed rows to that file, not a second wrapper.

## 3. Destructive actions
1. **Delete `vendor/packages/ui/src/components/data-table/`** (10 files: resizer, toolbar,
   view-options, column-header, export, pagination) and **`exceljs`** (`apps/web/package.json:90`,
   `vendor/packages/ui/package.json:129`); one caller, no contract. Prerequisite: the two Docker
   tables move to the shell.
2. **Delete `use-docker-data-table.ts`**; keep its pure `sortAndPage` as `lib/table/sort.ts`.
3. **Delete the seven fake `sticky top-0` headers** (`deployments-table.tsx:93`,
   `activity-table.tsx:43`, `docker-view.tsx:258`, `projects-view.tsx:347`, both
   `services-view.tsx`); `stickyHeader` becomes the default inside a height-capped region.
4. **Delete the vendor `nowrap` default** (`table.tsx:107`) and `h-9`/`h-10` cell heights — they
   are why 12-column tables force page-level scroll.
5. **Delete `projects/_components/sparkline.tsx`** (zero importers), the 96dvw container modal
   with its nested scrolling tables, and per-page chart markup once `MetricChart`/`Timeline` carry
   it. Stop using `--chart-4/5` for series.

## 4. New features & actions
| # | capability | value | surface | data/API | effort | depends on |
|---|---|---|---|---|---|---|
| 1 | Column chooser + priority defaults | 12-column tables become scannable | every shell | `?cols=`, visible-column schema | S | shell |
| 2 | Saved views (5, per user) | incident filters are one click, not five | filter bar | localStorage + `?view=` | S | URL filters |
| 3 | Density switch | laptop scanning vs wall display | user menu | `data-density`, persisted | S | row tokens |
| 4 | Route-backed row detail | link to the exact run/container; sheet then route | deployments, containers, users | `rowHref`; `?deploymentId=` exists | M | 05 |
| 5 | Cross-filter from a chart bucket | click "Tue 14:00" → those runs | analytics → deployments | timestamp range on `deployment.list` | M | API range filter |
| 6 | Timeline primitive | run, node lifecycle and audit share one form | run detail, node detail | DTO timestamps only | S | 08 |
| 7 | Server CSV export with the visible filters | evidence that matches the screen | audit, deployments | audit export accepts every filter | S | filter object |
| 8 | Table keyboard model (↑/↓, Enter, `x`, `/`) | power users never touch the mouse | every shell | none | S | shell |

Not proposed: chart thresholds (no evaluator), column resize, group-by (no API), image export.

## 5. Implementation plan
**P0 — token truth (S).** `table.tsx`: density tokens, `whitespace-normal` default with
`data-nowrap`, labelled focusable scroll region, sticky default inside a height cap;
`data-density` and its switch. *Done when:* no page sets `sticky top-0`, no hardcoded row height,
no page-level scroll at 375px.

**P1 — finish the shell (M).** Sort heads (`aria-sort`, from `containers-table.tsx:37-99`), URL
filters via `useTableFilters`, chip bar, column chooser, selection bar, mobile cards, `rowHref`.
Migrate deployments ×3, audit, activity, projects, services ×2, roles, users, deleting the hook
and fake sticky headers in each commit.

**P2 — chart and timeline primitives (M).** `MetricChart` with the four kinds, gap band, markers
and comparison; `Timeline` extracted from `deployment-timeline.tsx`. Port the activity card and
container overview until one chart implementation remains under `_components/charts/`.

**P3 — detail surfaces (M).** Container/node/user detail behind a route, sheet ≥ `md`, route
below; audit and scan findings use `subRow` only; the 96dvw modal goes.

**P4 — Docker cleanup (S).** Flatten image tags, then delete `data-table/` and `exceljs`. **P5 —
capabilities** in value ÷ effort order: 3 → 1 → 2 → 8 → 7 → 6 → 4 → 5. Named API change:
`deployment.list` gains a `createdAt` range operator for #5; until it lands the bucket click is
absent, not a client filter over 100 rows.

## 6. Acceptance criteria
1. Reloading any list URL restores filters, sort, page, columns, density and view; back/forward
   works; no list keeps filter state in `useState`.
2. At 375px family A/B lists render cards with status visible and zero page-level horizontal
   scroll; family C keeps one labelled, focusable scroll region.
3. No table shows more than 7 columns at `lg` or 5 at `md`; a 12-column table fails review.
4. Every row's detail is reachable by URL and is what the row opens; no dialog over 720px.
5. `data-table/` is gone, `exceljs` is in no `package.json`, and no `<thead>` carries `sticky top-0`.
6. Every chart declares one kind and unit, gaps for `null`, a sentence plus a keyboard-reachable
   data table, its bucket in words, and series separated without colour.

## Cross-slice notes
- 02 owns the page templates and grid; 04 owns whether filter bar and chip bar are `Toolbar`
  variants or one component; 05 owns the detail routes.
- 09 inherits the scroll-region, `aria-sort`, marker and data-table contracts; 10 inherits the
  three families and must not add a fourth. 26/43 already ship range, compare and markers — this
  slice adds the primitive and the bucket click, not the features again.
