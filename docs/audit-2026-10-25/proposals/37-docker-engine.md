# 37 — Docker / node engine redesign

Evidence paths are relative to `apps/web/src/` unless noted. Audit IDs from
`06-docker-engine.md` (D-01…D-18), `14-responsive-mobile.md` (R1, R2, R5, R7, R9, R13)
and `13-accessibility.md` (A6, A8, A13).

## Verdict

The engine surface is the only place an operator can touch the daemon, and it is
built as a mini-app that lies about itself: the tab strip marks two pages current
(D-03), the two primary CTAs create nothing (D-01, D-02), and the only way to see a
container's runtime facts is a 13-tab `85vh` dialog the URL cannot address (D-05,
D-15, R5). Eight routes read as eight products; the operator's actual jobs are four:
*what is running and is it healthy*, *what is eating the node*, *read this
container*, *act on it without breaking something*.

Five decisions answer the brief:

1. **Keep `/dashboard/docker`; do not move containers under Nodes.** The contracts
   take no node id (`_components/docker-node-context.tsx:22-49`, `dockerContract` in
   `packages/contracts/runtime/modules/docker/index.ts:51-60`), so a move would only
   add a node header and a second scope. Nodes gets a link *to* the engine, not a copy.
2. **Six destinations, entity pages as routes.** Overview · Containers · Images ·
   Storage · Logs · Activity (two inventories merged into one). Container,
   image, network and volume detail become routes/panels with `?tab=` — the six
   `85vh` dialogs (R5) mostly disappear.
3. **One log console.** Delete the modal viewer (D-06); `/logs` and a container's
   `?tab=logs` render the same organism over the same buffer.
4. **One console surface.** `/dashboard/docker/shell` is deleted; exec is a container
   tab and a row action. Until per-keystroke input + resize ship, it is labelled
   "Command runner", not "Shell" (D-09).
5. **Nothing toasts without a mutation.** Fake flows are deleted, then built in the
   order Remove image → Prune → Pull → Create, because the engine layer already has
   pull/remove/prune (`packages/docker/src/engine/images/images.ts:39-66`) and create
   (`packages/docker/src/engine/containers/containers.ts:51-55`); only the HTTP
   contract is missing.

## Target design

**Job of the area:** operate the Docker engine of the node serving this console —
inspect it, read it, and change it — without ever implying an operation that the
engine was not asked to perform.

**Wireframe (desktop; below `md` the tables become cards, the console keeps its wrap
toggle, and Exec is hidden with a stated reason).**

```
Node engine · <node>            [scope locked to this node]
Overview   Containers   Images   Storage   Logs   Activity

╭ Overview ───────────────────────────────────────────────────────────────╮
│ Engine  daemon 27.x · API 1.47 · /var/lib/docker        ● live updates   │
│ Disk   [images 12.4G][containers 1.1G][volumes 8.2G][cache 3.0G]         │
│        4.3G reclaimable — dangling images, stopped containers  [Review] │
│ ╭ Needs attention 3 ─────────────╮ ╭ Busiest 5 ───────────────────────╮ │
│ │ api-1  restarting ×4      →    │ │ name  CPU  MEM  NET  BLOCK       │ │
│ │ db-1   unhealthy (3 probes)    │ │ …                                │ │
│ │ web-2  no update since 6d      │ │                                  │ │
│ ╰────────────────────────────────╯ ╰──────────────────────────────────╯ │
│ Recent engine events → Activity                                          │
╰──────────────────────────────────────────────────────────────────────────╯

╭ Container workspace  /containers/api-1?tab=overview ─────────────────────╮
│ ← Containers   api-1  ● running  [service api]        Start  Stop  ⋯    │
│ Overview  Logs  Exec  Files  Processes  Inspect ▾                        │
│ (Inspect = Environment · Mounts · Network · Labels · Config · Compose ·  │
│  Layers · Security)                                                      │
╰──────────────────────────────────────────────────────────────────────────╯
```

### Page inventory

| Action | Current | Target |
|---|---|---|
| keep, rebuild | `/dashboard/docker` | Overview: engine health, disk + prune advisor, attention list, top-5 stats. Drop the 12-row "recently changed" table (`docker-view.tsx:263-341`) — recency is Activity's fact |
| keep | `/dashboard/docker/containers` | list; 9 columns → 7 (drop `serviceId`, merge ports into image cell), cards below `md` (R2) |
| **new** | modal `docker-container-detail-modal.tsx` | `/dashboard/docker/containers/[containerId]?tab=` — replaces the 13-tab dialog (`container-modal-tabs.tsx:52-66`) |
| keep | `/dashboard/docker/images` | list; remove the 100-row client-only frame (`images-view.tsx:88,269`) for server paging |
| **new** | modal `docker-image-detail-modal.tsx` | `/dashboard/docker/images/[imageId]?tab=` — `overview·layers·security·labels` |
| **merge** | `/networks` + `/volumes` | `/dashboard/docker/storage?kind=networks\|volumes&network=\|volume=` — one toolbar, two read-only inventories, an inline detail panel |
| keep, narrow | `/dashboard/docker/logs` | multi-target console: `?container=&q=&level=&since=&until=`; `source` select deleted |
| keep | `/dashboard/docker/activity` | `?event=&kind=&severity=&status=`; detail as a side panel, not above the table (`activity-view.tsx:84-93`) |
| **delete** | `/dashboard/docker/shell` | redirect → `/dashboard/docker/containers`; exec lives in the workspace |
| redirect | `/networks`, `/volumes`, `/shell` | 308 to the targets above, one release |

The brief says nine subpages; the tree has seven (`activity`, `containers`, `images`,
`logs`, `networks`, `shell`, `volumes`). The eighth "page" is the container modal.

### Component inventory

- **Reuse:** `PageHeader`/`PageFrame`, `SectionNav` (replaces `docker-section-tabs.tsx`
  and its 6-bone skeleton, D-17/R13), `StatStrip`, `DockerConfirmDialog`, `DockerCopyableId`.
- **Extract:** one `LogConsole` organism (from `logs/_components/*` + the modal
  `logs-tab`); one `ConsoleSurface` (from `components/atomics/organisms/terminal/*`);
  `create-container-modal/form-primitives.tsx` → shared form primitive (it is the only
  correct `aria-describedby`/`required` implementation, A8) before its folder is deleted.
- **Delete:** `docker-section-header.tsx` + `docker-section-tabs.tsx` (the route list is
  duplicated in `HEADERS` and `TABS`; replace both with one `DOCKER_ROUTES` table of
  route/label/description/icon consumed by `SectionNav`, `PageHeader` and
  `pageMetadata`); `docker-modal-quick-actions.tsx` (zero importers);
  the modal log viewer; the volume `Files` tab.

### One console, one terminal

```ts
<LogConsole target={{kind:'container', id}} range={{since?, until?}|null}
            level="all|error|warn|info" query wrap timestamps follow
            onDownload={() => …} />          // owns stream, buffer 1_500, ANSI,
                                             // highlight, follow, states, limit
```
```ts
<ConsoleSurface transport={{ state, output, send(bytes), resize?(cols,rows), close }}
                profile={{ shell, user, cwd }} />
```
LogConsole is rendered by `/logs` and by `?tab=logs`; the parent only supplies
target/range/query from the URL. ConsoleSurface is `mode="command"` when `resize` is
absent (Enter sends, history ring, Ctrl+C/Ctrl+D) and `mode="tty"` when it exists; a
stream that is open but silent for >10 s reads "No output", never "Connected".

## Destructive actions

| # | Delete | Evidence | Why / risk |
|---|---|---|---|
| 1 | Create-container UI and all pull/scan stages | `use-create-container-submit.ts:41-43,62-69`; `containers-view.tsx:387-396`; `images-view.tsx:397-404` | The form builds a payload and the page toasts success. Keep `container-form.model.ts`, its test and `validation.ts` (the future endpoint's contract) and the form primitive; delete the 14 stage/section/hook files. Risk: none — the flow is unreachable. |
| 2 | Image Pull/Tag/Push/Export + Remove + `queueImageOp` | `docker-image-detail-modal.tsx:185-190,334-344`; `image-detail-actions.tsx:19-28,66-81`; `use-pull-scan-flow.ts:237-241` | Five buttons that announce `queued` and do nothing; the same screen also says removal is unavailable (`images-view.tsx:363-366`). Tag/Push/Export are not on the roadmap; Remove/Prune/Pull are built in phase 3. |
| 3 | Logs `events` / `all` source | `logs/_hooks/use-logs-lines.ts:18-42`; `logs-toolbar.tsx:96-120` | Activity owns the event record; two projections of the same stream is two answers to "what happened". |
| 4 | Volume `Files` tab | `docker-volume-detail-modal.tsx:141-144,250-266` | Reads `detail.files`, which the volume entity never carries; its own empty copy admits it. A file browser that can never list files. |
| 5 | Image URL `page`/`pageSize` | `images-view.tsx:62-63` | Parsed, defaulted, never read or written: URL state that lies (guardrail 4). `sortBy` is only a `defaultSort`, so sorting does not update the URL either. |
| 6 | `docker-modal-quick-actions.tsx` | `:19-45`, no importers | Icon-only buttons with `title` and no accessible name; dead code. |
| 7 | `85vh` overrides on the five dialogs | `container-detail-modal-content.tsx:130`; `docker-image-detail-modal.tsx:200`; `docker-network-detail-modal.tsx:81`; `docker-volume-detail-modal.tsx:95`; `docker-create-container-modal.tsx:89` | Deleted with the dialogs (R5); what remains is `DockerConfirmDialog`, which is short. |
| 8 | Overview orientation paragraph | `docker-view.tsx:208-223` | Repeats `PageHeader.description` (`docker-section-header.tsx:69-73`) verbatim in intent (D-14). |

**What replaces them:** one `DOCKER_ACTIONS` registry keyed by object kind, consumed by
the row menu, the workspace header and the batch bar (D-18). Fields: permission,
`when(status)`, `confirm: 'none'|'dialog'|'type-name'`, consequence, API. That also
fixes the paused dead state: today `container-list.model.ts:24` has only
start/stop/restart/remove, so a paused container cannot be resumed from the list
(the modal's `container-quick-actions.tsx:33-80` is the only Unpause).

**Destructive rules:**

- Toast only from `onSuccess`; pending disables the trigger; errors render inline, not
  as a second toast (D-01, D-02, D-10).
- Kill: dialog, single target only, never in the batch bar.
- Remove container: keep the existing consequence copy and the deployment-managed
  warning (`containers-action-confirm.tsx:29-50`).
- Remove image: if `usedByContainerIds.length > 0`, the dialog states the count and
  requires a "force" checkbox; the button reads "Remove anyway".
- Remove volume: **disabled** while in use, with "in use by N containers" and names —
  not a warning followed by a deletion path that the engine cannot undo.
- Prune: preview (what, how many, how many bytes) → confirm; the success toast uses
  the server's `reclaimedBytes`, never a client estimate.
- Bulk > 5 objects: type the count (`Remove 7`) to confirm.

## New features & actions

| # | Feature | Value | Surface | Data/API need | Effort | Depends on |
|---|---|---|---|---|---|---|
| 1 | Live stats | "what is eating the node" without `docker stats` | Containers columns + Overview top-5 | `docker.containers.stats` batch stream (single-container metrics exist in `use-container-metrics.ts`) | M | new contract |
| 2 | Prune advisor | reclaim disk with evidence, not a blind `prune -a` | Overview card + Storage | `docker.runtime.diskUsage` (`df`) + existing lists; then `images.prune` | M | 3 |
| 3 | Image delete + prune | the only real disk action missing | Images row + image page | contracts over `ImagesShape.remove/prune` (engine ready) | S | authz `image:write`/`image:prune` |
| 4 | Image update detection | stop running a stale tag | Images column badge + Overview | new registry manifest check (digest vs local) | L | registry creds |
| 5 | Exec history | who opened a shell, where, when | Activity (`container.exec` rows) + workspace | write an activity row on terminal open/close | M | audit write |
| 6 | Changed-files diff | "what did this container write" | Container workspace → Files | `docker.containers.diff` over dockerode `container.diff()` | M | new contract |
| 7 | Log level triage | find the error without losing the stack | LogConsole toolbar | `level` filter from `log-entry-parser.ts:7-11` (`error/warn/info`) + match-only toggle | S | 2 (console) |
| 8 | Compose import | paste a compose file → inspect, then create | Overview "Import compose" | parser + `docker.containers.create` | L | create contract |

Also build, as prerequisites rather than features: `docker.containers.create` (engine
ready, no contract — `packages/contracts/runtime/modules/docker/containers/index.ts:42-55`)
and `docker.images.pull` with progress over `packages/docker/src/engine/images/progress.ts`.
Volume/network mutation is **not** proposed: `VolumesShape` has no remove/prune and
`NetworksShape` has no generic create/remove (`packages/docker/src/engine/networking/*.ts`).

## Implementation plan

**Phase 0 — stop lying (1 PR).** Delete items 1–8 above outright — absent, not
disabled. Add `SectionNav` with `exact` on Overview
(removes D-03), render the header server-side per route with `PageFrame` fallbacks and
drop the nested Suspense (`layout.tsx:24-34`, D-04/R13), add `active-tab`
`scrollIntoView` (R7). Acceptance: no `toast.success` outside a mutation `onSuccess`
under `app/dashboard/docker`; no docker route has two `aria-current="page"`.

**Phase 1 — routes.** New `containers/[containerId]`, `images/[imageId]`,
`storage`; delete `shell`; 308 redirects; `?tab=` schemas via
`useSafeQueryParamStatesFromZod`; move network/volume detail into the storage panel;
`?event=` for Activity with a side panel. Run `dr:build` after route changes.
Acceptance: every detail surface is reloadable, shareable and back-button-correct;
`/dashboard/docker/*` has six nav items and a server-painted `h1`.

**Phase 2 — console.** Extract `LogConsole` + `ConsoleSurface`; delete the modal log
tab and the second viewer; one buffer constant (`1_500`) and one windowed render
(D-06, D-08); derive the terminal badge from stream state + last chunk age and label
it "Command runner" until resize exists (D-09); level filter + match highlighting
(D-07); `--console-*` tokens (D-11). Acceptance: logs opened from a row and from
`/logs?container=` are the same component; a dead stream never reads "Connected".

**Phase 3 — real image ops.** Contracts + handlers for `images.remove/prune/pull`,
`containers.diff`, `runtime.diskUsage`; authz `image:write`, `image:prune`; wire
`DOCKER_ACTIONS`, the prune advisor and live stats. Acceptance: every destructive
button maps to a named procedure; prune reports the server's bytes.

**Phase 4 — higher value.** Update detection, exec history, compose import; container
create re-enters through the slice-21 form system, reusing the kept model/validation.
Acceptance: create is reachable only when the capability AND the endpoint exist.

## Acceptance criteria

1. `grep -r "toast.success" app/dashboard/docker` yields only calls inside mutation
   `onSuccess`/`onSettled`; no file calls `toast` from a click handler.
2. `/dashboard/docker/containers/<id>?tab=logs` reloads to the same container and tab;
   opening Logs from the table navigates there (no log modal exists).
3. The container workspace exposes Start/Stop/Restart/Pause/Unpause/Kill/Remove from
   the registry, and a paused container can be resumed from the list.
4. The tab strip has exactly one `aria-current="page"` on every docker route and below
   `md` the active item is scrolled into view.
5. No page under `app/dashboard/docker` contains `h-[85vh]`, and no route's PPR
   fallback renders a different header from its page.
6. `storage` shows networks and volumes with names for attached containers (D-12) and
   a volume in use cannot be removed.

## Open questions

- Does any deployment path rely on `DockerCreateContainerModal`'s payload shape? The
  model is kept, but if another caller exists, the deletion order changes.
- Is `container:write` meant to cover image and volume mutations, or does the
  capability catalog get `image:*`? The current descriptions say container only.
- Is exec over a terminal-multiplexed HTTP stream able to carry `resize`? If not, the
  "command runner" label is permanent, and Exec should be hidden on touch devices.
- Should `docker.runtime.stream` remain the single event transport for Logs, Activity
  and the overview, or does the log console need its own connection for backpressure?
