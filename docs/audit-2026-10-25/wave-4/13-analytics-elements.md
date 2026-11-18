# 13 — Analytics, element by element

Settled upstream: `wave-3/26-analytics.md` (one reading, one chart, one lane, one
strip; eight ranges, URL state, the four chart kinds), `wave-3/06-data-display.md`
§Charts, `REWORK.md` §1–2. Nothing below reopens those; this slice counts the
controls that exist and grades each against what the screen claims.

## 1. Scope & method

Files read: 40 — 18 in `apps/web/src/app/dashboard/analytics/**` (7 route files,
3 `_components`, 8 `_utils`), 3 in `apps/web/src/domains/analytics/`, 5 in
`packages/contracts/identity/modules/analytics/`, 14 in
`apps/api/tier/identity/src/modules/analytics/`. Enumerated: 3 header controls + 3
header labels, 1 chart (2 series, 4 axis/grid parts, tooltip, legend), 1 marker lane
plus its caption, 1 reading line, 1 compare line, 2 `<details>` blocks × 2 tables,
1 health list (N rows × 3 cells), 2 source badges, 2 card-state machines, 4 states.
Measured: `deployment-activity-card.tsx` 366 lines, `reports-panel.tsx` 303,
`analytics-view-client.tsx` 244, `domains/analytics/hooks.ts` 195,
`_utils/range.ts` 116, `_components/card-states.tsx` 115,
`_components/service-health-card.tsx` 90, `_utils/markers.ts` 48; the default view is 168 hourly buckets (`range.ts:63-65`).

## 2. Current state, element by element

| control / element | value source | effect | verdict |
|---|---|---|---|
| `Freshness` dot + text (`client:145-147`) | `deploymentMetrics.dataUpdatedAt` | "Updated Ns ago", pulses `role="status"` on chrome | keep text; drop the chrome `role="status"` (REWORK §5) |
| `ScopeLabel scope="mesh"` (`client:141`) | literal | badge reads "Mesh" | delete: no scope control exists to justify a scope statement |
| Range `Select` (`client:148-169`) | `?range=` → `coerceTimeRange`, default `7d` | writes URL via `router.replace` | keep; 8 options, one derived bucket, label states it |
| Compare `Select` (`client:170-191`) | `?compare=` → `coerceCompare` | sets `previous`, sends `compare` to the API | **delete (26 §3.2): the producer never answers** |
| Refresh `Button` (`client:192-202`) | three `refetch()` calls | refetches chart, health, runs | keep |
| Reading line (`card:274-286`) | Σ `deploymentsCount`, Σ `rollbackCount` | "N runs · M rollbacks" | rewrite: no success rate, no duration, no unit on the rollback share |
| Compare line (`card:160-197`) | `previous?.deploymentsCount` | always "comparison not available yet" | dead branch; zero-baseline guard (`compare.ts:17-18`) is correct but unreachable |
| Chart (`card:287-326`) | `buckets` = `data.data.map` (`client:126-134`) | 2 `Bar` series, 1 dashed grid, X labels, Y integers, tooltip, legend | rewrite per 06: fixed domain, ≤3 grid lines, gap band for absent buckets |
| Y axis (`card:304-308`) | recharts default domain | 0-based via bar baseline; no unit, no declared max | keep; declare `[0, 'auto']` and the unit |
| X axis (`card:299-303`) | `bucketLabel` (`range.ts:105-116`) | "Jul 1 14:00" (date dropped inside 24 h) | keep labels; they are UTC and say so only in the description |
| Tooltip + legend (`card:309-310`, config `card:39-45`) | `ChartConfig` labels | bucket + 2 series; "Deployments (runs)" | keep; the legend is the only place the unit appears |
| Marker lane + caption (`card:98-114`, `card:331-339`) | `planRunMarkers` over the newest 100 runs | one 2 px `bg-status-idle` tick per run, hover `title`; "N marked — only the newest 100 runs are loaded" | rewrite: link + status tone + alignment (D6, D9) |
| `<details>` ×2 (`card:344-352`, `card:353-361`) | same props | identical bucket + runs tables; mobile copy pinned `open` | keep one block, drop `open` and the second copy (D5) |
| `BucketTable` (`card:56-90`) | `label/deployments/rollbacks` | 3 columns, all left-aligned, no total row | keep; right-align numbers, add a total row |
| `RunsTable` (`card:116-157`) | `markers` | Started (link) / Service / Status | keep; it is the keyboard form of the lane |
| Health list (`health:66-85`) | `useServiceHealth()` → all services | N rows, cell = name, uptime text, `StatusBadge` | split into strip + full panel (26 §3.3) |
| Health uptime cell (`health:76-80`) | `hasHealthProbe ? uptime : undefined` | "99.9% over 24 h" or "uptime not reported" | keep wording, **never renders today** (D2) |
| Source badge ×2 (`card-states:99-115`) | `dataSource` | "Source: deployments" / "Source: services" | fix: it says "No data source" while loading (D8) |
| `CardBody` states (`card-states:15-73`) | `loading/error/empty` | skeleton, `InlineError`+retry, empty + one action | keep; heights `h-64` match the chart, not the 24-row list |
| Not-recorded state (`history-state:20-31`) | `dataSource === 'unavailable'` | "History not recorded yet" | unreachable for both cards (D3) |
| Export / copy / group-by / scope filters | — | — | absent: no `⌄` menu, no CSV, no copy-link (26 §4.1); no `groupBy` control or producer (D7); `?service=`/`?project=` never read (D4) |
| Reports panel (`reports-panel.tsx`, 303) | `useReportList` family | 4 controls + rows with Download | orphan; zero importers (D10) |

Health table inventory — 3 cells per row, N = every row in `services`
(`analytics.repository.ts:194-212`: no `LIMIT`, no `ORDER BY`), 24 in the seeded
fleet wave 3 counted. Cells: service name (truncated), uptime text, status chip. No
reason, no check age, no restart count, no project. With no probe writer (D2) every
row is `Source: services` and 23 of 24 read "uptime not reported" — the healthy and
the unhealthy row are one neutral chip apart.

## 3. Target specification

`/analytics`, render order (wave-3 §26 §1 anatomy, element detail only):

1. `PageFrame` header — `Platform`, h1 `Analytics`, no badge (D11), one action
   cluster: `Last 7 days ▾`, `Compare ▾` (only when the payload carries `previous`),
   `Export ⌄` (26 §4.1). Range is `push`, not `replace` (D12).
2. Reading line — one sentence: runs, success rate, median duration, delta. Every
   figure has a unit; the median appears only with ≥5 finished runs.
3. Chart — full width, not half of `lg:grid-cols-2`. Legend carries the unit; a
   bucket with no recorded point is a gap, never a 0 bar (D5); range and bucket size
   in words sit above the plot.
4. Run lane — one tick per run *inside* the range, under the axis and aligned to the
   plot area, toned by outcome, each a link to `/deployments?deploymentId=`.
5. One `<details>` — bucket table + runs table, closed above `md`, open below.
6. Health strip — `Needs attention · 2 of 24 · api unhealthy 4 min`, then only
   non-healthy and not-probed rows, then `All services →`.

Health panel, two mounts, one component: (a) the strip above, on `/analytics`;
(b) a panel on the service overview
(`…/projects/[projectId]/services/[serviceId]/service-overview-view.tsx`, target
`…/services/[serviceId]`), fed by the same payload filtered to one service —
`useServiceHealth([name])` is already the signature (`hooks.ts:101-109`). Neither
mount shows a chart.

## 4. Defect ledger

- **D1 — compare selector with no producer.** The control writes `?compare=` and
  sends `compare` (`hooks.ts:70-84`), but `readMetricsQuery`
  (`analytics.controller.ts:715-731`) copies only `timeRange`, `granularity`,
  `metrics`, `services` — `compare` and `groupBy` die before the service sees them —
  and `deploymentMetricsImpl` never returns `previous`
  (`analytics.service.ts:349-354`). Consequence: "Previous period" can only print
  "· comparison not available yet" (`card:171-176`).
- **D2 — `lastCheck` dropped, and nothing writes it.** The payload carries
  `lastCheck` (`schemas.ts:133`) and the service fills it
  (`analytics.service.ts:405,433`); the view maps only
  `serviceName/status/uptime` (`client:229-233`), so no row can say *when*. Worse,
  `health_checks` has two readers and zero writers
  (`analytics.repository.ts:283,313`), so `probes` is always empty,
  `hasHealthProbe` is always false and `Source: probes` is unreachable.
  Consequence: an uptime share that is structurally `undefined`, under a
  `Source: services` hint reading "Computed from the services registered in this
  platform" (`card-states:93`) — it is the last *deployment* outcome.
- **D3 — the not-recorded state is unreachable.** `selectAnalyticsCardState`
  (`history-state.ts:28-29`) needs `dataSource === 'unavailable'`; deployment
  metrics hard-code `'deployments'` (`analytics.service.ts:353`) and health returns
  `'probes'|'services'` (`:456-458`). Consequence: `NotRecordedNotice`
  (`card-states:79-87`) and the `notRecorded` branches at `card:235,258-272` are
  dead markup, and an empty platform is told "No deployments were recorded in this
  range" — a claim about the range, when nothing is recording at all.
- **D4 — no scope filter reaches the API.** `useDeploymentMetrics(timeRange,
  granularity, undefined, compare)` (`client:83-88`) hard-codes `services`
  undefined, `setQuery` accepts only `range|compare` (`client:69-81`), and the
  server's service narrowing (`analytics.repository.ts:140-151`) is never called.
  Consequence: a reader cannot ask "which project spiked" — the one question the
  page's description promises.
- **D5 — duplicate data-table block, and empty buckets drawn as 0.** Two
  `<details>` with identical children (`card:344-352`, `card:353-361`): 168 buckets
  × 2 plus up to 100 runs × 2 in the DOM on every render (~536 rows), and the mobile
  copy is pinned `open` so it cannot collapse. Separately the producer fills every
  bucket with `deploymentsCount: 0` (`analytics.service.ts:259-271`), so a bucket
  with no run is a zero-height bar — indistinguishable from a zero count — instead
  of the `number | null` gap 06 §Charts requires.
- **D6 — range not reflected in markers.** Markers come from
  `useDeploymentList({limit: 100, offset: 0})` (`client:92-94`,
  `RUN_MARKER_LIMIT` at `:39-40`) — newest-first with no date filter, because
  `deployment.list` has no `from`/`to` (`packages/contracts/runtime/modules/deployment/list.ts:28-53`).
  `planRunMarkers` then drops out-of-window runs (`markers.ts:36-39`). Consequence:
  a 30 d range is under-marked to whatever the last 100 runs cover, and the caption
  admits it (`card:334-336`) — density means "newest 100", not "this range".
- **D7 — `groupBy` unimplemented server-side.** Declared in the input schema
  (`schemas.ts:236`) and the output promises `breakdown` (`metrics.ts:50-54`), but
  `readMetricsQuery` drops it and `deploymentMetricsImpl` returns no `breakdown`;
  no UI control exists either. Consequence: the contract advertises a per-service
  split neither end can produce.
- **D8 — the source badge lies during load.** `DataSourceBadge` maps `undefined` to
  `unavailable` (`card-states:99-100`) and renders "No data source" with a dashed
  border while `CardBody` is still a skeleton. Consequence: every first paint
  states that the platform has no analytics source, then flips to
  "Source: deployments".
- **D9 — the lane does not line up with the bars, and hides its status.** `MarkerAxis`
  spans the full card width (`card:100-112`) while the plot starts after
  `<YAxis width={32}>` plus the chart's right margin (`card:304-308`), so a tick at
  50% is 16–20 px off its bucket. All ticks are `bg-status-idle` regardless of
  status, the container is `aria-hidden`, and the `title` is hover-only.
  Consequence: "the run behind this spike" points at the wrong bar, and a failed run
  looks like a successful one.
- **D10 — orphan 303-line reports panel.** `reports-panel.tsx` has zero importers.
  The *producer* is real — `generateReport` persists every report
  (`analytics.service.ts:868-877`) and `listReports` pages them — so the file is a
  mounted-looking surface with no mount, and its hooks (`hooks.ts:148-195`) have no
  caller either. Consequence: the only path to a stored report is the API.
- **D11 — a scope badge with no scope.** `ScopeLabel scope="mesh"` states the scope
  once, at the top, for a page with no scope control; when `?service=` lands it
  becomes a second scope statement (REWORK §5). Consequence: currently decoration.
- **D12 — `useSearchParams` outside Suspense does not reproduce; the surviving form
  is different.** `page.tsx:33-45` wraps `<AnalyticsView />` in `Suspense` and
  `analytics-view.tsx:11-15` wraps the client view again, so `useSearchParams`
  (`client:60`) is inside a boundary. What remains: `fallback={null}`
  (`analytics-view.tsx:12`) makes the body blank, not a skeleton, on client
  navigation; the loading `PageFrame` (`page.tsx:23-30`) paints three small cards in
  a 2/3-column grid (`PageHeader.tsx:156-175`) where the content is two `h-64` cards
  in `lg:grid-cols-2` (`client:207`) and omits the header controls, so the action
  cluster jumps in after load; and `router.replace` on range change
  (`client:76-78`) means back/forward cannot restore the previous range, contrary to
  26's URL-first requirement.

## 5. New features & actions

| # | Capability | Surface | Data need | Effort |
|---|---|---|---|---|
| 1 | Worst-bucket callout — "Tue 14:00 · 3 failed · image pull" under the chart, linking to that bucket's runs | below chart | already in the payload: `failureReasons[].count` (`schemas.ts:92-97`), computed and thrown away (`client:126-134`) | S |
| 2 | Time-zone toggle, `?tz=utc|local`, on axis labels and the bucket table | chart + table | none; `bucketLabel` (`range.ts:105-116`) is `getUTC*`-only | S |
| 3 | Tick ↔ row linkage: hovering or focusing a run row highlights its tick and vice versa | lane + runs table | none; both render one `markers` array | S |
| 4 | Health strip order and in-place expand: severity, then age, then name; "show all 24" expands | health strip | `restartCount` on `dockerContainerSchema` (`docker/containers/base.schema.ts:36`), project name from `serviceRows.projectId` | S/M |

Not proposed here because wave 3 owns them: export (26 §4.1), saved views (§4.2),
real compare (§4.3), breakdown (§4.4), outcome band (§4.5), range-scoped markers
(§4.6), alerts (§4.7, blocked), bucket click-through (06 §4.5).

## 6. Acceptance criteria + cross-slice notes

1. `compare=previous` renders a delta from a payload carrying `previous`, or the
   control is absent; "Comparison not available yet" renders nowhere.
2. Every health row prints a check age from `lastCheck`; no unprobed service prints
   `0%`; the source names "latest deployment outcome" until a probe writer exists.
3. The strip shows only non-healthy and not-probed rows plus a count, ordered by
   severity; the full list is `/services`.
4. One data table per chart: open below `md`, closed above; a bucket with no run is a
   gap in both chart and table.
5. A marker's x position matches its bar within 1 px at 168 buckets, and every marker
   is a focusable link named `service · status · time`.
6. `reports-panel.tsx` and the eight report hooks (`hooks.ts:148-195`) are gone with
   no importer; any surviving report history is the export menu (26 §4.1).
7. Client navigation shows a skeleton of the final shape: two `h-64` blocks in
   `lg:grid-cols-2`, header actions already present.
8. `?range=30d` then back restores the previous range (history entries).

Cross-slice: **06** owns `MetricChart` and the gap band — this slice adds only the
failure-reason callout and the tz toggle; **24** owns the tick tones (markers must
not invent one); **25** owns `from`/`to` on `deployment.list`, which unblocks D6;
**35** owns export, so no CSV code lands in this folder; **40** owns render cost —
D5's 536 duplicate rows are its evidence; **26** (time and dates) owns the UTC
wording feature 2 must not fork; **50** owns the four-state vocabulary D3 bypasses.
