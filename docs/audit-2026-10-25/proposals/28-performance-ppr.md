# 28 — Performance & perceived speed redesign

## Verdict

The PPR architecture is right; the **data/rendering contract is optional**. A page may ship no frame
(`fallback?:` — `apps/web/src/lib/server/loader.tsx:80`, `:218`), 46 pages declare their own freshness policy,
and every list decides that 100 rows are the world. The result is not slow servers but a page that shows the
wrong thing at the wrong moment: 27 of 55 loader pages paint a blank content hole (S-02), views replace a real
header with header bones (S-03), the project shell shows a skeleton over data the loader already fetched (S-04),
and the shell fetches the same two catalogues twice on every first load.

Perceived speed here is a contract, not a bundle diet: **one frame written by the server, one primary read in the
loader, secondary reads streaming into sized blocks, and zero client filtering of a server window.**

## Target design

Job: the header is in the first bytes, row 101 is one action away, back/forward is free, and no skeleton is a
different size from the block it replaces.

### 1. The page contract

```ts
// lib/server/loader.tsx
type FrameSpec = {
    eyebrow?: ReactNode; title: ReactNode; badge?: ReactNode
    description?: ReactNode; actions?: ReactNode
    content: ReactNode          // <TableSkeleton rows={20} columns={6}/>
}
type PageOptions<Props> =
    | { loader: ServerLoader<Props>; frame: FrameSpec; cache?: never }
    | { loader?: never; frame?: never }
```

- `frame` is required **iff** `loader` exists → the compiler names the current 27 (`app/dashboard/**/page.tsx`).
- `page()` renders `PageHeader` from `frame`, so a view cannot paint a second header. Views return **body only**;
  `frame.actions` is the same cluster the view renders (CC-13), so the header cannot grow when data lands.
- `frame.content` is the skeleton of the real first block; row count is the URL page size, not `h-96`
  (`PageHeader.tsx:82-116`). Delete page-level `PageSkeleton` — its header bones *are* S-03 (`Skeletons.tsx:22-46`).
- Delete `cache` from `PageOptions` (`loader.tsx:52-59,74`): server `staleTime` never reaches the browser observer
  (dehydrate carries `dataUpdatedAt`; the observer reads `createQueryClient`, `query-client.ts:14,51`). 42 of 46
  pages copy the same literal; one policy owns freshness.

```
┌ shell (prerendered, real links) ──────────────────────────────────────┐
│ rail │ header · breadcrumbs · scope · live                            │
│      ├───────────────────────────────────────────────────────────────┤
│      │ EYEBROW / H1 Title [actions...] badge / description   ← server │
│      ├───────────────────────────────────────────────────────────────┤
│      │ toolbar · filters · count                      ← URL state     │
│      │ ┌ primary block ───────────── own Suspense, sized skeleton ┐   │
│      │ └──────────────────────────────────────────────────────────┘   │
│      │ ┌ side block ┐ ┌ side block ───────── own Suspense ────────┐   │
│      │ └────────────┘ └───────────────────────────────────────────┘   │
└───────────────────────────────────────────────────────────────────────┘
```

Mobile: same order; header actions fold into the toolbar row, blocks collapse to cards.

### 2. Query placement

| Where | What | Rule |
|---|---|---|
| `loader` | the read the frame's copy **names**, plus page 1 of the primary list | changes the `<h1>`, description or badge → loader |
| `loader` (chained) | one id resolution via `prefetchAndGet` that feeds child keys | avoids a client waterfall (`lib/server/query.ts:95-108`) |
| stream | stats, environments, latest runs, allocations, per-card reads | own boundary + own sized skeleton |
| client-only | SSE/observable, mutations, keys that depend on a click, hover prefetch | `docs/architecture/16-web-data.md` §16.5 |

There are exactly three Suspense boundaries under `/dashboard` today (`docker/layout.tsx:24`,
`projects/[projectId]/layout.tsx:35`, `services/[serviceId]/layout.tsx:32`). Everything else shares the page
boundary, so a view either gates its whole body (`services/services-view.tsx:125-137`) or paints a skeleton under
a real header. Contract: **one boundary per block that can arrive late**, fallback = that block's skeleton, no
`role="status"` (S-05).

Query keys keep one owner per fact: the key is the endpoint's `queryOptions` key, filter included. That is why the
100-row window is also a key bug — a client-filtered list must prefetch the *unfiltered* key, so a project page
can never reuse another project's data.

### 3. One list / paging model

The API already supports what the UI refuses to use: service list filters by `projectId`
(`packages/contracts/project/modules/service/list.ts:23-28`), deployment list filters by
`projectId/serviceId/status/environment/nodeId` with sorting and offset paging
(`packages/contracts/runtime/modules/deployment/list.ts:25-35`), and `maxLimit: 100` is a **page ceiling**, not a
total (`:14-18`).

- URL owns `page`, `limit`, `sort`, `filter.*` (guardrail 4); the loader prefetches exactly that input, so the first
  render matches without a second request (`16-web-data.md` §16.2.3).
- One hook, `useListQuery(endpoint, { page, limit, sort, filter })` → `{ rows, pageCount, isFetching }`. Offset
  paging for catalogue lists; the audit **cursor** model (`domains/audit/hooks.ts:28-47`) for append-only logs.
- Server filtering is mandatory for any list whose rows belong to a parent. Six sites fetch 100 globally and filter
  on the client: `projects/projects-view.tsx:82,96-98`, `projects/[projectId]/page.tsx:47`,
  `.../services/page.tsx:33`, `.../deployments/page.tsx:35`, `.../deployments/deployments-view.tsx:137`,
  `deployments/deployments-view.tsx:156`.
- Empty states distinguish "none exist" from "none in this page" (09-03); the toolbar states the window
  ("Page 2 of 4 · 50 per page").

### 4. Shell catalogues: four observers → two requests

`SidebarProjectTree` (limit 50), `DashboardBreadcrumbs` (50) and `CommandPalette` (100) create **two project keys +
two service keys = four requests on every first load** (`components/dashboard/SidebarProjectTree.tsx:56-60`,
`DashboardBreadcrumbs.tsx:38-43`, `command-palette.tsx:103-108`). Replace with `useProjectCatalogue()` /
`useServiceCatalogue()`: one key each, `limit: 100`, `staleTime: 5 * 60_000`. First load 2 requests; every later
navigation 0.

### 5. Navigation prefetch policy

1. `partialPrefetching: true` already ships the shell per `<Link>` (`next.config.ts:231`). Keep it; no `router.prefetch()`.
2. `experimental.staleTimes.dynamic` = 30s (Next default `0`, so every revisit refetches the RSC segment). 30s
   matches `QUERY_STALE_TIME_MS`; the segment cache must never outlive the data contract — a mutation that changes a
   header calls `router.refresh()`.
3. Intent prefetch on **detail rows only** — hover/focus after ~150ms → `queryClient.prefetchQuery(findById({ id }))`.
   No touch prefetch, no admin routes, never more than one page ahead. Back/forward needs no new mechanism.

### 6. Where a client component disappears

- `PageHeader` renders in the server `page.tsx`, not in the client view (kills S-03 and the double header on every
  project/service tab).
- Project/service shell: resolve the entity in the layout loader and pass it down, so title, back button and
  breadcrumb are server markup — today a client `useProject` sits above the page's `HydrationBoundary` and repaints
  what the loader fetched (`project-detail-layout-inner.tsx:48-53`, S-04).
- `EmptyState`, `FilteredEmptyState`, `NoAccess` take strings + a Link → server components.
- `NodesSkeleton` / `DeploymentsSkeleton` become `PageFrame` + `content` in the page.
- Delete the page-body hydration gate in `nodes/capacity/capacity-view.tsx:66-70` (S-11); gate derived values only,
  as diagnostics already does (`:40,52`).

### Page inventory

| Current | Target | Change |
|---|---|---|
| `/dashboard/projects` | same | URL page/sort/search; server query; no client window |
| `/dashboard/services` | same | URL page + project/state filters |
| `/dashboard/projects/[projectId]/{overview,services,environments,secrets,dependencies}` | same | service read filtered by `projectId`, one page |
| `/dashboard/deployments` and `/dashboard/projects/[projectId]/deployments` | same | filters in URL; "load older" (09-03); drop the duplicate 100-service read (`page.tsx:35`) |
| `/dashboard/docker/*` | same | label the 100-row window; server search; no fake paging |
| `projects/[projectId]/loading.tsx`, `services/[serviceId]/loading.tsx` | deleted | re-export the skeleton (S-08) |

### Component inventory

| Reuse | Extract | Delete |
|---|---|---|
| `PageHeader`, `StatStrip`, `Freshness`, `RouteError` | `PageFrame` (frame spec + content), `TableSkeleton({ rows, columns })`, `useListQuery`, `useIntentPrefetch` | page-level `PageSkeleton`, the 46 `cache:` literals, 6 dead pre-PPR loaders (S-13), 2 duplicate `loading.tsx` |

## Destructive actions

| Delete | Evidence | Why | Risk / prerequisite |
|---|---|---|---|
| Optional `fallback` | `loader.tsx:80,218`; 27/55 pages | "no frame" is the default today; the union makes it impossible | none; compiler lists every route |
| `PageSkeleton` at page level | S-03, S-13; `Skeletons.tsx:22-46` | header bones + fixed blocks are the two CLS sources | keep a `ContentSkeleton` for header-less bodies |
| `cache` on `page()` | `loader.tsx:52-59,74`; 46 pages | server `staleTime` is not the browser's; 42 literals identical | prove it in `loader.test.ts`; freshness moves to one profile |
| 100-row client windows | `projects-view.tsx:82,96-98`; `deployments-view.tsx:79,156`; 6 sites | row 101 unreachable, counts are window functions | server filters exist — no API change |
| Four shell catalogue observers | 3 files above | 4 requests per first load, 2 never reused | none |
| `useHydrated` page gate | `capacity-view.tsx:66-70` | throws away prerendered content and repaints | S-11 |
| `fallback={null}` in Docker header | `docker/layout.tsx:24-26` | seven routes paint tabs without a title (S-06) | static header frame |

## New features & actions

| # | Capability | Value | Surface | Data need | Effort |
|---|---|---|---|---|---|
| 1 | Frame compiler gate (frame required, content-sized) | header at byte 1, zero CLS | all 55 loader routes | none | S |
| 2 | Server-filtered lists + page control | row 101 reachable; honest counts | projects, services, deployments, project tabs | existing filters | M |
| 3 | One shell catalogue | −2 requests, one name per project | rail, breadcrumbs, ⌘K | none | S |
| 4 | Route prefetch on intent | detail opens from cache | list rows → detail | `findById` key | M |
| 5 | Segment cache (`staleTimes.dynamic`) | free back/forward | all dashboard routes | none | S |
| 6 | One revalidation indicator | lists show "updating" without blanking; replaces per-page Refresh and the 5s live-region loop | every list header | `useIsFetching` + `Freshness` | S |
| 7 | Optimistic mutations (toggle active, rename, delete-with-undo) | action feels instant, rollback explicit | services, projects | mutation `onMutate` + existing invalidations | M |
| 8 | Server-Timing + vitals | makes every claim above measurable | `page()` + client instrumentation | none | S |

## Implementation plan

**P0 — contract (1–2 days).** `PageOptions` union + `FrameSpec`; `page()` renders the frame; add
`TableSkeleton({rows,columns})`; migrate the 27 routes; delete page-level `PageSkeleton`; fix `docker/layout.tsx:24`.
Files: `lib/server/loader.tsx`, `components/dashboard/{PageHeader,Skeletons}.tsx`, `app/dashboard/**/page.tsx`.
Exit: type-check clean, every route has a frame, no view renders a header.

**P1 — data (3–5 days).** `useListQuery` + URL state; push `projectId` filters into the six scoped pages;
`useProjectCatalogue`/`useServiceCatalogue`; delete `cache` literals; resolve the project in the shell loader (S-04).
Exit: no `limit: 100` with client `projectId` filtering; shell mounts 2 catalogue queries.

**P2 — speed (2–3 days).** `staleTimes.dynamic: 30`; `useIntentPrefetch` on detail rows; one Suspense boundary per
late block; revalidation indicator; remove hydration gates. Exit: warm navigation makes 0 requests.

**P3 — measure, then optimise.** `Server-Timing` from `page()`; vitals via `instrumentation-client.ts`; three
optimistic mutations. Exit: the table below is green on the five busiest routes before any further tuning.

## Measurement plan

Instrument (no new dependency):
- **Server**: `page()` emits `Server-Timing: loader;dur=…, reads;n, dehydrate;dur=…` plus one structured log — readable by `curl -D-` and Playwright.
- **Client**: `useReportWebVitals` in `src/instrumentation-client.ts` → LCP/INP/CLS/TTFB keyed by route; dev logs, prod forwards to `@n0safe-labs/logger`.
- **Soft nav**: extend `lib/timing` (already exists, 3 `PageTimingLogger` call sites) with a click → first-data-paint mark — no second timing system.
- **Request budget**: dev-only counter in the oRPC link; per-navigation request list.
- **Frame parity**: Playwright measures the header block before/after data, fails over ±4px.
- **Shell quality**: word count over `.next/server/app/<route>.html`, same method as `16-web-data.md` §16.2.4.

| Metric | "Good" |
|---|---|
| LCP p75 | ≤1.2s LAN, ≤2.5s 4G |
| INP p75 | ≤200ms |
| CLS p75 | ≤0.02; no shift >4px at the header |
| Soft navigation, click → first data | ≤150ms warm, ≤600ms cold |
| Server loader p75 | ≤250ms, ≤3 reads per page |
| Requests per navigation | ≤2 cold; 0 warm |
| Frame coverage | 55/55 routes; 0 header swaps |
| Row 101 | reachable in ≤2 actions on every list |

## Acceptance criteria

1. A loaded page cannot compile without `frame`; all 55 routes render their real `<h1>` in `.next/server/app/<route>.html`.
2. No view renders `PageSkeleton` or header bones; CLS p75 ≤0.02 on `/dashboard`, `/services`, `/projects`, `/deployments`, `/nodes`.
3. No list fetches 100 rows and filters by parent on the client; a 101-row fixture reaches row 101 with one page control.
4. The shell mounts exactly two catalogue queries (oRPC counter), both `limit: 100`.
5. `staleTimes.dynamic` ≤ `QUERY_STALE_TIME_MS`; back/forward within 30s issues 0 requests; every skeleton height is within ±8px of its content (Playwright).

## Open questions

- Does `experimental.staleTimes` work with `cacheComponents` at the pinned Next 16.4.4, and does a mutation's `router.refresh()` invalidate the segment? Ship (5) only with an answer, or accept a stale RSC payload.
- Is 100 services enough for ⌘K, or does the palette need a server search instead of a bigger window?
- Are Docker lists allowed to stay "first 100" (node-local, expensive daemon paging) with an honest label?
- Should intent prefetch include admin/provider pages, the heaviest routes?
- Does the command center read its catalogue from the shell cache or prefetch it in its own loader, given the layout may not read request data (`dashboard/layout.tsx:20-30`)?
