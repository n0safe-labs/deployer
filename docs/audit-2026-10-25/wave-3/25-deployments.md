# 25 — Deployments: list, run detail, rollback

Slice 25. Baseline: the shipped wave-2 half (`/dashboard/deployments`; the
project/service deployment tabs are already merged), checked against `REDESIGN.md`
and wave-2 proposal 42. No code is changed here.

## 1. Modern direction

A deployment list is a **ledger**; a run is an **instrument sheet**.

- **Ledger.** One hairline-ruled table in the page frame, no wrapping `Card`.
  36 px rows, 56 px sticky header, `border-border/60` separators, monospace
  tabular for id, start and duration. Status is a dot + word; a 2 px left rule
  appears **only** on failed rows — the list's only saturated colour.
- **Four status words, not seven enums.** `pending|queued` → *Queued*,
  `building` → *Building*, `deploying` → *Deploying*, then *Succeeded* /
  *Failed* / *Cancelled*; the raw `deploymentPhase` appears only in the timeline
  and `cancelled` is neutral (`status-idle`), never danger.
- **One status sentence replaces the five-cell `StatStrip`**
  (`deployments-view.tsx:422-460`, already scheduled for deletion): `214 runs ·
  3 failed · last finished 2 min ago`, computed over the loaded window and saying
  so. No KPI wall above an operational table.
- **Time is evidence.** Rows show relative time plus an `sr-only` UTC absolute;
  the run page shows UTC first. A live duration ticks at 1 s and freezes at the
  server timestamp on terminal status.
- **Motion is limited to liveness.** 2 s pulse on in-progress dots, 120 ms settle
  on terminal status, no row entry animation, no toast for a background finish
  (the watched strip reports it; §4.2). Reduced motion drops the pulse, keeps the
  text change.
- **The run page is a two-column sheet**: identity + timeline rail left (360 px),
  log console right, hairline between, no nested cards, full height below the
  header.
- **Mobile is a card list** (status+service, env+branch+sha, started+actor+
  duration), with a full-route run page and sticky action bar.

### What the shipped half still gets wrong (evidence for the rework)

| # | Defect | Evidence |
|---|---|---|
| P1 | `?project=` / `?service=` declared and **never read**: the project tab shows every project's runs | `route.info.ts:5-11`; only `deploymentId` read at `deployments-view.tsx:190`; links from `project-section-nav.tsx:79-86` |
| P2 | No refetch while `useNow(30_000)` ages rows: a finished run reads *Building*, duration climbs | `deployments-view.tsx:116`; no poll/stream in the route |
| P3 | Header status is a `findById` read; only the log console streams, so header and logs disagree | `deployment-run-panel.tsx:72`, `deployment-logs-viewer.tsx:66-70` |
| P4 | 100 runs is the end of history; sort/status/env apply to that window only | `deployments-view.tsx:99,174,346`; contract returns `total`/`hasMore` |
| P5 | Detail is an inline `?deploymentId=` panel, not a page: no title, crumb or copy-link | `deployments-view.tsx:388-398`; `deployment-activity-card.tsx:140` |
| P6 | `StatStrip` keeps its arithmetic hole (`cancelled` in `Runs` only); status sorts alphabetically | `deployments-view.tsx:422-460`, `deployment-list.ts:77-80` |
| P7 | Logs stop at 500 lines with no level/phase filter though `getLogs` supports all of it | `deployment-logs-viewer.tsx:71`; `crud.ts:381-395` |
| P8 | `useDeploymentRollbackHistory` is written and unused; the run shows no rollback history | `hooks.ts:130-136` |

## 2. Page organisation

| Surface | Target | Job | Action |
|---|---|---|---|
| `/deployments` | `/deployments` | *Find a run and act on it* | keep; rewrite as one ledger |
| run detail (inline panel) | `/deployments/[deploymentId]` | *Understand and act on exactly this run* | **split out**; delete the panel |
| project/service scope (`?project=`, `?service=`) | same route + query | scope, not a page | keep; **make the filter real** |
| node detail → Deployments tab | `/deployments?node=` | node capacity is the node page's job | **delete tab** (fifth run table, prints service UUIDs) |
| service Logs → source `deployment` | run page | one owner per log | **delete source** |
| analytics run markers | run page link | evidence → run | retarget link |
| command center recent deployments | run page link | 5-row preview only | retarget link |

**One run URL, carrying its list context.** The route's `search` accepts
`project, service, node, env, status, q, sort`; "Back to runs" rebuilds
`/deployments` from them — no `from=` blob, no second store. A page beats a split
pane because the run's job is diagnosis and a 480 px log column is worse than the
console; a page also gets a title, the crumb `Deployments / 01J9…2F`, and a
copy-link. A later intercepting route may show both, never a second detail.

**Filters live in the URL** (`D8`), replacing `usePersistedViewState` +
`_models/deployment-view-state.ts` (already in `DELETE-LIST.md`): `status`,
`env`, `q`, `sort`, `project`, `service`, `node`, `actor=me`. Columns and stars
stay per-user (`starred=true` in the URL). A filter the server cannot express
(`q`, `actor`) is labelled *loaded runs* in the placeholder and in the empty
state — never "no deployment matches" when the meaning is "not in the loaded
window".

**Paging.** `useInfiniteQuery` on `deployment.list`, 100/page, `Load older`
appends while `hasMore`, dedupe by id (offset shifts when runs land at the head);
the sentence names the count: `Showing 37 of 214 loaded`. Wanted: keyset cursor
on `(createdAt, id)`, a `triggeredBy` filter and `q`; until then offset is the
honest contract and the copy says so.

**Run detail contents**, in order: header (status, env, service→project, run id
chip, actor, source, started UTC, duration, actions); timeline (recorded phases
only + terminal outcome, `progress` percent/ETA when present); compare (previous
success, same service **and** environment); rollback history; logs;
container/domain/health evidence when recorded. Values with no DTO field are
absent, not synthesised.

**Status refresh.** The list polls at 5 s only while a visible row is in progress
and stops otherwise (the mesh scope cannot subscribe: `streamQuery` requires a
project/service/deployment filter). Project/service scopes use `streamQuery`. The
run page owns exactly one `deployment.stream`: `statusChanged` drives the header,
`logAppended` drives the console, `healthCheckUpdated`/`domainRouteUpdated`/
`progressSnapshot` fill the evidence block.

## 3. Destructive actions

| Delete | Why | Prerequisite |
|---|---|---|
| `DeploymentRunPanel` inline-panel mechanism and `openRun` (`deployment-run-panel.tsx:58-196`) | two detail surfaces, no addressable run page (P5) | new `[deploymentId]` route reusing `DeploymentRunDetail` |
| `deployments-view.tsx` in-list dialogs (cancel/rollback, `:676-746`) | duplicated in the panel; actions belong to the run | actions move to the run page + row overflow |
| `_models/deployment-view-state.ts` + `usePersistedViewState` filters/columns | persisted filters contradict URL state and `DELETE-LIST.md` | one filter schema + `useDeploymentFilters` |
| `StatStrip` on this page (5 items, `:422-460`) | duplicate of the ledger, broken arithmetic, inverted contrast | one status sentence |
| `NodeDeploymentsTab` and its table | fifth run table; leaks service UUIDs; not the node's job | link to `/deployments?node=` |
| deployment-log source in service Logs (`service-output-tab.tsx:168-176,199-209`) | same build log owned twice | run page is the only deployment-log surface |
| manual `sticky top-0` on `<TableHeader>` | does not stick; primitive has `stickyHeader` | pass `stickyHeader` (audit/list already do) |
| `useDeploymentRollbackHistory` or the history section | a hook nobody calls is a promise nobody keeps | wire it (§4.6) |

Kept: `DeploymentRunDetail`, `DeploymentTimeline`, `DeploymentLogsViewer`, the
row rendering, `resolveRollbackTarget`, `deployAgainSource`, `commitUrl`.

## 4. New features & actions

| # | Capability | Value | Surface | Data / API | Effort | Dependency |
|---|---|---|---|---|---|---|
| 1 | **Load older** runs | Find a run that is not in the newest 100 | list footer, empty state | `list` `offset`+`hasMore`+`total` (exists) | S | dedupe by id; keyset cursor later |
| 2 | **Watch this run** | Leave the page and still be told the run ended | run header toggle; watched strip in the app shell; row marker | `deployment.stream` replay (exists); terminal event | M | in-page only; cross-session needs a subscription store — refuse the bell until then |
| 3 | **Compare with a chosen run** | Answer "what changed since the last good run" without guessing | run page compare section (picker over same service+env successes) | two `findById` reads; success list (exists) | M | previous-success fetch already in `useServiceEnvironmentSuccesses` |
| 4 | **Source link on the row** | Confirm the exact commit without opening the run | ledger source column | `sourceConfig`; `commitUrl` allowlist (exists) | S | none; plain copyable SHA when the host is unknown |
| 5 | **Cancel with a reason** | Leave an incident record instead of an anonymous cancel | run header + row overflow | `cancel` body `{reason}` (exists, unused) | S | typed confirm naming service, env and run |
| 6 | **Rollback preflight + history** | See what you are replacing and what was restored before | run page rollback section | `getRollbackHistory` (exists, unused) + `resolveRollbackTarget` | S | same-env helper (already fixed) |
| 7 | **Log filters + older lines** | Find the failing step in a 4 000-line build | log console toolbar | `getLogs` `level`, `phase`, `step`, `offset`, `hasMore` (all exist) | S | shared `LogConsole` from slice 20 |
| 8 | **Copy run summary** | Hand an incident to someone else without screenshots | run header overflow | DTO + logs, client-side Markdown | S | copy affordance + one `assert`-checked formatter |

Not proposed: scheduled deploys, a deploy calendar, node-level timeline while
`lifecycle-events` is keyed by an unexposed `runId`, cross-session alerts.

## 5. Implementation plan

1. **Scope real (S1).** Read `project`, `service`, `node`, `status`, `env` from
   the search into the `list` filter; delete the persisted filter plumbing
   (`deployments-view.tsx`, `_models/deployment-view-state.ts`, `page.tsx`).
   *Accept: the project tab shows only its runs; a filtered URL reloads the
   same view.*
2. **Run route.** Add `deployments/[deploymentId]` page; move
   `DeploymentRunDetail`; delete `deployment-run-panel.tsx`, the list dialogs and
   every `?deploymentId=` link. *Accept: each entry point opens the clicked id;
   back keeps filters.*
3. **Ledger.** Drop `Card`/`StatStrip`; add status sentence, `stickyHeader`,
   four-state badge, failure rule, frozen durations, 5 s in-progress poll,
   mobile cards. *Accept: no in-progress row after its terminal timestamp.*
4. **Paging.** `useInfiniteQuery`, `Load older`, id dedupe, window-aware empty
   state. *Accept: a run older than the first 100 is reachable.*
5. **Run depth.** One stream for header + console; level/phase filters; older
   log pages; compare picker; rollback preflight + history; source link; copy
   summary; cancel reason. *Accept: status, logs and timeline agree.*
6. **Cleanup.** Delete the node deployments tab, the deployment-log source in
   service Logs and the leftover duplicates; rename "Activity". *Accept:
   `rg -n "Activity"` finds only Docker activity and the operations inbox.*

## 6. Acceptance criteria

1. `?project=` / `?service=` list only those runs; reload, back and paste restore
   scope, filters, sort and search.
2. A row opens `/deployments/<id>` showing that id, the service by name or
   *Service unavailable*; a run outside the window is fetched, never replaced.
3. An in-progress run goes terminal without refresh, duration frozen at the
   server timestamp, header/timeline/console agreeing on the same status.
4. `Load older` appends without duplicates; every empty state distinguishes
   "no match in loaded runs" from "no runs exist".
5. Rollback offers only a same-service, same-environment target, names both ids
   and the commit, shows prior rollbacks, and disables with a reason otherwise.
6. Cancel records a reason and the run page states it; retry and rollback toasts
   link to the returned id.
7. Logs filter by level and phase, page older lines; the run page is the only
   surface rendering a build log.
8. Mobile: no horizontal scroll, full-page detail, sticky actions; keyboard
   reaches every row action; no pulse under `prefers-reduced-motion`.

## Cross-slice notes

- **05 / 11 (nav):** the run page needs a `Deployments` crumb and a copy-link
  verb in ⌘K; `?node=` belongs in the scope bar, not in `node-context`.
- **13 (nodes):** the Deployments tab is deleted here; node overview keeps one
  "latest run" line linking to `/deployments?node=`.
- **20 (logs):** `DeploymentLogsViewer` and the container console become one
  `LogConsole` (filters, follow/pause, paged history); slice 20 owns it.
- **26 (analytics):** run markers link to the run page, not to a list query.
- **27 (operations):** deployment history is not activity; the inbox keeps the
  "needs you" rows, the ledger keeps the evidence.
