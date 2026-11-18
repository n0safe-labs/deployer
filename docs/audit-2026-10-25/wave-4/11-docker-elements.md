# 11 — Docker engine landing & containers: element level

Settled input: `wave-3/17-docker-overview.md`, `wave-3/18-containers.md`,
`REWORK.md §4.7` (exec keeps a tab; the 13-tab `85vh` modal dies either way).
Nothing here reopens those decisions.

## 1. Scope & method

Counted in `apps/web/src/app/dashboard/docker/` (164 `.ts`/`.tsx` files, 22 140
LOC, 6 sub-routes):

| Surface | Files | Elements enumerated |
|---|---|---|
| `/dashboard/docker` (overview) | 5 route + 28 shared `_components` | 4 prefetch calls, 5 tiles, 1 table (5 columns, 12 rows), 1 error surface, 1 skeleton, 1 empty state, 6 section tabs |
| `/dashboard/docker/containers` | 5 route + 6 components + 2 hooks + 1 model + 1 util | 7 data columns + 2 control columns, 5 sort keys, 3 quick-view pills, 3 filters + 1 search, 6 row actions, 4 bulk actions, 1 pager (4 sizes), 4 footer stats, 3 reads, 4 non-table states |
| detail modal | 8 files + 13 tab panels (2 107 LOC) | 13 tabs, 13 bodies, 9 hooks, 2 non-tab dialogs |

Method: every element read in source, every claim cited. Target engine version
and disk usage were searched across `apps/web/src` and have **zero** readers —
`grep -rn "serverVersion\|diskUsage" apps/web/src` returns nothing.

## 2. Current state, element by element

### 2.1 Engine landing

| Element | Read | Action | State | Verdict |
|---|---|---|---|---|
| Header + 6 section tabs | `usePathname()` client (`docker-section-tabs.tsx:17-24`, `docker-section-header.tsx:61-72`) | navigate | active pill | rewrite → `SectionNav`, `exact` on Overview (17 §3.7) |
| Prefetch ×4 | `containers.list`, `images.list`, `service.crud.list`, `runtime.snapshot` (`page.tsx:32-53`) | warms cache | — | delete 2 of 4: `service.crud.list` (47), `runtime.snapshot` (50) |
| Tile "Containers" | container list | none | `N` + "M running" (`docker-view.tsx:204-209`) | delete |
| Tile "Images" | image list | none | `…` while loading (`210-215`) | delete |
| Tile "Networks / volumes" | runtime snapshot | none | `…` when absent (`216-223`) | delete |
| Tile "Live updates" | SSE status | none | 4 statuses, 4 tones (`224-234`, `46-54`) | delete — stream state is chrome |
| Tile "Projects with services" | service list, `Set(projectId)` (`172-175`, `235-238`) | none | count | delete |
| "Recently changed containers" | container list sorted by `updatedAt`, `slice(0,12)` (`142-170`, `271`) | opens modal from the name cell (`274-282`) | rows / skeleton / empty | delete — Activity's fact |
| Table columns | name, image, status, environment, updated (`259-265`) | none | — | delete with table |
| Error surface | `firstError` over 4 queries (`178-182`), rendered **above** the tiles (`194-201`) | Retry all, link to Nodes | destructive alert | rewrite in place as status-band failure state |
| Skeleton | `DockerTableLoadingRows(5, 6)` when images load first (`183-184`, `268-269`) | — | 6×5 blocks | delete with table |
| Empty state | "No containers on this node" (`308-317`) | none | 1 variant | rewrite: split engine-down / never-configured / 0 containers |
| First-run variant | absent | — | engine-down / never-configured / 0-containers all render the same empty table | **missing** — 17 §2 requires 3 checks + fix each |
| Live refetch | 13 container events → refetch 3 queries, 1 s debounce (`94-118`) | — | — | keep (drop the service refetch) |

### 2.2 Containers list

| Element | Read | Action | State | Verdict |
|---|---|---|---|---|
| `q` | client filter over name/image/id/serviceId/status (`container-rows.ts:83-103`) | type → URL `page:1` | — | keep, drop `serviceId` from the haystack |
| `view` pills "All / Running / Stopped or unhealthy" | client (`containers-toolbar.tsx:19-23`, `184-205`) | set URL | `aria-pressed` | **delete** — `failed` = `isUnhealthy`, `active` = `status=running`; one `attention=1` toggle |
| `status` select | client, options from loaded rows (`91-104`) | set URL | "All statuses" | keep |
| `environment` select | client, options derived (`105-118`) | set URL | — | keep |
| `ownership` select | client, 3 values (`119-138`) | set URL | — | keep as secondary; chip is primary |
| Export | `DockerExportActions` over filtered rows (`151-155`) | CSV/JSON | — | keep |
| Refresh | refetch containers+images (`156-170`) | busy spin | — | keep |
| "Create container" | none | **disabled**, title "not available" (`171-180`) | permanently disabled | delete (D-01: absent CTA) |
| Column `Container` | name + full copyable id (`containers-table.tsx:244-265`) | open modal (default `overview`) | — | rewrite → link to `?tab=overview` |
| Column `Image` | `imageId → registry/repo:tag`, fallback `sha256:12` (`container-rows.ts:31-41`) | opens image modal (`269-277`) | — | keep, fold ports under it |
| Column `Status` | status badge + health badge when `health !== 'none'` (`container-status-cell.tsx:11-24`) | none | 10 statuses, 4 healths | keep |
| Column `Ports` | `8080→80/tcp` list (`282-299`) | none | "None" | keep values, move under image |
| Column `Environment` | badge or `—` (`300-310`) | none | — | keep as name-line chip |
| Column `Service` | copyable `shortId(serviceId, 8)` (`311-317`) | copy only | always rendered | **delete** — a UUID nobody acts on |
| Column `Updated` | `RelativeTime` (`318-322`) | none | — | rename `Age`; no date |
| Sort | 5 keys, `updated` desc default (`model.ts:12-15`, `containers-view.tsx:174-187`) | click cycles | arrow + `aria-sort` | rewrite: `attention` default, `resources` added |
| Row select | per-row + page-level checkbox (`containers-table.tsx:191-205`) | select | indeterminate | keep; header label must say "on this page" |
| Row "Logs" | none | open modal at `logs` (`container-row-actions.tsx:51-59`) | always | rewrite → `?tab=logs` |
| Row "Shell" | none | open modal at `terminal` (`60-70`) | `live && container:exec` | rewrite → `?tab=exec`, label "Command runner" |
| Row menu | Start/Stop/Restart/Remove (`88-122`) | mutate | disabled by `live`, disabled menu without `container:write` | rewrite to 7 actions from one registry |
| Bulk bar | 4 of 5 actions offered (`containers-view.tsx:46-51`, `docker-operations-controls.tsx:104-148`) | mutate | `N selected`, `(applicable)` per action, disabled at 0 | keep; add scope sentence + Kill exclusion |
| Selection scope | `toggleAllOnPage` (`197-206`) | — | page only | rewrite: select-all-matching |
| Pager | `page`/`pageSize` in URL, default 20, sizes 10/20/50/100 (`model.ts:16-17`, `docker-table-pagination.tsx:20`) | change page/size | "Showing a–b of N" | fix at 50, drop `pageSize`; a client slice over a fully-loaded list is not paging |
| Footer strip | Containers/Running/Stopped/Unhealthy over **filtered** rows (`320-370`) | none | tone on unhealthy | keep one line, but "Matching" label only when filters are on (already correct) |
| Daemon notice | extra `containers.grouped` read (`shared-daemon-notice.tsx:30-47`) | none | `role="status"` alert | keep; the read is a 3rd request per load |
| Error surface | same `DockerEngineError` inside the section (`234-245`) | Retry | destructive alert | keep in place (unlike overview) |
| States | skeleton 6×6, empty node, filtered-empty, engine error (`262-284`) | — | 4 | keep, split empty node vs engine-never-configured |
| Mobile | cards below `md`, no exec (`containers-table.tsx:135-176`) | row menu | 1 menu | keep |
| `?tab=` | n/a | — | — | **missing route** |

### 2.3 Detail modal — 13 tabs

| # | Tab | Body | Needs |
|---|---|---|---|
| 1 | Overview | identity, service/stack/image IDs, capability badges, CPU/mem/RX/TX chart (`overview-tab.tsx:63-264`) | `inspect` + metric stream (single target) |
| 2 | Layers | image layers, vuln count, expand (`layers-tab.tsx:135`) | image inspect + scan |
| 3 | Processes | process list, per-PID logs, auto-refresh (`processes-tab.tsx:158`) | processes snapshot + process logs |
| 4 | Logs | console, stream toggle, time range, load older (`logs-tab`) | logs stream + history |
| 5 | Network | networks + port mappings (`network-tab.tsx:28-90`) | inspect |
| 6 | Mounts | mount rows (`mounts-tab.tsx:17-56`) | inspect |
| 7 | Files | volume/browse modes, upload, download, rename, chmod, delete, mkdir (`files-tab.tsx:411`) | 7 filesystem procedures |
| 8 | Environment | key/value list (`env-tab.tsx:39`) | inspect |
| 9 | Config | runtime config rows (`config-tab.tsx:174`) | inspect |
| 10 | Compose | composed rows + raw toggle (`compose-tab.tsx:120`) | inspect |
| 11 | Labels | `projectId`, `serviceId`, `logsStreamId` — **not Docker labels** (`container-modal-tabs.tsx:290-301`) | entity only |
| 12 | Terminal | sessions, input, Ctrl+C/D, clear (`terminal-tab.tsx:276`) | terminal open/stream/input/close |
| 13 | Security | scan summary, severities, privileged/ro-rootfs/network-mode, vulns (`security-tab.tsx:358`) | image inspect + scan stream |

Shell: `DialogContent` at `h-[85dvh] w-[96dvw] max-w-350` (`container-detail-modal-content.tsx:130`);
tabs are `useState`, not the URL (`:71`); 8 hooks mount together on open
(`:80-113`); actions live only in the header (`container-modal-header.tsx:73-77`).

## 3. Target specification

### 3.1 `/docker` — five bands, top-down

1. **Status** — node name · `ServerVersion` · API version · root dir · stream
   dot + word · "last read 12 s ago". Failure: same row, `—` per unreadable
   field, inline Retry, no alert above the fold.
2. **Pressure** — free disk, reclaimable bytes (image-only until `df`),
   composition bar, **Review** → Images filtered to dangling.
3. **Attention** — ≤ 5 rows from `status`/`health`/`restartCount`/`startedAt`/
   `managedBy`; each links to `/docker/containers/[id]?tab=overview`.
4. **Workloads** — top-5 by CPU then MEM, columns name/state/CPU/MEM/restarts;
   "—" with "not collected on this engine" until batch stats land.
5. **Events** — last 5 engine events + one digest line; link to Activity.

**Alternate state — first run.** When the engine is not ready, bands 2–5 are
replaced by three checks (socket readable, version ≥ 24, disk ≥ 10 GB), each
with its fix, and one action → `/setup`.

No tile, no inventory count, no 12-row table, two reads (containers + engine).

### 3.2 `/docker/containers` — inventory

Order in the section: toolbar (search, `status`, `environment`, `ownership`,
`attention=1` toggle, Refresh, Export) → daemon notice → bulk bar → table →
pager line + footer strip. Six data columns: Container (name + state badge +
`×N` restarts + env/managed chip), Image (ref + ports beneath), State (dot +
word, health suffix), Resources (`12% · 340M`), Age, Actions. `service` column
gone; `resources` and `restarts` present only as real values, else `—` with a
reason. Sort: `attention` default, then name, state, age, resources.

### 3.3 `/docker/containers/[containerId]?tab=`

One route, five tabs: `overview | logs | exec | files | inspect`. Header:
name, state·health, copyable id, one action menu (7 actions), back to the
filtered list. Tabs read from `?tab=` (`useSafeQueryParamStatesFromZod`),
unknown id → `notFound()`. Logs mounts the single `LogConsole` with
`?since=&level=&q=`; exec mounts `ConsoleSurface` labelled "Command runner";
files is read-only unless `container:write`; inspect is one key/value stack with
eight `<details>` (Environment, Mounts, Network, Labels, Config, Compose,
Layers, Security). The 13-tab modal folder is deleted in the same change set.

## 4. Defect ledger

| # | Defect | Evidence | Consequence |
|---|---|---|---|
| 1 | Five tiles, no reader | `docker-view.tsx:203-239`; `grep` for engine version / disk in `apps/web/src` is empty | the two facts an operator needs (daemon version, disk headroom) are shown nowhere, while five numbers nothing acts on occupy the first screen |
| 2 | Projects tile and its prefetch | `docker-view.tsx:235-238`, `page.tsx:47` | one whole request on every landing for a project count that is not an engine fact |
| 3 | Recency table duplicates Containers and Activity | `docker-view.tsx:241-319` (`slice(0,12)`) | three columns of the same rows exist twice with different sort orders; "12 most recent" reads as a count |
| 4 | Engine error rendered as page body | `docker-view.tsx:194-201` | daemon down → one red alert, then five bands of zeros and an empty table claiming "no containers" |
| 5 | Hand-rolled section tabs | `docker-section-tabs.tsx:17-71` | a second nav implementation; active state and `exact` logic drift from `SectionNav` |
| 6 | Normalizer hard-codes unknown as zero | `container-dockerode-normalizer.service.ts:168-170, 182` (`cpuPercent: null`, `memoryPercent: null`, `restartCount: 0`, `startedAt: null`) | `restartCount 0` and "created now" render as facts; the attention ladder cannot rank on restarts or age |
| 7 | 13 tabs in an `85dvh` modal with no URL | `container-modal-tabs.tsx:52-66`, `container-detail-modal-content.tsx:130` | no link, no reload, no back; a log tab re-polls for as long as the dialog is open |
| 8 | `pageSize` is a client slice over a full list | `model.ts:16-17`, `containers-view.tsx:72` | "paging" of 20 of ≤100 loaded rows, presented as pagination; changing size re-slices the same array |
| 9 | `service` UUID column | `columns.tsx:24`, `containers-table.tsx:311-317` | a 8-char id with a copy button, no link, no name — one of six columns spent on something unactionable |
| 10 | Pause/Unpause/Kill absent from the list action map | `model.ts:24` (4 actions) vs `contracts/runtime/.../shared.ts:224-232` (7) | the only pause/kill surface is the modal that is being deleted; after the move the capability vanishes unless the registry is widened |
| 11 | `Labels` tab shows three entity fields, not labels | `container-modal-tabs.tsx:290-301` | an operator looking for `com.docker.compose.project` finds `projectId` instead and believes the container has no labels |
| 12 | Quick-view pills duplicate the status filter | `containers-toolbar.tsx:19-23`, `container-rows.ts:85-87` | `failed` and `active` produce the same sets as `status=exited/unhealthy` and `status=running`; three controls, two behaviours |
| 13 | Managed remove is one keystroke from a deploy | `containers-action-confirm.tsx:33-49` (copy only; `DockerConfirmDialog` has no name input) | removing a deployment-owned container kills a running release with a single confirm |
| 14 | Section header is client-rendered from the path | `docker-section-header.tsx:61-72` | the page `h1` and its description are not in the static shell |

## 5. New features & actions

| # | Feature | Surface | Data need | Effort |
|---|---|---|---|---|
| 1 | `UnknownValue` primitive — `—` plus a `title` naming the field and the collector that has not landed | every cell fed by the stubbed fields (`restartCount`, `cpu/memoryPercent`, `startedAt`) in table, Overview tab, attention band | none; one component + a reason map | S |
| 2 | Filtered-set prev/next in the detail header (`3 of 18 unhealthy · j/k`) | `/docker/containers/[id]` header | the list's filtered ids, passed as `?from=` + index, or recomputed from the live store | S |
| 3 | Port occupancy on stopped containers: an attention reason ("holds :8080 for `api`") + a ports popover with the owner | attention band row, `Ports` popover | `ports[]` already on every entity; no new read | S |
| 4 | Bulk pre-flight disclosure: the counts expand into names + the excluded rows and why | bulk bar | `actionTargets` already returns the sets | S |
| 5 | Copy-link row action (`Copy link to this container`) | row menu + detail header | none; the URL exists from phase 1 | S |

Not proposed: another stats contract, alerting, container create, compose import.

## 6. Acceptance criteria

1. `/docker` issues 2 requests; `serviceEndpoints.crud.list` and
   `runtime.snapshot` appear in no docker route's loader.
2. With the daemon stopped, `/docker` paints five band frames with `—` and an
   inline Retry; no destructive alert above the bands, no empty table.
3. `alreadyInstalled: false` → three checks; bands 2–5 absent.
4. `/docker/containers` has exactly 6 data columns and no `service` column;
   `attention` is the default sort and an unhealthy row precedes a
   more-recently-updated running row.
5. The row menu offers 7 actions with per-status enablement from one registry;
   Kill is absent from the bulk bar; removing a deployment-owned container
   requires typing its name.
6. `?tab=` survives reload and back; `/docker/containers/[id]?tab=files` lists
   paths on a stopped container; `?tab=exec` states why exec is unavailable.
7. `pageSize` appears in no container query schema; the pager reports one page
   size (50) and the true filtered total.
8. `restartCount`/`cpuPercent`/`startedAt` never render as `0` or a date when
   the value is unknown; each shows `—` with a reason.

## Cross-slice notes

- Slice 12 (images/activity) inherits the same `UnknownValue` and the pressure
  band's "image-only until `df`" wording; slice 20 owns the log organism the
  detail Logs tab mounts.
- Slice 17 (dialogs) deletes `container-detail-modal/**` and must not port the
  13 tabs; slice 21 (tables) takes the 6-column table as the worked example.
- Slice 27 (error paths) consumes this slice's "status band, not alert" rule for
  every engine-scoped route.
