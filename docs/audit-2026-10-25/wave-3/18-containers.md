# 18 — Containers

Paths relative to `apps/web/src/app/dashboard/docker/`. Inputs: `06-docker-engine.md`
(D-01…D-18), `proposals/37-docker-engine.md`, `impl2/R3-docker-operations.md`,
`REDESIGN.md`. Verified: the 13-tab `85vh` modal still ships, no `containers/[containerId]`
route exists, and the list is seven columns of client-sorted inventory. Today the page
answers "what exists"; the operator asks **what is wrong, what it costs, and can I touch
it without breaking a deploy.**

## 1. Modern direction — the state ladder

A container list is not an inventory; it is a triage board. The default order is
**attention, not recency**, and the row's first two columns carry the whole answer.

- **Rank, computed client-side, no new API.** `dead > unhealthy > restarting >
  exited with restartCount > 0 > paused > exited(0) > created > running`, tie-break on
  name. `sortBy` gains `attention` as the URL default (replaces `updated`): a row that
  needs action sorts above a row that merely changed.
- **Six columns**, down from seven: the `service` UUID column (a `shortId` nobody can
  act on) goes; ports fold under the image cell; environment becomes a secondary line
  in the name cell next to the management chip.
- **Type**: names in UI sans at 13px, ids/images/ports/numbers in mono at 12px with
  `tabular-nums`; ages as "2h" not a date. Numeric sort stays as `container-rows.ts`
  already does it.
- **One state vocabulary**: dot + word (`running`, `exited`, `restarting`), health only
  when `health !== 'none'` as a suffix (`running · unhealthy`), restart count as `×4`.
  Five tones from the shared status module — live, neutral, warn (restarting/paused),
  danger (dead/unhealthy), muted (created/exited). Never colour the whole row except a
  120ms left-edge flash on an SSE state change (`motion-reduce` off).
- **Live numbers where they change a decision**: one `resources` cell renders
  `12% · 340M` and only tints above 80%, instead of two mostly-zero columns. The metric
  SSE already exists (`docker-container-metrics-stream.service.ts`) and the entity
  carries `cpuPercent`/`memoryPercent`; the web store ignores metric events today.
- **Managed vs unmanaged is a first-class axis**, not a filter footnote. Managed rows
  carry a `deployment` chip whose popover names `managedDeploymentId`, `managedServiceId`
  and `managedImageRef` as links; orphans carry a muted `unmanaged` chip. The
  `ownership` select stays as a secondary filter — the chip is what the operator reads.
- **Density**: 40px rows, hairline dividers, sticky header, `65dvh` scroll (already
  true), `StatStrip` in the footer where it explains the table. Below `md`: cards (name,
  state, image, age, one menu); exec is absent with a stated reason. The detail page
  keeps this language: one header line, tab strip, prose at a readable measure, consoles
  full width.

## 2. Page organisation — list route, detail route, exec as a tab

| Surface | Decision | Route / file |
|---|---|---|
| Containers list | keep, rebuild rows | `/docker/containers` |
| Container detail | **new route**, tabs in `?tab=` | `/docker/containers/[containerId]?tab=overview\|logs\|exec\|files\|inspect` |
| Row "Logs" / "Exec" | **navigate**, not modal | `/docker/containers/[id]?tab=logs` · `?tab=exec` |
| Open-session form | **sheet** (shell, user, cwd) | inside the exec tab |
| Stop/Kill/Remove | **dialog** | existing `DockerConfirmDialog` |
| Bulk bar | sticky toolbar, not a route | `docker-operations-controls.tsx` |

**Route, not sheet, for the detail.** The 13-tab dialog is the defect (R5, D-05): it
cannot be linked, reloaded or back-navigated, and re-polls logs forever (D-13). A tab is
a route per the guardrails; only the three-input session form is a sheet.

**Five tabs, not thirteen** (`container-modal-tabs.tsx:52-66` splits one object into
thirteen peers with no hierarchy):

- **Overview** — identity, state + health, restart count, started/created ages, ports
  (each a link to the service that owns it when managed), management chain, image,
  live CPU/mem, last 5 engine events for this container.
- **Logs** — the single `LogConsole` organism, `?since=&level=&q=` in the URL. No
  second viewer, no time-range fork (D-06).
- **Exec** — `ConsoleSurface` in `mode="command"` (no resize contract => label
  "Command runner", not "Shell", D-09). History ring, Ctrl+C, Ctrl+D, clear, session
  open/close rows in Activity.
- **Files** — real, because `dockerContainerFilesContract` (list/read/write/rename/
  delete/create-directory) exists. Read-only by default; write gated on
  `container:write`; a deleted path is confirmed by name.
- **Inspect** — a single key/value stack with disclosures: Environment, Mounts,
  Network, Labels, Config, Compose, Layers, Security. Nothing here earns its own tab;
  the eight former tabs become eight `<details>`.

**Delete (after migration, same change set):**

- `_components/container-detail-modal/**` — 8 files + 13 tab panels + logs-tab; the
  panels that survive move to `containers/[containerId]/_components/`.
- `_components/docker-container-detail-modal.tsx`, `container-detail-modal-trigger.tsx`,
  `docker-modal-quick-actions.tsx` (zero importers).
- `containers/_components/container-detail-modal/logs-tab/` — the second log viewer;
  and `container-quick-actions.tsx` — the only Pause/Kill surface.
- `ContainersToolbar`'s three "Quick view" pills (`all|active|failed`): `failed`
  duplicates `status`+`attention`, `active` duplicates `status=running`. One
  `attention=1` toggle replaces them.
- `85vh` overrides (`container-detail-modal-content.tsx:130`), the `service` UUID column
  and `pageSize` from `CONTAINER_LIST_QUERY_SCHEMA` — "paging" is a client slice over a
  fully-loaded live list; keep `page`, fix it at 50, stop pretending.

Keep: `container-list.model.ts`, `container-rows.ts` + test,
`containers-action-confirm.tsx` (best copy in the section), `shared-daemon-notice.tsx`,
`use-containers-data.ts`, `DockerTablePagination`.

## 3. Destructive actions and confirmations

One registry, `CONTAINER_ACTIONS`, keyed by action: `{ when(status), permission,
confirm: 'none'|'dialog'|'type-name', consequence, procedure }`, consumed by the row
menu, the detail header, the bulk bar and ⌘K. The contract already accepts seven actions
(`dockerContainerLifecycleActionSchema`) while `container-list.model.ts:24` narrows the
UI to four — Pause, Unpause and Kill cost a registry entry, not an endpoint.

| Action | Applies when | Confirm | Rule |
|---|---|---|---|
| Start | `!isLive` | none | one row or bulk; toast only from `onSuccess` |
| Stop | `isLive` | none for 1, dialog for >1 | reversible; today it always dialogs, which trains click-through |
| Restart | `isLive` | none | same endpoint, different verb |
| Pause / Unpause | `running` / `paused` | none | only surface today is the dying modal |
| Kill | `isLive` | dialog, **single target only** | never in the bulk bar; consequence copy from `CONTAINER_DETAIL` |
| Remove | any | dialog; `type-name` when >5 | existing copy + managed note |
| Exec / Files write | `running` | sheet / per-path dialog | `container:exec` / `container:write` |

- **Managed remove**: the dialog names the deployment and requires the container name to
  be typed when `managedBy === 'deployment_service'` — a warning inside a confirm
  (today's behaviour) is one keystroke from breaking a deploy.
- **Bulk**: "Select all N matching" selects the filtered set, not the page (today
  `toggleAllOnPage` selects 20 of 60); the bar says what it will touch ("Stop 18 of 20").
- **No cascade**: removing a container leaves its volumes; the dialog lists them when
  `volumeIds.length > 0`.

## 4. New capabilities (7)

| # | Capability | User value | Surface | Data/API | Effort | Depends |
|---|---|---|---|---|---|---|
| 1 | Live resources | "what is eating the node" without `docker stats` | `resources` cell + Overview sort | metric SSE already emitted; apply `container.metric` events to the live store | M | web store only |
| 2 | Attention ladder | the list opens on what is wrong | `sortBy=attention` default, `attention=1` toggle | client rank over `status`/`health`/`restartCount` | S | 1 |
| 3 | Exec history | who opened a shell, where, when | Activity `container.exec` rows + Exec tab footer | activity row on session open/close | M | audit write in terminal controller |
| 4 | Changed-files diff | "what did this container write" | Files tab `?view=diff` | `docker.containers.diff` over dockerode `container.diff()` | M | new contract |
| 5 | Files without exec | read a config/crash log when there is no shell | Files tab (list/read) | existing filesystem contracts | S | route 2 |
| 6 | Bulk by predicate | clean up 30 orphans in one action | bulk bar "Select all N matching" | client selection set over filtered rows | S | 2 |
| 7 | Orphan triage | reclaim disk from containers nothing manages | `ownership=orphan` view with age + state | existing fields (`managedBy`, `updatedAt`, `restartCount`) | S | 2 |

Skipped in this slice: container create (no `containers.create`; D-01 stays an absent
CTA), compose import, log level triage (owned by slice 20), container "adopt".

## 5. Implementation plan

**Phase 0 — one model, no UI move.** Widen `ContainerAction` to the seven the contract
accepts; add `attention` to `CONTAINER_LIST_QUERY_SCHEMA`; publish `CONTAINER_ACTIONS`
with `when`/`confirm`; delete the quick-view pills and `pageSize`; point row Logs/Exec at
URLs (until the route lands, keep the modal behind one call site).

**Phase 1 — the route.** `containers/[containerId]/page.tsx` + `route.info.ts` + per-tab
files, `?tab=` via `useSafeQueryParamStatesFromZod`, `notFound()` on unknown id, back
link to the filtered list. Move Overview/Inspect/Files panels; delete the modal folder;
`dr:build`. Acceptance: reload and back restore container + tab.

**Phase 2 — consoles.** Exec tab renders `ConsoleSurface`; Logs tab renders `LogConsole`
(slice 20 ships the organism; this slice mounts it and deletes the duplicate). Terminal
badge derives from stream state + last chunk age. Acceptance: row Logs and
`/docker/logs?container=<id>` render the same component; a dead stream never reads
"Connected".

**Phase 3 — the numbers.** Apply metric events in `domains/docker/use-docker-live.ts`;
add the resources cell and attention rank; then Files read + the diff contract.
Acceptance: `docker stats` and the list agree within one interval; diff lists paths.

## 6. Acceptance criteria

1. `/docker/containers?sortBy=attention` is the default and puts an `unhealthy` row
   above a `running` row updated more recently.
2. Every row exposes Start, Stop, Restart, Pause, Unpause, Kill, Remove with the
   per-status applicability from §3; Kill is absent from the bulk bar.
3. Removing one managed container requires typing its name; removing seven requires
   typing `7`.
4. `?tab=files` on a stopped container lists paths without opening a session;
   `?tab=exec` on a stopped container says why exec is unavailable.
5. `grep -rn "container-detail-modal" apps/web/src` returns no import outside the
   new `[containerId]` route.
6. A selected-then-filtered bulk action reports the rows it will touch and never acts
   on an invisible row; below `md` the list is cards and exec is unavailable with a
   stated reason.

## Cross-slice

- Slice 17's Overview attention list and "Busiest 5" consume this slice's rank function
  and stats plumbing: build §4.1–4.2 first.
- Slices 19 (images/storage) and 20 (logs) must consume the same `DOCKER_ACTIONS` and
  `LogConsole`; this slice deletes the duplicates rather than refactoring them.
