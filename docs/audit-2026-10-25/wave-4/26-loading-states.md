# 26 — Every loading state

Settled upstream: `wave-3/08-states.md` (frame/region/shell-row/page-state
layers, `contentShape` parity, refetch dims, one announcer) and
`wave-3/03-motion.md` (180 ms before any content animation, header never a
skeleton). This slice counts what the tree does on the way to content.

## 1. Scope & method

Enumerated, in `apps/web/src`:

| Thing | Count | Command |
|---|---|---|
| Dashboard routes (`page.tsx`) | 51 | `find app/dashboard -name page.tsx` |
| Routes passing / not passing `fallback` | 22 (43 %) / 29 (57 %) | `grep -l` / `grep -L` |
| `loading.tsx` boundaries (dashboard) | 3 (+1 root null) | `find app -name loading.tsx` |
| Explicit `<Suspense>` boundaries | 17 (6 dashboard files) | `grep -rn '<Suspense'` |
| Fallbacks reserving a generic `h-96` block | 18 of 22 | `grep -n 'shape='` |
| `PageSkeleton` importers (header bones) | 15 files | `grep -rn PageSkeleton` |
| `animate-spin` | 65 (45 in `app/dashboard`) | `grep -rn` |
| `animate-pulse` | 12 in 9 files | `grep -rn` |
| `placeholderData` / `keepPreviousData` | **0** | `grep -rn` |
| 180 ms / delayed-indicator hooks | **0** | `grep -rn 'useDelayed\|delayMs'` |
| CLS / loading-state tests | **0** | `grep -rn 'layout-shift\|CLS'` |
| `next/dynamic` (code-splitting) | 1 (nodes nav) | `grep -rn next/dynamic` |

The pipeline every route runs: shell (`app/dashboard/layout.tsx`, always real) →
`page()` Suspense fallback (`lib/server/loader.tsx:216-221`, `fallback ?? null`)
→ view mount → the view's own `isLoading` branch → `useSuspenseQuery`
re-suspend on a key change. Four stages; three of them can paint something.

## 2. Current state, element by element

### 2.1 What each stage draws

| Stage | Draws | Header present | Live region |
|---|---|---|---|
| Shell | rail, breadcrumb bar, live status | yes (chrome only) | `platform-status.tsx:108` |
| Route fallback (22 routes) | `PageFrame` = real header + `h-12` strip + `h-96` block | **yes, real** | `role="status"` (`PageHeader.tsx:111`) |
| Route fallback (29 routes) | nothing (`fallback ?? null`, `loader.tsx:218`) | **no** | none |
| View skeleton | `PageSkeleton` draws eyebrow/title/description **bones**; table variants draw thead + n rows | **fake header** | `aria-busy` + `sr-only` label; docker adds `role="status"` |
| Content | real | yes | — |

### 2.2 The 22 routes that have a frame

| Route | fallback | skeleton | shift | verdict |
|---|---|---|---|---|
| `/` (command center) | `PageFrame` | generic `h-96` | header grows (`QuickActions` arrives, `dashboard-view.tsx:183`); first block is a queue, not a box | **rewrite** |
| `/operations` | `PageFrame` | generic | header grows ~36 px (badge + refresh button arrive); description rewritten between stages (`page.tsx:31` vs `inbox-view.tsx:161`) | **rewrite** |
| `/operations/audit` | `PageFrame` | generic | badge appears; description matches | keep, add shape |
| `/operations/delivery` | `PageFrame` | generic | actions (`UseChannelDialog`) arrive | keep, add shape |
| `/network` | `PageFrame` | generic | header grows (actions) | keep, add shape |
| `/network/dns` | `PageFrame` | generic | header grows (actions) | keep, add shape |
| `/analytics` | `PageFrame shape="cards"` | cards | **double frame**: nested `<Suspense>` repeats it (`analytics/page.tsx:33-44`) | **merge** |
| `/services` | `PageFrame` | generic | then `PageSkeleton` (`services-view.tsx:127`) draws a *second* header | **rewrite** |
| `/nodes` | `NodesSkeleton` → `PageFrame` no shape | generic | 452 px reserve vs ~300 px table → ~150 px collapse | **rewrite** |
| `/projects` | `ProjectsSkeleton` → `PageFrame` no shape | generic | same ~150 px collapse | **rewrite** |
| `/deployments` | `DeploymentsSkeleton` → `PageFrame` no shape | generic | text lies on scope: frame says "across the mesh", view says "on this node" (`deployments-view.tsx:353`) → header reflows | **rewrite** |
| `/docker` | `DockerPageSkeleton` | toolbar + table | real header from layout, so no double header | keep, add 180 ms |
| `/docker/images` | `ImagesSkeleton` → `DockerPageSkeleton` | toolbar + table | ok | keep |
| `/settings` | `PageFrame` | generic | a row index, not a 384 px box → collapse | keep, add shape |
| `/settings/node` | `PageFrame` | generic | form is 3 fields → large collapse | keep, add shape |
| `/settings/roles` | `PageFrame` | generic | table | keep, add shape |
| `/settings/secrets` | `PageFrame` | generic | table | keep, add shape |
| `/settings/users` | `PageFrame` | generic | then `isLoading` spins the refresh icon (`users-view.tsx:392`) while rows stay | keep, drop spinner |
| `/webhooks` | `PageFrame` | generic | — | keep, add shape |
| `/admin/providers/dns` | `PageFrame` | generic | — | keep |
| `/admin/providers/code/gitlab` | `PageFrame` | generic | — | keep |
| `/admin/providers/dns/cloudflare/[id]` | `CloudflareDetailLoading` (`loading.tsx`) | back link + title + tabs + 5 rows | header bones **inside** the route, not a `PageFrame` | **rewrite** |

### 2.3 The 29 routes with no frame

| Group | Routes | First paint | Verdict |
|---|---|---|---|
| Project shell children | `projects/[projectId]` overview, `settings`, `team`, `environments`, `environments/[id]`, `environments/compare`, `services` | project layout's `ProjectDetailSkeleton` (`layout.tsx:34`) → `PageSkeleton` in the view (`settings-view.tsx:28`, `team-view.tsx:97`, `environments-view.tsx:252`) | **three headers**: bones, bones, real |
| Service shell children | `services/[serviceId]`, `/configuration` + `{general,environment,network,provider}`, `/logs` | `ServiceDetailSkeleton` → `PageSkeleton` (`general-view.tsx:170`, `logs-view.tsx:86`, …) | same; config pages are 880 px forms drawn as 3 cards |
| Node detail | `nodes/[nodeId]` | blank → local header-bone skeleton (`node-detail-view.tsx:132-146`) → real `PageHeader` (`:185`) | **rewrite** |
| Docker tabs | `docker/containers`, `/logs`, `/activity` | blank → `DockerPageSkeleton` from the view | keep, move to `fallback` |
| Docker storage | `docker/storage` | blank until rows arrive (`volumes-table.tsx:43` skeleton is inside the table) | keep |
| Admin providers | `admin/providers`, `/code`, `/code/{github,docker-hub}`, `/code/github/{callback,install-callback}`, `/dns/{cloudflare,google-dns,route53}` | blank → `ProviderPageSkeleton` in view (`states.tsx:14`) | rewrite callback pages (they are redirect screens, they should have no skeleton at all) |

`/settings/account` is the one no-frame route that is correct: server-rendered
from the session (`settings/account/page.tsx`), so it has no load state to frame.

### 2.4 Refetch and key changes

- `placeholderData` is used **nowhere**: every filter or scope change produces a
  new key, `isLoading` true, and a page-shaped skeleton over content the operator
  was reading. Deployments' node scope (`deployments-view.tsx:170-180`) is the
  clearest case: the whole page reverts to `DeploymentsSkeleton`.
- No `data-pending` attribute exists anywhere, so "refetch dims rows" has **zero**
  implementation. A refetch leaves rows untouched and spins a toolbar icon
  (`deployments-view.tsx:366`, `inbox-view.tsx:172`, `users-view.tsx:392`) — a
  spinner reporting a state the rows do not show.
- 16 `query.isLoading` branches render a skeleton; TanStack v5 `isLoading` is
  first-load-only, so they are right by accident, not by design.
- `ListLoading` hardcodes `useSlowLoading(true)` (`WorkloadStates.tsx:51`): the
  "waiting on the platform API" line appears 5 s after mount whether or not a
  read is outstanding, on its one surface (`services-view` under a project).

### 2.5 Indicator inventory

- **Button spinner plus page skeleton for one read**: `services-view.tsx:125-137`
  with `:175-186`, `delivery-view.tsx:113` with its toolbar refresh,
  `settings/users` with `users-view.tsx:392`.
- **Spinner inside a dashed card**: `docker-loading-states.tsx:24-40,62-80`
  (container, network, volume, image detail).
- **Pulse as the meaning of pending**: 12 `animate-pulse` sites —
  `Skeletons.tsx:9` (every bone), `docker/layout.tsx:55`, `freshness.tsx:126`,
  `StatStrip.tsx:109` — while `PageFrame` (22 routes) also sets `role="status"`,
  so the frame announces "Loading …" a second time.

## 3. Target specification

**Frame first, always.** Every route declares a `fallback`; `PageOptions.fallback`
becomes required and the `?? null` at `loader.tsx:218` is deleted. The frame is
`PageHeader` with the view's *exact* props (title, badge, description, actions)
plus one reserved block. A route whose header is owned by a layout (docker,
project, service) declares a body-only frame, never a second header.

**Content-shape parity.** `PageFrame` takes `shape` and `rows` from the same
`contentShape` the view imports; reserve is `thead 36 + rows×40` for a table,
`n×(28+96)` for detail, `3×132` for cards. No default `h-96`; generic blocks are
removed from the primitive so a caller has to name the shape. Budget on swap:
±40 px (one row), first block top edge within 8 px.

**180 ms before any indicator.** A read that resolves inside 180 ms paints
content with no frame, no skeleton, no fade; past it, the frame appears once.
Needs one hook — `useDeferredBusy(isPending)` — implemented zero times today.

**Refetch dims.** Background refetch, filter change and scope change keep the
rows, set `data-pending` on the block (opacity, no transform), and never
re-render a skeleton. Only the first load of a surface may show one.

**One indicator per region.** The header never carries a spinner for the body it
heads; `BusyLabel` replaces the icon. Streaming keeps its real fraction — nothing
else shows progress.

**Ordering.** header (real) → toolbar (real, count unknown) → reserved block →
content. Nothing above the reserved block changes height on arrival.

## 4. Defect ledger

| # | Defect | Evidence | Consequence |
|---|---|---|---|
| D1 | `fallback` optional; 29/51 routes render `null` | `loader.tsx:80,218` | page area is blank, then jumps — no header while the route loads |
| D2 | `PageSkeleton` draws a header, under a frame that already drew one | `Skeletons.tsx:21-65`; 15 importers | double header; two "Loading …" announcements |
| D3 | Project/service shells stack three headers | `project-detail-skeleton.tsx:10-25` → `settings-view.tsx:28` → real | the operator sees the title three times before content |
| D4 | Frame reserves 452 px (strip + `h-96`) for a ~300 px table | `PageHeader.tsx:123-131`; 18 of 22 fallbacks pass no `shape` | ~150 px collapse when rows arrive |
| D5 | Frame omits `actions`/`badge`, view adds them | `page.tsx:28-32` vs `inbox-view.tsx:158-172` | header grows ~36 px; content below pushed down |
| D6 | Fallback text disagrees with loaded text | `operations/page.tsx:31` vs `inbox-view.tsx:161`; `deployments-view.tsx:103` vs `:353` | the description rewrites itself; scope wording lies ("across the mesh") |
| D7 | `PageFrame` sets `role="status"` | `PageHeader.tsx:111` | 22 route fallbacks announce, against the one-announcer rule |
| D8 | Filter/scope change re-suspends into the page frame | `deployments-view.tsx:180` (key from `nodeId`), no `placeholderData` anywhere | losing scroll and filters' context; a full-page skeleton for a table edit |
| D9 | Refetch has no dim state | no `data-pending` in the tree | rows look settled while the data behind them is being replaced |
| D10 | Button spinner + region skeleton for the same read | `services-view.tsx:125-137,175-186`; `delivery-view.tsx:113` | two indicators, one job; the button's spinner is the more visible lie |
| D11 | Fake header inside cards | `analytics/_components/card-states.tsx:37-46` | one analytics page paints 5 card headers, each with a title bone |
| D12 | `animate-pulse` on bones and bones-as-meaning | `Skeletons.tsx:9`, `docker/layout.tsx:55`, `freshness.tsx:126` | perpetual clock; pending never reads as a state change |
| D13 | Docker layout header is `fallback={null}` | `docker/layout.tsx:24` | section title and tabs flash in; the tab strip then pulses |
| D14 | `ListLoading` declares slow after 5 s unconditionally | `WorkloadStates.tsx:37-60` | a false "the API may be starting" on a fast, one-surface read path |
| D15 | 180 ms rule unimplemented | no delay hook; every view paints its skeleton on first commit | sub-100 ms reads flash a skeleton — the most-reported "flicker" |
| D16 | Loading states outlive the read: 1 dynamic import, 40 statically imported `*-view.tsx` | `grep -rn next/dynamic` | the frame stays while the view's JS chunk hydrates, though the server already had the data |
| D17 | No CLS or loading-state test | no `layout-shift`, no snapshot of states | every regression above is invisible in CI |

`PageLoadingState` itself is already gone (0 references); its behaviour survives
as `DockerDetailLoadingState` (spinner in a dashed card) and `PageSkeleton`.

## 5. New features & actions

| # | Capability | Surface | Data need | Effort |
|---|---|---|---|---|
| 1 | `contentShape` literal per route, imported by frame *and* view (rows from the page's real size) | `PageFrame`, every route | none | M |
| 2 | `useDeferredBusy(isPending, 180)` — one hook, used by frames and regions | all pending surfaces | none | S |
| 3 | `data-pending` block wrapper: dim 0.6, `aria-busy`, keep rows — replaces 16 skeleton-on-isLoading branches | tables, cards, detail | none | M |
| 4 | Header-slot contract: fallback and view render one `<PageHeaderSlot>` fed from one props literal | project/service/docker shells | none | M |
| 5 | `/dev/components` loading gallery: frame shape × 3 widths, CLS assertion (first-block top edge within 8 px) | dev route + test | fixtures | S |

## 6. Acceptance criteria

1. `tsc` fails for any `page()` without `fallback`; `grep -c 'fallback:'` = 51.
2. `grep` finds no `h-96` inside `PageFrame`, no `PageSkeleton` importer, and no
   `animate-pulse`.
3. On every list route the first block's top edge moves ≤8 px between fallback
   and content at 1280 px (measured, not eyeballed).
4. A 60 ms mock read paints content with zero skeleton frames; a 1 s read paints
   the frame once.
5. Changing `?node=` / a filter keeps the rows on screen and sets `data-pending`;
   no skeleton, no scroll reset.
6. No route renders two headers, no surface renders two indicators for one read,
   and the docker layout has a real section header with a pulseless tab strip.

## Cross-slice notes

- **25 (empty)** owns the same rectangle for zero rows; frame and empty state must
  share the reserve, so both slices fix `contentShape` together.
- **27 (errors)** replaces the region body; the frame stays painted on error so a
  retry does not re-shift the page.
- **40 (performance)** owns the bundle half of D16: code-splitting the view is what
  makes the frame stop outliving the read.
- **03 (motion)** owns the 180 ms number and `data-pending` timing; this slice only
  requires that the hooks exist and are used.
