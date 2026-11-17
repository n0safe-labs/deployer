# 19 — Images & storage

Scope: `/docker/images`, `/docker/storage?kind=networks|volumes`, their detail
surfaces and the engine/contract layer they read. Evidence paths are relative to
`apps/web/src/` unless stated. Wave-2 shipped the route merge and a real prune
preview; this slice decides what the inventory becomes now that the write path is
opening.

## 1. Modern direction — the ledger, not the gallery

The engine's disks are an **account book**: a few facts, one reclaimable number,
and a short list of things that are stale. The current screens are galleries —
cards, badges, two nested tables and a 3-stat strip that repeats the row count.
The rework renders a ledger:

- **One line per object.** Repositories are the row; tags are a hairline-indented
  child row (32px / 28px), never a card. Repository name 13px medium sans, tag
  12px mono, digest 11px mono `muted-foreground`, sizes `tabular-nums` right
  aligned, `12.4 GB` — bytes only in tooltip and CSV.
- **Reclaim is a place on the page, not a dialog.** A right-aligned summary in the
  page header: `3.4 GB reclaimable · dangling 1.2 GB · cache 2.2 GB` with one
  `Review` action. It is the same element on `/docker`, Images and Storage.
- **Disk pressure is one bar.** Four segments (images · containers · volumes ·
  build cache), a hairline threshold at 85%, and a one-sentence verdict
  (`4.3 GB reclaimable — images are 61% of the node`). Semantic colour only at
  threshold; below it the bar is neutral grey. No gauge, no sparkline.
- **Colour carries three states, never decoration.** `stale` (amber dot: registry
  digest ≠ local digest), `in use` (neutral text), `unused/dangling` (dotted
  outline, not red — unused is not an error).
- **Motion reports the operation.** Pull progress is a monospace line sweep under
  the repository row, 120 ms, no spinner; a removed row collapses in 180 ms and
  the reclaimable figure counts to its new value. Reduced motion: instant, no
  count-up. Nothing animates on load.
- **Pull is a first-class command.** `⌘K → Pull image…` takes `repo[:tag]` and
  streams the engine's own progress lines, then lands on the new repository row
  highlighted. Nothing synthesises a percentage.
- **Storage keeps two dialects on purpose.** Volumes are *data* (size, mountpoint,
  in-use-by), networks are *topology* (driver, subnet, attached): one route, one
  toolbar, one filter vocabulary (`all · in use · unused`), two column sets.

## 2. Page organisation

| Current | Target | Action |
|---|---|---|
| `/docker` overview, `Recently changed containers` table (`docker-view.tsx:228-341`) | `/docker` disk + reclaim row | **replace**; recency is Activity's fact, and the table duplicates `/deployments` |
| `/docker/images` grouped by repository (`images/models.ts:20-38`) | `/docker/images`, repositories as rows, tags as children | keep route, rebuild the body |
| `/docker/images` deployment join: `failed`, `successful`, `Usage` (`images-view.tsx:93,124-136,306-330`; `models.ts:11-14`) | deleted | **delete**; deployment health on an image page is a second, client-limited answer (`limit: 100`) |
| `DockerImageDetailModal`, and the volume/network modals (`docker-image-detail-modal.tsx:154`; `docker-volume-detail-modal.tsx:74`; `docker-network-detail-modal.tsx:81`) | image → `/docker/images/[imageId]?tab=overview\|layers\|security\|labels&tag=`; volume/network → `?volume=`/`?network=` inline panel | **delete modals**; only the image is a place |
| `/docker/storage?kind=` segmented control (`storage/storage-view.tsx:22-62`) | same, with per-kind counts in the labels | keep; it is URL state and it already works |
| image URL `page`/`pageSize`, `enableUrlState: false` (`images-view.tsx:51-56`) | `q`, `view`, `sort`, server paging | **fix**; the schema parses nothing the table reads |
| volume/network route-level disclaimers (`volumes-view.tsx:239`; `networks-view.tsx:227`) | one disabled control with its reason | **delete** the sentences |

**Why storage stays merged.** Volumes and networks share one job — *what did the
engine create that I can clean up, and what is it attached to* — and one
transport. Splitting gives two pages the same toolbar and empty states.

**Where prune is owned.** `/docker` owns the *verdict* (total, reclaimable,
threshold); Images owns *prune images*; Storage owns *prune volumes* and *unused
networks* once those contracts exist. No separate reclaim page, no second number:
every figure comes from one `docker.runtime.diskUsage` read.

**In-use rules (one table, three objects).**

| Object | In use when | Remove | Prune |
|---|---|---|---|
| image | a container's image ref/digest equals it | allowed; dialog names the count and requires `force` | only when no container references it |
| volume | `usedByContainerIds.length > 0` (`storage/_utils/volumes.ts:10-14`) | **disabled**, not a warning; lists container names | never while in use |
| network | `containerIds.length > 0` | **disabled** until disconnected (no such contract) | never while in use; built-ins (`bridge/host/none`) are grouped under a `built-in` heading and never enter the unused view |

The last row is an open defect the rework must fix, not inherit: `filterNetworks`
marks `unused` by `containerIds.length === 0` only (`storage/_utils/networks.ts:26`),
so the three permanent networks dominate the cleanup view while
`isBuiltInNetwork` is already imported and used elsewhere in the same module.

## 3. Destructive actions

| # | Delete | Evidence | Replacement |
|---|---|---|---|
| 1 | Deployment-derived columns and the deployment query on Images (`failed`, `successful`, `Usage`) | `images-view.tsx:57-63,93,124-136,306-330` | `In use` (containers, derived from the runtime snapshot) + `Pinned by` on the image route |
| 2 | `DockerImageDetailModal`, `DockerVolumeDetailModal`, `DockerNetworkDetailModal` and their `85dvh` overrides | `docker-image-detail-modal.tsx:154`; `docker-volume-detail-modal.tsx:74`; `docker-network-detail-modal.tsx:81` | one route + two URL-keyed panels |
| 3 | Image list client paging (`pageSizeOptions`, `fetchDataFn` over the whole array) | `images-view.tsx:340-360` | server paging on `docker.images.list` (the contract already accepts limit/offset) |
| 4 | `shared` footer disclaimers about unavailable mutations | `volumes-view.tsx:232-240`; `networks-view.tsx:220-228` | disabled control + `title` with the reason; the sentence only survives while the control is absent |
| 5 | Built-in networks from the `unused` filter | `storage/_utils/networks.ts:26` | group under `built-in`; unused view excludes them |
| 6 | `queueImageOp`-style notices and any non-mutation `toast.success` | verified absent in `images/**` since wave 2 | keep absent: toast only from `onSuccess` |

**Prune dialog stays.** `PruneImagesDialog` (`images/_components/prune-images-dialog.tsx:20-100`)
is already the pattern: what, how many, upper-bound bytes, type-the-count above 5,
server `reclaimedBytes` on success. Only the *input* changes — three buckets
(dangling images · build cache · unused volumes) with independent checks instead of
one dangling count.

## 4. New features & actions

| # | Feature | Value | Surface | Data/API need | Effort | Depends on |
|---|---|---|---|---|---|---|
| 1 | **Pull with real progress** | the one write an image inventory needs; today it does not exist | `⌘K` verb + Images header + row `Pull` when tag missing | `docker.images.pull` returning an `observable` of `{line, done}` over `ImagesShape.pull` (`packages/docker/src/engine/images/images.ts:39-66`) and `followProgress` (`images/progress.ts:24-45`) | M | POST+observable support; fallback is an operation id + poll |
| 2 | **Prune preview, three buckets** | reclaim disk with evidence, never a blind `prune -a` | header reclaim summary → preview dialog | `docker.runtime.diskUsage` (`client.df()`, new) + existing lists; then `docker.images.prune`, `volumes.prune` | M | #3, `image:prune` |
| 3 | **Disk pressure** | answer "am I about to fill the node" without SSH | `/docker` bar + Storage header | one read: `system disk usage` + per-category bytes; contract `docker.runtime.diskUsage` (no such field exists today) | S | new contract only |
| 4 | **Registry credentials** | pulls private images without putting creds in a service env | `/settings/secrets` entry keyed by host + Images `Pull` picks it | storage for `{host, username, password→secret ref}`; the matcher already exists (`packages/docker/src/engine/images/registry-auth.ts:40-76`, spec'd) and has **no caller** today | M | `resolveRegistryAuth` wired into the pull handler |
| 5 | **Image update detection** | stop running a stale `:latest` for six weeks | amber `stale` dot on the repository row, `Updates` filter on Images | registry `HEAD /v2/<repo>/manifests/<tag>` (`Docker-Content-Digest`) vs the local `digest` field; cached per host+tag with backoff | L | #4 (auth), node egress, Docker Hub rate limits |
| 6 | **Volume usage** | "which volume is 8 GB and who writes it" | Storage volume rows: reported size + `% of reclaimable`, sorted | per-volume `sizeBytes` already in the entity but often `null`; needs a `du`-style read on the mountpoint or `df` per volume | M | #3 |
| 7 | **In-use map** | cleanup without guessing | row badge → panel listing container name, service, project, click-through | derive from `docker.runtime.snapshot` containers' image/mounts; add `relations.containers` only if derivation drifts under paging | S | none (snapshot is already fetched) |
| 8 | **Pinned by** | "which deployment/commit put this digest here" | image route `overview` + tag row | join local digest against `dockerDeploymentSnapshot`; read-only, no new contract | S | deployments list read |

Items 1, 2, 4, 6 are the required quartet. 3 is a prerequisite read for 2 and 6,
so it ships first.

## 5. Implementation plan

**Phase 0 — deletions (1 PR).** Remove items 1, 3, 4, 5 of §3 and the three
detail modals' entry points; group built-ins in `filterNetworks` with a test
asserting `bridge/host/none` never appear under `unused`. Add the `Storage` bar to
`/docker` and delete the `Recently changed containers` table. Acceptance:
`grep -r "85dvh" app/dashboard/docker` empty; images page issues no
`docker.deployment.list` request; `filterNetworks(…, {view:'unused'})` excludes
the three built-ins.

**Phase 1 — route + panel (1 PR).** `images/[imageId]` with `?tab=` and `&tag=`
via `useSafeQueryParamStatesFromZod`; volume/network panels keyed by `?volume=` /
`?network=`; `dr:build` after. Acceptance: every detail surface reloads, is
shareable, and Back returns to the same scroll position; no docker route opens a
dialog taller than the confirm dialog.

**Phase 2 — the read facts (1 PR).** `docker.runtime.diskUsage` contract + handler
over `docker.df()`; `/docker` pressure bar; Storage per-volume size + total; in-use
map from the snapshot. Acceptance: with one `df` failure the bar renders
`unavailable`, never `0 B`; every reclaimable figure traces to a single response.

**Phase 3 — the writes (1–2 PRs).** `docker.images.remove`, `docker.images.prune`,
`docker.images.pull` (observable); authz gains `image:write`, `image:prune`
(§capabilities below); `DOCKER_ACTIONS` entries for image remove/pull; prune dialog
grows the three buckets. Acceptance: every destructive button maps to a named
procedure; prune reports the server's `reclaimedBytes`; remove of an
in-use image requires the `force` check and the POST carries it.

**Phase 4 — freshness and credentials (1–2 PRs).** Registry credential storage +
`resolveRegistryAuth` in the pull path; digest check job with cache, backoff and a
per-host rate-limit hint; `stale` badge + `Updates` filter; `Pinned by` join.
Acceptance: an anonymous pull of a public image still works with zero credentials;
a 429 from the registry renders "rate limited, retried in Nm", not "update
available".

**Capabilities.** `container:read` already claims images/networks/volumes
(`packages/auth/src/authz/definition.ts:295-306`), but no write capability exists
for them, so today removing an image or pruning the engine is gated by nothing but
the route. Add `image:write`, `image:prune`, `storage:delete` (volumes/networks)
rather than widening `container:write`, so an operator can be given container
control without disk-destruction.

## 6. Acceptance criteria

1. No file under `app/dashboard/docker` contains `85dvh`; image, volume and network
   detail are reachable by URL and survive reload.
2. `/docker/images` renders one row per repository with a tag child row, and shows
   no deployment-derived column or request.
3. The reclaimable figure on `/docker`, Images and Storage is byte-identical and
   comes from one `diskUsage` response; a failed read renders `unavailable`.
4. `unused` networks excludes `bridge`, `host`, `none`, which are grouped under a
   visible `built-in` heading.
5. Remove is disabled (not warned) for an in-use volume and an in-use network, and
   the disabled control names the attached containers.
6. Image remove with attached containers requires an explicit `force` checkbox;
   the request body carries it and the toast appears only after `onSuccess`.
7. Pull streams engine progress lines; cancelling closes the stream; no percentage
   is invented client-side.
8. Prune success reports the server's `reclaimedBytes` and the number of entries;
   the preview's bytes are labelled as an upper bound.
9. A registry credential added for `ghcr.io` is used by the next pull of
   `ghcr.io/…` and by no pull of `docker.io/…`.
10. Sorting, filtering and paging on both inventories round-trip through the URL,
    and page 2 of a 300-image list issues a new request.

## Cross-slice notes

- The disk bar's placement depends on slice 17 (Docker overview) keeping a health
  row above the fold; if 17 turns the overview into a pure attention queue, the
  bar moves to the Storage page header and Overview keeps only the verdict line.
- `stale`/`in use` tones must come from slice 24's status system, not local classes;
  this slice adds two *states*, not two colours.
- Bulk image delete needs slice 23's typed-count confirmation; do not fork it here.
