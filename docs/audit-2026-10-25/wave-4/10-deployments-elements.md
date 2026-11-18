# 10 — Deployments ledger and run detail, element by element

Wave-4 slice 10. Lens: every control on `/deployments` and on the run surface.
Settled input (not reopened): `wave-3/25-deployments.md` (ledger + run page,
eight features), `wave-3/36-release.md` (release context is `env` in the URL), and
`wave-3/REWORK.md` §4.5 (the run gets its own route) + §5. No code changes.

## 1. Scope & method

Read all 11 files of the surface: `deployments-view.tsx` (749), `deployments-table.tsx`
(308), `deployment-run-panel.tsx` (324), `deployment-run-detail.tsx` (361),
`deployment-timeline.tsx` (93), `deployment-logs-viewer.tsx` (304),
`_utils/deployment-run.ts` (250), `_models/deployment-view-state.ts` (122),
`projects/_utils/deployment-list.ts` (97), `route.info.ts` (16), `page.tsx` (42).
Contracts read: `deployment/crud.ts` (list 358–361, cancel 311–317, logs 386–395),
`entities/deployment/base.schema.ts` (DTO fields 61–82), `common/environment.schema.ts`.

Enumerated, with counts:

- **1 route** (`/deployments`, 5 search keys, `route.info.ts:9-15`), **2 surfaces**
  (list, inline `?deploymentId=` panel — no `[id]` route).
- **1 table**, 9 header cells = star + 7 configurable columns + actions; **7
  deployment statuses** in the enum (`workload.ts:16-24`), 7 rendered words.
- **8 toolbar controls**: search, status, environment, sort, clear, starred,
  columns (7 checkboxes), reset view.
- **4 dialogs**: cancel and rollback, each duplicated in list and panel.
- **6 log controls**: pause, follow, wrap, copy, download, line counter.
- **3 conditional panels**: service-name error, empty state (3 variants), run panel.
- **0 polls, 0 `Load older`, 0 filter-to-API** in the route.

## 2. Current state, element by element

### 2.1 The ledger (`/deployments`)

| Element | Data | Action | Live? | Verdict |
|---|---|---|---|---|
| `PageHeader` | eyebrow "Workloads", title, description, `ScopeLabel`, `Freshness`, Refresh, Projects | scope + refetch | Freshness only | keep; description lies ("newest first" is a sort option) |
| Search input | `view.filters.search` (localStorage) | filters loaded rows | no | rewrite → URL `q` |
| Status select | 5 options: all, in-progress, success, failed, cancelled | local filter | no | rewrite → URL `status` |
| Environment select | 4 options, matches the enum exactly | local filter | no | rewrite → URL `env` |
| Sort select | newest, oldest, service, status, environment | local sort | no | keep options, move to headers (`deployments-table.tsx` has no sort affordance) |
| Star (toggle) + star cell | `view.favourites` ids | client filter / toggle | persisted | keep per-user |
| `Columns` + `Reset view` | 7 checkbox items, `isDeploymentViewCustomized` | `hidden` on cells; clears storage | persisted | keep; last column cannot be unchecked (`:149`) |
| `StatStrip` (5 items) + Card | Runs, Succeeded, Failed, In progress, Success rate; "Runs" title, `N of M shown` | none — pure display | no | **delete both**; §5 forbids the strip, arithmetic wrong (4.1), Card forbidden by §1 |
| Table header | 9 cells, manual `sticky top-0` (`:93`) | none | no | rewrite: primitive `stickyHeader`, sortable heads |
| Service cell | `services.get(serviceId)`; `domainUrl` sub-link | link to service | names 100-cap | keep; unavailable case loses the run (4.11) |
| Status + environment cells | `StatusBadge` over 7 raw statuses; `EnvironmentBadge` | none | no | rewrite to 6 words, cancelled neutral (4.2) |
| Started + duration cells | `RelativeTime` + `sr-only` absolute; `formatDuration(deploymentDurationMs)` | none | ages, never refetches | keep; freeze duration at terminal (4.3) |
| Initiated by | `triggeredBy` or `—` | none | no | keep |
| Deployment cell | `IdChip` copy | copy id | no | keep; add source column (wave-3 #4) |
| Row actions | up to 4: Cancel, Retry, Roll back, Details | mutate / open | no | keep, move to overflow; Details hidden when service unknown |
| Cancel / Rollback dialogs (list) | run short id, service, env, copy / two run ids, env, started-at | destructive | no | keep on the run page + row overflow; add reason, commit |
| Empty state | 3 variants (mesh / node / filtered) | Go to projects | no | keep; add "no match in loaded runs" wording |
| `?deploymentId` panel | mounts `DeploymentRunPanel` above the table | inline detail | header stale | **delete** → `/deployments/[deploymentId]` |

### 2.2 The run surface (inline panel, and target route)

| Element | Data | Action | Live? | Verdict |
|---|---|---|---|---|
| Header: badges, line, Close | status + env + service link; short id, started, duration, "and counting"; X | close = query mutation | **no** — `findById` (`panel:72`) | rewrite to one `deployment.stream`; delete Close for a crumb + Back |
| Meta grid (4) + source | Run id chip, Actor, Image; `sourceType`, branch, SHA → commitUrl allowlist | copy / open commit | no | keep; add Trigger and commit subject; the only source link that exists |
| Action row (4) | Cancel, Retry, Roll back, Deploy this source again | mutate | no | keep Cancel/Retry/Rollback; deploy-again sends the legacy enum (4.14) |
| Timeline | queued + recorded phases + terminal; dot, state word, time, elapsed | none | no | keep, fix states (4.13); add phase→log filter |
| Compare table | 5 rows (commit, branch, image, status, duration) vs previous success; loading / error / none states | none | query | keep; add picker (wave-3 #3) and `env`/actor rows |
| Log console | `getLogs(limit: 500)` + `stream` tail + reconnect banner; "N lines · history window full"; "Still building" / "No logs" empties | pause/follow/wrap/copy/download | **yes** | keep; filters + paging missing (4.8) |
| Cancel / Rollback dialogs | same copy as the list | destructive | no | keep; add a reason field, no history or preflight anywhere |
| Health / domain / progress evidence | `healthCheckUrl`, `domainUrl`, `progress.overallPercent` all exist in the DTO (`base.schema.ts:78-82`) | — | — | **absent** — only `progress` renders, as a terminal detail string |
| Rollback history | `getRollbackHistory` + `useDeploymentRollbackHistory` (`hooks.ts:153`) | — | — | **absent**; hook has zero consumers |

## 3. Target specification

**`/deployments` — one ledger, in order:**

1. Header: title, one scope sentence (`N runs · 3 failed · last finished 2 min ago`,
   labelled *loaded window*), crumb chips for whatever the URL scopes.
2. Scope bar: removable chips for `project`, `service`, `env`, `status`, `q`, `sort`,
   each backed by the URL; `Clear` only when one is set.
3. Ledger in the page frame — no Card, 36 px rows, primitive `stickyHeader`,
   sortable column heads instead of the Sort select. Columns: star · service
   (+ domain) · source · status · env · started · duration · actor · run id.
   2 px failure rule on failed rows only. Status words: Queued, Building,
   Deploying, Succeeded, Failed, Cancelled; only in-progress pulses.
4. Row overflow: Open, Cancel (reason), Retry, Deploy this source, Star, Copy run
   link. Nothing disabled without a stated reason.
5. Footer: `Showing N of M loaded` + `Load older` while `hasMore`; empty states
   distinguish *nothing in this scope* from *not in the loaded window*.
6. Mobile: the card list from wave-3 §1 — no table, sticky action bar.

**`/deployments/[deploymentId]` — one run sheet, in order:**

1. Crumb `Deployments / 01J9…2F`, copy-link, and *Back to runs* rebuilding the
   list from the carried `project|service|env|status|q|sort`.
2. Header: stream-fed status, env, service→project, actor, started UTC, frozen
   duration, source with commit link, run id chip.
3. Actions: Cancel (reason), Retry, Roll back (same service + env, both commits),
   Deploy this source, Copy summary, Watch.
4. Timeline: recorded phases only, terminal outcome, percent/ETA when present;
   clicking a step sets `phase` on the console.
5. Evidence: image, `domainUrl` (recorded, unverified), health URL (recorded, not
   re-run), non-observations stated. Then compare (picker), rollback history,
   console (level/phase/step filters, `Load older`).
6. Absent DTO values render as absent, never synthesised.

## 4. Defect ledger

1. **`StatStrip` arithmetic.** `Runs` = all loaded rows; `Succeeded + Failed + In
   progress` omits `cancelled`; `Success rate` divides by success+failed only
   (`workload.ts:108-123`, rendered `deployments-view.tsx:422-460`). 10 runs with 1
   cancelled reads 10 · 4 · 3 · 2 · 57%: the summary cannot be reconciled with the table.
2. **`cancelled` is danger-red.** `status.tsx:149` maps it to `DESTRUCTIVE`, same as
   `failed` (`:143`), so the ledger cannot reserve a 2 px rule for failures and a
   deliberate cancel looks like an outage.
3. **No refetch while rows age.** `useNow(30_000)` (`deployments-view.tsx:116`) against
   a `useSuspenseQuery` with no `refetchInterval` (`:180`): a finished run stays
   *Building* and its duration climbs until someone presses Refresh.
4. **`?project`, `?service`, `?status`, `?environment` are declared and unread**
   (`route.info.ts:9-15`; only `deploymentId` is read, `:190`) while the project nav
   sends `?project=` (`project-section-nav.tsx:79-86`). Deployments inside a project
   shows the whole mesh; every deep link lands on a wider list than it promised.
5. **Filters live in localStorage.** `usePersistedViewState` (`:120-124`) is the only
   store and no filter reaches the server (`:161-179` sends `nodeId` only). A pasted
   URL never carries the view, and a stale `status=failed` follows the operator
   between sessions with no visible cause.
6. **100 runs is the end of history.** `WINDOW = 100` (`:99`, `:174`); the contract
   returns `total`/`hasMore` (`crud.ts:358-361`) and neither is read. On a busy mesh
   the ledger stops, and the "first 100 only" hint sits on `Runs`, not on the failure
   count people act on.
7. **Header and console disagree.** The panel's status is a one-shot `findById`
   (`deployment-run-panel.tsx:72`); the console streams and derives its own status
   (`deployment-logs-viewer.tsx:71-78`). Badge says *Building*, console says finished,
   timeline still pulses.
8. **500-line logs, contract filters unused.** `limit: 500` (`logs-viewer.tsx:72`)
   against a max of 500 (`crud.ts:388`); `level`, `phase`, `step`, `offset`, `hasMore`
   are supported (`:390-393`) and never sent. A 4 000-line build shows its last 500
   lines — the tail, not the failing step — and "history window full" has no action.
9. **Rollback history is a dead hook.** `useDeploymentRollbackHistory`
   (`hooks.ts:153-160`) has zero importers (repo-wide grep: this file and docs).
   Rolling back twice is indistinguishable from rolling back once.
10. **Duplicate sticky headers.** Manual `sticky top-0` on `TableHeader`
    (`deployments-table.tsx:93`) inside `overflow-x-auto` (`:91`) while the shell pins
    `header` at `top-0 z-10` (`app/dashboard/layout.tsx:78`); the primitive wants
    `stickyHeader` in a `max-h-[70vh]` region (`DataTableShell.tsx:143-147`). The two
    stickies fight and the ledger head slides under the shell head.
11. **`Details` disappears when the service name is unknown**
    (`deployments-table.tsx:281-298`) and services load with `limit: 100`
    (`deployments-view.tsx:181`). Past 100 services those rows read *Service
    unavailable* and cannot be opened at all — their only navigation control is gone.
12. **Status sort is alphabetical** (`deployment-list.ts:77-80`): building, cancelled,
    deploying, failed, pending, queued, success. A live build sorts next to a cancel
    and failures land in the middle.
13. **Timeline states are invented.** `phase()` returns `active` whenever the end
    timestamp is missing (`deployment-run.ts:145`), so a run that failed mid-build
    shows Build as *In progress* with a pulsing dot; Queued is hardcoded `done` even
    when `createdAt` is null (`:156-165`). A dead run animates, against §5.
14. **Deploy-again sends the legacy environment enum** (`deployment-run-panel.tsx:173-178`)
    though `environmentId` is authoritative and the enum only a fallback
    (`crud.ts:96-108`): a renamed or custom environment can target the wrong one.
15. **Cancel cannot record a reason.** Two buttons, no field
    (`deployments-view.tsx:682-708`), though the body accepts `{ reason }`
    (`crud.ts:316`): the incident record loses its only human sentence.
16. **The run has no address of its own.** No title, metadata, crumb or copy-link, and
    closing is a button that mutates the query (`run-detail:205-213`): a run cannot be
    linked in an incident or reopened from history.

## 5. New features & actions

| # | Capability | Value | Surface | Data / API | Effort |
|---|---|---|---|---|---|
| 1 | **Phase-linked console** — clicking a timeline step sets `phase` and the console filters to it | The failing step stops being a scroll hunt | timeline step → console toolbar | `getLogs.phase` (exists) | S |
| 2 | **Prev/next run within service+env** | Walk a release sequence without going back to the list | run header arrows | `useServiceEnvironmentSuccesses` (already fetched, 100 rows) | S |
| 3 | **Filter chip bar with per-facet counts** over the loaded window, each removable, URL-backed | Makes the window's composition visible before you act on it | ledger scope bar | derived from loaded rows + `total` | M |
| 4 | **Inline failure expansion** — a failed row expands to `errorMessage` + last 3 log lines | Triage without opening 100 runs | ledger `subRow` | `errorMessage`; `getLogs` tail per expanded row | M |

Wave-3 already owns: Load older, Watch, compare picker, source column, cancel
reason, rollback preflight+history, log filters+older lines, copy summary.

## 6. Acceptance criteria + cross-slice notes

1. `/deployments?project=P&service=S&environment=qa&status=failed` renders exactly
   those runs on first paint; the URL is the only filter store (localStorage holds
   columns and stars only).
2. The sentence, the table and the URL agree: `Runs` equals the loaded count,
   cancelled rows are counted, and the success rate states its denominator.
3. A terminal status updates badge, timeline and console from one `deployment.stream`;
   duration freezes at the server timestamp; a terminal run never pulses.
4. Every row opens, including rows whose service is not in the first 100 services —
   the open action does not depend on the name lookup.
5. A 4 000-line run exposes level/phase filters and `Load older`; a timeline step
   filters the console to its phase.
6. `/deployments/<id>` is reachable by URL, titled, crumbed and copy-linkable, and its
   *Back to runs* restores the exact scope, filters and sort it was opened from.
7. Rollback names both runs, both commits and the environment, lists prior restores,
   and is unavailable with a reason when no same-service same-env target exists.
8. `bun check --no-script` still passes; no route outside this slice changes.

**Cross-slice.** 09/31: `cancelled` must become neutral in `status.tsx` for every
surface. 20: item 1 and the 500-line paging belong to the shared `LogConsole`. 21:
the ledger should be the `DataTableShell` reference implementation, `stickyHeader`
included. 36: the run route is the `env`-carrying target the service tabs link to.
40: the ledger fetches no run or predecessor until a row expands or a run opens.
