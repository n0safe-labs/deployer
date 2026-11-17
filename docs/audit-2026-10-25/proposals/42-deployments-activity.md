# 42 — Deployments & activity redesign

## Verdict

A deployment is a **recorded run**, not an event in an activity stream. It has a
service, environment, source, actor, timestamps, logs, containers and a lifecycle
that can be cancelled, retried or rolled back. "Activity" is the wrong container
for that: the cross-product activity feed is owned by the operations inbox
(slice 46), and engine events are owned by Docker (slice 37). Deployments needs
one run surface at three scopes, one detail, and no fourth copy of the same table.

Today there are four run tables (`deployments-table.tsx`, two inline tables,
`project-deployments-table.tsx`), three filter bars, and no addressable run.
Every **Details** link lands on the service page and selects `rows[0]`, so logs and
Rollback can act on the wrong deployment (`09-01`;
`deployments-table.tsx:233-246`, `deployments-view.tsx:203`). The fix is one
sentence: **the URL identifies the run**.

## Target design

Job: find a run, understand what it did, and act on that exact run.

Desktop:

```text
Deployments · api                         [Refresh] [Deploy]
Status [all]  Environment [all]  Source [all]  Search loaded runs…  [Clear]
Showing 27 of 214 runs · newest first                         [Load older]

┌ Runs ─────────────────────────────────┬ Run 01J9…2F ───────────────────────┐
│ ● Success  api  prod  a1b2c3  2m 14s  │ Success · production · api        │
│   by mina · 12 min ago       [⋯]      │ actor mina · commit a1b2c3 (link) │
│ ● Failed   api  stg   d4e5f6  48s     │ started 12:41 UTC · 2m 14s        │
│   previous run stays live    [⋯]      │ [Cancel] [Retry] [Rollback] [⋯]   │
│ …                                     │ Timeline  Queued → Build → Deploy │
│                                       │ Logs (500 lines, load older)      │
│                                       │ Containers · Rollback history     │
└───────────────────────────────────────┴───────────────────────────────────┘
```

Global and project scopes use the same list without the detail pane; **Details**
navigates to the service route with `?deploymentId=<id>`, not to the service
root. Mobile turns the table into cards and the detail into a full-height pane
selected by the same query parameter; `Back` clears it. No nine-column table on a
phone (`R2`, `R14`).

Page inventory:

| Current path | Target |
|---|---|
| `/dashboard/deployments` | Keep. Mesh/node scope, URL filters, infinite paging; rows link to the canonical run. |
| `/dashboard/projects/:projectId/deployments` | Keep. Same list scoped by project; trigger remains here; Details goes to the service run. |
| `/dashboard/projects/:projectId/services/:serviceId/deployments` | Keep. Add `deploymentId` search param; this is the **only** run detail surface. |
| `/dashboard/projects/:projectId/services/:serviceId/logs` | Keep as **Logs** (runtime output); remove the deployment-log source and `deploymentId` param (`S8-09`). |
| `/dashboard/docker/activity` | Keep; engine activity, owned by slice 37. Never presented as deployment history. |
| Command-center "Activity" + node "Deployments" tab | Rename the first **Recent deployments**; both link to the canonical run or `/deployments?nodeId=…`, not a second table. |

Component inventory:

- Reuse: `StatusBadge`, `EnvironmentBadge`, `IdChip`, `RelativeTime`, `ServiceUrl`,
  `DeploymentLogsViewer`, `DeploymentFailureCard`, `DeploymentStuckPanel`.
- Extract: `DeploymentRunsTable` (card variant below `md`), `DeploymentRunDetail`,
  `DeploymentFilters`, `DeploymentTimeline`, `DeploymentSource`, `useDeploymentRuns`.
- Delete: `deployments-table.tsx`; inline tables
  (`projects/.../deployments-view.tsx:740-931`,
  `services/.../deployments-view.tsx:379-586`); unimported
  `project-deployments-table.tsx`, `confirm-dialog.tsx`, local `selectedId`.

### The row

One row contract across scopes: status, service (name, never a UUID — `P08`),
environment, source (branch + short commit), actor, started, duration, actions.
The id is a copyable chip in the detail and a secondary mobile line.

Rows must not invent links. The service link renders only when the service
resolves (or a batch lookup); otherwise show the short id and "Service
unavailable", not "Deleted service" (`CC-11`). `Details` renders only when
`serviceId` and the project are known, always with `deploymentId`; a link that
cannot preserve the run is absent, never a fallback to the newest run. Commit
links require an `https` GitHub/GitLab URL and a valid SHA; otherwise plain
copyable text — no guessed self-hosted host (`schemas.ts:71-81`).

Filters and selection live in the URL: `status`, `environment`, `source`, `q`,
`sort`, `service`, `nodeId`, `deploymentId`. Column visibility and the starred
set stay per-user; `starred=true` is still a URL filter. This replaces the
localStorage view (`deployments-view.tsx:98-102`) and local service filter
(`:163`, `F-08`).

### The detail

The detail pane is keyed by `?deploymentId` and contains:

1. **Header**: status, environment, service/project links, run id, actor, source
   (branch, commit, image), started, duration, actions.
2. **Timeline**: queued (`createdAt`), build, deploy, terminal status + error;
   `progress.overallPercent` when present. Finer node steps need `runId` on the
   deployment or `deployment.getTimeline`; lifecycle events are keyed by a run id
   the row does not expose (`lifecycle-events.ts:57-80`).
3. **Logs**: `DeploymentLogsViewer`, 500-line first page, "Load older" via `offset`;
   keep copy, download, pause, follow and wrap.
4. **Containers**: existing table, labelled "Containers in <env>".
5. **Rollback history** (`getRollbackHistory`): from → to, status, actor, time;
   absent when empty. **Compare**: previous success in the same
   service+environment; only existing fields (commit, branch, image, status, duration).

If `deploymentId` is present but the run is outside the loaded page, fetch it with
`findById`; never substitute `rows[0]`. If the id is not found, show "run not
found" with a link back. Desktop may auto-select the newest only when the
parameter is absent, and must `replace` the URL with that id; mobile does not.

### Paging beyond 100

`deployment.list` already caps at `limit <= 100` with `offset`, `total` and
`hasMore` (`contracts/.../deployment/list.ts:19-23`; pagination output
`zod/utils/pagination.ts:239-254`). Stop treating 100 as the end:

- `useInfiniteQuery`, 100 per page, `hasMore` from `meta`; "Load older" appends.
- Deduplicate by id because offset shifts when runs land at the head; never claim
  "all runs" or "never deployed" from a filtered window.
- Push `status`, `environment`, `projectId`, `serviceId`, `nodeId`, `sourceType`
  server-side (all in the contract). Text search stays loaded-window only until a
  `q` filter lands: "Search loaded runs" / "no match in loaded runs — load older".
- Contract change: opaque `cursor` (keyset on `createdAt,id`) + `nextCursor`.
  Until it lands, offset + dedupe + explicit window copy is the contract.

### Status refresh while durations tick

The global list never refetches (`09-04`) while `useNow(30_000)` ages a stale
"building" row. Fix the truth first, then the clock:

- `useDeploymentRuns` sets `refetchInterval: 5_000` only while a visible row is
  `pending|queued|building|deploying`; none otherwise. Project/service subscribe to
  `streamQuery`/`streamService`; global node scope polls (the stream has no node
  filter).
- Server timestamps are the only source. `deploymentDurationMs` freezes on
  `deployCompletedAt`/`buildCompletedAt` (`workload.ts:87-97`); tick at 1 s only
  while live. A stale status must not keep a finished duration climbing.
- The open detail owns one `deployment.stream`; pass status/log events to the
  header and viewer instead of opening a second stream. Announce a terminal
  status once; the ticking duration is not a live region (`S-05`).
## Destructive actions

| Delete | Why / evidence | Risk & prerequisite |
|---|---|---|
| `deployments-table.tsx`, both inline tables, `project-deployments-table.tsx`, `confirm-dialog.tsx` | Four implementations of one row; the last two are unimported (`09-05`, `P06`, `R9`). | Extract `DeploymentRunsTable`; migrate all scopes in one change. |
| `selectedId` state and `rows[0]` default | Selection is not in the URL; Details opens the wrong run (`09-01`, `S8-09`). | Add `deploymentId` to the service route's `search` and read it with `useSearchParams`. |
| Local `serviceFilter` and duplicated filter bars | URL/back/bookmark lose the view (`F-08`). | One schema + `useDeploymentFilters`; preserve `?env=` through section links (`S8-08`). |
| Deployment log source inside service Logs | The same build log is owned by the run and embedded again (`service-output-tab.tsx:165-210`; `S8-17`). | Move "Latest deployment log" links to the run detail; keep container output in Logs. |
| "Activity" labels on service logs and deployment detail | One route has four names (`S8-17`; `service-section-nav.tsx:41`, `deployment-detail.tsx:260-267`). | Rename to "Logs" and "View run logs"; operations inbox keeps "Activity". |

New safety finding: `resolveRollbackTarget` filters by service but **not
environment** (`projects/_utils/rollback.ts:44-57`); `rollbackFrom` has the same
gap (`service-header.ts:103-117`). Staging can be replaced by a production
target. Fix before widening rollback: one helper requires same service, same
environment and older `createdAt`; the dialog names both ids, environment and
commit. S1; prerequisite for the capability below.

## New features & actions

| # | Capability | Value | Surface | Data / API need | Effort | Dependency |
|---|---|---|---|---|---|---|
| 1 | **Cancel** in-progress run | Stop a stuck build where it is noticed | All lists and detail | `cancel` exists; per-row `deployment:cancel` | S | Batch project-permission lookup for global rows |
| 2 | **Retry** failed run | One click to a new attempt | Row, detail | `retry` exists; use returned `retryDeploymentId` in the toast/link | S | None |
| 3 | **Rollback** with named target | Restore a known-good run without guessing | Detail (and row overflow) | `rollback` exists; corrected same-env target helper | S | Safety finding above |
| 4 | **Deployment timeline** | Explain where a run spent time and where it failed | Detail | Existing timestamps + `progress`; node lifecycle needs `runId`/timeline endpoint | M | `deployment.getTimeline` for node steps |
| 5 | **Compare runs** | See what changed between this run and the previous success | Detail dialog/page | Two `findById` reads; no new endpoint | M | Timeline |
| 6 | **Commit / source link** | Verify the exact code that shipped | Row and detail | `sourceConfig`; safe URL allowlist, no fake host | S | `DeploymentSource` |
| 7 | **Deploy this source again** | Re-run a known source from Activity | Recent deployments, run detail | `trigger` accepts `source`; `?deployFrom=<id>` on project deployments | M | Trigger dialog environment fix (`P01`) |
| 8 | **Watch this run** | Know when a run ends while you are elsewhere in the console | Detail | Existing `deployment.stream`; in-page toast now | M | Cross-session notifications need a subscription API; do not render a bell until then |

No success toast without a mutation. Retry/rollback/cancel toasts link to the
returned id; "Watch" is local to the open page. If `deployFrom` cannot reconstruct
a complete source, disable it with the reason — never deploy the saved source.

## Implementation plan

1. **Safety + addressability (S1).** Fix the rollback target; add `deploymentId` to
   the service route search; make Details carry it; stop defaulting to `rows[0]`.
   Files: `route.info.ts`, service `deployments-view.tsx`, `deployments-table.tsx`,
   `rollback.ts`, `service-header.ts`. Accept: Details on the 7th failed run opens
   it.
2. **One table, URL filters.** Extract `DeploymentRunsTable`, `DeploymentFilters`,
   `useDeploymentRuns`; migrate all scopes; move filters/selection to URL; delete
   the unused components. Accept: back/refresh preserve scope, filters and run.
3. **Paging + live.** Infinite paging, "Load older", dedupe, `hasMore`/`total`;
   5 s refresh; one detail stream; durations freeze at terminal. Accept: a live run
   becomes success without refresh and stops at the server timestamp.
4. **Detail.** Timeline, older log pages, rollback history, compare, safe source
   link. Accept: every visible value traces to a DTO field or a documented state.
5. **Activity cleanup.** Rename command-center "Activity" to "Recent deployments",
   service "Activity" to "Logs"; move deployment log out of Logs; point node/feed
   rows at the canonical run. Accept: `rg -n "Activity"` finds only Docker engine
   activity and the operations inbox.

## Acceptance criteria

1. Every **Details** link opens the clicked id; a run outside the window is
   fetched and labelled, never replaced by the newest. The run is addressable as
   `/projects/:p/services/:s/deployments?deploymentId=…`, and clearing the param
   returns to the list without losing filters.
2. The three scopes render one row contract and one detail component; filters,
   paging and selection survive reload/back/bookmark, and "Load older" appends
   without duplicates.
3. In-progress statuses refresh without user action; duration advances only while
   live and terminal durations equal the server timestamps.
4. Rollback names a target in the same service **and environment**; no target
   disables the action with that reason. Source links appear only for a real
   repository URL + commit, service links only when the service resolves.
5. Mobile shows a card list and a URL-selected full-height detail; no horizontal
   scroll is needed to reach status or actions.

## Open questions

- Is the project deployments page a scope or a redirect to
  `/deployments?projectId=…`? Is full-history search required before `q` exists?
- Should `cancelled` count as finished in the success-rate strip? Today it is
  omitted from the parts and painted as failure (`09-16`); this proposal gives it
  a neutral tone but keeps it out of success rate.
- Does "notifications" mean in-page watch or cross-session alerts? The latter needs
  a subscription store and delivery channel that do not exist; no bell until then.
