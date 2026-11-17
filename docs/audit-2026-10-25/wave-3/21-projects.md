# 21 — Projects: list, shell, access

Baseline: the wave-2 cut shipped — `settings` replaced `configuration`,
environments gained pause/resume + compare, the dependency graph moved onto the
services list, and `archivedAt`/`transferOwnership` landed in the contracts. What
did **not** ship: the list, the shell's persistence, the settings organisation,
and any UI for the two new mutations.

## 1. Modern direction

**Job.** The list answers *which project is on fire*; the shell answers *where am
I and what is the state of this thing*. Both are instruments, not indexes.

**List: a table, not cards — at every width above 768px.** A project row carries
three comparable facts (last run, service count, updated) and no thumbnail, no
sparkline, no cover art. Tiles would be table rows with the columns thrown away,
and "sort by last deployment" becomes a scan. Below 768px the same record renders
as a card (name, run badge, `Open`) because a five-column table on a phone is a
horizontal scroll, not a list. No card grid, no view toggle.

- **Lead column** — name at 15px/medium, description truncated to one muted 13px
  line, `IdChip` removed (copy-id becomes a kebab action; the id is not a fact
  anyone scans).
- **Rows** 40px, hairline dividers, no zebra, no shadow; hover is a 1-step surface
  wash. Column heads sort (`aria-sort`, caret on hover only) and own the sort.
- **Colour** is semantic only: `danger` for a failing last run, `success` for
  running, `pending` for in-flight. No per-project hues anywhere.
- **The one idea in the list is the attention filter**: a segmented control
  `All · Needs attention · Archived` above the table, counts in the labels. It is
  the queue view of projects.
- **Motion**: a row arriving through a stream invalidation gets one 400 ms
  background wash; `prefers-reduced-motion` drops it. No page transitions.
- **Header** is a status sentence, never a KPI strip (the app's own rule):
  `7 projects · 2 need attention · 1 archived`.

**Shell: five tabs, a fact line, and a strip that never disappears.**
Header = back link, name, one muted fact line (`owner ada · production staging
preview · 4 services · last run 6 min ago`), then the tabs. A paused environment
shows as `production (paused)` — pause is a project state, not a secret of the
Environments page. The strip renders on *every* project route including the
services list; the service detail keeps its own sub-shell **under** it with a
breadcrumb (`checkout-api / web`) instead of replacing it
(`project-detail-layout-inner.tsx:59-61` currently returns children bare, so
`/projects/:id/services` has no project identity at all). Settings becomes a left
in-page nav + `?section=` (`general · domains · access · danger`), because five
400px cards is a scroll, not a page.

## 2. Page organisation

| Current | Target | Action |
|---|---|---|
| `/projects` | `/projects?q=&sort=&dir=&filter=` | rewrite: URL filters, column sort, kebab, attention segmented control |
| `/projects/:id` | same | rewrite: fact line + attention / runs / activity |
| `/projects/:id/services` | same | keep; **shell persists** (today it is dropped) |
| `/projects/:id/environments` | same | keep; compare stays; gains bulk selection |
| `/projects/:id/environments/[environmentId]` | `/projects/:id/environments?env=` | **delete** — restates rules editable on the list, links back to them |
| `/projects/:id/environments/compare` | same | keep; gains "apply to target" |
| `/projects/:id/settings` | `/projects/:id/settings?section=` | rewrite as anchored sections |
| `/projects/:id/team` | `/projects/:id/settings?section=access` | **merge** — one administrative page |
| `/deployments?project=` (tab) | same | keep; the tab becomes active by query, not by segment |

Why team merges: "who can see this" is administration, one URL away already, and
the sixth tab is what pushes the strip into horizontal scroll at 375px. Removing
it leaves two distances: the daily job (Services) and the administrative job
(Settings). Transfer ownership stays discoverable from the row kebab.

Settings sections: `general` (name, description, network zone) · `domains`
(inventory of service bindings + zone; writes stay on the service config — one
owner) · `access` (members, add member, transfer) · `danger` (archive, delete).
Deployment/security/resource cards fold into `general` as compact rows, not
four full-width cards (`settings-view.tsx:60-67`). Environments stays a tab, not
a Settings section: pause, clone and compare are operational
(`environments-view.tsx:208-228`, `:287-307`). The detail route goes because both
its real actions fit in the row menu and its rules table is a read-only copy of
the matrix.

## 3. Destructive actions

| Delete | Why | Evidence | Replaces it |
|---|---|---|---|
| Card per settings section | 5 cards, no anchors, no section URL; every visit re-scrolls | `settings-view.tsx:60-67` | `?section=` + in-page nav |
| Project `StatStrip` | Forbidden top KPI strip; "N failing" is computed from the newest 8 deployments and under-reports | `overview-view.tsx:139-194`, `:124-127` | header fact line + attention block |
| Team tab + route | Duplicate administrative surface; sixth tab forces strip overflow | `team-view.tsx:124-130` | `settings?section=access` |
| Environment detail route | Read-only restatement of rules; only real actions are pause + promote | `environment-view.tsx:141-206` | row menu + compare toolbar |
| Standalone sort `Select` | Sort belongs to the column heads; the select is a second control for the same fact | `projects-view.tsx:298-324` | `aria-sort` heads |
| `Open` button per row | Duplicates the name link | `projects-view.tsx:436-448` | name link + kebab |
| Second tab list in the layout | Ternary chain omits `deployments` and never marks it active | `project-detail-layout-inner.tsx:64-75`, `project-section-nav.tsx:40-59` | one `PROJECT_SECTIONS` array |
| `IdChip` in list rows | An id is not a scannable fact | `projects-view.tsx:388-391` | kebab "Copy id" |
| Client-side glance over 3 windows | Counts are a function of a global 100-row window, not the project | `projects-view.tsx:93-99`, `_utils/project-overview.ts:33-56` | server `_count` + `latestDeployment` (#2) |

Every deleted route 308s to its target (env detail → `?env=`, team → `#access`).
`useSetProjectArchived` and `useTransferProjectOwnership` (`domains/project/hooks.ts:307-328`)
exist with no caller — the deletion of nothing is why these features are "missing".

## 4. New features & actions

| # | Capability | Value | Surface | Data / API need | Effort | Dep |
|---|---|---|---|---|---|---|
| 1 | Project templates | First service + env set in one step instead of the wizard | Create dialog: "Start from template" | `projectCreateContract` gains `templateId`; the existing `template` module is a *deployment* template (kind/key/version), so the service must expand it into project+service+env | M | contract |
| 2 | One-list read | Replaces three 100-row windows; counts correct beyond 100; deletes `buildProjectGlance` | List + Overview | list returns `projectWithStatsSchema` fields (`_count`, `latestDeployment`) — the schema exists, the list response does not use it | S | contract |
| 3 | Project activity | "What changed here" without leaving the project | Overview block, 10 rows | `audit.list { targetId: projectId }` — accepts it today (`contracts/identity/modules/audit/index.ts:24`) | S | — |
| 4 | Archive / restore | Retire a project without destroying evidence | Kebab + `?filter=archived` + danger section | `archivedAt` on update; `list.archived`. Both shipped, **no UI** | S | — |
| 5 | Transfer ownership | The only exit for a departing owner; today the UI claims it exists | Access section + kebab | `project.transferOwnership` exists and demotes the previous owner | S | — |
| 6 | Bulk environment ops | Clone an env and enable the same services; pause several | Environments multi-select toolbar | client loop over `upsertServiceEnvironmentLink`; `cloneEnvironment` copies config but **not** links (`project.service.ts:669-704`) | M | — |
| 7 | Apply-from-diff | Turn "compare" into "promote these rules" with a change count | Compare toolbar | existing `updateEnvironment` per changed key + diff already computed (`environment-diff.ts`) | M | — |
| 8 | Domains inventory | The project's domain facts have no page at all after the Network merge | `settings?section=domains` | `listProjectDomains` exists and is only used by the create wizard's picker | S | — |

## 5. Implementation plan

**P1 — one source of truth for the shell.** Add `PROJECT_SECTIONS` (route, label,
permission, `matchesQuery`); delete the ternary chain and the second list; render
the layout on `services` too, with a service breadcrumb in the sub-shell. Files:
`project-section-nav.tsx`, `project-detail-layout-inner.tsx`,
`services/layout.tsx`. Check: `aria-current` on exactly one tab; the project name
shows on `/projects/:id/services`. 

**P2 — settings and access.** `?section=` nav; fold the five cards into
`general`/`domains`/`access`/`danger` rows; port `team-view` into `access` and
308 `/team`; wire transfer (typed confirm, demotes self to maintainer). Files:
`settings/settings-view.tsx`, `_components/team/*`, new
`_components/settings/SectionNav.tsx`. Check: `/team` 308s; a non-owner sees no
add/remove/transfer control and one viewer note.

**P3 — the list.** Server filters (`filter: { projectId }` on services, the list
`archived` flag), `_count` + `latestDeployment` from the list response, URL state
for `q/sort/dir/filter`, column-head sort, kebab (Open, Settings, Copy id, Rename,
Transfer, Archive, Delete), attention control, mobile cards. Files:
`projects-view.tsx`, `_utils/project-overview.ts` (delete `buildProjectGlance`),
`_components/list/project-dialogs.tsx`. Check: `/projects` makes no services or
deployments request; `N of N` is gone.

**P4 — environments.** Delete the detail route, move Promote into the row menu
and the compare toolbar, add multi-select + bulk pause/enable, add "apply N
changes" on compare. Files: `environments-view.tsx`, `EnvironmentsTable.tsx`,
`compare-view.tsx`, `routes` regeneration via `dr:build`. Check: pause → resume
→ compare → apply round-trips; a clone states that service links are not copied.

**P5 — overview.** Replace `StatStrip` with the header fact line; failing count
from the project-scoped deployments read (not `.slice(0, 8)`); add the activity
block; keep the 8-row run list. Files: `overview-view.tsx`,
`project-detail-layout-inner.tsx`. Check: a failing service outside the newest 8
still appears in attention.

**P6 — capabilities.** Templates (#1), bulk clone-with-links (#6), archive
(#4). Each ships with an empty state naming its prerequisite; no toast without a
mutation. Check: archiving removes the row from `All` and shows it under
`Archived`; restore is one click.

## 6. Acceptance criteria

1. `/projects/:id/team` and `/projects/:id/environments/:envId` return 308 to
   their targets, and no tab in the strip points at a deleted route.
2. The project shell (name, fact line, five tabs) renders on the services list;
   `aria-current` is set on exactly one tab for every project URL, including
   `/deployments?project=<id>`.
3. `/projects` issues one project list request and no services/deployment list
   request; every count it shows comes from that response or is `—`.
4. `q`, `sort`, `dir` and `filter` survive reload and back/forward; clicking a
   column head changes `sort` and sets `aria-sort` on that head only.
5. A `member` sees no enabled write control in Settings, Access or Environments;
   one viewer note explains the boundary per page.
6. An environment paused via the API can be resumed from the row menu and appears
   as `(paused)` in the project fact line.

## Open questions

- Does archive stop deploys and containers, or is it visibility only? The copy
  depends on it (`archivedAt` is currently a pure list flag).
- Is `settings?section=` enough for Access, and who may transfer/archive — owner
  only or `project:write`? The kebab and `danger` must match the API.
- Templates: expand server-side into services+envs, or create the project and let
  the wizard prefill? The second is a UI-only illusion of a template.

## Cross-slice notes

- 20 owns the event-stream component the Overview activity block reuses; 22 owns
  the diff/promote contract #7 is a toolbar over; 23 owns the services list the
  shell must stop dropping.
- 12 deep-links attention items to `/projects/:id?filter=attention` — that URL
  shape is decided here.
