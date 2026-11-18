# 40 — Performance budget per route

Wave 3 fixed *what* each page is (REWORK §1.3, four templates). This slice
counts what each page *costs* before the first useful pixel: request-time reads,
reads that fire on mount, the modules those imports drag in, client components,
and where the streaming boundary actually sits. No wave-3 decision is reopened;
§26 of this wave owns the states themselves, not their cost.

## 1. Scope & method

Enumerated all 51 `page.tsx` under `apps/web/src/app/dashboard/`, plus the shell
(`dashboard/layout.tsx`) that every one of them mounts. For each route:

- read the loader and counted `prefetch`/`prefetchAll`/`prefetchAndGet` calls,
  distinguishing awaited (blocking) from fire-and-forget (serialized into the
  stream);
- read the view's hooks and counted `use*` reads that run regardless of user
  action (mount reads);
- walked the import graph within the route subtree for `recharts`, `cmdk`,
  `exceljs`, `@tanstack/react-virtual`, the vendored `data-table/**`, and the
  container modal;
- counted `'use client'` files per subtree (`grep -rl "'use client'"`);
- counted `fallback:` presence per page.

Measured facts: 51 dashboard pages, 22 with a `fallback` (29 without), 270
client components of 375 `.tsx` under `app/dashboard`, 360 of 500 `.tsx` in `src`.
Module sizes from the resolved packages: `exceljs/dist/exceljs.min.js` 928 KB,
`recharts/es6` 1.9 MB source, `cmdk/dist` 96 KB, vendored `data-table/` 23 files
/ 300 KB (`data-table.tsx` 91 766 B, `data-export.tsx` 30 730 B).

The shell mounts 4 list reads on **every** dashboard route: palette projects 100
+ services 100 (`command-palette.tsx:112-117`, mounted `layout.tsx:113`),
breadcrumb/tree projects 50 + services 50 (`DashboardBreadcrumbs.tsx:39-43`,
`SidebarProjectTree.tsx:57-61`, one cache entry), plus 4 point reads —
`useFleetServers` + `useMeshLocalNode` (`node-scope-picker.tsx:29-30`),
`useClusterSnapshot` (`HeaderLiveStatus.tsx`), `useAttention('open')`
(`attention-bell.tsx:16`). 300 rows, every navigation, whether or not the
operator opens ⌘K.

## 2. Current state, route by route

| Route | Blocking reads | Mount reads | Heavy imports | Client comps | Verdict |
|---|---|---|---|---|---|
| `/` | 9: attention, snapshot, nodes, admissions, deployments 50, projects 100, services 100, ingress, github-apps (`page.tsx:47-75`) | 1 SSE metrics (`dashboard-view.tsx:65`) + 4 shared shell | none | 10 | over budget ×4; 250 rows, of which the 100+100 duplicates the shell catalogue |
| `/operations` | 1 attention (`page.tsx:35-48`) | 0 (bell shares key) | none | 9 | on budget, but `?state=` refetches (`inbox-view.tsx:87`) |
| `/operations/audit` | 1 infinite page of 50 (`page.tsx:33-50`) | 0 | none | 2 | on budget; export re-reads 5 000 (`audit-view.tsx:114`) |
| `/operations/delivery` | 1 channels | 1 (gated by `push:stats`) | none | 3 | on budget |
| `/nodes` | 4: servers, allocations, nodes, local node (`page.tsx:34-56`) | 1 SSE mesh | none | 16 | over; 50-node list is fine, the 3 companions are not |
| `/nodes/[nodeId]` | 6: local node **awaited** then servers, allocations, nodes, 10 deployments, conditional config (`page.tsx:31-70`) | tabs on demand | none | 16 | over; one await serializes the rest |
| `/network` | 1 ingress (`page.tsx:31-36`) | 0 | none | 12 | on budget |
| `/projects` | 3: projects 100, services 100, deployments 100 (`page.tsx:44-57`) | 0 | none | 90 in subtree | over: 2 windows exist only to fill per-row cells |
| `/projects/[projectId]` | 4: project, services 100, environments, deployments 50 (`page.tsx:46-80`), no fallback | 0 | none | 28 | over, and blank until the last read lands |
| `/projects/[id]/services` | 2: services 100 + deployments 50 (`page.tsx:31-60`) | previews on demand | none | 18 incl. detail subtree | over; filtered client-side |
| `/projects/[p]/services/[s]` | 7: service awaited, then project, links, dependencies, ingress, deployments, environments (`page.tsx:30-80`) | **500 containers** (`service-detail-layout-inner.tsx:116-118`) | none | 17 | worst route; 500 rows to count one service's replicas |
| `/deployments` | 2: runs 100, services 100 (`page.tsx:29-40`) | 0 | none | 6 | over; filter/sort is client-side (`deployments-view.tsx:213-221`) |
| `/analytics` | 0 (`page.tsx` has no loader) | 4: metrics SSE, health SSE, runs 100, services 100 (`analytics-view-client.tsx:86-95`) | recharts (bar chart, static import) | 6 | client-only page: the chart is on the critical path |
| `/docker` | 4: containers 100, images 100, services 100, runtime.snapshot (`page.tsx:42-58`) | 1 SSE | none | 68 in subtree | over; snapshot feeds one cell |
| `/docker/containers` | 0 | 2 live stores (containers + images) | modal graph incl. recharts | 7 | correct shape; module graph not lazy |
| `/docker/images` | 2: deployments 100, images 100 (`page.tsx:24-36`) | 0 | vendored `data-table` 300 KB, `exceljs` chunk 928 KB | 4 | heaviest import graph in the console |
| `/docker/logs` | 1: containers 100 (`page.tsx:29-38`) | 1 log stream | none | 6 | on budget |
| `/docker/storage` | 2: networks 100 + volumes 100 (`page.tsx:24-33`) | 0 | none | 6 | one of the two is always unused (`?kind=`) |
| `/docker/activity` | 1: events 300 (`page.tsx:24-37`) | 1 SSE | none | 5 | 300 is a window, not a page |
| `/settings/users` | 2: users 20 + roles (`page.tsx:44-60`) | 0 | none | 9 | on budget |
| `/settings/account` | 0 (session route) | 0 | none | 2 | on budget |

Streaming boundaries are the second column that fails: 29 pages have no
`fallback`, so `page()` paints nothing where the body will be (project overview,
service overview, node detail, all five Docker sub-routes, settings/account's
neighbours). 22 have one.

## 3. Target specification

**Budget per template.** A route declares its template; the template declares
its reads. Anything above the row is a defect, not a preference.

| Template | Blocking reads | Mount reads allowed | Bytes of first-party rows |
|---|---|---|---|
| `overview` | ≤2 — one verdict read, one queue read | streams only (SSE/WebSocket) | 0 list windows |
| `list` | 1 page + 1 count (`meta.total` or summary) | 0, beyond live deltas | ≤ page size |
| `detail` | 2 — the subject, and one evidence read | tab reads on tab open | 0 list windows |
| `form` | 1 — the subject being edited | 0 | 0 |

**Layout budget: 0 blocking reads, ≤1 list read, ≤50 rows.** One catalogue read
feeds rail, breadcrumbs and palette, cached under one key, `enabled` only when
the palette opens. Point reads in the header (snapshot, node, attention) stay,
because each is a single row and each is visible in the chrome.

**Degraded-mode reads.** Every read is optional at the page level:

1. A failed side read renders `—` plus the one degraded row (§26), never `0`,
   never a page error.
2. A failed *blocking* read fails only its template block; the frame and the
   other blocks stay painted.
3. A stream failure degrades to the last payload with an age, not to a spinner.
4. No read may be added to a loader "so the number is right on first paint";
   if the number needs a read, the number needs a summary endpoint.

**Prefetch rules.** Prefetch only what the template budget names; use the exact
`queryOptions({ input })` the view's hook uses (already the house rule,
`lib/server/query.ts`); never prefetch two windows of the same entity at
different limits (palette 100 vs breadcrumb 50 today); never prefetch a second
variant behind an optional param (`/docker/storage`); await at most one read, and
only when a later read's key depends on it.

**No layout-level query loads 100 rows.** Enforced at review and in the budget
manifest: `limit ≤ 50` for any read issued above a route's `children`, and the
palette's entity search moves to a server `search` endpoint (wave-3 40, feature 7)
so ⌘K does not depend on a preloaded window at all.

## 4. Defect ledger

| # | Defect | Evidence | Consequence |
|---|---|---|---|
| 1 | Palette loads 200 rows on every layout mount | `command-palette.tsx:112-117`, mounted `layout.tsx:113`, no `enabled: open` | every route pays two list reads and two 100-row payloads before the operator presses ⌘K; a closed palette is the console's most expensive component |
| 2 | Two more 50-row project/service windows for chrome | `DashboardBreadcrumbs.tsx:39-43`, `SidebarProjectTree.tsx:57-61` | the same entities are fetched at 50 and at 100 under different keys: 300 rows to resolve ~4 names |
| 3 | `runtime.snapshot` prefetched for one cell | `docker/page.tsx:47-51` vs `docker-view.tsx:219-220` | a 4th blocking read whose only consumer prints "networks / volumes"; the engine page's time-to-first-paint is set by a decorative count |
| 4 | 500-container read, filtered in the browser | `service-detail-layout-inner.tsx:116-118`, filter at `:256-259` | opening any service fetches up to 500 containers to compute one service's replica health; on a busy node that is the slowest read of the page and it is not even the page's subject |
| 5 | `exceljs` + entire vendored data-table on the images route | `images-view.tsx:8,239-293`; `data-table/toolbar.tsx:14` → `data-export` → `export-utils.ts:47,50` | 928 KB async chunk plus 300 KB/23 files of table machinery for one list, while `DataTableShell` already exists (`components/data-table/DataTableShell.tsx`) |
| 6 | Container modal graph is statically imported by every row trigger | `containers-table.tsx:19`, `container-detail-modal-trigger.tsx:7` | mount is correctly gated (`:46-52`), but the chunk is not: 12 tabs, 8 hooks and recharts ship with the containers list |
| 7 | Chart on the only client-only page, with no boundary | `analytics/page.tsx` (no loader), `analytics-view-client.tsx:86-95`, `deployment-activity-card.tsx:3` | analytics has no server read to hide behind, so recharts is parsed before the first data point; the page also fetches 100 runs + 100 services purely to label markers |
| 8 | `?state=` refetches the whole queue | `inbox-view.tsx:87`, loader prefetches only `open` | changing a filter re-reads the 50-row derivation instead of filtering the payload already on screen |
| 9 | Storage prefetches the kind that is not shown | `docker/storage/page.tsx:24-33` | `/docker/storage?kind=volumes` still pays the networks read on every request |
| 10 | 29 of 51 pages have no streaming boundary | `grep -L fallback: $(find … -name page.tsx)` | the shell paints but the body is blank until the slowest read resolves; the node and service pages await twice before anything appears |

Not found, and this slice says so with the count:

- **No monaco, no xterm, no `@tanstack/react-virtual` importer anywhere**
  (`@tanstack/react-virtual` is in `package.json:74`, zero imports; `xterm`
  appears only as a colour table in `docker/logs/_lib/ansi.ts:57`; the terminal
  is a 493-line in-house `TerminalViewer`). The defect is not a heavy terminal
  library, it is defect 6 — the modal's module graph.
- **Charts are not loaded on pages without charts.** `recharts` has exactly two
  importers: `analytics/_components/deployment-activity-card.tsx:3` and
  `docker/_components/container-detail-modal/tabs/overview-tab.tsx:1`.
  `projects/_components/sparkline.tsx:2` imports recharts and has zero importers
  — a dead file, not a live cost. Delete it with the vendored table.

## 5. New features & actions

| # | Capability | Value | Surface | Data need | Effort |
|---|---|---|---|---|---|
| 1 | **Budget manifest + CI gate** | a route cannot merge above its template's read/byte budget | `_models/route-budget.ts` per route, one test walking every `page.tsx` | none — parse loaders statically | S |
| 2 | **Shell catalogue read** | one ≤50-row read replaces palette 100+100, crumbs 50+50, tree 50+50; palette `enabled` on open | shell + ⌘K | `search`/`catalogue` endpoint (wave-3 40 #7) | M |
| 3 | **Summary reads for list counts** | list = 1 page + 1 count; kills the 100-row windows that exist to compute counts | every `list` template | `meta.total` already returned; group rollups where needed | S/M |
| 4 | **Lazy route-owned heavy surfaces** | container modal, chart and export loaders become `next/dynamic` with a sized placeholder | containers, analytics, images | none | S |
| 5 | **Prefetch policy helper** | `prefetchForTemplate(template, reads)` refuses >N reads and non-matching keys at build time | `lib/server/query.ts` | none | S |
| 6 | **Read-cost overlay in dev** | shows per-route read count, bytes and the slowest read under the existing timing logger | `lib/timing` + `/dev/components` | none | S |

## 6. Acceptance criteria + cross-slice notes

1. `/` issues ≤2 blocking reads; `/projects` ≤2 (1 page + 1 count); `/nodes/[id]`
   ≤2 plus tab reads; `/projects/[p]/services/[s]` ≤2 and issues **no** container
   read above 50 rows.
2. No read issued by `dashboard/layout.tsx` or its children requests more than 50
   rows; the palette performs 0 list reads while closed.
3. `grep -rn "limit: 100" apps/web/src/app/dashboard/*/page.tsx` finds only routes
   whose template is `list`, and each has a companion `meta.total` count.
4. `exceljs` is reachable from no route's initial graph; `images-view` imports
   `DataTableShell`, and the vendored `data-table/**` directory is deleted.
5. Opening a container row loads the modal chunk (`dynamic`), and the containers
   list chunk contains no `recharts`.
6. Every dashboard page has a `fallback`, and the first block's height matches the
   loaded block within the §26 size-parity table.
7. A killed side read on any page renders `—` + the degraded row and leaves the
   rest of the page interactive.

Cross-slice notes:

- **26 (loading states)** owns the fallback and size parity; this slice only sets
  the read budget above it. Do not add a second skeleton to satisfy a budget.
- **wave-3 40** owns paging, counts and the `search` endpoint; features 2 and 3
  here are consumers, not new contracts.
- **22 (shell)** owns the rail/trail/palette catalogue; the single catalogue read
  must be built there, not here.
- **12/13 (Docker, analytics)** own the routes whose heavy imports this slice
  only moves behind a boundary.
- The `sparkline.tsx` deletion belongs to this slice's cleanup, not to a chart
  redesign — it has no callers.
