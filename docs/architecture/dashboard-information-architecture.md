# Dashboard information architecture

Status: written for the graph-first console. Verified by reading the routes and sources in
`apps/dashboard/src` on 2026-11-25; nothing here was checked in a browser. Where a claim depends on
runtime behaviour it says so.

> **Revised 2026-11-26: the model is now a tree of groups and services.** This document describes
> the dashboard's information architecture for the one-level model it shows today (organization,
> projects, services). Read "project" below as "a top-level group" and "organization" as "the root
> group". What changes under the tree (`deployer-model.html`): nested groups in the navigation and
> the breadcrumb; environments are a lens over the tree and a declaration on groups, not a level or a
> page container; a service page lists instances per environment; exposure is a distance up the tree;
> boundaries replace the project network; shared services are services exposed to an ancestor.
> The routes, tabs, CRUD matrix and search design below stay valid for one level; extend them with
> the group node kind and path addresses when the tree is built (see Phase E of
> `docs/dashboard-infra-first-rework-prompt.md`).

The one idea: **one model, many views**. Every screen is a view of, or an editor for, a node or an
edge of the infrastructure graph. The graph page, entity pages, lists, inspectors, search and the
command palette must agree. A preview is a mode on a service, never an environment.

## 1. Vocabulary

| Thing | Word in the product | Where it lives |
|---|---|---|
| The whole company | Organization | root of the graph |
| A group of services shipped together | Project | child of the organization |
| A long-lived place a service runs | Environment | child of a project; `production`, `staging`, `development`, `custom` |
| One deployable thing | Service | child of an environment (an instance) or of a project (not deployed yet) |
| Several processes in one image | Component / process | inside a service |
| A request path | Route → router → (load balancer) → service | edges `routes` |
| A name a consumer uses | Binding / alias | edge `binds` |
| A change being previewed | Preview deployment | child of the service instance it was cut from |
| Something the company does not run | External API | child of the organization, scope `external` |
| The platform itself | `_internal` project | child of the organization, hidden unless `g _` |

Containment is **not** an edge. Edges are connections. Every edge that crosses an environment, a
project, or the platform boundary is a crossing and is surfaced as such.

## 2. Target hierarchy

```
Organization
├── Infrastructure            the graph: the home screen
├── Projects                  list → project
│   └── Project
│       ├── Overview           a small graph of this project + findings + recent events
│       ├── Environments      list → environment
│       │   ├── instances, domains, variables, releases, health, metrics
│       ├── Services          list → service
│       │   └── Service
│       │       ├── Overview, Components & ports, Dependencies, Runtime & placement,
│       │       │   Variables, Build, Health, Logs, Metrics, Previews (policy), History
│       ├── Network & routing  routers, LBs, middlewares, request tracer, policies, ports
│       ├── Tools, Databases, Jobs
│       ├── Domains & certificates
│       ├── Previews          deployment list; a preview is a mode, not a tab-level environment
│       ├── Monitoring, Activity, People, Settings
├── Shared services           global services, per-project grants, consumers
├── Providers & integrations  git, DNS, registries, cloud, notifications
├── Network                   lanes, DNS, certificates, tunnels, map
├── Fleet                     nodes, containers, networks, images, volumes, events, membership
├── Releases                  queue, previews, insights
├── People & access           users, roles, invitations, keys, audit, review
├── Usage & billing
├── Settings
└── Platform `_internal`      hidden; `g _` and a deep link only
```

Rail order implemented in `src/lib/nav.ts`: Infrastructure (`g m`), Projects (`g p`), Shared
services (`g h`), Releases (`g r`), Fleet (`g f`), Network (`g n`), Board (`g b`), then Access and
Settings. Infrastructure is first because it is the model; Board remains a departure board for
"what is moving now" and is no longer the only way in.

## 3. Route map

Legend: **View** = which node/edge kind; **Data** R = real contract, M = mock/preview; **CRUD**
C/R/U/D/W = create, read, update, delete, watch. "Keep" means keep the route, possibly moving its
tab. "Merge" means the screen survives as a tab of another route.

### Organization

| Route | View | Data | CRUD | Decision |
|---|---|---|---|---|
| `/infrastructure` | whole graph | R snapshot + M topology/previews | C R U D W | **Keep, home.** Inspector, actions, URL state |
| `/` | Board (releases in motion) | R | R W | Keep as Board, `g b`; link "Infrastructure" from it |
| `/shared` | global services, grants | M + real projects | C R U D | Keep; rail item |
| `/services` | all services across projects | R | R U W | Keep; palette entry "All services" || `/projects` | project nodes | R | C R U D | Keep |
| `/projects/templates` | templates | M | R | Keep; catalogue is preview |
| `/projects/templates/[templateId]` | one template | M | R | Keep |
| `/projects/_internal` | platform project | R containers + M links | R W | Keep, hidden; `g _` |
| `/projects/_internal/[service]` | one platform service | R + M processes | R W | Keep, hidden |
| `/network` | lanes, DNS summary, exposure | R + M | R | Keep |
| `/network/dns` | DNS zones/records | R | R | Keep |
| `/network/certificates` | certificates | M | R | Keep, labelled |
| `/network/tunnels` | public lane | R + M | R U | Keep; the tunnel is platform-owned, do not delete |
| `/fleet` | nodes and health | R | R W | Keep |
| `/fleet/nodes/[nodeId]` | one node | R | R U | Keep |
| `/fleet/containers`, `.../[containerId]` | containers and processes | R + M tabs | R U | Keep |
| `/fleet/services`, `.../[serviceName]` | swarm services | M | R | Keep, labelled |
| `/fleet/networks`, `/volumes`, `/images` | docker objects | M/R | R | Keep |
| `/fleet/events`, `/activity`, `/admissions`, `/membership` | fleet events, join | R/M | R U | Keep |
| `/releases` | release edges (deploys) | R | C R U W | Keep |
| `/releases/[releaseId]` | one release | R | R U | Keep |
| `/releases/queue` | waiting releases | M | R | Keep, labelled |
| `/releases/previews` | preview deployments across projects | M + R | R U | Keep; must read preview-mode store |
| `/releases/insights` | release statistics | M | R | Keep, labelled |
| `/access` and tabs (`users`, `roles`, `invitations`, `keys`, `audit`, `review`) | people and grants | R/M | C R U D | Keep |
| `/settings` and tabs (`account`, `node`, `alerts`, `preferences`, `secrets`, `registries`, `usage`, `metering`, `integrations/*`) | platform settings | R/M | R U D | Keep |
| `/inbox`, `/inbox/incidents` | notifications | R | R U | Keep |

### Project

| Route | View | Data | CRUD | Decision |
|---|---|---|---|---|
| `/projects/[projectId]` | services of the project | R | C R U D | Keep as **Services**; add a project mini-graph on top |
| `.../environments` | environment nodes | R | C R U D | Keep |
| `.../environments/[environmentId]` | one environment | R + M variables | R U | Keep; add "Show in graph" |
| `.../environments/compare` | promotion between environments | M | R | Keep, labelled |
| `.../environments/groups` | variable groups | M | C R U D | Keep, labelled |
| `.../dependencies` | bindings between services | M + R | C R U D | Keep; merge its graph into project Overview |
| `.../network` | project network | M | R U | Keep; tabs: addressing, bindings, reachability, policies, exposure, map |
| `.../routing` | routers, LBs, middlewares, tracer | M | C R U D | Keep; this is the Network & routing screen |
| `.../tools` | tool installs | M | C R U D | Keep |
| `.../databases`, `.../[databaseId]` | database services | M + R | C R U D | Keep; database is a service kind, so the inspector and graph must agree |
| `.../domains` | domain nodes | R | C R U D | Keep |
| `.../ssl` | certificates per project | M | R | Keep, labelled |
| `.../jobs` | job services | M | C R U D | Keep, labelled |
| `.../previews` | preview deployments | M (preview-mode) | R U D | Keep; this is the project preview overview |
| `.../previews/[previewId]` | one preview deployment | M | R U D | Keep; repoint, re-evaluate, destroy |
| `.../monitoring` | metrics and alerts | M + R | R | Keep, labelled |
| `.../activity` | events under the project | M + R | R | Keep |
| `.../members` | people | R | C R U D | Keep |
| `.../settings` | project settings | R | R U D | Keep |
| `.../import` | compose import and split | M | C R | Keep; must emit bindings through the same model |
| `.../git` | — | — | — | **Never built. Do not add a tab.** Git lives on the service and in integrations |

### Service

| Route | View | Data | CRUD | Decision |
|---|---|---|---|---|
| `.../services/[serviceId]` | one service instance | R + M impact | R U D W | Keep; add "Show project in graph" |
| `.../components` | components and processes | M | R U | Keep, labelled |
| `.../ports` | ports, processes, bindings | M | C R U D | Keep |
| `.../runtime` | replicas, placement, rollout | M | R U | Keep, labelled |
| `.../variables` | variables and secrets | M + R | C R U D | Keep |
| `.../build` | build settings and logs | M + R | R U | Keep |
| `.../health` | checks | M | R | Keep, labelled |
| `.../logs` | logs | R/M | R W | Keep |
| `.../metrics` | metrics | M | R | Keep, labelled |
| `.../previews` | the service's preview **policy** | M (preview-mode) | R U | Keep; this is the policy editor |
| `.../history` | revisions, manifest, drift | M | R | Keep, labelled |

### Removed or merged

| Thing | Why |
|---|---|
| Old env-style previews (`domains/previews/**`, `.../previews/[previewId]/_components/preview-tabs*`) | A preview is a deployment on a service. Dead code, not a route. Remove once imports are zero |
| `/notifications` | Folder has `loading.tsx` and `error.tsx` but no `page.tsx`, and nothing links to it. Remove the folder or build the page; do not add a nav entry |
| `settings/status-page`, `projects/[projectId]/git` | Never existed. Do not invent tabs for them |
| Top-level `/services` as a *section* | The route stays, but it is a cross-project index reached from the palette/Board, not a rail section |

## 4. Node inspector (the shared building block)

One inspector, mounted in the Infrastructure side panel (and reusable as a page column):

1. **Breadcrumb**: `breadcrumb(graph, id)`; each ancestor is a button that focuses it.
2. **Header**: kind icon, label, status word + shape, the page link (`Open page`).
3. **Facts**: `KeyValueList` from `node.meta`, plus scope and environment word.
4. **Actions**: rendered from `domains/infra/actions.ts` — `Open page`, `Add <child>`, `Start/Stop`,
   `Edit`, and `Delete` (preview-owned) or `Remove from this view` (a real resource whose own page
   owns the delete). All writes go through `edits-store.ts` and are labelled preview.
5. **What is inside**: `summarise` over the subtree.
6. **Links**: grouped by `EDGE_GROUP` from this node's point of view, crossings marked with words
   (`Crosses environments`, `Crosses projects`, `Leaves the platform`).
7. **Impact**: `blastRadius` + `dependencies`, grouped by environment, with "Highlight on map".
8. **Events**: `eventsUnder`, newest first.
9. **Findings**: findings whose node is inside this subtree, severity first, each focusing the node
   or edge.

The page link and `?focus=<nodeId>` are the pair: every entity page links to the graph, and every
graph node links to its page.

## 5. CRUD matrix

`Real` means an oRPC procedure exists today; `Preview` means the tab-local graph store. A preview
write must say so at the point of action.

| Node kind | Create from | Read | Update | Delete | Watch |
|---|---|---|---|---|---|
| Organization | — | graph, settings | name (Preview) | — | events |
| Project | org inspector, `/projects` | real | real (settings), graph rename (Preview) | real (settings), view removal | releases, findings |
| Environment | project inspector, project page | real | real | real | activity |
| Service instance | environment/project inspector, Add service | real | real (service page), stop/scale (Preview) | real (service page), view removal | releases, logs, metrics |
| Component | service components tab | Preview | Preview | Preview | logs |
| Database | project inspector, Add service (kind database) | mixed | mixed | real (service page) | backups, metrics |
| Worker / job | project inspector, Add service | mixed | mixed | real | runs |
| Tool | project inspector, tools page | Preview | Preview | Preview | — |
| Router / LB | domain/router inspector, routing page | Preview | Preview | Preview | trace |
| Domain | project page, project inspector | real | real | real | verification |
| Certificate | project SSL tab | Preview | Preview | Preview | expiry |
| Binding (edge) | dependencies/network tabs | Preview | Preview | Preview | — |
| Preview deployment | service inspector, project previews | Preview | Preview | Preview | events |
| Provider | org inspector, integrations | real/M | real | real | health |
| External API | org inspector | Preview | Preview | Preview | — |
| Platform service | `_internal` | real containers | view only | never | containers |

Deletes call `blastRadius` and name dependents. Production and platform nodes require typing the
name. The least destructive option is offered first (stop, remove from view) before delete.

## 6. Search and the command palette

`⌘K` opens `CommandPalette` (`components/shell/command-menu.tsx`). Groups today:

1. **Go to** — rail sections and Inbox, with their `g` key.
2. **Pages** — `DEEP_LINKS` (shared services, all services, templates, containers, DNS, usage…).
3. **Infrastructure** — projects, environments, services and domains, read only while the palette
   is open (`domains/infra/search.ts`).
4. **Projects** — the project list.
5. **Appearance** — theme.

Ranking is the palette component's substring match over label, hint and keywords; graph hits carry
the project name as a keyword so "shop api" finds the API inside Shop. Typing a node's name never
fires a `g` shortcut (`isTypingTarget`).

Open item: searching tools, routers, previews and platform services needs the server-side snapshot
endpoint; the light index deliberately reads only project detail.

## 7. Status and findings vocabulary

Status is shape + word + colour, never colour alone (`StatusMark` / `StatusLine`):

| Value | Word | Tone | Meaning |
|---|---|---|---|
| `live` | Live | container | running at the expected replica count |
| `motion` | Changing | safety (orange) | a rollout, scale or build is in flight |
| `fault` | Failing | hazard | zero healthy replicas, or a failed check |
| `idle` | Stopped | tarp | switched off or zero replicas |
| `unknown` | Not checked | tarp ring | the source did not answer; never shown as zero |

Findings:

| Severity | Meaning | Examples |
|---|---|---|
| `danger` | data or production can be damaged | preview writes production, production depends on non-production, failing node with dependents, production stopped but routed |
| `warn` | a boundary is crossed or a promise is unkept | staging reads production, cross-project call to an unshared service, domain unrouted/unverified, preview expired |
| `info` | something exists but is not used | orphan tool, service not deployed |

Edges are readable without colour: dash patterns in `components/view-model.ts` (`binds 7 5`,
`uses 2 4`, `previews 14 6`, `tool 9 3 2 3`, `shares 1 5`).

## 8. Real vs preview, by screen

Real (contract): projects, environments, project services and their releases, domains and
verification, releases, fleet containers/nodes, DNS providers, git providers, accounts, platform
containers, inbox.

Preview (in-tab, labelled): bindings, tools, routing (routers/LBs/middlewares/tracer), project
network and reachability, preview policies and deployments, variables resolved values, metrics,
health checks, database backups/schedules, jobs, certificates, shared services and grants,
templates, usage, alerts, registries tests, file browser and terminal, access review, and the graph
edits added in this change.

The graph itself is assembled from real rows plus derived preview data (`domains/infra/hooks.ts`).
The honest note on the page says which half is which. A server-side snapshot endpoint would remove
that assembly.

## 9. Decisions taken without asking

- **Infrastructure first in the rail; Board last.** The model is the product; the board is a view
  of motion. A separate root redirect was not added, to avoid breaking bookmarks.
- **Shared services is a rail item.** It is a cross-cutting node kind, not a project tab.
- **`/services` stays, but only in the palette.** It is useful across projects and not a hierarchy
  level.- **Real resources are removed from the graph view, not deleted from the graph.** Only preview-owned
  kinds (tools, routers, LBs, networks, previews) get a true in-tab delete. This avoids a screen
  that pretends to delete a real project while the backend still has it.
- **No preview in any environment picker.** `EnvKind` has no `preview`; preview deployments are
  nodes under a service instance. Enforced by the type and by the graph builder.

## 10. Open items

- Graph edits have no backend (no graph write endpoint). Proposed: `graph.snapshot`,
  `graph.node.patch`, `graph.node.remove`, `graph.node.create`, `graph.edge.create`,
  `graph.edge.remove`. See `docs/dashboard-backend-gaps.md`.
- Preview rows in the graph still derive read-only wiring from bindings; they should read
  `useProjectPreviewMode` so the graph and the policy screens agree.
- The old `domains/previews/**` tree and the old preview tabs are still imported nowhere but still
  present; delete after the browser pass.
