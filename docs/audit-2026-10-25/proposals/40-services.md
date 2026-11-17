# 40 — Services (list + workspace) redesign

## Verdict

The service workspace is organised as six equal tabs, but only four of them are
jobs. Monitoring is a point-in-time container table that Overview already half
shows; Previews cannot be created and cannot be cleaned up; and "Activity" is
really Logs, sharing its name with the deployment event feed. The result is a
workspace where the operator visits tabs to discover that the answer was on
another one.

The deploy action is the inverse problem: the most consequential control in the
slice has no visible target and silently resolves to production for `all` and
for every project-defined environment name (`S8-01`). Header, tabs, deploy,
overview and previews must be redesigned together, because the target
information architecture is what makes a safe deploy button possible.

Target feeling: a control room for **one workload in one environment** — what is
running, where it answers, and the single button that ships a new version.

## Target design

**Job of the area:** pick a service, see its current state in a chosen
environment, and deploy / roll back / scale it without leaving the page.

```
Projects / acme / web-api                  [qa ▾]  [Deploy to qa]  [⋯]
web-api  ● Running   api   3/3 healthy   v1.4.2 (a91f30c)
URL https://web-api.acme.example ↗     Last deploy 12m ago by ana · success
─────────────────────────────────────────────────────────────────────────
Overview │ Deployments │ Logs │ Configuration
─────────────────────────────────────────────────────────────────────────
  Status                          Replicas (env: qa)
  state · health probe · port     name · status · cpu · mem · restarts
  [Run 1 running: 42s · View · Cancel]
  Recent runs (3)                              All deployments →
  Dependencies (2)
```

Mobile: identity line wraps to three rows (name+status, URL, last deploy); the
tab strip scrolls horizontally with `aria-current` visible; env picker and the
primary action move into a sticky action bar; the replicas table collapses to
cards (guardrail 8). No bulk or 9-column action is offered on a phone.

### Page inventory

| Current | Target | Action |
|---|---|---|
| `services/page.tsx` (`serviceEndpoints.list` global 100) | project-scoped, paged list | keep route, fix read |
| `[serviceId]/page.tsx` (Overview) | Overview: status + replicas + recent runs + dependencies | keep, absorb Monitoring |
| `[serviceId]/deployments/**` | Deployments: runs, detail, rollback, cancel, preview grouping | keep |
| `[serviceId]/logs/**` | Logs: live tail, `?source=replica\|deployment` | keep, drop Events tab |
| `[serviceId]/monitoring/**` | — | **delete** |
| `[serviceId]/previews/**` | — | **delete** |
| `[serviceId]/configuration/preview/**` | — | **delete** |
| `[serviceId]/configuration/{general,provider,environment,network}` | one Configuration route, 4 sections | keep route, internals owned by slice 41 |
| `[serviceId]/configuration/page.tsx` redirect | redirect to General | keep |

The tab list shrinks from six to four. A tab is a route (guardrail 6); the
environment is not a tab, it is `?env=` on the routes that consume it.

### Component inventory

- **Reuse:** `PageHeader`, `StatusBadge`, `ServiceUrl`, `IdChip`,
  `ScopedSectionNav`, `RelativeTime`, `EmptyState`/`FilteredEmptyState`,
  `ServiceDetailSkeleton`.
- **Extract:** `ServiceHeader` (presentational) out of
  `service-detail-layout-inner.tsx:282-455`; `useServiceRuns` (one query key for
  header, overview, deployments); `ServiceDeployMenu` owning the deploy dialog
  and progress chip.
- **Delete:** `service-events-tab.tsx` (timeline belongs to the run detail),
  `loading.tsx` header bones (S8-11), the `StatStrip` on the services list (it
  duplicates the table and violates the repo's top-KPI rule), the duplicated
  skeleton copy.
- **Merge:** `service-config-subnav.tsx:61-88` into `ScopedSectionNav` so both
  navs get `aria-current` and keyboard semantics (it emits none today, 08
  scorecard "Access").

## Relationship to neighbouring surfaces

- **Deployments (project/global):** owns run history and the closed loop. The
  service Deployments tab is the same list filtered by service; a run is
  addressable by `?deploymentId=` (09-01, `deployments/route.info.ts` has params
  only). Deploy lands there.
- **Logs:** one `LogConsole` primitive (slice 42). The service tab is the live
  tail; a run's build/deploy output lives in the run detail. The "Events" panes
  (`logs/logs-view.tsx:49`) are the run timeline, not logs.
- **Monitoring:** "now" belongs to Overview; trends belong to project Analytics
  (slice 43). A service tab that shows neither is deleted.
- **Configuration:** one route, sectioned (slice 41). The env switcher is not
  rendered on it, because the page ignores `env` (S8-08).
- **Previews:** preview runs already appear in Deployments with their own group
  (`deployments-view.tsx:196`). When a preview lifecycle
  exists, it returns as a Deployments filter + "Create preview", not a tab.

## Deploy action contract

1. **Target.** `?env=` names it. `all` or an unknown value disables the button;
   the label reads `Deploy to qa`. Never substitute a default (S8-01).
2. **Options.** Only environments enabled for this service
   (`_utils/service-header.ts:156-165`). A paused environment is listed disabled
   with `Resume it in Environments` (P02).
3. **Representability.** The trigger contract accepts only
   `development|preview|production|staging`
   (`packages/contracts/runtime/modules/deployment/crud.ts:99`). A custom `qa`
   cannot be sent today: show it disabled ("Deploy target not supported by the
   API yet"), not coerced. Required API change: `environmentId` on
   `deployment.trigger`; until it lands, the project Deployments dialog has the
   same limitation (P01) and must say so.
4. **Confirm.** A dialog naming service, environment, branch/commit from the
   saved service, and the fact that this is not a rollback. No deploy from a
   keyboard shortcut.
5. **Progress.** `trigger` returns `deploymentId`. Toast with a `View run`
   action; header shows `Queued · a91f30c · View · Cancel` until terminal, and
   the page does not navigate.
6. **Cancel** is first-class wherever a run is cancellable — the header chip and
   the Deployments row (09-05), using `deployment.cancel`.
7. **Switched off** services: Deploy disabled with `Switch service on` as the
   action; the active toggle is not a dead switch (guardrail 3).

## Destructive actions

| Delete | Evidence | Why / prerequisite |
|---|---|---|
| `monitoring/` route, view, `route.info.ts` | `monitoring-view.tsx:112-115`, `:176-183`, `:241-246`; S8-16 | Duplicate of Overview's container state, frozen snapshot, no refresh. Move the replicas table to Overview; do not re-add a tab for charts. |
| `previews/` route, view, `route.info.ts` | `previews-view.tsx:95-103`, `:120-125`, `:234-331`; S8-14 | List-only over a 50-deployment window; no create/delete/expire. Preview runs remain browsable in Deployments. |
| `configuration/preview/` | `preview-view.tsx:41-56`, `:153-161`; S8-15 | POC the pipeline does not read; free-text service ids. Remove with the Previews tab or the two keep contradicting each other. |
| `logs/_components/service-events-tab.tsx` + the Output/Events `useState` | `logs-view.tsx:49`, S8-09/S8-17 | Events are the run's timeline; the run detail already owns it. Logs becomes one source of truth. |
| `services/[serviceId]/loading.tsx` header/nav bones | `loading.tsx:11-20`; S8-11 | Renders inside the layout that already paints the header; every tab switch flashes double chrome. Keep one skeleton. |
| Services-list `StatStrip` | `services-view.tsx:308-332`; apps/web/AGENTS.md top-KPI rule | Three numbers the table already contains, above the only interactive area. |
| Client-side project filter over a global page | `services-view.tsx:113`, `page.tsx:31-34`; S8-03/P09 | Replace with server filter + paging; until then show "first 100 of N" — never an empty project. |

Risk: deleting Previews removes the only "promote" control. Do it only when
Deployments lists preview runs with a URL (it already groups them) and the
promote mutation has a documented owner (slice 42) — or drop promote with the
surface.

## New features & actions

| # | Capability | Value | Surface | Data / API | Effort | Depends on |
|---|---|---|---|---|---|---|
| 1 | Deploy to env picker + confirm + progress + cancel | Removes the silent production default; makes the primary action auditable | Header | `deployment.trigger` (exists), `?deploymentId=` on Deployments | M | API `environmentId` for custom envs |
| 2 | Rollback to previous success | Already implemented, buried in a dropdown | Header overflow + run detail | `deployment.rollback`, `rollbackPair` (exists) | S | — |
| 3 | Scale replicas | The API shipped (FEAT-034) but no UI calls it | Header overflow `Scale…` | `deployment.scale` 0–100 (crud.ts:430-466); unused `useScaleService` (hooks.ts:171-176) | S | Live swarm service; map 409 to a reason |
| 4 | Open URL | One click from state to proof | Header meta line | `ServiceUrl` (exists) | S | — |
| 5 | Copy connection info | Paste-ready handoff (id, URL, port, envs) for an incident or a teammate | Header overflow | Existing reads; no API | S | — |
| 6 | Service activity timeline | One place to see deploy/scale/rollback/status events | Overview | `deployment.streamService` + deployment rows | M | Slice 42 event vocabulary |
| 7 | Cancel running deploy | Now only in a dropdown and only on the Deployments tab | Header chip + run row | `deployment.cancel` (exists) | S | — |
| 8 | Restart | Requested, but no service-level restart exists | Header overflow, disabled | `deployment.retry` retries one run; there is no container restart | — | **Absent until API exists.** "Redeploy latest source" is the honest restart story; do not add a fake. |

## Implementation plan

**Phase 1 — no-default deploy (S8-01, S8-07).**
`service-actions.tsx:98-103` returns `null` unless the env is a single
representable value; button label and dialog show it; `trigger` result threads
into a header progress chip and toast action; add `deploymentId` to
`deployments/route.info.ts` search and select it. Accept: pressing Deploy with
`all` does nothing and says why; the queued run is reachable in one click.

**Phase 2 — delete dead surfaces.**
Remove `monitoring/`, `previews/`, `configuration/preview/`,
`service-events-tab.tsx`, the list `StatStrip`, and `loading.tsx`; update
`service-section.ts:10-17`, `service-section-nav.tsx:39-45`,
`service-config-subnav.tsx:20-51`; run `dr:build`; add redirects from deleted
paths to the service root. Accept: no route in the tab strip has an empty or
inert destination.

**Phase 3 — shell and state (S8-08, S8-10, S8-11).**
Extract `ServiceHeader`; move the active toggle into the overflow as
`Switch off…` with confirmation; make `ServiceSectionNav` merge the current
search into every link; pass `PageFrame` fallbacks on the four pages. Accept:
environment survives tab changes; reload keeps tab and env; no inherited chrome.

**Phase 4 — list (S8-03) + capabilities.**
Send `projectId` to `serviceEndpoints.list`, page or report the window; replace
`Open|Delete` with a row action menu; add `Scale…`, `Copy connection info`,
`Open URL`; source "Latest deployment" from the service's own latest run, not
the project's 50. Accept: a project's 101st service is reachable; "Never
deployed" is never shown for a service with runs outside the window.

**Phase 5 — logs.**
Read `logs/route.info.ts:12-17` instead of `useState`; delete the Events tab;
one `source` control; add the environment column. Accept: a log view is
shareable by URL and the Output/Events choice survives refresh.

## Acceptance criteria

1. With `?env=all` (or no env) the Deploy control is disabled, names the reason,
   and no request is sent; with `?env=qa` it either targets qa or is disabled as
   unsupported — never production.
2. After a successful trigger the header shows the returned run with `View` and
   `Cancel`; `View` opens that exact deployment, not the newest.
3. The service tab strip has exactly four sections, each with a real
   destination, `aria-current`, and `?env=` preserved.
4. Monitoring, Previews and Configuration → Previews paths redirect; preview
   runs are still visible in Deployments.
5. Scale writes `deployment.scale` and reports the resulting running replicas;
   with no swarm service the action is present-disabled or maps 409 to a stated
   reason.
6. A project with more than 100 services can reach every service from the list,
   and the count line states the window.

## Open questions

- Does `deployment.trigger` accept a project environment id, or must the legacy
  four-value enum remain? This one answer decides whether custom `qa` can ever
  be a deploy target (S8-01/P01).
- Is the service activity timeline the same feed as the deployment events, or a
  separate audit stream? If separate, Overview is not the owner.
- Does "Open URL" prefer the recorded `domainUrl` or the lane host when both
  exist? Today the header prefers the run's domain and falls back to lanes; keep
  that and never show two URLs.
- Who owns "Promote preview" after the Previews tab is deleted — the run detail,
  or nowhere until the preview lifecycle ships?
