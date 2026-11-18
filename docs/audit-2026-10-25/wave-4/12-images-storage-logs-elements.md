# 12 — Images, storage, logs, activity: element by element

Wave-3 decided the shape of these four surfaces (`19-images-storage.md`,
`20-logs-activity.md`, `REWORK.md` §2.2, §1.2). This slice does not reopen it: it
goes one level down to the control, names its handler and its contract, and
records what the operator sees when it fires.

## 1. Scope & method

Enumerated, by reading every file under the four route folders:

| Surface | Route(s) in code | Files | Tables | Toolbar controls | Modals/sheets | Queries prefetched |
|---|---|---|---|---|---|---|
| Images | `/dashboard/docker/images` | 9 (1,370 L) | 1 + 1 sub-row | 8 | 2 | 2 (images + deployments) |
| Storage | `/dashboard/docker/storage?kind=` | 11 (1,363 L) | 2 (6 cols each) | 2×4 | 2 | 2 (both kinds, always) |
| Logs | `/dashboard/docker/logs` | 23 (2,060 L) | 0 | 9 | 0 | 1 |
| Activity | `/dashboard/docker/activity` | 14 (1,480 L) | 1 (4 cols) | 4 + 3 live | 0 (inline panel) | 1 |

Counted as well: 3 detail modals (`85dvh` at
`_components/docker-image-detail-modal.tsx:154`,
`docker-volume-detail-modal.tsx:74`, `docker-network-detail-modal.tsx:81`), 2
modal host call sites for images (`images/images-view.tsx:356`,
`containers/_components/containers-table.tsx:269`), 5 distinct log-rendering
components across 8 mount sites, 3 level maps, 1 write contract (`cluster.pruneImages`)
and 0 remove contracts for images, volumes or networks. Evidence paths are relative
to `apps/web/src/` unless stated. Contract paths are relative to
`packages/contracts/runtime/modules/docker/`.

Verdicts below use wave-3's vocabulary: **keep** (unchanged), **rewrite** (same
job, new implementation), **merge** (into a primitive), **delete** (gone).

## 2. Current state, element by element

### Images — `/dashboard/docker/images`

| Element | Handler | Contract | Feedback | Verdict |
|---|---|---|---|---|
| Search input (`images-toolbar.tsx:65`) | `onChange({q})` → `applyImageFilters` (`filter-config.ts:66`) | none — filters the 100-row client array | nothing; URL `q` updates | rewrite: send as `filter.repository` (`images/list.ts:36`) |
| Saved-view select (`:76`) | `DockerSavedViewSelect` (`docker-operations-controls.tsx:23-32`) | none | localStorage **overwrites** URL on mount | delete: `failed`/`popular` are deployment-derived (`filter-config.ts:74`) |
| Sort select (`:85`) | `mapImageSortByToTableSort` (`filter-config.ts:50`) | contract sorts (`images/list.ts:24`) | none | fold into column header |
| Sort direction select (`:105`) | same | same | none | delete |
| Prune button (`:125`) | `useDockerPruneImages` (`hooks.ts:1453`) | `orpc.cluster.pruneImages` (`endpoints.ts:44`) — a fleet detour for an engine op | dialog → toast with server `reclaimedBytes` (`images-view.tsx:151-167`) | keep; re-home on `docker.images.prune` |
| Refresh (`:139`) | `refresh` refetches images **and** deployments (`images-view.tsx:131-134`) | 2 reads for 1 table | disabled + spin | rewrite: one read |
| Filter chips (`:158`) | `buildImageActiveFilterChips` (`filter-config.ts:86`) | none | chips have no dismiss handler | keep |
| Export (`:160`) | `DockerExportActions`, 6 columns (`images-view.tsx:247-275`) | none | CSV + Excel | delete 3 of 6 fields |
| Expand cell (`columns.tsx:31`) | `row.toggleExpanded()` | none | chevron rotates, aria-label | keep |
| Image cell (`columns.tsx:68`) | none (plain `span`) | none | not a link, no hover | rewrite: row → route |
| Size / Updated (`columns.tsx:100,112`) | `formatBytes` / `formatDate` | none | `—` for null size | keep |
| Tag sub-row (`columns.tsx:140`) | `onOpenImageDetail` → `setInspectImageId` (`images-view.tsx:356`) | `docker.images.inspect` | 85dvh modal, tab state lost on close | rewrite: `/docker/images/[imageId]?tag=` |
| Health badges (`columns.tsx:195`) | `usage {n}` / `failed {n}` | deployment join (`models.ts:113-124`) | red `destructive` badge on any failed run | delete `failed`; rename `usage` → `In use` |
| Row click (`images-view.tsx:278`) | `onRowClick={() => undefined}` | none | pointer affordance, no action | delete or wire |
| Paging (`images-view.tsx:277`, `columns.tsx:239-304`) | `createImageTableFetchData` slices in memory | ignores `limit`/`offset` | page 2 refetches nothing | rewrite: server paging |

### Storage — `/dashboard/docker/storage?kind=volumes|networks`

| Element | Handler | Contract | Feedback | Verdict |
|---|---|---|---|---|
| Kind tabs (`storage-view.tsx:32-52`) | `setQuery({kind})` | none | active pill; **no counts** | keep, add counts |
| Volume search (`volumes-view.tsx:144`) | `filterVolumes` (`_utils/volumes.ts:12`) | none | URL `q` | rewrite: contract `name` filter |
| Volume view select (`:154`) | `all·active·inactive` | none | URL `view` | rewrite: one vocabulary `all·in-use·unused` |
| Volume sort + direction (`:173,191`) | `sortAndPage` (`use-docker-data-table.ts:41`) | contract sorts | none | fold into header |
| Volume refresh (`:208`) | `volumeQuery.refetch()` | `docker.volumes.list` | label flips to `Refreshing…` | keep |
| Volume footer sentence (`:239-240`) | none | none | "Creating, removing and pruning volumes is not available here yet." | delete: replace with one disabled Remove |
| Volume row Inspect (`volumes-table.tsx:215`) | `DockerVolumeDetailModalTrigger` | `entity.inspect` | 85dvh modal, Close only | rewrite: `?volume=` sheet |
| Network view select (`networks-view.tsx:147`) | `all·bridge·with-containers·unused` | none | a driver filter inside a view list | rewrite: one vocabulary |
| Network footer sentence (`networks-view.tsx:226-227`) | none | none | "Creating and removing networks is not available here yet." | delete |
| Storage pagination (`volumes-view.tsx:270`) | `DockerTablePagination` over client slice | contract has `offset` | 1-based pages, no total from server | rewrite: server window |

### Logs — `/dashboard/docker/logs`

| Element | Handler | Contract | Feedback | Verdict |
|---|---|---|---|---|
| Container select (`logs-toolbar.tsx:59-77`) | `setRequestedId` (local state) | container stream | silent fallback to first *running* container (`logs-workspace.tsx:51-59`) | rewrite: `?container=`, absent target → picker |
| Search (`:80-95`) | `searchLines` → filters **and** highlights (`_lib/prepare-lines.ts:41-63`) | none | `N matches in M lines`; stack trace disappears | rewrite: highlight-first, "only matches" explicit |
| Match count (`:96-105`) | `role="status"` | none | live-region chatter per keystroke | rewrite: one announcement, `n`/`N` nav |
| Follow toggle (`:107-125`) | `useLogFollow` (`_hooks/use-log-follow.ts:30-60`) | none | `Following` / `Paused` + "N new lines" pill | keep; add `f` |
| Wrap toggle (`:126-136`) | `setWrap` | none | URL-less, resets on reload | rewrite: `?wrap=` |
| Time toggle (`:137-147`) | `setShowTimestamps` | none | — | rewrite: `?time=` |
| Copy (`:148-158`) | `DockerCopyButton(visibleText)` | none | "Copied" | keep; scope label |
| Download (`:159-169`) | `downloadText` (`logs-workspace.tsx:31-40`) | none | file `name-logs.txt`, visible lines only | keep |
| Clear (`:170-180`) | `useLogsLines().clear` slices from `clearedAfter` (`:33-37`) | none | view empties, buffer keeps growing to 1,500 | keep; disclose |
| Target line (`logs-banners.tsx:22-57`) | none | none | "keeps the latest 1,500" | keep |
| Disconnect banner (`logs-banners.tsx:60-85`) | `stream.reconnect` | none | `Alert` + Reconnect, lines kept | keep |
| Console (`logs-viewer.tsx:42-86`) | `lines.map` (no virtualisation) | container stream | `role="log"`, `bg-[#070b14]`, `text-slate-200` | merge into `LogConsole` |
| Line row (`log-line-row.tsx:12-83`) | `levelTag`/`borderFor` + `AnsiText` | none | 6 hard-coded colours, 2-char stripe | merge: `--console-*` tokens |
| "Related:" row (`logs-workspace.tsx:140-152`) | two route links | none | duplicates Activity tab | delete |

### Activity — `/dashboard/docker/activity`

| Element | Handler | Contract | Feedback | Verdict |
|---|---|---|---|---|
| Live indicator (`activity-toolbar.tsx:63-123`) | `useActivityFeed().connection` | activity stream | status dot + one sentence per state | keep |
| Pause (`:94-108`) | `feed.pause` → buffered 200 (`use-activity-feed.ts:20`) | none | "Paused: N held back" | keep |
| Search (`:135-150`) | `filterActivities` (`activity-filters.ts:45`) | none — client over 500 | URL `q` | keep; server `q` later |
| Kind select (`:151-166`) | 7 values | none | URL `kind` | keep |
| Severity select (`:167-182`) | 4 values | none | URL `severity`; values `warning`/`error` | rewrite: slice 31 vocabulary |
| Status select (`:183-196`) | 6 values incl. `info` | none | overlaps severity | merge with severity |
| Table columns (`activity-table.tsx:38-44`) | `Event·Status·Detail·When` | none | no sort, no sticky second row | rewrite: `Event·Severity·Status·Detail·When`, sortable `When` |
| Row button (`activity-table.tsx:53-64`) | `onSelect(id)` → `useState` (`activity-view.tsx:35`) | `activity.detail` | nothing in URL; refresh loses selection | rewrite: `?event=` |
| Detail panel (`activity-view.tsx:84-93`) | `useSelectedActivity` | `activity.detail` | **above** the table, pushes the clicked row off-screen | rewrite: side sheet |
| Count line (`activity-view.tsx:78-82`) | none | none | "N of M events … capped in memory" | keep |

## 3. Target specification

**Images — `/dashboard/docker/images` (list template, 1536).** Header: eyebrow
`Docker`, h1 `Images`, count line `12 repositories · 34 tags · 41 GB · 3 dangling`.
One action cluster: `Review reclaim` (the three-bucket preview, wave-3 §3) and
`Pull image…` when the pull contract lands. Toolbar row: search, one segmented
`All · In use · Dangling`, Refresh. Table: `Image · Tags · In use · Size ·
Updated`, one row per repository, expand → tag children
`registry/repo:tag · digest (12 mono) · In use by · size · pushed`. Column headers
own sort; the two sort selects are gone. Row click pushes
`/docker/images/[imageId]?tag=&tab=overview|layers|security|labels`; Back restores
list scroll. **Panel shape:** none — the image is a route. Remove lives on the
route's action cluster: typed-count above 5, `force` checkbox when `usedByContainerIds`
is non-empty.

**Storage — `/dashboard/docker/storage?kind=volumes|networks` (list template).**
Kind tabs carry counts (`Volumes 14 · Networks 24`). One toolbar for both kinds:
search, one segmented `All · In use · Unused`, Refresh, Export. Volumes table
`Volume · Mountpoint · Size · Used by · Updated`; networks table
`Network · Driver · Subnet · Attached · Created`, built-ins grouped under a
`built-in` heading and excluded from `Unused`. Pagination is server-side
(`offset` already exists in every list contract). **Panel shape:** right-hand
sheet keyed `?volume=<id>` / `?network=<id>`, 480 px, facts then `Remove` —
disabled with the attached container names when in use, confirm dialog when not.

**Logs — `/dashboard/docker/logs?container=&q=&levels=&since=&until=&follow=&wrap=&time=`**
(full-canvas detail; the console is the page). Anatomy, in order: target row
(select + status + buffered count + cap), one toolbar row (search, level chips
with buffer-scoped counts, follow/wrap/time, copy/download in an overflow menu),
console. No "Related" row, no second toolbar. **Panel shape:** none; the container
tab at `/docker/containers/[id]?tab=logs` mounts the same console with `?since=`
seeded from the tab's range and an "open in console" link that carries it.

**Activity — `/dashboard/docker/activity?event=&kind=&severity=&status=&q=` (list
template).** Anatomy: live line (dot, sentence, pause/reconnect) → toolbar (search,
kind, severity ⊕ status) → count line → table `Event · Severity · Status · Detail ·
When`. **Panel shape:** right-hand sheet keyed `?event=<id>`; deep link reopens it;
detail holds the facts, swarm tasks, and raw payload behind a disclosure. Cursor
paging past the 300-row history, and the count line says which window it describes.

## 4. Defect ledger

| # | Defect | Evidence | Consequence |
|---|---|---|---|
| 1 | Built-in networks pass the `unused` filter | `storage/_utils/networks.ts:26` — only `containerIds.length > 0` excludes; `isBuiltInNetwork` sits imported in the same module and unused there | "Unused" lists `bridge`, `host`, `none` forever; the cleanup view is 60 % permanent entries the engine will refuse to remove |
| 2 | Images issues a deployment query and joins on it | `images-view.tsx:44-49,74,93,127-133`; `images/page.tsx:25-34` | a second server-prefetched read, a `failed` column, a `Popular` view and the **default overall sort** all derive from a 100-row deployment window presented as image fact |
| 3 | `Usage` is exported and sorted but never displayed | `images-view.tsx:261` (`Usage` header) vs `columns.tsx:29-124` (no such column); default `sortBy: 'usage'` (`images-view.tsx:54`) | the CSV has a column the screen does not; the table opens sorted by an invisible number |
| 4 | Three detail surfaces are `85dvh` dialogs | `docker-image-detail-modal.tsx:154`, `docker-volume-detail-modal.tsx:74`, `docker-network-detail-modal.tsx:81` | not linkable, not reloadable, Back closes instead of returning; the image modal's tab state is lost on every close |
| 5 | Image list pages client-side over one 100-row read | `images/columns.tsx:239-304`, `images-view.tsx:277,294`, `hooks.ts:212-234` | on a 300-image node pages 4–300 are unreachable; `?page=2` is in `images/route.info.ts` and parsed by nobody |
| 6 | Storage prints its missing capability as prose | `volumes-view.tsx:239-240`; `networks-view.tsx:226-227` | a sentence where a disabled control belongs; the operator cannot tell "not built" from "not permitted" |
| 7 | Five log renderers, one page | `docker/logs/_components/logs-viewer.tsx`, `components/atomics/organisms/logs/logs-viewer.tsx` (3 mounts), `service-output-tab.tsx:421`, `deployment-logs-viewer.tsx:276`, `service-events-tab.tsx` | the same stream has ANSI here, level maps there, history paging elsewhere; the service page mounts the *deployment* viewer (`service-output-tab.tsx:174,206`) |
| 8 | Three level maps, none shared | `deployment-logs-viewer.tsx:40-46`, `service-output-tab.tsx:53-59`, `log-line-row.tsx:12-35` | `error` is `text-red-300` in two files and `border-l-red-400` in a third; a level added in one map silently renders unstyled in the others |
| 9 | Two undisclosed buffer caps in different units | `logs/_models/logs.types.ts:13` (1,500 lines) vs `docker/_hooks/use-container-logs.ts:29` (20,000) | the container tab can hold 13× what the console holds; neither says bytes, only the console says any number |
| 10 | Activity detail renders above the table | `activity-view.tsx:84-93` then `:114` | selecting a row scroll-shifts the table down and the clicked row out of view; on mobile the table is below the fold |
| 11 | Activity selection is `useState` | `activity-view.tsx:35`, `:117` | no shareable event link, no reload, no Back; the `?event=` key wave-3 settled is absent from `route.info.ts` |
| 12 | Activity filters double-encode the same fact | `activity-filters.ts:17-25` (`severity`, `status` both contain `error`; status adds `info`) | an error event matches one combination and not the other; `STATUS_FILTERS` also carries `queued/running/completed`, which are not statuses of an event |
| 13 | Images' row click is a no-op function | `images-view.tsx:278` | hover/cursor suggests a clickable row and nothing happens |
| 14 | Saved view wins over the URL | `docker-operations-controls.tsx:23-28` (`onChange(cached)` on mount) | a colleague's link `?view=failed` silently becomes your stored view |

## 5. New features & actions

| # | Feature | Value | Surface | Data / API need | Effort |
|---|---|---|---|---|---|
| 1 | **Flow grouping** — collapse consecutive events sharing `flowId` into one row with a count and expand in place | a pull/scan/stack deploy is 3–8 rows today and buries the one event you need | Activity table | `flowId` already on every entity (`activity-detail.tsx:114`) | S |
| 2 | **Dangling filter + pin to prune** — `view=dangling` using the existing `tag === null` predicate | the CTA currently offers "Prune (3)" with no way to see which 3 | Images toolbar | none; predicate exists at `images-view.tsx:136-141` | S |
| 3 | **Line pin** — pin one line, copy it with N lines of context, `?line=<id>` restores it | a stack trace's one useful line lives in a ticket, not the console | Logs console | line `id` already stable (`merge-lines.ts`) | S |
| 4 | **Event target resolver** — a per-kind map from `source.action` to the object route, so every activity row links somewhere it can go | "image died" currently links only when the actor is a container (`activity-detail.tsx:104-112`) | Activity rows + detail | route map over the settled `/[imageId]`, `?volume=`, `?network=`, `/containers/[id]` | M |
| 5 | **Buffer budget shown as bytes** | lines × ~120 B is not a number an operator can act on before OOM | Logs target row, container tab | `Blob` size or a running counter in the stream hook | S |

## 6. Acceptance criteria + cross-slice notes

1. `rg -n "85dvh" app/dashboard/docker` is empty; image detail is reachable at
   `/docker/images/[imageId]?tab=`, volume and network at `?volume=`/`?network=`,
   and each survives reload and Back.
2. `/docker/images` issues exactly one list request and no request to
   `deploymentEndpoints.list`; its CSV columns match its visible columns 1:1.
3. `?page=2` on Images issues a request with `offset`, and 300 images produce 15
   reachable pages; `images/route.info.ts` and the view's schema declare the same keys.
4. `filterNetworks(…, {view:'unused'})` excludes `bridge`, `host`, `none`, and a
   test asserts it; those three appear only under `built-in`.
5. No storage route contains the string `is not available here yet`; every missing
   write is a disabled control whose `title` names the reason.
6. Exactly one component owns `role="log"`, one module owns the level→token map,
   and `rg "LEVEL_CLASS"` returns one hit.
7. Reloading `/docker/logs?container=<id>&q=&levels=&since=&wrap=&follow=`
   restores the same target and view; with no `container`, a picker renders.
8. `/docker/activity?event=<id>` opens the sheet on load, closes with Back, and the
   sheet never occupies vertical space above the table.
9. Every event row resolves to a route or renders no link — never a dead
   `DockerContainerDetailModalTrigger` for an image or volume actor.

Cross-slice: dialog inventory and focus (17) owns the removal of the three modals;
destructive policy (19) owns the typed-count/`force` shape reused here; tables (21)
owns the header-sort replacement for the four sort selects; filters and URL state
(22) owns the saved-view-versus-URL conflict; time (24) owns `since`/`until`
presets and the 92 px timestamp gutter; status vocabulary (31) owns merging
`severity` and `status`; export (35) owns the CSV column contract; phone (39) owns
the collapsed log toolbar and the storage card list.
