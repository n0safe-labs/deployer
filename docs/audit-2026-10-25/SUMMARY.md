# UI audit — consolidated findings

**Scope:** `apps/web` at `e4bcbfb6a` — 65 dashboard pages, 7 auth pages, the setup
wizard, the appliance console, 470 route files, 60 shared components and the
shared UI primitives they render through.
**Method:** 15 independent read-only audit slices, one per surface or cross-cutting
concern. Each report lives beside this file and carries the evidence; this page
ranks and connects them.
**Totals:** **259 findings** — 23 S1, 142 S2, 88 S3, 6 S4.

## Verdict

The console is **functionally rich and structurally sound, but its UI layer is
under-owned**. Every slice independently rebuilt the same primitives: four form
stacks, six confirmation dialogs, three time formats, two table idioms, four
status vocabularies, three "am I an admin" gates. That is why *Consistency*
scores **2.13 / 5** — the lowest dimension by half a point — while *Hierarchy*
(3.00) and *Density* (3.20) are close to good.

The highest-severity defects are not visual. They are **surfaces that lie**:
operations that toast success without calling an API, a topology map with
invented coordinates and hardcoded "healthy" markers, a "Turn off" button whose
contract tears the edge down, a deploy button that silently targets production,
a provider save that wipes configuration when a schema fetch fails, and a setup
"Retry" that discards the wizard. Twelve of the 23 S1s are in this class.

The second class is **state that cannot be trusted**: a failed read rendered as
`0`, a pending query read as "no problem", 26 of 55 loader pages with no frame,
a stale filter cap that makes row 101 unreachable, and search boxes that filter
only the page already loaded.

Accessibility and mobile are not separate projects: most of their defects are in
**shared primitives** (the `SidebarInset` landmark, `ColumnHeader`, the table
wrapper, control heights, `Field`). Fix them once and 65 pages inherit the fix.

## Scorecard

| Slice | Hierarchy | Consistency | Density | States | Access | Copy | Avg |
|---|---|---|---|---|---|---|---|
| 01 Design system | 4 | 2 | 4 | 3 | 3 | 4 | 3.33 |
| 02 Shell & navigation | 3 | 2 | 4 | 2 | 3 | 2 | 2.67 |
| 03 Command center | 2 | 2 | 3 | 2 | 3 | 3 | 2.50 |
| 04 Nodes & cluster | 2 | 2 | 3 | 2 | 3 | 3 | 2.50 |
| 05 Network & providers | 4 | 3 | 3 | 3 | 3 | 3 | 3.17 |
| 06 Docker engine | 3 | 2 | 3 | 3 | 3 | 2 | 2.67 |
| 07 Projects | 3 | 2 | 3 | 3 | 3 | 2 | 2.67 |
| 08 Services | 3 | 2 | 3 | 3 | 2 | 3 | 2.67 |
| 09 Deployments & analytics | 3 | 2 | 4 | 3 | 3 | 3 | 3.00 |
| 10 Settings | 3 | 2 | 3 | 3 | 2 | 2 | 2.50 |
| 11 Auth & onboarding | 3 | 2 | 3 | 2 | 3 | 3 | 2.67 |
| 12 States & resilience | 3 | 2 | 3 | 2 | 3 | 3 | 2.67 |
| 13 Accessibility | 3 | 3 | 4 | 3 | 2 | 3 | 3.00 |
| 14 Responsive & mobile | 3 | 2 | 2 | 3 | 2 | 3 | 2.50 |
| 15 Forms, tables & content | 3 | 2 | 3 | 3 | 2 | 3 | 2.67 |
| **All** | **3.00** | **2.13** | **3.20** | **2.67** | **2.67** | **2.80** | **2.74** |

Findings per slice (S1 / S2 / S3 / S4):

| 01 | 02 | 03 | 04 | 05 | 06 | 07 | 08 | 09 | 10 | 11 | 12 | 13 | 14 | 15 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1/4/7/3 | 0/9/6/1 | 1/9/7/1 | 4/9/5/0 | 3/11/3/0 | 2/8/8/0 | 2/12/4/0 | 2/13/3/0 | 2/9/7/0 | 1/12/5/0 | 1/11/6/0 | 1/7/9/0 | 1/11/5/0 | 1/7/7/0 | 1/10/6/1 |

## The eight systemic problems

Ranked by how many findings collapse if they are fixed once.

### 1. There is no form layer

Four stacks (`@tanstack/react-form` in 12 files, a local `useSimpleForm` in 4,
per-field `useState` everywhere else, and a dead RHF primitive in the UI
package), three validation surfaces (inline, toast, disabled button), and labels
that the primitive does not associate with their inputs — **39 of 148 `<Label>`s
and 105 of 115 `<FieldLabel>`s lack `htmlFor`**. In the busiest configuration
forms, the error appears in a toast detached from the field.

*One fix:* a `FormField` primitive that renders label + help + error with
`aria-describedby`/`aria-invalid`, one `useDirtyForm` with `beforeunload` and
route blocking, and one sticky per-page action bar. Migrate the five service
config pages first — they hold most of the S1/S2 damage.
Evidence: `15-forms-tables-content.md` F-03/F-04/F-05/F-06/F-12, `08-services.md`
S8-04/S8-05/S8-12, `11-auth-onboarding.md` §1.

### 2. There is no list/table layer

Every list re-implements sorting, paging, filters, selection and empty states.
The recurring result: **fetch 100 globally, filter by `projectId` on the client**
(projects, services, project overview, environments, secrets, deployments), so
row 101 is unreachable and every count/empty state is a function of a window.
On narrow screens the shared `Table` clips columns in an unfocusable, unlabelled
`overflow-x-auto`; four pages wrap it in a second scroller, which is the tell.

*One fix:* `DataTableShell` — labelled scroll region, sticky header, skeleton,
`EmptyState`/`FilteredEmptyState`, and a paging contract. Then move the server
queries to filter by project instead of the window.
Evidence: `15-forms-tables-content.md` F-07/F-08/F-16/F-17, `14-responsive-mobile.md`
R2/R9, `07-projects.md` P09, `08-services.md` S8-03, `09-deployments-analytics.md` §3.

### 3. Absence of data is read as absence of a problem

`VerdictInput` maps *pending* and *errored* queries to the same `undefined`, and
`undefined` means "leave it out of the claim". The command center can therefore
say **healthy** with the control plane, ingress and deployments unread — and
print "Checked: … cluster control plane". Elsewhere a failed allocations read
renders `0`, a failed Swarm read renders `unknown` for every node, and a failed
secondary query silently drops out of the verdict.

*One fix:* one `{ status: 'ready' | 'loading' | 'error', value }` shape per
source, consumed by band, chips, vitals, onboarding and skeletons; failed sources
become visible attention items, never silent zeros.
Evidence: `03-command-center.md` CC-01/CC-04/§1, `12-states-resilience.md` S-01,
`04-nodes-cluster.md` N-06/N-07.

### 4. Mutations report success without an effect

"Create container" calls no API and toasts `Container created`. Image
pull/tag/push/remove toast "queued" with no endpoint, and the pull bar fakes
10→35→100% over an inspect call. A schema-fetch failure turns provider **Save**
into a wipe with a success toast. "Turn off" the public lane is documented as the
non-destructive option and is implemented as teardown. "Invitation sent" claims
an email transport that does not exist.

*One fix:* a mutation contract — `toast.success` only inside `onSuccess`; any
action without an endpoint renders disabled with "not available yet"; every
destructive action goes through one `ConfirmDestructive` whose friction matches
the consequence (none / reason / typed name).
Evidence: `06-docker-engine.md` D-01/D-02/D-10, `05-network-providers.md` N-01,
`08-services.md` S8-02, `15-forms-tables-content.md` F-09/F-10.

### 5. Status, environment and severity have several owners

`status.tsx` carries two tables that disagree (`exited` red dot vs grey badge;
`queued` blue dot vs amber badge). `StatStripItem` applies a **background** tone
class to **text**, so 18 surfaces paint white-on-green (~1.6:1 dark). Three
environment palettes disagree about preview/dev, and a missing environment is
labelled "Production". `suspect` and `unverified` fall through to grey UNKNOWN.

*One fix:* `statusTextClasses` + `statusBgClasses`; one `semantic-colour.ts`
owning status / environment / severity / provider maps; one environment label
function where `unknown` is not `production`.
Evidence: `01-design-system.md` F1/F2/F4, `04-nodes-cluster.md` N-12,
`09-deployments-analytics.md` §1, `15-forms-tables-content.md` F-14.

### 6. Navigation and route names are authored four times

`navigation.ts`, `breadcrumbs-model.ts`, `keyboard-shortcuts.tsx` and each
`SectionNav` spell route labels independently, and already disagree: Engine vs
Docker, Terminal vs Shell, Events vs Activity, GitHub vs Github. `NodesNav` —
the only entry to Capacity and Diagnostics — is dead code. Settings has two
competing tables of contents. ⌘K can never show services (pre-filter requires
both `projectId` and `project_id`) and keyword hits render an empty list.

*One fix:* one `ROUTE_LABELS` keyed by route builder, consumed by rail,
breadcrumbs, palette and shortcut help; one section item list sliced into rail
group and tab strip; mount `NodesNav`.
Evidence: `02-shell-navigation.md` N1/N2/N6/N13/§1, `04-nodes-cluster.md` N-04.

### 7. PPR frames are optional and header ownership is undefined

`PageOptions.fallback` is optional, so 26 of 55 loader pages ship a content hole.
Two loading vocabularies coexist: `PageFrame` (real header + block) and
`PageSkeleton` (header *bones* + block), and some pages paint `PageSkeleton`
inside a view whose real header just painted — a second, fake header. `PageFrame`
has no `actions` slot, so any page with header controls is guaranteed a shift.
Skeletons reserve one fixed `h-96` regardless of content.

*One fix:* make `fallback` **required** in the type (the compiler then names all
26), give `PageFrame` an `actions` prop and size it from the content it replaces,
delete `PageSkeleton` from page-level use.
Evidence: `12-states-resilience.md` S-02/S-03/S-04/§1–2, `08-services.md` S8-10/S8-11,
`03-command-center.md` CC-13.

### 8. Accessibility and mobile defects live in shared primitives

`SidebarInset` is a `<main>` inside the layout's `<main>` on every dashboard
page; the skip target is not focusable; 74 of 79 pages are titled "Deployer";
⌘K's input has an empty accessible name; `ColumnHeader` removes the focus ring
and omits `aria-sort`; auth/setup have no `<main>` or `<h1>`. On mobile, the UI
package has **no `pointer: coarse` layer** (controls are 16–32px), the mobile
rail sheet hides its only close control, six Docker overlays use `85vh` under a
`dvh` shell, and one table collapses to 0px height below 432px viewport height.

*One fix:* repair the primitives (sidebar slot, `<Command label>`, column-header
focus/`aria-sort`, a `coarse` layer, `dvh` overlays, a labelled table scroller),
add `generateMetadata` at the dashboard layout, and add `app/auth/layout.tsx`
with a `<main>`; then the 65 pages inherit it.
Evidence: `13-accessibility.md` A1/A3/A5/A6/§1–4, `14-responsive-mobile.md`
R1/R2/R3/R4/R5/§1–3, `11-auth-onboarding.md` #11-13.

## The 23 S1s (one duplicate)

| # | Slice | What breaks | Fix | Effort |
|---|---|---|---|---|
| 01 F1 | Design | `StatStrip` paints a `bg-status-*` class as **text** → ~1.6:1 figures at 18 call sites | `statusTextClasses`, one map | S |
| 03 CC-01 | Command center | "Healthy" with control plane/ingress/deployments unread; copy claims they were checked | healthy requires `snapshot.ready`; missing sources become attention items | S |
| 04 N-01 | Nodes | Fleet map invents coordinates from a hash of the node id | Remove the map; a list is honest | S |
| 04 N-02 | Nodes | Every map marker is hardcoded `healthy`/`connected` | Same removal | S |
| 04 N-03 | Nodes | Cluster links with the Swarm id; allocations/deployments query with the platform id → false "none" | Resolve the node first, key children off `item.nodeId` | M |
| 04 N-04 | Nodes | `NodesNav` is never rendered → Capacity and Diagnostics have no entry point | Render it in `nodes/layout.tsx` | S |
| 05 N-01 | Network | "Turn off" sends `public: null` = tear down the edge; the dialog says it keeps it | Correct copy + confirm, or add a non-destructive off state | M |
| 05 N-02 | Network | Editing any non-A/AAAA/CNAME/TXT record coerces it to `A` | Restrict Edit to supported types | S |
| 05 N-03 | Network | DNS "edit" is delete-then-create; a failed create loses the record | Update endpoint, or create-then-delete with rollback | M |
| 06 D-01 | Docker | Create container calls no API, toasts success | Disable + "not available yet" | S |
| 06 D-02 | Docker | Image pull/tag/push/export/remove toast "queued" with no endpoint; fake progress | Same | S |
| 07 P01 | Projects | Deploy trigger hardcodes four env names; any custom env fails "Invalid input" | Look up the project's environments | S |
| 07 P02 | Projects | Paused environment blocks deploys; no surface writes `isActive` | Add pause/resume control | M |
| 08 S8-01 | Services | Deploy target silently becomes `production` for `all`/custom envs | Never default; disable + name target | S |
| 08 S8-02 | Services | Provider schema fetch failure persists `null` config with a success toast | Block save on schema error | S |
| 09 09-01 | Deployments | "Details" always opens the newest run | Carry `deploymentId` | S |
| 09 09-02 | Deployments | Audit export drops the `targetId` filter | Pass it (also 15 F-01) | S |
| 10 F1 | Settings | Users search/filters only touch the loaded 20 rows | Send search/filters to the API | S |
| 11 11-01 | Auth/setup | Setup "Retry" calls `handleReset` → back to step 1, credentials lost | Retry the failed step; explicit "Start over" | S |
| 12 S-01 | States | Failed reads render `0` allocations / `unknown` engine | Distinguish error from zero | S |
| 13 A1 | Accessibility | Auth + setup have no `<main>` and no `<h1>` | `app/auth/layout.tsx` + `h1` | S |
| 14 R1 | Mobile | Images table `max-h-[calc(100vh-27rem)]` → 0 height under 432px | `dvh` + a mobile layout | S |
| 15 F-01 | Forms/tables | Same audit export filter bug as 09-02 | Duplicate — one fix | S |

**Duplicate:** `09-02` = `15 F-01` (audit export). **Related, not duplicates:**
`07 P01` and `08 S8-01` are the same environment-enum assumption in two code
paths; fix both. `04 N-06/N-07/N-08` and `03 CC-02` are the same presence-model
drift seen from two pages.

## Plan

### P0 — stop lying and stop losing data (12 fixes, ~2–3 days)

1. Remove the false success paths: Docker create + image ops (`06 D-01/D-02`),
   provider-config wipe (`08 S8-02`), audit export filter (`09-02`).
2. Remove fabricated evidence: fleet map (`04 N-01/N-02`), healthy-with-unread
   (`03 CC-01`), failed-read-as-zero (`12 S-01`).
3. Correct the two operations that destroy or mis-target: public-lane "Turn off"
   (`05 N-01`), deploy-target default (`08 S8-01`), custom-env validation
   (`07 P01`), DNS edit coercion (`05 N-02/N-03`).
4. Protect the operator's work: setup Retry (`11 11-01`), StatStrip contrast
   (`01 F1`), users search (`10 F1`).

### P1 — shared primitives (one to two weeks)

In this order, because each unlocks the next:

1. `statusTextClasses` + one semantic-colour module; migrate `StatStrip` (~18
   call sites) and the Docker/audit/approvals palettes.
2. `PageFrame` required + `actions`, sized from content; delete page-level
   `PageSkeleton` use; fix the two duplicate `loading.tsx` files.
3. `FormField` + `useDirtyForm` + permission gate; migrate the five service
   configuration pages, then project settings, then auth/setup.
4. `DataTableShell`; migrate users, audit, deployments, nodes, Docker.
5. Read-status contract; rewrite the verdict/vitals/chips consumers.
6. Mutation contract + one `ConfirmDestructive`.
7. `ROUTE_LABELS`; mount `NodesNav`; fix ⌘K's service filter and cmdk filtering.
8. Accessibility primitives: single `<main>`, skip target, document metadata,
   `<Command label>`, `ColumnHeader`, `Field`, auth layout.
9. Mobile: `pointer: coarse` layer, labelled table scroller, `dvh` overlays,
   rail sheet close control, `SectionNav` scroll-into-view.

### P2 — surface cleanups (two to three weeks)

Work the slice reports in score order, lowest first: **03/04/10/14 (2.50)**,
then **02/06/07/08/11/12/15 (2.67)**, then **05/09 (3.0+)**. Each slice report
already lists its own S2s with fixes and effort; the shared P1 work will delete a
third of them.

### P3 — polish

S3/S4 items, mostly copy, spacing and dead code. Two worth doing early because
they are deletions: remove the 720 lines of dead CSS/two drifting component forks
(`01` quick wins) and delete the orphaned `NodesNav`/`ClusterSummary` duplicates
once mounted.

## What is already strong (keep it)

- The **token palette** is correctly tuned where it is used: `--ring` 4.36/7.34,
  `--control-border` 3.43/3.36. The problem is consumption, not the palette.
- "Never colour alone" is enforced in `StatusBadge`, confirmations are real
  dialogs in Docker, and the service/deployment error states are unusually
  complete (no-replica, previous container, node unreachable, stream ended).
- **PPR is the right architecture**; it is unfinished, not wrong. The loader,
  prefetch and cache contracts are documented and tested.
- Copy is often specific and honest ("nothing here says whether the address
  exists", "not enforced yet"). The audit's Copy score (2.80) is dragged down by
  a minority of false claims, not by a bad voice.
- Density is a genuine strength (3.20): `StatStrip` replaced KPI cards, tables
  are compact, and the command center fits four questions in one panel.

## Open questions for the product owner

1. Is the fleet map meant to be geographic? If not, remove it; if yes, it needs
   real coordinates from the node.
2. Does an email transport exist? If not, every "Invitation sent" becomes
   "copy this link".
3. Should custom roles grant UI capabilities? Today they are assignable but
   resolve to zero capabilities.
4. Does "public lane off" need to be non-destructive? That is a contract change,
   not a copy change.
5. What mobile is supported — phone, tablet, or "it should not break"? The
   current answer is neither: density is desktop, and overflow is the strategy.
6. Is the 100-row window a temporary API limitation or the contract? Paging
   design depends on it.
7. Are provider/secret credentials expected to rotate without teardown?
8. Should node scope be a global, persisted control? It is honoured by 2 of ~20
   areas today and not stored in the URL.

## Index

| # | Report | Findings |
|---|---|---|
| 01 | [Design system & visual language](./01-design-system.md) | 15 |
| 02 | [App shell & navigation](./02-shell-navigation.md) | 16 |
| 03 | [Command center](./03-command-center.md) | 18 |
| 04 | [Nodes & cluster](./04-nodes-cluster.md) | 18 |
| 05 | [Network & providers](./05-network-providers.md) | 17 |
| 06 | [Docker / node engine](./06-docker-engine.md) | 18 |
| 07 | [Projects](./07-projects.md) | 18 |
| 08 | [Services](./08-services.md) | 18 |
| 09 | [Deployments & analytics](./09-deployments-analytics.md) | 18 |
| 10 | [Settings](./10-settings.md) | 18 |
| 11 | [Auth, setup & onboarding](./11-auth-onboarding.md) | 18 |
| 12 | [States, resilience & PPR](./12-states-resilience.md) | 17 |
| 13 | [Accessibility](./13-accessibility.md) | 17 |
| 14 | [Responsive & mobile](./14-responsive-mobile.md) | 15 |
| 15 | [Forms, tables & content](./15-forms-tables-content.md) | 18 |

Each report carries: scorecard, what already works, findings with evidence and
effort, systemic issues, quick wins and open questions. Start with the slice
report when fixing a surface; start here when choosing what to fix.
