# 25 — Information architecture & routes

## Verdict

The tree is not chaotic; it is **unauthored**. Sixty-five dashboard pages grew one
feature at a time, so the same fact has three addresses and the same address has
four names: a node is inventoried three times (`/nodes`, `/cluster`,
`/network/mesh`), a deployment is listed three times, a DNS record is edited on
four screens, and "Engine"/"Docker", "Terminal"/"Shell", "Events"/"Activity" each
mean two things. The rail pays for it: 6 groups, 28 entries, three group/item
collisions, eight Docker sub-pages that are one workspace.

The fix is a **smaller tree with deeper sections**: merge duplicate read-only
surfaces, make each section's tabs one list, derive every label from the route
builder. Target: **6 groups, 13 rail entries, 57 dashboard pages, two tab strips
maximum between rail and page**, one label table. The operator should feel:
*there is one place for the thing I am looking at, and trail, rail, tab and
search call it the same word.*

## Target design

Job: the rail names the **system** (fleet, network, workloads), the section
strip names the **view**, the page names the **object**.

```
┌──────────┬──────────────────────────────────────────────────────────┐
│ rail     │ Dashboard › Projects › Atlas › Services › api › Logs     │
│ 6 groups │ entity crumbs open a switcher menu                       │
│ 13 items ├──────────────────────────────────────────────────────────┤
│          │ Nodes [Inventory][Capacity & admissions][Membership][Diag]│
│ current  │──────────────────────────────────────────────────────────│
│ page     │ page header ─ title · status · primary actions           │
│ marked   │ content                                                   │
└──────────┴──────────────────────────────────────────────────────────┘
```

Mobile: rail becomes the sheet; breadcrumbs collapse to `‹ Parent` + current
entity (never a run-together word); section strips scroll with the active tab
in view. The strip is the only navigation that scrolls horizontally.

### Target tree

```
Platform    Command center · Analytics
Fleet       Nodes   [Inventory · Capacity & admissions · Membership · Diagnostics]
                    node: /dashboard/nodes/[nodeId]
            Docker  [Summary · Containers · Images · Networks · Volumes ·
                     Logs · Terminal · Events]
Network     Ingress & edge · Domains · Lane DNS
Workloads   Projects · Services · Deployments  (run: /deployments/[deploymentId])
Operations  Approvals · Audit log
Settings    All settings [Account · Users & access · Roles · Integrations ·
                          This node · Maintenance · Secrets]
```

All paths are under `/dashboard` except `/auth/*`, `/setup`, `/invite`, `/device`
and `/manage/web-app`; section paths are `/nodes`, `/docker`, `/network/*`,
`/projects`, `/services`, `/deployments`, `/operations/*`, `/settings/*`.

Project strip: `Summary · Services · Environments · Deployments · Domains · Team ·
Settings`. Service strip: `Summary · Deployments · Logs · Health · Previews ·
Configuration` (sub-tabs `General · Environment · Network · Preview defaults ·
Provider`). "Overview" is retired as a label everywhere.

### Canonical glossary

| Term | Means exactly | Never |
|---|---|---|
| **node** | one machine in the mesh; name else 8-char id | server, machine, peer (peer = link endpoint) |
| **fleet** | the set of all nodes; prose only, never a page | cluster, mesh |
| **cluster** | Swarm control plane: managers, quorum, roles | synonym for fleet or mesh |
| **mesh** | WireGuard links between nodes; "Membership" tab | overlay, cluster network |
| **service** | a deployable unit belonging to one project | app, instance, runner, workload |
| **project** | a group of services, environments and domains | workspace, folder |
| **environment** | a named target inside a project (`qa`, `production`) | stage, target; never a default |
| **deployment** | one attempt to run one service in one environment | release, rollout, run |
| **lane** | a named ingress path (public / private / local) | door, route |
| **edge** | the public ingress provider and its tunnel | ingress (the section) |
| **Docker** | the container runtime on a node; UI label for `/dashboard/docker` | engine (prose only) |
| **events / audit log** | engine lifecycle events for a node / identity and admin events | activity (both) |

### Current → target route map

`M` move · `G` merge (page deleted) · `S` split · `R` rename · `D` delete ·
`N` new. All redirects are 308.

| Current | | Target | Label | Note |
|---|---|---|---|---|
| `/dashboard/cluster` | G | `/dashboard/nodes/membership` | Membership | quorum summary moves first |
| `/dashboard/deployments` | S | same + `/[deploymentId]` | Deployments | detail is a route, not `rows[0]` |
| `/dashboard/docker/activity` | R | `/dashboard/docker/events` | Events | engine events, not audit |
| `/dashboard/docker/shell` | R | `/dashboard/docker/terminal` | Terminal | label and URL agree |
| `/dashboard/network` | D | `/dashboard/network/ingress` | Ingress & edge | exposure card moves; no index |
| `/dashboard/network/mesh` | M | `/dashboard/nodes/membership` | Membership | mesh is a node property |
| `/dashboard/nodes/membership` | N | — | Membership | Swarm roles + mesh links + quorum |
| `/dashboard/projects/[projectId]/dependencies` | G | `.../services?view=dependencies` | Services | graph becomes a view |
| `/dashboard/projects/[projectId]/deployments` | G | `/dashboard/deployments?project=:id` | Deployments | one list, scoped |
| `/dashboard/projects/[projectId]/secrets` | D | `.../configuration` | Settings | restore with the store (P04) |
| `.../services/[serviceId]/deployments` | G | `/dashboard/deployments?project=&service=` | Deployments | delete 5 link sites |
| `.../services/[serviceId]/monitoring` | R | `.../health` | Health | name matches a snapshot |
| `/dashboard/settings/approvals` | M | `/dashboard/operations/approvals` | Approvals | leaves Settings |
| `/dashboard/settings/audit` | M | `/dashboard/operations/audit` | Audit log | leaves Settings |
| `/dashboard/admin/providers/code` | D | `/dashboard/admin/providers` | — | orphan group page (05 N-17) |
| `/dashboard/admin/providers/dns` | D | `/dashboard/admin/providers` | — | duplicate group page |
| `/dashboard/admin/providers/dns/google-dns` | D | `/dashboard/admin/providers` | — | API refuses credentials (05 N-11) |
| `/dashboard/admin/providers/dns/route53` | D | `/dashboard/admin/providers` | — | API refuses credentials |
| `/auth/me` | D | `/dashboard/settings/account` | Account | duplicate profile surface (10 F18) |

Renames without a URL change: project `Overview → Summary`, service `Overview →
Summary`, project `Configuration → Settings`, service `Activity → Logs`,
`Monitoring → Health`, Docker `Overview → Summary`, project `Previews →
Preview defaults` for the config sub-tab.

Everything else is kept at its current path: the Command center, Analytics, the
Nodes and Docker pages except the renames, the Network pages except the deleted
index and moved mesh, every project and service page not listed above, the
remaining configuration pages, and every Settings area except Approvals/Audit.
Provider detail URLs (`/dashboard/admin/providers/**`) are frozen because
GitHub/GitLab callbacks are registered against them; only the two group indexes
are deleted.

Result: **57 dashboard pages**, 10 deleted, 3 renamed URLs, 2 new routes, 13 rail
entries. `~offline` and the internal middleware error pages are outside the IA.

### One label source

```ts
// src/routes/labels.ts — keyed by the generated builder, never a string
export const ROUTE_LABELS = {
    AuthDashboard: { title: 'Command center', keywords: 'home overview start' },
    AuthDashboardDocker: { title: 'Docker', hint: 'Resources of this node' },
    /* … one entry per exported makeRoute builder … */
} as const satisfies Record<RouteName, RouteLabel>

export const SECTION_TABS = {
    nodes: [AuthDashboardNodes, AuthDashboardNodesCapacity,
            AuthDashboardNodesMembership, AuthDashboardNodesDiagnostics],
    docker: [AuthDashboardDocker, AuthDashboardDockerContainers, /* … */],
    settings: [AuthDashboardSettings, AuthDashboardSettingsAccount, /* … */],
    projects: [AuthDashboardProjectsProjectId, /* … */],
    services: [AuthDashboardProjectsProjectIdServicesServiceId, /* … */],
    network: [AuthDashboardNetworkIngress, AuthDashboardNetworkDomains,
              AuthDashboardNetworkDns],
} as const
```

Rail, palette, breadcrumbs, shortcut help, strips, hub cards and
`generateMetadata` read only these. `pathLabels` is deleted; breadcrumbs resolve
the longest route-builder prefix and use its `title`. A test asserts every
generated builder has a label, no two visible entries share a title in a group,
and every `SECTION_TABS` member has a label.

### Redirect order

`next.config.ts` `redirects()`, `permanent: true`, one hop, specific before
general, never a `/dashboard/:path*` catch-all:

1. `/dashboard/projects/:projectId/services/:serviceId/deployments` → `/dashboard/deployments?project=:projectId&service=:serviceId`
2. `/dashboard/projects/:projectId/services/:serviceId/monitoring` → `.../health`
3. `/dashboard/projects/:projectId/secrets` → `/dashboard/projects/:projectId/configuration`
4. `/dashboard/projects/:projectId/dependencies` → `.../services?view=dependencies`
5. `/dashboard/cluster` → `/dashboard/nodes/membership`
6. `/dashboard/network/mesh` → `/dashboard/nodes/membership`
7. `/dashboard/network` → `/dashboard/network/ingress`
8. `/dashboard/admin/providers/dns/google-dns` → `/dashboard/admin/providers`
9. `/dashboard/admin/providers/dns/route53` → `/dashboard/admin/providers`
10. `/dashboard/admin/providers/dns` → `/dashboard/admin/providers`
11. `/dashboard/admin/providers/code` → `/dashboard/admin/providers`
12. `/dashboard/docker/shell` → `/dashboard/docker/terminal`
13. `/dashboard/docker/activity` → `/dashboard/docker/events`
14. `/dashboard/settings/approvals` → `/dashboard/operations/approvals`
15. `/dashboard/settings/audit` → `/dashboard/operations/audit`
16. `/auth/me` → `/dashboard/settings/account`
17. `/dashboard/projects/:projectId/deployments` → `/dashboard/deployments?project=:projectId`

Rule 17 makes the project tab's old bookmark land scoped, not fleet-wide. Ship
redirects **before** deleting a route; a retired URL must never 404 while both
trees are reachable.

## Destructive actions

- **Cluster page and panels** (`cluster-view`, `cluster-nodes-table`,
  `fleet-workloads-panel`, `swarm-event-feed-panel`): a third node inventory with
  a fourth presence model (04 N-06/N-07/N-11/N-18). Mount `ClusterSummary` in
  Membership first so quorum survives.
- **Network index** (`network-view` + cards): its one honest answer, the exposure
  card, moves to Ingress first (05 N-04).
- **Project Dependencies route**: a read-only graph whose only verb is "review
  these edges" (P15). Its cycle alert survives as a Services view.
- **Project Secrets route**: a tab saying nothing is stored (P04). Keep one line
  in project Settings linking to platform Secrets.
- **Both scoped deployment routes**: the same table as the fleet list; "Details
  opens the newest run" proves duplication costs correctness (09-01).
- **Provider group pages `/code` and `/dns`**: duplicate indexes of the hub;
  `/code` has no inbound link (05 N-17). **Google DNS and Route53 pages**: the
  API refuses their credentials (N-11); show them as unsupported rows instead.
- **`/auth/me`**: a second profile/session/API-key surface that already links to
  the Settings one it duplicates (10 F2/F18). Update its `redirectTo` callers.
- **Four label copies**: `pathLabels`, `GO_TO_BINDINGS` labels,
  `docker-section-tabs.tsx`, the five hand-written `*nav*.tsx` lists — the drift
  itself (02 N1/N2/N5/N6/N7/N13). Also delete `DashboardSidebarSkeleton` and the
  unused pre-PPR loaders (02 N16, 12 S-13).

## New features & actions

| Capability | Value | Surface | Data / API | Effort |
|---|---|---|---|---|
| Breadcrumb entity switcher | Change project/service without returning to a list | chevron menu on the entity crumb | shell catalogue (already queried) | M |
| Pinned + recent entities | Return to the 3 projects you are actually on | rail "Pinned", palette "Recent" | user preference (local first, then persisted) | M |
| Palette **verbs** | "Deploy api", "Drain node-3", "Copy link" | ⌘K | existing mutations; unavailable verbs disabled with reason | M |
| URL scope bar | `?project=&environment=&node=` visible and shareable; kills the node-picker lie (02 N3) | header under the title | none (URL) | M |
| Deep-linkable selection | `?env=`, `?deploymentId=`, `?event=`, `?container=`, `?view=` survive reload and tab switch | every strip and drawer | route `search` schemas | S |
| Copy link / open in new tab per row | Send the run, node or event you mean | row action menu | none | S |
| Route-derived page titles | Browser tabs and history name the page, not "Deployer" (13 A1) | `generateMetadata` per layout | `ROUTE_LABELS` | S |

## Implementation plan

**P0 — labels and redirects, no moves.** Add `routes/labels.ts` and
`SECTION_TABS`; derive breadcrumbs, palette, shortcut help, metadata; add the 17
redirects plus a test resolving each old path to a 200 target in one hop.
**P1 — mount strips.** Render Nodes/Network/Settings/Docker/Project/Service from
`SECTION_TABS`; fix `exact` on each first tab and the approvals badge; delete the
five hand navs. Acceptance: exactly one `aria-current="page"` per strip.
**P2 — infrastructure.** Cluster and Mesh → Membership; Network index → Ingress;
Nodes becomes Inventory, not a second fleet page; move the exposure card; delete
the cluster panels. Acceptance: `/dashboard/cluster` 308s to Membership, quorum
still renders, one node inventory remains.
**P3 — workloads.** Split `/deployments/[deploymentId]`; delete both scoped
lists; merge Dependencies into Services; unroute project Secrets; rename service
Monitoring → Health and Activity → Logs; update the five link sites.
**P4 — operations, providers, auth.** Move Approvals and Audit to `/operations`;
delete provider group pages and the two unsupported DNS pages; delete `/auth/me`.
Acceptance: hub, strip and rail list the same seven Settings areas; callbacks
still resolve.
**P5 — capabilities.** Breadcrumb switcher, pins/recent, palette verbs, scope bar,
copy-link. Each ships independently and is absent, not fake, before its API.

## Acceptance criteria

1. `ROUTE_LABELS` covers every exported route builder; an unlabelled route fails
   the test. Rail, crumb, tab, palette and metadata show one string.
2. Six groups, thirteen entries; no duplicate title or icon in a group; every
   dashboard page is reachable in ≤ 3 activations from the rail.
3. Every retired path answers 308 to a 200 target in one hop; no catch-all.
4. Every strip renders from `SECTION_TABS`, has one `aria-current`, and preserves
   `?env=`; every target route passes a real `PageFrame` fallback (12 S-02).
5. `/dashboard/deployments/<id>` renders that run, including from an old row's
   Details link; scoped links show their scope in the header.
6. No navigation title, tab or metadata reads "Overview", "Engine", "Shell",
   "Activity" or "Profile"; "Docker", "Terminal", "Events", "Account" win.
## Open questions

- Is the Cluster page a product surface or a Swarm implementation detail? That
  decides whether Membership is a node tab or its own page.
- Should scoped deployment lists stay routes? This deletes them for one list; the
  cost is that a project's breadcrumb no longer owns its history.
- When does the project secret store ship? Until then project Secrets is a hidden
  route, not a tab with a promise.
- Is `/manage/web-app` (appliance console) a Settings area or its own surface?
- Are domains project-scoped or environment-scoped? The screens assume project.
