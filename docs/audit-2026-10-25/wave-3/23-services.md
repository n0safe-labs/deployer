# 23 — Services: list and workspace

**Position.** Wave 2 landed the route cut: Monitoring, Previews and Configuration →
Previews are gone, `?env=` survives section links, deploy no longer defaults
(`resolveDeployTarget`, `environmentId` on trigger), the double chrome is gone, and
Configuration has one dirty-guarded save bar. What remains is a resource-shaped page:
five badges, a tab that is not a route, an Overview of four glass cards that omits the
replicas it already counts, and scale and a durable deploy result with no UI. Paths
are under `apps/web/src/app/dashboard/projects/[projectId]/services/` unless stated.

## 1. Modern direction — the run sheet

**One workload, one environment, one sentence.** The page is an on-call run sheet,
not a resource dashboard: the first viewport answers "what is running, where does it
answer, what do I do next" without scrolling.

- **Masthead, not a card stack.** Eyebrow is the project trail, title 28px, then one
  evidence line at 13px with mono `tabular-nums`: `● Running · 3/3 healthy · v1.4.2
  a91f30c · web-api.acme.example · 12m ago by ana`. Delete the five badges and the
  second meta row; state is a sentence, its reason in `title`, never colour alone.
- **Scope lock, not a filter.** `?env=` is a labelled chip in the masthead, and every
  scoped surface re-labels when it changes. `All environments` is a read-only compare
  scope: actions needing one target collapse to `Choose environment…`. Default to the
  environment of the newest run when one exists — a stated choice, not a silent one.
- **Hairline ledger.** Overview is two columns separated by 1px rules: left = state,
  running run, replicas; right = recent runs, activity, dependencies/sub-services.
  Cards only for objects with their own actions (a run, a replica group), never for a
  field.
- **Density.** 32px rows; replicas as a compact table (name, health, CPU, MEM,
  restarts, age) with a right-aligned `Scale` action; numbers mono, labels small caps,
  no zebra, no shadows above 1px.
- **Colour is state only.** Environment identity gets a branch icon plus text. Amber
  only for inherited sub-service config, red only for failed/critical. Running is a
  pulsing dot that is static under `motion-reduce`.
- **One action cluster.** `[Deploy to qa] [Scale…] [⋯]`; overflow = Copy connection
  info, Open URL, Roll back…, Switch off…, Delete service…. Switch-off gains a
  confirmation because it stops a workload; today it flips with no prompt.
- **Mobile.** Masthead wraps to three lines (name+state, URL, revision); strip scrolls
  with `aria-current` visible; one sticky bottom bar holds Deploy and overflow; the
  ledger is single-column and replicas become cards. No 6-column table at 375px.

## 2. Page organisation

| Route | Job | Change |
|---|---|---|
| `/projects/[p]/services` | find a service here; create; delete | keep; paged read, row menu |
| `/projects/[p]/services/[s]` | what runs in `?env=`, and the next action | keep; rebuild as run sheet |
| `…/[s]/logs` | tail a replica or a run's build | keep; one source, URL state |
| `…/[s]/configuration/{general,provider,environment,network}` | change the service | keep; internals belong to slice 24 |
| `/deployments?service=&environment=` | every run of this service | keep; make the filter real |
| `/services` | find a service across projects | keep; server filter + paging |

**Three tabs, plus an outbound link.** Target strip: `Overview · Logs ·
Configuration`, then a separate `Deployments ↗`. The current fourth tab is not a
route: `service-section.ts:11-16` lists it, `service-section-nav.tsx:82-94`
special-cases it to `/deployments?...`, it can never be active, it drops `?env=`, and
`/deployments` ignores `service` (`apps/web/src/app/dashboard/deployments/deployments-view.tsx:211-221`
filters only search/status/environment). A tab that leaves the namespace and shows
the wrong rows is not a tab. Three is the honest count; history stays one click away
from Overview and the overflow.

**Previews are runs, not a surface.** Both preview routes already redirect. A preview
run is a Deployment row with `environment: preview`; the only remaining preview job
is promote, which belongs to the run detail and returns to Deployments as a filter
when a create/expire lifecycle exists. `useServicePreviews` survives solely to count
rows in the delete dialog.

**Logs and Deployments are links, not copies.** Run detail, retry, cancel and
rollback semantics stay with slice 25. The workspace owns only the deep links:
`?deploymentId=` into the run, `?source=deployment` into the log console.

## 3. Destructive actions

| Remove | Evidence | Replacement / prerequisite |
|---|---|---|
| `deployments` in `SERVICE_SECTIONS` + nav branch | `service-section.ts:11-16`; `service-section-nav.tsx:82-94` | `Deployments ↗` in the masthead + "All deployments" on Overview; fix `/deployments?service=` first |
| Logs `Output/Events` tablist, `service-events-tab.tsx`, `tab` `useState` | `logs/logs-view.tsx:34-49`, `:111-146` | one source; the run timeline stays in the run detail (25) |
| `StatStrip` on `/services` and its four derived numbers | `apps/web/src/app/dashboard/services/services-view.tsx:204-230`; apps/web AGENTS top-KPI rule | one count line in the table caption |
| Header badge pile + second meta row | `_components/service-detail-layout-inner.tsx:331-415` | one status sentence + one `Redeploy needed` chip |
| Overview `SubServiceBanner` (third marker) | `service-overview-view.tsx:267-274`, `:482-524` vs header `:324-344`, `:416-421` | one masthead line |
| Global 100-row client filter on `/services` | `services-view.tsx:64`, `:99-113` | server filter + paging, or an explicit "first N of M" |
| Layout-wide env switcher on Configuration | `service-detail-layout-inner.tsx:426-432`; that page ignores `?env=` | render it only on scoped segments |
| Hiding `Configuration` from read-only roles | `service-section-nav.tsx:66-69` | show the tab; slice 24 renders it read-only with `ProjectViewerNote` |
| 500-row global container read filtered in the browser | `service-detail-layout-inner.tsx:116-118`, `:256-260` | `docker.containers.list` accepts `serviceId`; filter server-side |

Deletion order matters: make `/deployments` read `?service=` before the tab goes.

## 4. New features & actions

| # | Capability | Value | Surface | Data / API | Effort | Depends on |
|---|---|---|---|---|---|---|
| 1 | Deploy picker + confirm | Names the target before shipping; no default | Masthead | `deployment.trigger` with `environmentId` (landed); env links | S | — |
| 2 | Live run ribbon | Queued → building → success is visible and cancellable without leaving | Masthead | newest scoped run + `deployment.cancel` + `?deploymentId=` | M | 25 reads `deploymentId` |
| 3 | Scale replicas | FEAT-034 shipped, no UI calls it | Overflow `Scale…` | `deployment.scale` 0–100, `useScaleService()` unused | S | live swarm service; 409 copy |
| 4 | Copy connection info | Paste-ready handoff for an incident or teammate | Overflow | service read: id, name, env, URL, port, health path | S | — |
| 5 | Activity timeline | One place for deploy/scale/rollback/switch events | Overview right | deployment rows now; `streamService` later | M | 12/20 vocabulary |
| 6 | Replicas ledger | Who is serving, and what a scale would change | Overview left | `docker.containers.list` with server `serviceId` filter | M | cross-node fan-out; no node column in the schema today |
| 7 | Shareable logs | A log view is a URL, and env is visible | Logs | `?source=&deploymentId=&replicaId=&env=` already declared | M | 20 LogConsole |
| 8 | Preview runs + promote | Previews stop being a dead surface | Deployments filter + run detail | `listServicePreviews`, `promoteServicePreview` | S | no create/expire API; no fake |

## 5. Implementation plan

**Phase 1 — scope and masthead (1, 3-tab strip).** Delete the `deployments` section
and its nav branch; add `Deployments ↗`; render the env switcher only on overview and
logs; stop hiding Configuration from readers; extract `ServiceHeader` out of
`service-detail-layout-inner.tsx:282-460` and collapse the five badges into the
evidence line. Update `service-section.test.ts`. Accept: three tabs, each with a real
destination, `aria-current`, and `?env=` preserved; a viewer sees Configuration.

**Phase 2 — the deploy loop (1, 2).** `ServiceDeployMenu` owns the target picker and
confirmation; on `all` the label is `Choose environment…` and no request is sent.
Thread the returned id into a masthead ribbon that shows `View run` and `Cancel`
until terminal. Add `service` to `deployments-view.tsx`'s filter input (server-side)
and keep `deploymentId` as the open-run state. Accept: pressing Deploy with `all`
opens the picker, never production; the toast is replaced by the ribbon; the run is
one click away and does not navigate.

**Phase 3 — Overview ledger (5, 6).** Replace the four cards with the two-column
ledger; move the replica query to a server `serviceId` filter; add the activity
timeline from the same scoped run list (no new endpoint); remove the duplicate
sub-service banner. Accept: replicas show CPU/MEM/restarts/age; activity lists the
last five events with actor and relative time; no card repeats a header fact.

**Phase 4 — actions (3, 4).** Add `Scale…` calling `useScaleService`, showing desired
vs running and mapping 409 to a stated reason; add `Copy connection info`; move the
active switch into the overflow as `Switch off…` with confirmation and an explicit
"stops replicas" note. Accept: scale updates the running count without a reload;
with no swarm service the dialog is disabled and says why; copied text is correct.

**Phase 5 — list and logs (7, plus list debt).** `/services` gets a server project
filter and paging (or a stated window); the project list pages too; "Latest
deployment" comes from a per-service scoped read rather than a 50/100-row page. Read
`logs/route.info.ts:10-15` as the state; drop the Events tab; add the environment
column. Accept: the 101st service is reachable; a log URL reproduces source, replica
and deployment after reload.

**Phase 6 — fallbacks.** Every service page passes `fallback:` to `page()`; today
none do, so the content area is blank on a cold load (`apps/web/src/lib/server/loader.tsx:218`).
Accept: each tab streams into a frame with the right height.

## 6. Acceptance criteria

1. The workspace strip has exactly three tabs; `Deployments ↗` is outside the
   tablist, opens `/deployments?service=<id>&environment=<env>`, and that page shows
   only this service's runs.
2. With `?env=all` the deploy control opens a picker and sends nothing; with `?env=qa`
   it reads `Deploy to qa` and sends `environmentId` for qa. No path produces a
   production target from a non-production selection.
3. After a trigger the masthead shows the returned run with `View run` and `Cancel`
   until terminal; `View run` opens that id, not the newest row.
4. Overview shows a replicas ledger with CPU, memory, restarts, started-at and a
   `Scale…` action; with no live swarm service the action states the reason.
5. Activity lists deploy/scale/rollback/switch events newest-first with relative time
   and actor, and an empty state that distinguishes "no events" from "not loaded".
6. Logs read `?source=&deploymentId=&replicaId=&env=`; there is no Output/Events
   control; a shared URL reproduces the view after reload and the env is visible.
7. A read-only project role sees Overview, Logs and Configuration; Configuration is
   read-only with the viewer note, not missing.
8. A project with more than 100 services can reach every service, and the list states
   its window. Every service page passes a `fallback` frame.
9. `/services` has no top stat strip and no client-side project filter over a global
   page; the count is in the table caption.

## Cross-slice notes

- **20/42 (logs/console):** the shareable-log work is only URL state and the env
  column; do not add a second console. One `LogConsole` owns the toolbar and levels.
- **24 (configuration):** the masthead must not grow a second save path. Section
  forms, dirty guard and the `service:update` gate stay there; 23 only links to them.
- **25 (deployments):** `?service=` and `?deploymentId=`, the run detail and rollback
  semantics are 25's. This slice depends on 25 honouring the filter; it must not
  re-implement a run list.
- **06 (data display):** the ledger, replica table and activity rows should consume
  the canonical primitives rather than a service-local table.
- **12/20 (activity vocabulary):** use one event type for the timeline so the command
  center's change stream and this page cannot disagree.
- **43 (analytics):** no charts here. "Now" is the run sheet; trends are Analytics.
- **API gaps named, not faked:** no create/expire preview, no service-level restart,
  no node column on containers, no server filter for custom env names
  (`deployment.list` accepts only the legacy enum). Each stays disabled with its reason.
