# 29 — The link graph

## 1. Scope & method

Enumerated every navigation edge in `apps/web/src` and walked eight journeys
against the real hrefs. Settled upstream: `wave-3/05-navigation-ia.md` (target IA,
trail-from-scope, one row per workspace) and `wave-3/REWORK.md` §2 (14 rail rows,
scope is a URL bar, `pathLabels` dies). Nothing here re-proposes those; it measures
whether the graph can execute them. Counts, from the tree:

| Thing | Count | How |
|---|---|---|
| Pages `/dashboard` / app-wide | 51 / 63 | `find dashboard -name page.tsx` |
| `route.info.ts` declarations | 68 | `find -name route.info.ts` |
| Declarative `<Route.Link>` edges | 101 | `<X.Link` JSX call sites |
| Imperative navigations (`usePush`/`useParams`/`useSearchParams`) | 35 | grep |
| Data-driven edges (`item.href`, `deploymentDetailsHref`) | 3 | `attention-queue.tsx:90`, `inbox-item-row.tsx:118`, `deployments-table.tsx:53-61` |
| Distinct route targets linked | 50 of 51 dashboard routes | identifier census |
| Distinct alert destinations | **4** | `derive-attention-items.ts` |
| Routes whose crumb reads query scope | **0** | `breadcrumbs-model.ts:81-118` |
| Scope held in React state, unlinkable | **1** (`node`) | `node-context.tsx:38` |

Method: follow only the edges that exist (never "you could type the URL"). A hop
is one click; a *dead end* is a page with no edge to the next named step.

## 2. Current state, journey by journey

### J1 — error → service → run → logs → rollback → verify

| Step | Current click | Dead end | Missing back-link |
|---|---|---|---|
| alert → failed run | attention row → `/dashboard/deployments` (`derive-attention-items.ts:171`), then scan 100 rows (`deployments-view.tsx:101`) | ledger unfiltered; `status` is user state, not `failed` | no `?status=failed&service=` in the href |
| run → run panel | "Details" → `?deploymentId=` (`deployments-table.tsx:288-295`) | — | — |
| run → service | service title link (`deployment-run-detail.tsx:187-193`) | — | **link drops `?env=`** though the target page reads it (`use-service-env.ts:16-19`) |
| service → logs | Logs tab | — | — |
| rollback | list-row button only (`deployments-table.tsx:271-286`) | panel has no rollback for the run you opened | — |
| rollback → verify | success toast (`deployments-view.tsx:325-330`) | **toast has no href**; the new run is not identified | no "open the new run" action |

`/dashboard/deployments` declares five search params and reads one
(`route.info.ts:7-14` vs `deployments-view.tsx:190`). The project's Deployments
tab (`search={{ project }}`, `project-section-nav.tsx:78-87`) shows every run.

### J2 — inbox → object → its page (4 hrefs for 6 alert kinds)

| Kind | href | Lands on | Object reachable? |
|---|---|---|---|
| approval | `?type=approval` | Operations inbox | the approval dialog — ok |
| admission | `/dashboard/nodes` | node list | **no** — the node id is in `detail`, not the href (`:128`) |
| deployment | `/dashboard/deployments` | unfiltered ledger | after a scan |
| edge / mesh ×3 | `/dashboard/network` | network page | **no** — four distinct causes, one href (`:196,215,231,248`) |

`item.href` is the only edge (`inbox-item-row.tsx:118`, `attention-queue.tsx:90`);
nothing re-scopes it client-side.

### J3 — project → service → environment → deployment

| Step | Edge | Verdict |
|---|---|---|
| project → services / environments | `/projects/[id]/services`, `/…/environments` (`overview-view.tsx:208-219`) | ok |
| service → service page | reachable from projects, services, runs, audit | ok |
| service → environment | `?env=` read from URL (`use-service-env.ts`), **no link builds it** | **broken** |
| environment → run or project | none: the page links only to the environments list (`environment-view.tsx:155-190`) | **dead end, no parent** |
| project → a run | "Latest deployments" links to the **service**, not the run (`overview-view.tsx:265-274`) | **dead end for J3** |
| service → a run | "Recent deployments" rows are plain `<div>`s (`service-overview-view.tsx:450-465`) | **dead end**, though `deploymentDetailsHref` exists |

### J4 — node → its workloads → containers

| Step | Edge | Verdict |
|---|---|---|
| nodes list → node | `nodes-table.tsx:132-137` | ok |
| node → workloads | `?tab=deployments` | ok |
| workloads → a run | "All deployments" → bare `/dashboard/deployments` (`node-deployments-tab.tsx:45-49`) | **scope dropped** |
| node → containers | none: no containers tab (`node-tab.ts:10-16`), no node column (`containers/columns.tsx:19-27`), no node filter | **dead end** |
| containers → node | none; `?node=` is not even in `docker/containers/route.info.ts` | **unrepresentable** |
| node detail → nodes | both back-links go to the bare list (`node-detail-view.tsx:164,182`) | crumb loses the tab |

`node` scope lives in `useState` (`node-context.tsx:38`), set only by the header
picker (`node-scope-picker.tsx:81`), so no href can carry it. Structural ceiling:
Docker reads only the engine of the host serving the dashboard
(`docker-node-context.tsx:44-74`) — for any non-local node, "its containers" does
not exist yet, with or without a link.

### J5 — image → the container using it

`images` → modal → "Containers using it" renders `DockerCopyableId` values
(`image-detail-modal/overview-tab.tsx:142-155`). The count is right, the ids are
copy-only, and the container page is another modal, so there is no link target.
No reverse column on the images list: **no edge in either direction.**

### J6 — audit row → the object

`audit-view.tsx:171-174` renders `row.targetId` as text; the actor cell links
only a mesh member's node (`audit-actor-cell.tsx:28-40`). The read that would
open the object already exists — `useAuditEvents({ targetId })` — and is mounted
only inside a dialog (`resource-history-dialog.tsx:29-41`). **The join is written;
no edge uses it.**

### J7 — analytics spike → the run

Markers come from the newest 100 runs (`analytics-view-client.tsx:40,93`), not
the selected range (`_utils/markers.ts:27-46` filters within that page), so a
30-day spike older than the last 100 runs has no tick and no row. The one link
that exists passes `?deploymentId=` with no `project`/`service`
(`deployment-activity-card.tsx:139-145`).

### J8 — domain → the service behind it

`domainUrl` is external-only (`deployments-table.tsx:174-195`); DNS lists lane
records, not per-domain rows (`dns-view.tsx:44-74`); project Settings has no
domains section. No object called "domain" exists, so the journey has no first
step.

## 3. Target specification — the cross-linking rules

R1 **Every object page links to its parent**, keeping the child's scope where the
parent can read it (service → project `?service=`, run → service `?env=&run=`).
R2 **Every object page links to its evidence** — run/service/node → logs and
workloads, container → logs/exec, image → containers — as a named section
anchor, not the page top.
R3 **Every object page links to its history.** One `useAuditEvents({ targetId })`
mounted as a History section; the same read the audit dialog uses, no new contract.
R4 **Every alert lands on the object, not its list.** The href is built from ids
already in the derivation (`serviceId`, `nodeId`, `providerId`, `container`) and
carries the failing facet (`status`, `tab`, `event`). If no object id exists, the
row text names the object instead of opening a list.
R5 **Breadcrumbs carry query scope**: entity crumbs synthesised from `?project=`,
`?service=`, `?env=`, `?node=`, `?run=` (wave-3/05 §P2 owns the shape; this slice
owns the input contract — a page that reads a scope param must declare it in
`route.info.ts` so a link can build it).
R6 **One address per object**: `/deployments/[id]`, `/docker/containers/[id]`. A
modal cannot be a link target, which is why J5/J6 have no destination. Until the
route exists, the modal exposes the id as a link to the list filtered by it.

Per-object anatomy (order on the page, links only):

| Object | Parent | Evidence | History | Siblings |
|---|---|---|---|---|
| run | service (+ project crumb) | logs section | audit by targetId | previous success, `?service=&env=` list |
| service | project | logs tab | audit by targetId | its runs, its environments |
| environment | project | its runs | audit | sibling environments |
| project | projects list | runs, services | audit | settings, DNS zone |
| node | nodes list (+ tab) | workloads | audit | capacity, settings/node, its containers |
| container | containers list (+ node) | logs | audit | image, service, storage |
| image | images list | containers using it | audit | registry, other tags |
| audit row | operations?tab=audit | the sentence | the row | the object it names |

## 4. Defect ledger

| # | Sev | Defect | Evidence | User-visible consequence |
|---|---|---|---|---|
| L1 | S1 | Alerts land on lists: four hrefs for six kinds, none scoped | `derive-attention-items.ts:111,131,171,196,215,231,248` | a failed deploy opens 100 unrelated runs; a mesh door failure opens the network page |
| L2 | S1 | `?project=`/`?service=`/`?status=`/`?environment=` declared, never read | `deployments/route.info.ts:7-14`; `deployments-view.tsx:190` | the project's Deployments tab shows the whole fleet; a shared scoped link is a lie |
| L3 | S1 | Node scope is React state, not URL | `node-context.tsx:38`; `node-scope-picker.tsx:81` | no node-scoped link exists; reload drops the scope silently |
| L4 | S1 | No node column and no node filter on container rows | `containers/columns.tsx:19-27`; `docker/containers/route.info.ts` (no search) | "which containers run on this node" is unanswerable from the UI |
| L5 | S1 | Service "Recent deployments" rows are not links | `service-overview-view.tsx:450-465` | the most natural place to open a run is inert |
| L6 | S1 | Environment page has no edge to its runs or its project | `environment-view.tsx:155-190` | J3 cannot finish; the page is a read-only cul-de-sac |
| L7 | S2 | Run → service drops the environment | `deployment-run-detail.tsx:187-193` | you arrive at the service on a different env than the one that failed |
| L8 | S2 | Rollback ends in a toast with no href | `deployments-view.tsx:325-330` | "verify" is a manual search for the run you just triggered |
| L9 | S2 | Audit target is plain text | `audit-view.tsx:171-174` | every audit row is a dead end; the `targetId` join exists but is unmounted |
| L10 | S2 | Image → container is copy-only ids inside a modal | `image-detail-modal/overview-tab.tsx:142-155` | you can read "3 containers" and still not reach one |
| L11 | S2 | Analytics markers come from the newest 100 runs, not the range | `analytics-view-client.tsx:40,93`; `_utils/markers.ts:27-46` | a spike can be shown with no run attributed to it, and the card only says "truncated" |
| L12 | S2 | Marker link has no `project`/`service` | `deployment-activity-card.tsx:139-145` | the run opens without the scope the next hop needs |
| L13 | S2 | No domain object exists; `domainUrl` is external-only | `deployments-table.tsx:174-195`; `dns-view.tsx:44-74` | J8 has no first step |
| L14 | S2 | Crumbs are path-only | `breadcrumbs-model.ts:81-118`; `DashboardBreadcrumbs.tsx:58-66` | a scoped run list reads `Dashboard › Deployments`; the project's tabs vanish |
| L15 | S3 | Two UI orphans | `app/dashboard/webhooks/page.tsx` (0 inbound); `operations/delivery/page.tsx` (only inbound is `NotificationInbox`, which no route renders) | pages exist that nothing can reach |
| L16 | S3 | Crumbs degrade past 50 projects / 50 services | `DashboardBreadcrumbs.tsx:40-46` | the trail shows a mono short id for a project that exists |
| L17 | S3 | Operations' three views have no cross-links; node back-links drop `?tab=` | `inbox-view.tsx`/`audit-view.tsx`/`delivery/*` contain 0 route links; `node-detail-view.tsx:164,182` | you cannot move inbox ↔ audit ↔ delivery except via the rail, and returning from a node loses its tab |

## 5. New features & actions

| # | Capability | Value | Surface | Data need | Effort |
|---|---|---|---|---|---|
| 1 | **Object history section** | every object page answers "who changed this" in place | run, service, project, node, container pages | `useAuditEvents({ targetId })` — exists (`resource-history-dialog.tsx:29-41`) | S |
| 2 | **Reverse index columns** | image → containers, container → node, node → containers, domain → service | images/containers/nodes tables + detail headers | existing inspect payload `usedByContainerIds`; node id needs to reach the container row | M |
| 3 | **Scoped alert hrefs** | alerts land on the object with the failing facet pre-filtered | `deriveAttentionItems` | ids already in the sources; one helper building `/deployments?status=failed&service=` etc. | S |
| 4 | **Run handoff from rollback** | "Open the new run" in the success toast | deployments view | the mutation already returns the new run id | S |
| 5 | **Range-scoped markers** | the marker set is the runs *in the window* | analytics card | a `createdAt between` filter on the deployments list (2 params) | M |
| 6 | **Link audit in CI** | a route with zero inbound edges fails the build | test over `routes/index.ts` × `.Link` census | none; mirrors wave-3/05 §P0 route table | S |

## 6. Acceptance criteria + cross-slice notes

1. J1–J7 complete with ≤3 clicks from their alert/entry point and no dead end;
   J8 is built as a domain object or dropped from the capability list.
2. No alert href points at a list unless the derivation has no object id — and
   then the row text names the object.
3. `/dashboard/deployments?project=x&service=y&status=failed` renders exactly
   those runs; the trail reads `Projects / x / service-name / Deployments`.
4. `?node=` round-trips through reload and share on containers, deployments and
   logs; `node-context.tsx` holds no URL-duplicating state.
5. Every object page renders parent, evidence and history links; the audit
   `targetId` join is mounted on at least the run and service pages.
6. A census test asserts zero UI orphans: every `route.info.ts` route is a rail
   row, a crumb, or the target of at least one `.Link`.

Cross-slice: 01 (route crawler) owns the orphan census tool; this slice supplies
the eight journeys and the per-object anatomy. 10/11 own the run and container
route split (`/deployments/[id]`, `/containers/[id]`) that R6 needs before J5/J6
can link. 13 owns marker semantics; L11/L12 are its link half. 21 owns columns;
L4 is its row. 22 owns URL filter state — L2 proves it is not there yet.
