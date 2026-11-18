# 06 — Projects list and project shell, element by element

Settled upstream and not reopened here: `wave-3/REWORK.md` §2.2 (page map, five tabs,
`?section=general|domains|access|danger`, URL filters), `wave-3/21-projects.md` (list
columns, attention segmented control, kebab inventory, archive/transfer as capabilities).
This slice counts the controls that exist and records what the area-level pass could not
see from above.

## 1. Scope & method

Enumerated the whole `/projects` subtree: **15 routes** (`find . -name route.info.ts | wc -l`),
of which the lens covers 3 surfaces plus the shell they share. Counted on those: 5 table
columns, 4 row actions, 1 sort control with 4 options, 3 dialogs on the list and 3 on team,
5 settings cards, 6 tab entries, 2 empty states, 0 archive controls, 0 transfer controls.
Every count is from the tree at this commit; every claim carries `file:line`.

Primary files: `projects-view.tsx` (552), `[projectId]/_components/project-detail-layout-inner.tsx`
(161), `project-section-nav.tsx` (102), `overview-view.tsx` (290), `settings/settings-view.tsx`
(69), `team/team-view.tsx` (326), `_components/team/MembersTable.tsx` (320),
`_components/list/project-dialogs.tsx` (214).

## 2. Current state, element by element

### 2.1 `/projects` — the list

Five columns (`projects-view.tsx:349-359`), no sort affordance on any head, no row kebab.

| element | read | action | reachable | verdict |
|---|---|---|---|---|
| Project cell | name link (15px medium) + description + mono id + copy button | open project | yes | rewrite: drop `IdChip` (`:388-391`), keep name + one-line description |
| Services | right-aligned integer from `buildProjectGlance`, `—` when a window failed (`:393-398`) | none | n/a | rewrite: server `_count.services` (already in the findById schema) |
| Last deployment | newest run **of the project** as `StatusBadge` + relative time; else “Never deployed” / “Not in the latest deployments” (`:399-425`) | none | n/a | rewrite: per-row failing count, not only the newest run |
| Updated | `RelativeTime(updatedAt)` (`:426-433`) | none | n/a | keep |
| Actions | `Open` button, Settings icon, Rename pencil, Delete trash (`:434-508`) | open / settings / rename / delete | yes | rewrite: one kebab (Open, Settings, Copy id, Rename, Transfer, Archive, Delete) |
| Search | `Input`, placeholder “Search by name, description or id”, client filter (`:286-297`) | filters the 100-row window | yes, not in URL | rewrite: `?q=` reaching the API |
| Sort | `Select` with 4 options — Recently updated, Last deployment, Name (A–Z), Newest first (`:298-324`) | client `sortProjects` (`_utils/project-overview.ts:57-76`) | yes, not in URL | delete: column heads own sort |
| Count | `{visible.length} of {projects.length}` with `role="status"` (`:325-330`) | none | n/a | delete: windowed count is not a fleet fact |
| Create / edit dialog | 2 fields: Name (required, ≤100), Description (optional); edit prefills the same two (`project-dialogs.tsx:81-124`) | create/update + toast | yes | keep, add template + zone when they ship |
| Delete dialog | typed-name confirm, names the service count (`:149-213`) | delete | yes | keep, but the count must not default to 0 (`:544`) |
| Empty (no projects / no match) | `EmptyState` + “Create your first project” (action hidden without `project:create`), `FilteredEmptyState` + clear (`:266-281`, `:333-343`) | create / clear | yes | keep |
| Glance failure | `role="status"` line + Retry (`:248-264`) | refetch both windows | yes | keep; the only honest window disclosure on the page |
| Archived view | absent — no control, no filter, no badge, no row | none | **no** | add: `?filter=archived`, row badge, restore |

The table sits inside a `Card` (`:283-284`), not the full-width template table, and below
`md` the same five columns render as a horizontal scroll with no card record (`:345`).

### 2.2 `/projects/[id]` — the shell

| element | read | action | reachable | verdict |
|---|---|---|---|---|
| Back + eyebrow + title | ghost `ArrowLeft` with `sr-only` “Back to projects”, eyebrow “Project”, name (`layout-inner:126-139`) | to `/projects` | yes | keep; add the fact line below |
| Description | project description, or nothing (`:140`, `:118-121`) | none | n/a | rewrite: fact line (`owner · envs · N services · last run`) |
| Header action | one outline `Settings` button (`:141-150`) | to settings | yes | merge into the tab strip |
| Tab strip | 6 entries — Overview, Services, Deployments, Environments, Settings, Team (`project-section-nav.tsx:40-51`) | route links | yes | rewrite: 5 route-backed tabs |
| Deployments tab | global list with `?project=` (`:76-88`) | leaves the project shell | yes, never active | delete as a tab; scope bar instead |
| Active state | `useSelectedLayoutSegment` ternary, 5 branches, no `deployments` (`layout-inner:64-75`) | none | n/a | rewrite: one `PROJECT_SECTIONS` array with `matchesQuery` |
| Services subtree | `segment === 'services'` returns children bare — no header, no tabs, no identity (`:59-61`; `services/layout.tsx:17`) | none | **no project identity** | rewrite: shell persists, service sub-shell below it |
| Loading / forbidden / error | skeleton mirrors header + nav; `NoAccess` for both forbidden and missing; destructive `Alert` + Retry for other errors (`project-detail-skeleton.tsx:9-22`, `layout-inner:84-115`) | retry | yes | keep |

### 2.3 Overview blocks (`/projects/[id]`)

| block | read | action | reachable | verdict |
|---|---|---|---|---|
| StatStrip | 3 items: Services (+“N switched on”), Environments (+first 3 names), Recent deployments (+“N services failing”, danger tone) (`overview-view.tsx:139-194`) | none | yes | delete: forbidden top KPI strip (`apps/web/AGENTS.md`); two of the three numbers are window properties |
| Services | count only — no list, no names, no failing one | none | n/a | rewrite: compact list of top-level services with last-run lamp |
| Failing | derived from the newest **8** deployments in a 50-row project read (`:81-90`, `:123-127`) | none | yes | rewrite: from `_count` + per-service latest run |
| Runs | “Latest deployments”, 8 rows: status, service name link, env badge, relative time; the row links to the **service**, the run has no address (`:260-284`, `deployments/route.info.ts:12`) | to the service | run unreachable | rewrite: rows link to the run, add duration + trigger |
| Activity | absent — no block, no route (`audit.list { targetId }` accepts it) | none | **no** | add: 10-row activity block |
| Empty / partial failure | `EmptyState` with “Create a service” / “Open services”; `InlineError` for the first failing read + Retry all (`:238-258`, `:95-137`) | create/open, retry | yes | keep |

The page already loads `useProject` (`:51`), whose response carries `_count.{services,
deployments,collaborators}` and `latestDeployment` (`contracts/entities/.../core.schema.ts:21-33`),
then issues two more list reads to recompute a worse version of the same facts.

### 2.4 `/projects/[id]/settings`

Five stacked cards, no left nav, no `?section=`, no URL for a section (`settings-view.tsx:57-67`).

| card | fields | action | reachable | verdict |
|---|---|---|---|---|
| General | Name, Description, Base domain (`GeneralConfigCard.tsx:76-104`) | save | yes | keep, absorb the next three as rows |
| Deployment / Security / Resource | strategy + defaults, security defaults, resource defaults (`ProjectConfigSections.tsx:108`, `:240`, `:305`) | save each | yes | merge into general |
| Contracts | API contract list (`project-contracts-card.tsx:133`) | none | yes | keep as a read-out, or move to a developer section |
| Domains / Access / Danger | absent — no section, no inventory, no archive, no delete here | none | **no** | add three sections |

### 2.5 `/projects/[id]/team`

One card, 4 columns, 3 dialogs (`team-view.tsx:111-162`, `MembersTable.tsx:74-81`).

| element | read | action | reachable | verdict |
|---|---|---|---|---|
| Header count | “N members — who can see and change this project…” (`team-view.tsx:118-121`) | none | yes | rewrite: use `memberSummary` (pending invites) |
| Invite | `InviteButton` + `InviteMemberDialog` (email, role) (`:124-129`, `:164-193`) | invite + toast | yes | keep |
| Member cell | avatar, name, email (resolved from `user:list`, else “Teammate”) | none | yes | keep |
| Role | `Select`, disabled for sole owner / updating / no capability (`MembersTable.tsx:303-330`) | change role + undo toast | yes | keep |
| Status | literal `Has access` badge on **every** row (`:167`, `:260`) | none | yes | rewrite: active vs pending from `acceptedAt` |
| Actions | remove, disabled for the sole owner or without `member:remove` (`:271-292`); one `role="note"` viewer paragraph (`team-view.tsx:132-140`) | confirm + remove | yes | keep |
| Owner row | absent — the owner is not a collaborator row at all | none | **no** | add: explicit owner row |
| Transfer | absent — hook exists, no caller (`domains/project/hooks.ts:307-315`) | none | **no** | add |

### 2.6 Archive and transfer controls

| control | state |
|---|---|
| Archive / restore | `useSetProjectArchived` (`hooks.ts:323-330`) has zero callers; no UI string mentions archiving; `?archived=1` is never sent (`contracts/project/modules/project/list.ts:49-63`) |
| Archived row | never rendered: the API excludes archived by default (`repository.ts:114-120`) and the list has no toggle |
| Transfer | `useTransferProjectOwnership` (`hooks.ts:307-315`) has zero callers; no dialog, no menu item, no row |
| Delete | the only destructive control that exists — list row only, not in settings |

## 3. Target specification

**`/projects` (1536, `list` template).** Header: eyebrow `Workloads`, `Projects`, count
sentence `N projects · M need attention · K archived`, actions = New project. Then one row:
search (`?q=`), attention segmented control `All · Needs attention · Archived` with counts,
no sort select. Then one full-width table, no Card, sticky head, sortable heads with
`aria-sort` on one head: Project (name + truncated description), Owner (name, “You”),
Services (`_count`, `—` on failure), Failing (`N of M`, danger only when >0), Last run
(status, relative time, links to the run), Updated. Row actions: single kebab — Open,
Settings, Copy id, Rename, Transfer ownership, Archive, Delete. One request: the project
list. Archived rows carry an `Archived` chip and only Archive→Restore in the kebab. Below
768 px the same record renders as a card: name, owner, failing lamp, last run, kebab.

**`/projects/[id]` (1200, `detail`).** Back link, name, one fact line
(`owner ada · production, staging · 4 services · last run 6 min ago`, with `(paused)` on
any `isActive: false` env), then route-backed tabs: Overview, Services, Environments,
Settings. Overview: services block (top-level services, last-run lamp, count), attention
block (failing services, from `_count` + service latest run), runs block (8 rows, each
addressed to its run), activity block (10 audit rows). No StatStrip. The shell renders on
`services` and on `services/[serviceId]`, with the service breadcrumb below the strip.

**`/projects/[id]/settings?section=` (880, `form`).** Left in-page nav: General, Domains,
Access, Danger. `general` = identity + deployment/security/resource as compact rows.
`domains` = service bindings + zone, read-only with links to the owner. `access` = the
current team table plus an owner row and Transfer. `danger` = Archive (one click,
reversible) and Delete (typed name). Unknown `section` → `general`, not 404. `/team` 308s
to `?section=access`.

## 4. Defect ledger

| # | defect | evidence | user-visible consequence |
|---|---|---|---|
| D1 | “N services failing” counts only the newest 8 of a 50-row read | `overview-view.tsx:81-90`, `:123-127` | a project with 9 failing services can read “1 service failing” |
| D2 | `IdChip` (mono id + copy) in every list row | `projects-view.tsx:388-391` | the scannable line is a uuid prefix; copy-id should be a kebab action |
| D3 | Two tab derivations: 6 declared, 5 routed, 5 in the active ternary | `project-section-nav.tsx:40-59`, `layout-inner:64-75` | Deployments never gets `aria-current`; a screen reader sees 6 tabs and a current one only sometimes |
| D4 | `Open` button duplicates the name link | `projects-view.tsx:436-448` | two targets per row for one destination, and 4 controls where a kebab belongs |
| D5 | Services subtree renders with no project header or tabs | `layout-inner:59-61`, `services/layout.tsx:17` | on `/projects/:id/services` the user cannot see which project they are in or reach its siblings |
| D6 | The owner is never a collaborator row — create inserts none, transfer deletes the target's | `project.service.ts:100-123`, `repository.ts:560-605`, `project-access.ts:42-48` | the team page omits the owner; `countOwners` returns 0, so “Last owner — cannot be demoted” can never render |
| D7 | No transfer dialog although the API and hook exist | `hooks.ts:307-315` | a departing owner has no exit; the only other route is delete |
| D8 | No archive control or view; `?archived=1` never sent | `hooks.ts:323-330`, `list.ts:49-63`, `repository.ts:114-120` | archiving via the API makes a project vanish from the UI with no way to see or restore it |
| D9 | The glance is three global 100-row windows | `projects-view.tsx:93-99`, `_utils/project-overview.ts:30-53` | with >100 projects/services/deployments every count and “last deployment” is a property of a window presented as truth |
| D10 | Search + sort are `useState`, not URL | `projects-view.tsx:112-114` | filters die on reload and on back from a project; no link can carry a sorted view |
| D11 | No `aria-sort`, no direction control; “Name (A–Z)” and “Newest first” bake direction into the option | `:298-324`, `:349-359` | assistive tech cannot tell which column sorts; no descending-name or oldest-first view exists |
| D12 | `N of M` is the window length; >100 projects truncate silently, no pager | `:325-330`, `list.ts:18` | “100 of 100” is a lie for the 101st project; rows simply are not there |
| D13 | Delete is gated by global `project:delete` OR ownership, but the API requires ownership | `projects-view.tsx:492-497`, `project.entity.ts:205-216` | a platform admin gets an enabled Delete, types the name, then receives Forbidden |
| D14 | Rename is gated by global `project:write` OR ownership, ignoring the project role | `projects-view.tsx:471-476`, `project.entity.ts:58-72` | a project maintainer (API-allowed) sees Rename disabled with no explanation |
| D15 | Team status cell is a hardcoded `Has access` | `MembersTable.tsx:167`, `:260`; unused `memberState`/`memberSummary` at `_utils/team.ts:9-13`, `:113-121` | an unaccepted invitation reads as live access, and the header count omits pending invites |
| D16 | Delete copy falls back to “0 services” when the glance failed | `projects-view.tsx:544` | the confirm screen can under-state what is destroyed on the one action that cannot be undone |
| D17 | Overview ignores `_count`/`latestDeployment` it already fetched and re-reads two lists | `overview-view.tsx:51-62`, `core.schema.ts:21-33` | four reads per project page; the strip and the run list can disagree with the project record |
| D18 | Run rows link to the service; the run has no address | `overview-view.tsx:267-274`, `deployments/route.info.ts:12` | “what failed” opens a service page, not the failing run |

## 5. New features & actions

| # | capability | surface | data need | effort |
|---|---|---|---|---|
| N1 | Per-row failing count (`2 of 7 services`) instead of the single newest run | list, Last run column + attention filter | per-service latest run for the page of projects — `latestDeployment` is project-wide only, so a `_count.failingServices` on the list response | M |
| N2 | Bulk archive / restore from row selection | list toolbar | none beyond `update.archivedAt`, already shipped; batched mutations | S |
| N3 | Owner column with resolved name and “You” | list, between Project and Services | `ownerId` is on the row; one `user:list` lookup map (the team page already builds one) | S |
| N4 | Invite lifecycle: pending chip, resend, revoke | team `/settings?section=access` | `acceptedAt` is on the row; revoke = existing remove; resend = re-invite by email | S |

## 6. Acceptance criteria

1. `/projects` issues exactly one data request; every number it shows comes from that
   response or renders `—`, and `N of M` no longer exists.
2. On a 120-project tenant the list shows a pager (or cursor) and page 2 is reachable; the
   archived control reports the true archived count.
3. `q`, `sort`, `dir` and `filter` survive reload and back/forward; exactly one column head
   carries `aria-sort` and clicking it toggles direction.
4. Every row has one kebab containing exactly Open, Settings, Copy id, Rename, Transfer,
   Archive, Delete — each item enabled only when the API would accept it, so D13's admin
   Delete case cannot be clicked.
5. `/projects/:id/services` and `/projects/:id/services/:serviceId` render the project name
   and the tab strip, visible without scrolling at 375 px.
6. Exactly one tab has `aria-current="page"` on every project URL, including settings
   sections, and no tab points at a deleted route.
7. Archiving a project removes it from `All`, adds it to `Archived` with a restore action,
   and makes its project page show an `Archived` chip instead of a dead end.
8. The team page lists the owner as a row and disables demote/remove only for the last
   owner; a pending invite never reads `Has access`.
9. A project with 9 failing services reports 9, on both the list row and the overview.

## 7. Cross-slice notes

- 07 (environments) owns the paused state this shell must surface in the fact line; 08
  (services) owns the masthead the shell must stack above, not replace.
- 19 (destructive actions) inherits D8/D13/D16: the delete copy must be computed from a real
  count, and archive must be the reversible default.
- 21 (tables) owns the sortable-head primitive and the mobile card form both tables here
  need; 28 (permissions) owns D13/D14 — one project-scoped capability read, never
  `global permission OR ownerId`.
- 29 (link graph): D18 is a dead end — a failing run is not addressable from anywhere.
