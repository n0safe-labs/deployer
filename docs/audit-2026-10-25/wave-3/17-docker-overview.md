# 17 — Docker overview: the modern engine landing

Baseline: the wave-2 route cut is already in this worktree — six destinations
(`/dashboard/docker` + containers, images, storage, logs, activity),
`docker-section-tabs.tsx` with `exact` on Overview, `DockerSectionHeader`, and the
overview still shaped as five counters over a 12-row table.

## Verdict

The overview answers none of its own questions. It opens with five `StatStrip`
tiles — containers, images, networks/volumes, "Live updates", **projects with
services** — so a project count and an SSE connection status are presented as
engine metrics. It then spends the rest of the page on "the 12 most recently
updated containers" (`docker-view.tsx:263-341`), which is a second, worse
projection of Activity. The three facts an operator actually needs — *is the
daemon alive and current*, *do I have disk headroom*, *what is running and what
is failing* — are absent or scattered: engine version is never shown anywhere in
the web app (`DockerEngine.info()` is consumed only by setup preflight and the
daemon-id lookup), disk usage has no read at all, and container health
(`health`, `restartCount`, `managedBy`) never reaches this page.

The landing also lies by omission on first run: engine down, engine
never-configured and engine-with-zero-containers render the same green empty
state.

## 1. Modern direction

**One instrument panel, read top-down in one screen.** Not a card grid, not a
KPI wall: a status band, a pressure bar, an attention list, a workload table, a
five-line event tail. Each band answers the next question the previous one
raises.

- **Type.** Numbers are the content: `tabular-nums` at 24–28px for the two
  numbers that change a decision (reclaimable bytes, free disk); 11px uppercase
  `tracking-wider` labels; body 13px. No number is rendered larger than the
  sentence that explains it.
- **Structure.** Hairline `border-border/60` rules and full-bleed bands, no
  nested `rounded-xl` cards inside cards. One band = one bordered row group.
- **Colour.** Semantic only: `live`, `warning`, `danger`, `muted`. Engine
  inventory is never coloured; the disk bar is the only filled area.
- **Density.** 40px rows, top-5 only. If a fact does not fit at `md`, it belongs
  on a detail route.
- **Motion.** One pulse on the stream dot, a 120ms count transition on the event
  tail. Nothing else moves.
- **Voice.** Facts, not orientation (D-14: that lives in `PageHeader.description`).

## 2. Page organisation

`/dashboard/docker` stays one route, rebuilt as five bands. No tabs, no
sub-route of its own. Everything below is "keep route, replace body".

| Band | Content | Source |
|---|---|---|
| Status | node · daemon `ServerVersion` · API version · root dir · stream state · last successful read | `DockerEngine.info()`, existing runtime SSE |
| Pressure | free disk, reclaimable bytes, composition bar, **Review** | image list now; `df` in phase 2 |
| Needs attention | ≤5 rows: restarting ×N, unhealthy, orphaned, stopped >24h | container entities (real fields) |
| Workloads | top-5 by CPU then memory; name, status, CPU, MEM, restarts | metrics stream (batch, phase 2) |
| Recent events | last 5 engine events with a one-line digest ("3 container deaths in 10m") | `docker.runtime.activity` |

**Boundary — one owner per fact.** A fact that appears twice is a bug.

| Fact | Owner | Overview's role |
|---|---|---|
| Container inventory + detail (`?tab=`) | **Containers** | top-5 link |
| Image list, layers, digest, security | **Images** | reclaimable total only |
| Networks/volumes, attachment names | **Storage** | counts in the bar tooltip only |
| Prune decision + execution | Images (list) / **Overview** (advisor) | advisor links to the row action |
| Full engine event record | **Activity** | 5-line tail |
| Hardware (vCPU, RAM, kernel) | **Nodes** (`33`) | not duplicated |
| Cross-node attention, work queue | **Command center** (`32`) | engine-scoped only |
| Install/claim/preflight | **Setup** (`30`, `48`) | first-run band links there |

**First-run engine state.** Unreachable engine or unconfigured node renders no
zeros and no empty table: three checks (socket readable, version ≥24, disk
≥10GB), each with its `fix`, and one action — deep link into `/setup`. The typed
data exists (`setup-preflight.ts`: `dockerVersion`, `diskFreeGb`,
`alreadyInstalled`, `SETUP_MIN_DISK_GB = 10`). Zeros are the failure this band
prevents.

**Unknown is a value.** `cpuPercent`/`memoryPercent`/`restartCount` are
hard-coded `null`/`0` at `container-dockerode-normalizer.service.ts:168-170`, so
until batch stats land the workload band renders "—" with "not collected on this
engine", never `0%`.

## 3. Destructive actions

| # | Delete | Evidence | Why |
|---|---|---|---|
| 1 | Five `StatStrip` tiles | `docker-view.tsx` `StatStrip` block (~`200-260`) | Mixes engine inventory, SSE state and project count in one visual register; none of the five is a decision |
| 2 | "Projects with services" tile **and its prefetch** | `page.tsx` `serviceEndpoints.crud.list` prefetch | Projects is not an engine fact; dropping it removes a whole request from the landing |
| 3 | 12-row "Recently changed containers" table | `docker-view.tsx:263-341` | Recency is Activity's fact (wave-2 §37 already says so); three columns of it also duplicate Containers |
| 4 | `DockerEngineError` as page body | `_components/docker-engine-error.tsx` used at `docker-view.tsx` top | An unreachable engine currently pushes every band down inside a red alert; the status band states it in place, with retry inline |
| 5 | "Live updates" as a metric | same `StatStrip` | Stream state is chrome (a dot + label in the status band), not a statistic |
| 6 | Overview orientation paragraph | `docker-view.tsx:208-223` (D-14) | Repeats `PageHeader.description` |
| 7 | `docker-section-tabs.tsx` hand-rolled strip | `_components/docker-section-tabs.tsx` | Use shared `SectionNav` (D-17); one nav implementation, `exact` preserved |
| 8 | `runtime.snapshot` prefetch on this route | `page.tsx` | Only the deleted networks/volumes tile read it; Storage owns that inventory |

Net: 4 prefetched reads + 5 tiles + a 12-row table become **2 reads** and five
bands. That is the cheapest first render and the strongest PPR shell.

## 4. New features & actions

| # | Feature | Value | Surface | Data/API | Effort | Depends on |
|---|---|---|---|---|---|---|
| 1 | **Engine status band** | "is the daemon alive, current, and is my view stale" in one line | Overview band | `DockerEngine.info()` + `ping()` exposed over `docker.runtime.engine`; `lastSuccessAt` from the existing SSE provider | S | new contract (read-only) |
| 2 | **First-run engine panel** | tells a fresh install why the console is empty instead of showing an empty state | Overview, replacing all bands when not ready | reuse `bff` setup preflight (`dockerVersion`, `diskFreeGb`, `alreadyInstalled`) | S | none — schema exists |
| 3 | **Prune advisor** | reclaim disk with evidence, not `prune -a` | Overview pressure band → Images | phase A: image list (`Size` + empty `RepoTags` = dangling); phase B: `docker.runtime.diskUsage` over dockerode `client.df()`; then `images.prune` (engine ready, `images.ts:173-199`) | M | `image:prune` authz |
| 4 | **Engine-scoped attention** | the five containers that will page you tonight, before a deploy fails | Overview list | derived from real entity fields: `startedAt` age + `health` + `restartCount` + `managedBy === 'orphan'` | S | none |
| 5 | **Workload summary (top-5)** | "what is eating the node" without `docker stats` | Overview table → Containers | batch `docker.containers.stats`; a per-container collector already exists (`docker-container-metrics-stream.service.ts`), `use-container-metrics.ts` is single-target | M | new contract |
| 6 | **Workload topology (adjacency, not a map)** | see which containers share a network/volume before removing one | Overview link → Storage; matrix in Storage detail | `networkIds`/`volumeIds` already on every container entity | S | none |
| 7 | **Engine event digest** | "3 deaths in 10m" as a sentence, not a scroll | Overview tail | aggregate `docker.runtime.activity` rows client-side by `event`/`kind` | S | none |
| 8 | **Stale image detector** | stop running a tag nobody rebuilt | Images column + Overview pressure note | registry manifest digest vs local `RepoDigests` | L | registry creds |

**Explicitly not an alert engine.** Capability 4 derives from facts the console
already holds and renders them here: no notifications, thresholds config or
paging, so REDESIGN's "no alert engine" stands. Topology is a matrix, not a
canvas — no coordinates, no force layout, no fabricated edges.

## 5. Implementation plan

**Phase 0 — deletion (1 PR).** Remove items 1–8. Trim `page.tsx` prefetch to
containers + engine read. Adopt `SectionNav`. Replace the error-as-body with the
status band in a failed state. Split `docker-view.tsx` into
`_components/overview/{engine-status,disk-pressure,attention,workloads,event-tail,first-run}.tsx`.
Acceptance: `/dashboard/docker` issues two queries; `grep -r StatStrip` finds no
use on the overview; no `h1` or tab strip is client-rendered.

**Phase 1 — honest reads.** `docker.runtime.engine` contract + handler over the
already-implemented `info()`/`ping()`; first-run panel from preflight; pressure
band from the image list only (dangling bytes, stated as image-only until phase
2). Unknown renders "—" with a reason. New engine work follows the service rule:
`Context.Service` + `static readonly live`, never `makeDisk`.

**Phase 2 — disk and pressure.** New `packages/docker/src/engine/system/` with a
`static live` class wrapping `client.df()`, plus `docker.runtime.diskUsage`
(images/containers/volumes/build-cache + total/free). Reuse
`SETUP_MIN_DISK_GB` for the low-disk threshold so setup and the console agree.
Wire the advisor preview: what, how many, how many bytes → confirm →
`images.prune` → toast the server's `reclaimedBytes`.

**Phase 3 — workload and topology.** Batch stats contract over the existing
metrics collector so Overview subscribes once, not five times. Topology matrix in
Storage using `networkIds`/`volumeIds`. Event digest aggregation. `df` per-kind
reclaimable replaces the phase-1 image-only number.

Acceptance per phase is in §6; run `dr:build` after the route touch and
`turbo run lint type-check test --filter=@deployer/web` once per phase.

## 6. Acceptance criteria

1. The overview renders engine identity (daemon version, API version) on a
   successful read, and "—" with a stated reason on an unreadable one. No
   fabricated version, no `0%`.
2. With the daemon stopped, the page still paints its shell and states "engine
   unreachable" in the status band with an inline retry; no red alert displaces
   the bands and no empty table claims "no containers".
3. With `alreadyInstalled: false` (or version < 24), the page renders the
   first-run band with three checks and their fixes, and no disk/attention/
   workload bands.
4. `/dashboard/docker` fires exactly two requests on load (engine read +
   containers); `serviceEndpoints.crud.list` is not fetched by any docker route.
5. Reclaimable bytes displayed after a prune equal the `reclaimedBytes` the
   handler returned — never a client-side estimate — and the pre-prune preview
   states its scope ("dangling images only" until `df` lands).
6. No fact appears twice: container count is not on the overview, image count is
   not on the overview, network/volume counts appear only in Storage, and the
   attention list contains only rows that also exist in the containers list.

## Cross-slice notes

- **18 Containers** owns the table and the action registry; this page links,
  never reimplements a row menu.
- **19 Images & storage** owns prune execution and the inventory; the advisor
  prepares the decision and hands over the confirm.
- **20 Logs & activity** owns the event record; the tail is a projection + link.
- **30/48 Setup** owns preflight truth; this page may only re-read it.
- **32 Command center** owns cross-node attention; engine attention here is
  node-scoped and must not appear in both queues without a link.
- **33 Nodes** owns hardware; `NCPU`/`MemTotal` stay out of the overview to
  avoid a third capacity reading.
