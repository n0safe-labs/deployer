# 08 — Services list & service workspace, element by element

**Position.** Wave 3 settled the shape: `/projects/[id]/services` is a **deleted
route** (`wave-3/REWORK.md:167`, `DELETE.md:19`), `/services?project=` is the one paged
owner, the masthead becomes a run sheet, the strip has three tabs plus an outbound
`Deployments ↗`, and config sections are renamed by job (`REWORK.md:174`, `:278-284`).
This slice adds no decision; it counts the controls on the three screens and records
where each lies, dead-ends or drops state. Paths are relative to `apps/web/src/`.

## 1. Scope & method

Routes inspected: 2 lists, 1 workspace with 3 route tabs, 4 configuration sub-pages.
Files opened: 14 components/views, 3 route-info files, 4 pure utils, 3 hook modules.
Counts: **9 rows / 33 controls** on the global list, **7 / 22** on the project list,
**10 / 25** in the masthead, **10 rows** of tab-strip and tab contents (3 route tabs, 1
outbound link, 2 log panes over one 1,084-line console, 4 config subnav entries). Reads
per route: 3 on `/services` (`services-view.tsx:64,73,74`), 3 prefetched + 2 SSE on the
project list (`services/page.tsx:31-58`), 7 in the shell
(`service-detail-layout-inner.tsx:92-118`), 6 of which Overview re-reads
(`service-overview-view.tsx:107-128`).

## 2. Current state, element by element

### 2.1 `/services` — the global index (12 rows, 33 controls)

| Element | Read | Action | State | Verdict |
|---|---|---|---|---|
| Page header + `ScopeLabel` | — | — | static; `scope="mesh"` labels a page whose rows span projects | keep header, delete label, 2-sentence description → one count line (`services-view.tsx:160-188`) |
| Refresh | `services` + `deployments` | refetch both | spinning icon, `motion-reduce` respected | keep |
| `StatStrip` ×4 | 100 service rows + 100 deployment rows | — | 4 numbers derived client-side | delete (banned by `apps/web/AGENTS.md`; `services-view.tsx:204-230`) |
| Card caption | `rows.length` / `services.length` | — | "N of M shown" | keep, becomes `showing 1–50 of M` from `meta.total` |
| Search + project select | 100 service rows, 100 project rows | filters in memory | 3 search fields, 1+N options | rewrite: server `?q=`, `?project=`, debounced (`:99-113`) |
| Switch select | none | filters in memory | all/on/off | keep, URL-backed |
| Table `Service` column | — | link to workspace | name + sub-service icon + parent line + type badge + `IdChip` | keep, 5 facts in one cell is over-stuffed |
| `Project` column | project map | link to project | `—` when the 100-row project page missed it | keep; the `—` is a lie about the row |
| `Switch` column | — | — | `active`/`inactive` badge | keep |
| `Latest deployment` | 100 deployment rows, `latestBy` | — | badge + relative time, `—` on error, "None in the latest runs" | keep wording, rewrite the read to per-service |
| Sort + paging | — | none | headers inert; 100-row ceiling, no next/prev | add `?sort=`, `?page=` + `meta.total` |
| Loading / error / empty / filtered-empty | — | retry · "Go to projects" · clear | skeleton + 8s slow notice | keep; the projects read has no error branch |

The whole table is a client filter over `{ limit: 100, offset: 0 }`
(`services-view.tsx:64`). Three reads feed it and only one is paged — the 101st
service is unreachable, and the caption presents the window as the fleet.

### 2.2 `/projects/[p]/services` — deleted by REWORK (9 rows, 22 controls)

| Element | Read | Action | State | Verdict |
|---|---|---|---|---|
| Section heading | — | — | title + description + `Freshness` | move to `/services?project=` header |
| Create service + empty CTA | — | opens wizard | button hidden when 0 services (`:268`), empty state carries its own CTA | keep — must move with the wizard |
| Viewer note | role | — | conditional alert | keep |
| `StreamReconnectBanner` | 2 SSE streams | — | connected/reconnecting/error | keep on the target route |
| Table, 5 columns | 100 services | — | Service/Type/Switch/Latest deployment/Actions | keep columns, move owner |
| Row actions | — | `Open` link, `Delete` dialog | delete icon-only, `disabled` without `service:delete`; typed name + teardown facts | merge into one row menu; only typed-name confirm in the app |
| `CreateServiceWizard` | — | create | mounted here only (`:526-534`) | **must move**; nowhere else mounts it |
| Dependency graph | 100 services + env links | pan/zoom | 3 node kinds (service, environment group, sub-service group), empty state | **must move** (project Overview, slice 06); mounted here only |
| Filters (search + switch) | — | in memory | 2 controls | fold into the global filter row |

Nothing else mounts `CreateServiceWizard`, `ServiceDependencyGraphPanel` or
`useServicePreviews`. Deleting this route as settled strands create, delete, teardown
facts and the graph unless the same change gives them a home — the slice's largest
ordering risk, unnamed by wave 3.

### 2.3 Masthead (13 rows, 25 controls)

| Element | Read | Action | State | Verdict |
|---|---|---|---|---|
| Breadcrumb ×4 | project, parent service | 3 links | truncates at 160px | keep |
| `Sub-service` badge | `parentId` | — | amber, dot + word | delete (marker #1 of 4) |
| Status badge | 20 runs | — | variant by status, `title` = reason | fold into the evidence line |
| Runner type + Active badges | `isActive` | — | `application`/`compose`; `Active`/`Inactive` | delete both — the switch 40px away says "active" |
| `RedeployNeededBadge` | service + 20 runs | — | renders nothing without evidence | keep (the one chip allowed) |
| Meta row 1 | 20 runs | — | last deploy + actor + env + sha + status; URL + lane badge; replicas `n/m` | keep as one 13px line |
| Meta row 2 | `parentId` | — | "Inherits configuration…" | delete (marker #2) |
| Env switcher | env links | sets `?env=` | `Select`, 144px, `all` + N | move: masthead scope chip, Overview/Logs only |
| Deploy button | links + `?env=` | `deployment.trigger` | `Deploy to qa` / `Deploy` disabled, reason under it | keep, add confirm |
| Actions menu | 20 runs | 3 items | `Redeploy latest source`, `Cancel…`, `Roll back…` | keep, gain 4 items |
| Switch | `isActive` | `toggleActive` | flips with no confirm | move into overflow as `Switch off…` |
| Viewer note | role | — | `ProjectViewerNote`; read-only span replaces the switch | keep |
| Sub-service amber box | `parentId` | — | wraps the whole header | delete; keep the breadcrumb + one line |

The sub-service fact is stated four times and "active" twice.

### 2.4 Tab strip and each tab (13 rows)

| Element | Read | Action | State | Verdict |
|---|---|---|---|---|
| `Deployments` link | — | `/deployments?service=` | never active; **drops `?env=`** | becomes outbound `Deployments ↗` with `&environment=` |
| Configuration visibility | `service:update` | — | tab hidden for readers (`:66-69`), though `ConfigurationReadOnlyNote` exists | show read-only to readers |
| `withEnv` | `?env=` | — | pushes `env` into links of routes that do not declare it | keep, but declare `env` in `search` |
| Overview: status card | service + env | — | status, type, runner, port, env badges, health line, URL | rewrite as ledger left |
| Overview: sub-service banner | `parentId` | link to parent | amber, third marker | delete |
| Overview: sub-services card | deps tree | chips → child | name + dep count | keep |
| Overview: recent deployments | 20 runs, env-filtered | "All deployments" → `/deployments?service=` | 3 skeletons, empty distinguishes no-run/no-env | keep; rows gain links |
| Logs: `role="tablist"` | `useState('output')` | 2 buttons | no ids, no `aria-controls`, no arrow keys | delete (settled) |
| Logs: Output pane | 300 deployments + 300 containers, filtered in browser | replica select, search, Pause, Follow newest, Wrap, Copy, Download | 4 empty/alert branches | keep one source |
| Logs: Events pane | 552 lines, own replica sidebar, mesh SSE | levels, pause, export, source/replica filters | duplicates Output's chrome | delete (settled) |
| Configuration index | — | 308 redirect to `general` | — | keep |
| Config subnav ×4 | — | navigate | labels `General / Source & build / Variables / Network & domains`; **drops `?env=`** | rename to `Runtime / Build / Variables / Network` |
| Config read-only note | `service:update` | — | one alert per section | keep |

## 3. Target specification, in render order

**`/services`.** (1) Eyebrow `Workloads`, title `Services`, one mono count line
`412 services · 87 on · 3 never deployed` — from `meta.total`, not from the window.
(2) Actions: `Refresh`, `Projects`. No `ScopeLabel`, no `StatStrip`. (3) Toolbar:
search `?q=`, project `?project=`, switch `?status=`, sort `?sort=name|deployed|status`,
`Clear` — all URL state, all server-side, one debounce. (4) Table columns: `Service`
(name, sub-service branch icon, parent name) · `Project` · `Environments` (up to 3
chips + `+2`) · `Switch` · `Latest deployment` (badge + relative time, per-service
read) · `Actions`. (5) Caption `showing 1–50 of 412`; pager under the table.
(6) Empty, filtered-empty and error states unchanged. Row menu: `Open`, `Copy id`,
`Deploy…`, `All deployments`, `Copy connection info`, `Delete…` (typed-name dialog,
moved from the project list).

**`/services?project=<id>`.** Same page, not a second one. Header gains the project crumb
and `Create service` (the wizard moves here); the project filter is locked in the caption;
the graph links out to `/projects/[id]`. A 308 from `/projects/[p]/services` lands here.

**Service masthead.** (1) Crumb `Projects › Project › [Parent ›] Service`. (2) One
title line: name at 28px, then a single `Redeploy needed` chip when true. (3) Evidence
line, 13px, `tabular-nums`: `● Running · 3/3 healthy · v1.4.2 a91f30c ·
web-api.acme.example · 12m ago by ana`; the reason lives in `title`, never colour alone.
Sub-service is an eyebrow word and nothing else. (4) Scope chip: `Scope: qa` or
`All environments`, present only on Overview and Logs; `All environments` makes every
scoped action read `Choose environment…`. (5) Actions: `[Deploy to qa] [Scale…] [⋯]`;
overflow = `Copy connection info`, `Open URL`, `Deployments ↗`, `Roll back…`,
`Switch off…`, `Delete service…`. Deploy confirms target, source and replaced run;
`Switch off…` confirms with "stops N replicas". (6) Strip: `Overview · Logs ·
Configuration`, then `Deployments ↗` outside the tablist. (7) Content.

**Overview.** Two columns split by 1px rules. Left: state sentence, then the replicas
table (`name, health, CPU, MEM, restarts, age`) with a right-aligned `Scale…` and the
reason when no swarm service exists. Right: last five runs (each links to
`/deployments/[id]`), then the activity timeline (deploy, scale, rollback, switch;
actor + relative time), then sub-service chips. No card per field, no amber banner.

**Logs.** One source, no `Output/Events` tablist. Toolbar: replica select, search,
`Pause`, `Follow newest`, `Wrap`, `Copy`. State in
`?source=&replicaId=&deploymentId=&env=`, restored on reload, env visible.

**Configuration.** Subnav `Runtime · Build · Variables · Network`, each a route that
carries `?env=` on `Variables` only; `Configuration` reachable read-only with
`ConfigurationReadOnlyNote`; fields and save semantics stay slice 09/24.

## 4. Defect ledger

| # | Defect | Evidence | Consequence |
|---|---|---|---|
| 1 | Five masthead badges + two meta rows | `service-detail-layout-inner.tsx:336-369`, `:374-421` | sub-service is asserted 4×, active 2×; the eye cannot rank the header |
| 2 | Global list filters 100 rows in the browser | `services-view.tsx:64`, `:99-113` | the 101st service cannot be found; "N of M" reads as a fleet count |
| 3 | Workspace reads 500 containers globally, filters in the browser | `service-detail-layout-inner.tsx:116-118`, `:256-260` | replica health is a property of a local 500-row page on every page load, on every tab |
| 4 | Env switcher rendered layout-wide, Configuration ignores `?env=` | `:426-432`; no `useServiceEnv` in `configuration/**` | a scope control that changes nothing on 4 of 6 screens |
| 5 | Configuration hidden from read-only roles | `service-section-nav.tsx:66-69` | a viewer cannot see the config that explains the failure, though the note exists |
| 6 | Deploy fires with no confirmation | `service-actions.tsx:181-196` | one click ships to whatever `?env=` says, with no named target and no previous-run context |
| 7 | `?env=` dropped by tabs | `service-section-nav.tsx:84-94` (Deployments passes only `service`); `service-config-subnav.tsx:63-77` (no `search`) | switching tabs silently widens the scope back to all environments |
| 8 | `?service=` ignored by `/deployments` | `deployments-view.tsx:212` builds `{search,status,environment}` while `deployment-list.ts:36-58` supports `serviceId` | the tab and "All deployments" list every project's runs |
| 9 | `useScaleService` unused | `domains/deployment/hooks.ts:212`; zero call sites | FEAT-034 shipped and unreachable; no scale action anywhere |
| 10 | Logs declares `?source=&replicaId=&deploymentId=` and reads none | `logs/route.info.ts:10-15`; `logs-view.tsx:49` uses `useState` | a shared log URL reproduces the same default view, not the shared one |
| 11 | List skeleton is not the header's shape | `service-detail-skeleton.tsx:11-22` draws an icon box the header has no room for | 12px+ horizontal shift when the header lands |

## 5. New features & actions

| # | Capability | Surface | Data | Effort |
|---|---|---|---|---|
| 1 | Row menu on the index (`Open`, `Copy id`, `Deploy…`, `All deployments`, `Delete…`) | `/services` Actions column | existing endpoints; deploy needs an env picker per row | M |
| 2 | `Environments` column (chips, `+N`) | `/services` | `project.listServiceEnvironmentLinks`, already read on the project list | S |
| 3 | Replica health chip in the row (`3/3`, `1 unhealthy`) | `/services` | `docker.containers.list` with server `serviceId` filter (same fix as #3) | M |
| 4 | Sortable headers (`name`, `deployed`, `status`) with `?sort=` | `/services` | server sort param; today none exists | S |

Scale-from-the-index is absent on purpose: wave-3 #3 puts it on Overview, where
desired-vs-running is visible.
## 6. Acceptance criteria + cross-slice notes

1. `/services` has no `StatStrip`, no `ScopeLabel`, and its caption reads
   `showing 1–50 of <meta.total>`; pressing next reaches the 101st service.
2. Search, project, switch, sort and page survive reload as URL state and reach the API;
   clearing them returns to page 1 unfiltered.
3. `/projects/[p]/services` 308s to `/services?project=<id>` in one hop; create, delete
   (typed name + teardown facts) and the dependency graph are reachable from the new
   home on the same commit.
4. The masthead renders at most two chips (`Redeploy needed`, `Sub-service` eyebrow) and
   one meta line; no fact appears twice. Status text carries its reason in `title`.
5. The strip has exactly three tabs, each route-backed, `aria-current` correct, `?env=`
   preserved; `Deployments ↗` sits outside the tablist and opens
   `/deployments?service=<id>&environment=<env>`, which lists only that service's runs.
6. With `?env=all` the deploy control reads `Choose environment…` and sends nothing;
   with `?env=qa` it reads `Deploy to qa`, confirms a named target, and sends
   `environmentId`.
7. A viewer sees `Configuration` with `ConfigurationReadOnlyNote`; no tab is hidden.
8. Overview shows the replicas table with CPU/MEM/restarts/age and a `Scale…` that
   updates the running count without a reload, or states why it is disabled.
9. Every service route passes `fallback:` to `page()`; none do today, so a cold load
   paints an empty content area (`lib/server/loader.tsx:217-218`).

**Cross-slice notes.** 06 takes the dependency graph's new home; 09/24 own the
configuration fields, save bar and read-only variants; 10/25 own `/deployments` and must
honour `service` before the tab changes; 20 owns `LogConsole`; 21/22 own the table and
filter primitives (do not re-declare); 40 owns the 500-row read and the 3-read index.
Create/delete moving to `/services?project=` must land with the redirect, not after it.
