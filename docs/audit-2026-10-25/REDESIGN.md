# Target design — information architecture, surfaces and decisions

The 30 proposals agree on more than they disagree on. This page is the decision
record: the target route tree, the page-by-page diff, the resolved conflicts, and
the design principles the implementation must hold. Evidence and per-area detail
stay in `proposals/`; deletions are consolidated in `DELETE-LIST.md`, capabilities
in `NEW-FEATURES.md`, sequencing in `IMPLEMENTATION.md`.

## The product in one page

A self-hosted deploy console for an operator who is responsible for a small fleet.
The console's job is to answer, in this order:

1. **Is the platform working?** (state, not marketing)
2. **What needs me now?** (a decision queue, not a dashboard of numbers)
3. **What changed?** (runs, events, config)
4. **Where do I act?** (project → service → configuration; node → engine; network)
5. **Who can do what?** (capability-based gates, honest about limits)

The target console is smaller than today's: **79 pages → 52** (42 dashboard, 10
public/auth/setup). It is also more honest: every operation either calls an API or
is absent with a stated reason; every state has an exit; every fact has one owner.

## Target route tree

Six rail groups, twelve entries. A rail entry is a *place*, not a page: tabs are
URL state (`?tab=`), never local state.

```
Overview      ⌘K · Command center · Analytics
Workloads     Projects · Services · Deployments
Fleet         Nodes · Engine (Docker)
Network       Reachability · DNS
Operations    Inbox · Audit
Settings      Settings (hub: Account · Security · Sessions · Node · Users · Roles · Secrets · Integrations)
```

```
/                                  → redirect (session ? /dashboard : /auth/signin)
/auth/signin | forgot-password | reset-password | verify | error
/invite  /device  /manage/web-app
/setup?step=…                      six-step wizard, one route

/dashboard                         command center (queue + one-line state + change stream)
/analytics                         platform history (the only analytics page)

/projects                          list
/projects/[projectId]              tabs: Overview | Services | Deployments | Environments | Settings | Team
/projects/[projectId]/services     list (graph view: ?view=graph)
/projects/[projectId]/services/[serviceId]
                                   tabs: Overview | Deployments | Configuration | Logs
/projects/[projectId]/services/[serviceId]/configuration/{general,environment,network,provider}
/projects/[projectId]/environments
/projects/[projectId]/environments/[environmentId]   editor (pause/resume, clone, variables)
/projects/[projectId]/settings     sections: general, domains, danger zone
/projects/[projectId]/team

/services                          cross-project list
/deployments                       all scopes: ?project= &service= &env= &status=
/deployments/[deploymentId]        run detail (steps, logs, rollback, compare)

/nodes                             tabs: Fleet | Membership | Capacity
/nodes/join-requests               admission queue
/nodes/[nodeId]                    tabs: Overview | Capacity | Workloads | Settings

/docker                            overview
/docker/containers  /docker/containers/[containerId]?tab=
/docker/images      /docker/images/[imageId]?tab=
/docker/storage?kind=networks|volumes
/docker/logs  /docker/activity

/network                           Reachability: lanes, exposure, edge, lane records
/network/dns                       zones/records + providers tab (DNS/edge accounts)

/operations                        inbox (approvals + admissions + alerts)
/operations/audit                  raw immutable history
/operations/delivery               push channels (API exists; no UI today)

/settings                          hub
/settings/account  /settings/security  /settings/sessions
/settings/node  /settings/users  /settings/roles  /settings/secrets  /settings/integrations
```

## Route diff — every move, merge and deletion

Redirect with **308**, ordered specific → general, one hop. "Delete" means the
route stops existing; the target names where a bookmark lands.

| Current | Target | Action |
|---|---|---|
| `/` `(app)/page` marketing | `/` redirect | **delete**; `/` = session router |
| `/auth/signup` | `/auth/signin` | **delete** (server disables sign-up) |
| `/auth/me` | `/settings/account` | **delete** (duplicate account surface) |
| `/dashboard` | `/dashboard` | rewrite as queue + state + change stream |
| `/dashboard/analytics` | `/analytics` | keep; platform history only |
| `/dashboard/cluster` | `/nodes?tab=membership` | **delete** (cluster is a tab) |
| `/dashboard/nodes` | `/nodes` (+ Fleet/Membership/Capacity tabs) | rewrite |
| `/dashboard/nodes/capacity` | `/nodes` | **delete** (capacity column + node tab) |
| `/dashboard/nodes/diagnostics` | `/nodes` | **delete** (dissolved; join dialog + membership advanced) |
| `/dashboard/nodes/[nodeId]` | `/nodes/[nodeId]?tab=` | keep; four tabs |
| `/dashboard/network` | `/network` | rewrite as Reachability |
| `/dashboard/network/ingress` | `/network` | **delete** (merge) |
| `/dashboard/network/mesh` | `/nodes?tab=membership` | **delete** (merge) |
| `/dashboard/network/dns` | `/network/dns` | keep; zones/records + providers |
| `/dashboard/network/domains` | `/projects/[id]/settings` (domains) | **delete** (project owns domains) |
| `/dashboard/admin/providers/**` | `/settings/integrations` (Git) · `/network/dns?tab=providers` (DNS/edge) | **delete pages**; keep OAuth callback routes |
| `/dashboard/docker` | `/docker` | keep |
| `/dashboard/docker/containers` | `/docker/containers` | keep; add `[id]?tab=` |
| `/dashboard/docker/images` | `/docker/images` | keep; add `[id]?tab=`; flatten tags |
| `/dashboard/docker/networks` | `/docker/storage?kind=networks` | **merge** |
| `/dashboard/docker/volumes` | `/docker/storage?kind=volumes` | **merge** |
| `/dashboard/docker/shell` | — | **delete** (no PTY contract; honest terminal is a later feature) |
| `/dashboard/docker/logs` | `/docker/logs` | keep |
| `/dashboard/docker/activity` | `/docker/activity` | keep; swarm events live here |
| `/dashboard/projects` | `/projects` | rewrite list |
| `/dashboard/projects/[id]` | `/projects/[id]` | keep; six tabs |
| `/dashboard/projects/[id]/configuration` | `/projects/[id]/settings` | **merge** |
| `/dashboard/projects/[id]/configuration/environments/[envId]` | `/projects/[id]/environments/[envId]` | **move**; becomes the editor |
| `/dashboard/projects/[id]/environments` | same | keep |
| `/dashboard/projects/[id]/deployments` | `/deployments?project=` | **merge** |
| `/dashboard/projects/[id]/dependencies` | `/projects/[id]/services?view=graph` | **merge** |
| `/dashboard/projects/[id]/domains` | `/projects/[id]/settings` (domains) | **merge** |
| `/dashboard/projects/[id]/secrets` | `/projects/[id]/settings` | **delete** (nothing to manage) |
| `/dashboard/projects/[id]/team` | same | keep; "Add member", transfer |
| `/dashboard/projects/[id]/services/**` | same | keep; service tabs 6 → 4 |
| `…/services/[id]/monitoring` | `…/services/[id]` (overview) | **delete** |
| `…/services/[id]/previews` | `/deployments?service=` | **delete** |
| `…/services/[id]/configuration/preview` | — | **delete** (pipeline ignores it) |
| `…/services/[id]/deployments` | `/deployments?service=` | **merge** |
| `…/services/[id]/logs` | same | keep; one source (no Events tab) |
| `/dashboard/services` | `/services` | keep; server-filtered |
| `/dashboard/deployments` | `/deployments` | rewrite; add `[deploymentId]` |
| `/dashboard/settings` | `/settings` | keep; split hub |
| `/dashboard/settings/account` | `/settings/account` + security + sessions | split |
| `/dashboard/settings/approvals` | `/operations?type=approval` | **delete** (inbox) |
| `/dashboard/settings/audit` | `/operations/audit` | **move** |
| `/dashboard/settings/maintenance` | — | **delete** (disk → Engine, retention → env/service) |
| `/dashboard/settings/node` | `/settings/node` | keep; persisted-vs-running |
| `/dashboard/settings/{users,roles,secrets}` | same | keep; rewrite |
| — | `/settings/integrations` | **new** (Git providers) |
| — | `/operations` · `/operations/delivery` | **new** (inbox, delivery) |

Net: **79 → 52 pages (27 fewer)** — 36 routes removed or merged (including the
provider callback pages that move), 9 new detail/operations/settings routes added.
Every removed route redirects once.

## Surface targets

### Shell (31)
One route model, four projections (rail, breadcrumbs, ⌘K, titles) from
`routes/labels.ts` + `sections.ts`. Node scope moves to `?node=` and is shown in a
`ScopeBar`; the tree is pins + current project only; ⌘K is the sole search and
gains verbs. Focus mode, pins, recents. Delete `NodeScopePicker`, the rail search
button, `pathLabels`, the hand-written nav lists and the sidebar skeleton.

### Command center (32)
The first viewport is a **decision queue**, not a metrics wall: one state sentence
with its evidence, then the five highest-value attention items (owner, age,
action), then one merged change stream. Fleet presence is one line linking to
`/nodes`; node counts are not repeated. Delete the signal rail, fact chips,
`VitalsPanel`, `NeedsYou`, dashboard `MeshPulse` and the separate onboarding panel
(onboarding becomes the first-run band). Attention is server-owned
(`bff.attention`) with fingerprint/owner/snooze; until it lands, render the client
union with the controls disabled and the reason stated.

### Nodes (33, 34)
`/nodes` is the fleet: list with capacity column, membership tab (swarm quorum,
master, participation, mesh roster), capacity tab (ceiling vs reserved), and a
separate join-request queue. `/nodes/[id]` tabs: overview, capacity, workloads,
settings (drain/pause/promote/remove, labels). One `node-status.ts`
(`state` × `scheduling`), one identity helper, platform UUID canonical; swarm ids
redirect once. Delete capacity/diagnostics routes, the fake map, `MeshPulse`
duplicates, `NodesNav` (its job moves to the tabs), and the three presence models.

### Network (35, 36)
`/network` is Reachability: lane matrix (local/private/public), exposure preview,
edge status, lane records (derived, reconciler-owned), first-run chooser.
`/network/dns` owns zones/records and the DNS/edge providers tab. Domains belong to
the project (attach/verify/release). A lane gains `enabled`; `serve → pause →
resume` replaces `public: null`; teardown is the only destructive call and it is
typed. Delete the ingress/dns/domains pages, the duplicate nav, the exposure
booleans, and the false "Turn off".

### Docker (37)
Six destinations: overview, containers, images, storage (`?kind=`), logs, activity;
container/image detail are routes with `?tab=`. One `LogConsole`, one
`ConsoleSurface`, one `DOCKER_ACTIONS` registry. Delete create-container and all
fake image operations; build remove → prune → pull → create in that order (engine
already supports them; contracts are missing). Delete the shell route, volume
`Files` tab, events source, quick actions, and the 85vh overrides. Storage
mutations are not proposed until the engine contract has remove/prune.

### Projects (38, 39)
Six tabs: Overview, Services, Deployments, Environments, Settings, Team. Settings
is one page with anchored sections (general, domains, danger zone). Environments
get a real editor at `/environments/[envId]` (pause/resume, clone with manifest,
rules, variables). Team becomes "Add member" (no mail), with transfer ownership.
Delete secrets/dependencies/configuration/domains tabs and the paused dead end.
Dependencies become a Services graph view. All writes gated by `useProjectCan`.

### Services (40, 41)
Four tabs: Overview, Deployments, Configuration, Logs. Deploy is `Deploy to <env>`
with `?deploymentId` progress; `all` and custom environments disable until
`deployment.trigger` accepts `environmentId` — never default to production.
Scale, rollback, cancel, open URL, copy connection info. Configuration keeps four
routes with one section-form contract (sticky save, dirty guard, partial update,
schema-failure block, `service:update` gate). Delete monitoring, previews, preview
config, Events tab, duplicate Save buttons and the client-side project filter.

### Deployments (42)
One surface at three scopes with URL filters; `/deployments/[id]` is the canonical
run: steps, logs, duration, actor, commit, cancel/retry/rollback. Same-environment
rollback only (fix the cross-environment bug first). Delete the four run tables,
local selection, duplicated filter bars, and the deployment log copy inside service
Logs.

### Analytics (43)
One page, platform history; service health is a panel on the service overview. One
chart system (five kinds, fixed domains, units in the legend, `null` gaps, data
table + `ChartFrame`). URL range + compare; deploy markers; export. No alert button
until an evaluator exists. Delete the summary card (second success-rate
definition), telemetry/report cards, resource snapshot, `Sparkline` and the `1y`
range.

### Settings, users, roles (44, 45)
Settings splits into **Your account** (account, security, sessions/tokens) and
**This platform** (node, users, roles, secrets, integrations). One
`useSettingsAreas()` replaces three admin gates. Account gains password change,
2FA, session/device management, self-activity. Node config shows persisted vs
running. Users search/filter server-side; roles get a matrix and an effective-access
preview; destructive role changes require a consequence dialog. Delete maintenance,
the node identity block, `/auth/me`, and one-click role/2FA actions.

### Operations (46)
One inbox for approvals, admissions and alerts; audit stays raw; delivery exposes
the existing push channels with honest test results. Bell shows "N need you" until
a seen-watermark exists. No digest/escalation until events and a scheduler exist.

### Auth, setup, public (47, 48, 49)
Five auth routes on one `AuthShell` (main + h1 + code-based errors + safe
`redirectTo`); sign-up and `/auth/me` deleted. Setup is one six-step reducer with
draft/resume, preflight, claim token, explicit retry vs start-over, and verified
completion. The marketing landing is deleted: `/` routes by session; install
identity and liveness live in the sign-in footer. Invite/device/appliance share a
`PublicShell`. Delete the service worker and `/~offline` (nothing registers it;
push settings would be fake until it does).

### States (50)
One vocabulary: `PageFrame` (required iff a loader exists) and `ContentSkeleton`
for bodies; `RouteError`, `InlineError`, silent `Unavailable` for reads; mutation
errors inline. Header ownership: layout owns it only when it shells ≥2 sibling
routes. Delete `PageSkeleton` header bones, `PageLoadingState`, `PageErrorState`,
`QueryErrorBoundary` mount, the three 404s, nine pre-PPR loaders, and primitive
`role="status"`. Add one announcement channel.

## Cross-cutting decisions

| # | Decision | Replaces | Owner proposals |
|---|---|---|---|
| D1 | `Card` is the only surface; `data-surface="inset"` for the command center; three alphas; radius ×4 | `Panel`, 7 card alphas | 30 |
| D2 | One semantic colour module: five axes × six tones, channel accessors | two status tables, three env maps | 24 |
| D3 | One form contract (`FormField`, `SaveBar`, `useDirtyGuard`) on TanStack Form | RHF fork, `useSimpleForm`, 4 field forks | 21 |
| D4 | One list contract (`DataTableShell`, families A/B/C, URL state, server paging) | vendored data-table, 100-row windows | 22 |
| D5 | One action contract (`ActionDef`, confirm levels, step-up) | 6 dialogs, toast-first wrappers | 23 |
| D6 | One route-label table feeds rail, crumbs, palette, titles, shortcuts | `pathLabels`, 4 nav lists | 25, 31 |
| D7 | `PageFrame` required + `actions`/`badge`/`shape`; one state vocabulary | `PageSkeleton`, 4 error surfaces | 28, 50 |
| D8 | URL owns filters, selection, tabs, scope; component state only for edit buffers | local `useState` selections | 22, 25, 27 |
| D9 | One node model (`state` × `scheduling`), one identity, one quorum calculator | 3 presence models, 4 id formats | 33, 34 |
| D10 | One chart frame, semantic series colours, `null` gaps, text alternative | two near-identical purples, fake flat trend | 26, 43 |
| D11 | Phones read + decide; authoring routes refuse below 1024px with an escape hatch | desktop density transplanted | 27 |
| D12 | Deletion over addition: no surface that cannot complete its own job | 21 dead/duplicate surfaces | all |

## Conflicts resolved

- **Cluster: page, tab, or merge?** A tab. `Membership` is a Nodes tab (list page);
  the node workspace keeps Capacity/Workloads/Settings. The cluster and mesh
  routes are deleted, not kept as aliases.
- **Domains: Network or project?** Project. `/network/domains` and the project
  Domains tab both go; the project Settings section is the single owner, and
  verification is a sheet on that section. DNS zones/records remain platform.
- **Services: four routes or one mega-page?** Four routes with one form contract.
  A single page would recreate the per-card Save ambiguity at greater scale.
- **Docker: keep or fold into Nodes?** Keep `/docker`; the node scope is a filter,
  not an extra route. Folding it into Nodes would make the node page huge and lose
  the engine's object model.
- **Landing page: redesign or delete?** Delete. A private console's `/` is a router,
  not a pitch; install identity moves to the sign-in footer.
- **Command center: presence or queue?** Queue. Presence is one line and one link;
  the signal rail's information survives as a status line with the count.
- **Settings: one page or section routes?** Account gets three routes (it has three
  jobs); platform settings stay one page per job. Users/roles remain pages.
- **Scan/probe tooling**: no fake charts, no fabricated coordinates, no synthetic
  progress. A missing read renders `unavailable`, never zero.

## What this deliberately does not do

- No new top-level product area, no second shell, no marketing surface.
- No SSO/SCIM, no scheduled deploys, no alert engine, no digest, no terminal, no
  offline mutation queue, no real topology map — each needs a contract or a
  scheduler that does not exist, and shipping a shell for it is the failure mode
  this audit is fixing.
- No mobile authoring of configuration, setup, roles or terminal.
- No new dependency for charts, states, storage or formatting.
