# 25 — Every empty and first-visit state

## 1. Scope & method

Enumerated all 63 `page.tsx` routes (51 under `/dashboard`, 12 outside), every
`<EmptyState>` / `<FilteredEmptyState>` call site, every first-run branch on the
command center, and the six named first-run surfaces. Counts are from this tree:

| Thing | Count | Where |
|---|---|---|
| routes total / dashboard | 63 / 51 | `find src/app -name page.tsx` |
| `<EmptyState>` call sites | 48 in 42 files | 1 is the dev gallery (`gallery.tsx:284`) |
| of those, with no action | **26** (25 product) | no `action=`/`secondaryAction=` |
| `<FilteredEmptyState>` | 16 in 16 files | wave-3 deletes the file, keeps the variant |
| routes using `DataTableShell` | 2 (`audit`, `settings/users`) | `DataTableShell.tsx:126-134` owns empty/filtered |
| raw `<Table` in dashboard | 478 across 33 files | every one hand-rolls its empty |
| dashboard routes with a `fallback:` | **22 of 51** (29 without) | unchanged from wave-3 §08 |
| empty states linking to docs | **0** | `docsUrl` exists only in `MainNavigation.tsx:33` |
| literal "No data" copy | 0 | the ledger's "No data" defect is absent — proven by count |

Method: read each render branch, not the component names. A route counts as
"has an empty state" only if the zero-row branch renders one *and* is reachable
(three are not — §4 #7, #8, #11).

Settled by wave 3, not reopened: the state vocabulary (§08 2.2), the inline
typeset form replacing dashed card + icon disc (§08 1), `variant="filtered"`
replacing the `FilteredEmptyState` file (§08 3), the `Denied`/`Missing` split,
and the command center's thesis band (§12).

## 2. Current state, element by element

### 2.1 Cross-cutting conditions

| Condition | Current | Copy | Action | Verdict |
|---|---|---|---|---|
| not-yet-loaded (frame) | 29 of 51 dashboard routes pass no `fallback`; the main region is blank until the loader resolves | none | none | broken: absence of data and absence of page look identical |
| not-yet-loaded (region) | per-view skeletons + `ListLoading`/`PageSkeleton`; 48 `role="status"` sites | "Loading…" | none | wave-3 §08 owns it; only counted here |
| denied (entity) | `NoAccess` (`NoAccess.tsx:18-40`), `role="alert"` | "You don't have access" / "Ask an owner." | Back to dashboard | broken: no role, no capability, no request path (wave-3 §08 #6) |
| denied (settings) | `PageErrorState` (`users-view.tsx:350-355`) | "Not for this account… needs the settings:manage capability. Ask a platform administrator." | none | weak: names the reason, no way out, and wears the error deck |
| filtered | 16 sites; 2 routes get it free from `DataTableShell` | varies | "Clear filters" | ok where present, missing on 4 list surfaces (§4 #4) |

### 2.2 Route by route

| Route | Condition | Current | Copy | Action | Verdict |
|---|---|---|---|---|---|
| `/` | true zero (0 nodes, 0 projects, 0 runs) | verdict band + queue + checklist, three independent readings | "No live nodes reporting"; "Nothing is waiting on a human."; "0 of 4 done"; evidence `0/0 live` | Open Network › Mesh | **broken**: the band says danger, the queue says idle, the evidence prints a zero ratio |
| `/` | no runs, projects exist | `ChangedFeed` EmptyState (`changed-feed.tsx:152`) | "Create a project and deploy a service to get started." | Create a project | **broken**: wrong cause and wrong action for a mature install (fires whenever the last 50 runs are empty) |
| `/operations` | true zero | EmptyState (`inbox-view.tsx:302`) | "Nothing is waiting on a human" | none | weak: correct absence, zero way out |
| `/operations` | filtered | FilteredEmptyState | "No <kind> rows." | Clear filters | ok |
| `/operations/audit` | true zero | EmptyState in `DataTableShell` (`audit-view.tsx:400`) | "No events recorded yet" | none | weak: no action, no docs |
| `/operations/audit` | filtered | FilteredEmptyState (`audit-view.tsx:~395`) | "No events match these filters." | Clear filters | ok |
| `/operations/delivery` | true zero | EmptyState (`delivery-view.tsx:124`) | "…Add one, then send it a test." | **none** | **broken**: the sentence instructs an action the block does not offer |
| `/network` | single member | prose, no card (`network-view.tsx:168`) | "No other member yet." | none | ok |
| `/network/dns` | lanes need no record | EmptyState with a reason branch (`dns-view.tsx:53-61`) | "No record needed" + why this lane needs none | none | ok — the model for the contract |
| `/nodes` | true zero | EmptyState (`nodes-table.tsx:88-96`) | "No nodes registered yet… Add one with a single-use join token" | "Add a node" | **broken**: header button is `disabled={!canManage}` (`nodes-view.tsx:258-262`), the empty-state button is not |
| `/nodes` | filtered | FilteredEmptyState (`nodes-table.tsx:99-105`) | "No node matches the selected filter." | Clear | ok |
| `/nodes/[id]` | no allocation | 2 EmptyStates (`node-overview-tab.tsx:139`, `node-capacity-tab.tsx:361`) | "Without an allocation the scheduler does not place services here. Grant one from this node's Capacity tab." | none | weak: names the way out as prose, not a link |
| `/nodes/[id]` config | read failed | EmptyState (`node-config-tab.tsx:297-309`) | "Configuration not loaded… Reload the page to retry." | none | **broken**: a failure rendered as a neutral absence with a prose-only retry |
| `/projects` | true zero | EmptyState (`projects-view.tsx:267-281`) | "A project is where your services live…" | Create your first project (`canCreateProject`, `:105,272`) | ok |
| `/projects` | filtered | FilteredEmptyState | "No project matches your search." | Clear | ok |
| `/projects/[id]` | no runs | EmptyState, two-variant (`overview-view.tsx:240-255`) | "Create a service first, then deploy it." / "Open a service and choose Deploy." | Create a service / Open services | ok |
| `/projects/[id]/environments` | true zero | EmptyState (`EnvironmentsTable.tsx:59-63`) | "A project deploys into environments…" | Create environment | **broken**: action ungated — the view reads 0 capabilities, the header button (`:312-325`) is ungated too |
| `…/environments/compare` | <2 environments | EmptyState (`compare-view.tsx:140-147`) | "A project with one environment has nothing to compare." | Back to environments | ok |
| `/services` | true zero | EmptyState (`services-view.tsx:191-204`) | "Services are created inside a project. Open a project and choose Create service." | Go to projects | ok |
| `/services` | filtered | FilteredEmptyState (`:313-318`) | "No services match…" | Clear | ok |
| `/projects/[id]/services` | true zero | EmptyState (`services-view.tsx:296-306`) | "A service is one thing you deploy…" | Create your first service | ok |
| `…/services/[s]` | no run in this env | EmptyState, `action={hasAnyRun ? undefined : …}` (`service-overview-view.tsx:420-447`) | "No deployments in production — Switch the environment above, or deploy this service to it." | none when filtered | **broken**: filtered-empty that names the control but offers nothing clickable |
| `…/[s]/logs` | never deployed | 2 EmptyStates (`service-output-tab.tsx:179,245`) | "This service has not been deployed…" | none | weak |
| `…/[s]/logs` events | no events | EmptyState (`service-events-tab.tsx:527`) | "No activity for this service yet…" | none | weak |
| `/deployments` | true zero | EmptyState, scope-variant (`deployments-view.tsx:400-419`) | "No deployments yet…" / "Nothing has been deployed to this node. Switch the scope to All nodes…" | Go to projects | ok |
| `/deployments` | filtered | FilteredEmptyState (`:651-657`) | "No runs match…" | Clear | ok |
| `/deployments` run panel | unknown id | EmptyState (`deployment-run-panel.tsx:316-321`) | "Run not found… the id in the URL is wrong." | Back to runs | ok |
| `/analytics` | true zero | per-card `CardBody` (`card-states.tsx:28-77`) | "No services are registered yet, so there is no health to report."; `NotRecordedNotice` | Generate report (reports card) | ok |
| `/docker` | engine error + zero rows | 5-figure StatStrip still renders under the error banner (`docker-view.tsx:198-239`) | 0 containers · … images · … / … · 0 projects | none on the strip | **broken**: a shell of numbers at zero beside a failure |
| `/docker` | no containers | EmptyState (`docker-view.tsx:311-315`) | "Containers appear here once something runs…" | none | weak |
| `/docker/containers` | true zero | EmptyState (`containers-view.tsx:273-284`) | "No containers on this node" | Refresh list | **broken**: refresh cannot change a zero-node fleet; the node is not named |
| `/docker/containers` | filtered | FilteredEmptyState (`containers-table.tsx:120-127`) | "No containers match these filters." | Clear | ok |
| `/docker/images` | true zero | EmptyState (`images-view.tsx:218-227`) | "Images appear after a pull, build or deployment on the node." | Refresh list | weak: same dead action |
| `/docker/storage` | volumes/networks zero | 2 EmptyStates (`volumes-table.tsx:50`, `networks-table.tsx:51`) | networks: "An empty list usually means the engine could not be read." | none | **broken**: it knows it is a read failure and renders neutral absence |
| `/docker/logs` | no containers | EmptyState (`logs-view.tsx:82-96`) | "Logs are streamed per container…" | Open Containers / Go to projects | ok |
| `/docker/activity` | true zero | EmptyState (`activity-view.tsx:96-99`) | "No engine activity recorded on this node yet" | none | weak |
| `/settings/users` | zero rows | EmptyState (`users-view.tsx:585-597`) | "Invite the first account…" | Invite user | **broken**: unreachable — the caller's own account is always in `user.list`, and the page is gated on `settings:manage` |
| `/settings/roles` | zero rows | bare `<Table>` (`roles-view.tsx:169-181`), no length branch | — | none | **broken**: header-only table |
| `/settings/secrets` | zero adoption | `inventory.adoption.map` with no zero branch (`secrets-view.tsx:197`) | — | none | **broken**: a header over nothing |
| `/settings/account`, `/settings/node`, `/settings`, config tabs | no list | forms / key-value rows | — | — | n/a (verified: no zero-row collection) |
| `/admin/providers/*` | no connection | 7 EmptyStates; 5 offer "Connect …" | per provider | Connect X | mixed: `github` (`:170`) and Cloudflare zones (`records-tab.tsx:245`) name the action in prose only |
| `/webhooks` | true zero | 2 EmptyStates, no action (`webhooks-view.tsx:135,361`) | "Create one first." | none | n/a: route deleted by wave-3 §2.2 |

## 3. Target specification

**The contract, one sentence:** an empty block states what would occupy it, why
it is empty *in the current scope*, and offers exactly one action that can
actually change the outcome — or, when nothing the viewer can do changes it,
offers no button and one link to the reason.

Anatomy, in order, on the row-1 baseline (wave-3 §08 1/2.3 — no card, no icon
disc, no second heading): `text-sm font-medium` title → muted `text-sm` reason
containing the scope clause (`on atlas-2`, `in production`, `in this project`) →
one link-style action, or one `docsUrl` link. A state renders no figures,
no `role="status"`, and never a disabled button as its action.

First-run variants — one derivation (`installStage`), six surfaces:

| Surface | Stage trigger | Copy | Action | Suppressed |
|---|---|---|---|---|
| Command center | 0 nodes ∧ 0 projects | "This stack has no node yet." + the one cause that applies (Swarm off / setup unfinished) | Add a node (admin) · else "Ask an administrator for a join token" | queue block, `0/0 live` evidence, Vitals panel, changed feed |
| Projects | 0 projects | "No projects yet. A project is where services live." | Create your first project (already gated) | projects StatStrip |
| Services | 0 projects | "No services yet — a service lives in a project." | Create a project | filter toolbar, service StatStrip |
| Services | projects > 0, 0 services | "No services in this project yet." | Create your first service | same |
| Deployments | 0 services | "No deployments yet — nothing has been deployed." | Go to projects (already) | run StatStrip, success-rate cell |
| Deployments | services > 0, 0 runs | "No runs yet for this service." | Open the service | same |
| Nodes | 0 nodes, admin | "No nodes registered yet." | Add a node | capacity footer, presence filters |
| Nodes | 0 nodes, non-admin | "No nodes registered yet. Ask an administrator for a join token." | none | same |
| Containers | no node / engine absent | "No Docker engine on this console's node." + what to check | Open Nodes | stat strip, container filters, pagination |

Rules: (1) filtered-empty always wins over true-zero when a filter is active, and
says how many rows the filter hid; (2) an empty state never renders a control
that needs a capability the viewer lacks — it renders the sentence instead;
(3) aggregate bands do not render at zero (see §5 #3).

## 4. Defect ledger

1. `nodes-table.tsx:88-96` — "Add a node" is offered to every role while the same
   action in the header is admin-gated (`nodes-view.tsx:258-262`). A non-admin's
   click opens an admin dialog or fails; consequence: a control that cannot work.
2. `EnvironmentsTable.tsx:59-63` + `environments-view.tsx:312-325` — no capability
   read anywhere in the view, so viewers get "Create environment"; the write then
   fails server-side. Same class as #1.
3. `containers-view.tsx:273-284` and `images-view.tsx:218-227` — the only action is
   "Refresh list", which cannot change a zero-node fleet. Consequence: the empty
   state loops the user instead of moving them.
4. `service-overview-view.tsx:432-445` — filtered-empty with `action: undefined`
   while the copy says "Switch the environment above". Four list surfaces have no
   filtered branch at all (delivery, roles, secrets, node config).
5. `networks-table.tsx:51-54` — the copy states the empty list "usually means the
   engine could not be read" and still renders as absence (neutral, no retry).
   A known failure presented as a fact.
6. `node-config-tab.tsx:297-309` — same inversion for a failed config read; the
   retry exists only as the words "Reload the page".
7. `roles-view.tsx:169-181` and `secrets-view.tsx:197` — zero-row renders a bare
   table header / an empty card body. No copy, no action.
8. `users-view.tsx:585-597` — "No users yet" can never render: the signed-in
   admin is one of the rows. Dead copy that shipped.
9. `docker-view.tsx:198-239` — the StatStrip prints `0 / 0 / … / 0` under an engine
   error. First-run users read five zeros as five measured facts.
10. `dashboard-view.tsx:167-175` + `attention-queue.tsx:82-88` — on a bare install
    the band says danger, the queue says "Nothing is waiting on a human", the
    evidence says `0/0 live`. Three verdicts for one state.
11. `changed-feed.tsx:152-165` — "Create a project" is offered to an install that
    already has projects; the branch keys on the 50-row deployment window, not on
    whether any project exists.
12. 29 of 51 dashboard routes (`/nodes/[nodeId]`, `/projects/[id]` and its
    subtree, `/docker/*`, `/admin/providers/*`, `/settings/account`) render no
    frame fallback: not-yet-loaded is a blank page, which is indistinguishable
    from an empty one.
13. `NoAccess.tsx:18-40` — the only denied state names no capability and offers no
    request path; `users-view.tsx:350-355` names the capability but renders it
    through `PageErrorState`. Two denied surfaces, two shapes, neither with an
    action (wave-3 §08 #6 decides the target; this is the measurement).
14. 26 of 48 `EmptyState` sites offer no action, and 0 of 48 link to docs. The
    component cannot carry a docs link today (`EmptyState.tsx:23-40` has no such
    prop); `docsUrl` exists only on the shell nav.
15. `EmptyState.tsx:44-48` still renders the dashed card + icon disc that wave-3
    §08 1 removes. 48 sites inherit the wrong geometry.

## 5. New features & actions

| # | Capability | Value | Surface | Data / API | Effort |
|---|---|---|---|---|---|
| 1 | **Scope clause + scope reset** — every state prints `?node=`/`?project=`/`?env=`/`?range=` and, when scoped, resets it | a scoped empty stops reading as a fleet empty (ledger #9, #3) | all 16 filtered + 9 scoped empties | URL state only | S |
| 2 | **`installStage` derivation** — one pure function over the catalogue returns `bare｜fleet-no-workload｜workload-no-run｜live`, read by all six first-run surfaces | kills the three-verdicts-one-state class (#10, #11) | command center + 5 lists | existing queries, no new read | S |
| 3 | **Zero-band suppression** — an aggregate band does not render when every value is 0 or unavailable; the first-run block takes its place | no `0/0 live`, no five-zero strip (#9) | StatStrip, Vitals, verdict evidence, capacity footer | none | S |
| 4 | **Empty-action precondition** — the action carries its gate (`can`, `precondition`) and the primitive renders the sentence instead of the button | a state can no longer offer a control that cannot work (#1, #2) | `EmptyState` prop + 26 sites | capability set already available | S |
| 5 | **Filtered-empty hidden count** — "12 of 47 hidden by 3 filters · Clear" instead of a bare label | the operator learns the filter, not just the absence | 16 filtered sites | client-side counts already computed | S |
| 6 | **`EMPTY_DOCS` registry** — surface id → `docsUrl` path, rendered as the `secondaryAction` the component already supports | the contract's "one link" stops being hand-written 48 times and cannot rot | `EmptyState.tsx:38` | one constant map | S |

## 6. Acceptance criteria + cross-slice notes

1. Every one of the 51 dashboard routes passes a `fallback:` whose first block
   lands on the loaded block's baseline (wave-3 §08 6.1); `tsc` names the 29 that do not.
2. With `?node=<stale>` selected and a fleet of 5, `/deployments` says "Nothing on
   <node> — 5 nodes in the fleet" and offers "All nodes"; it never says "No
   deployments yet". Same probe on `/docker/containers`, `/nodes?tab=`.
3. A role without `project:create` sees the create sentence, not the button, on
   `/projects`, `/nodes`, `/projects/[id]/environments` (assert by capability, not
   by role name).
4. On a zero-install, `/` renders exactly one verdict, one action, and no
   `0/0` evidence, no StatStrip, no "Nothing is waiting on a human".
5. `grep -c '<EmptyState'` sites without an action bus = 0, except the five
   documented immovable absences (audit, inbox, activity, volumes, nodes-tab),
   each of which carries a `docsUrl` link instead.
6. `/settings/roles` and `/settings/secrets` with a stubbed empty response render
   a state, never a header over nothing; "No users yet" is deleted.

Cross-slice: **02** owns the command-center first-run band and the evidence line;
**22** owns filter state and must supply the hidden count; **26** owns the frame
fallback this slice counts; **27** separates read failure from absence (ledger
#5, #6 belong there); **28** owns the capability prop that #1/#2 need; **38**
proves the same states at 0 and 1000 rows; **21** owns the 478 hand-rolled table
empties that only 2 routes route through `DataTableShell`.
