# 38 — Projects redesign

## Verdict

The list and the shell are the two places an operator decides *what to work on* and
*where they are*. Today the list answers "what exists" but not "what needs me"
(a `StatStrip` of two numbers, a sort `Select` detached from the columns, a silent
100-row window), and the shell answers "where am I" with a nine-tab strip that
contains one stub tab, one dead-end read-only page and one hand-maintained mapping
that already lies (`P05`).

The design problem is not the table. It is that a project has three different
jobs stacked as equals — identity/navigation, day-to-day work (services,
deployments), and administration (environments, domains, team, settings) — and
the tab strip gives all three the same weight while gating writes on none of
them (`P03`). Target: a six-tab shell where the daily job is one click, the
administrative job is one level deeper, and every action is either permitted or
absent with a reason.

## Target design

**Job:** the list is a work queue ("which project is on fire"), the shell is a
workspace with a stable place for services, history, environments and
administration.

### List (desktop)

```
Projects                          [Freshness]  [All deployments]  [+ New project]
2 of 7 · 1 needs attention · 1 archived (show)

[ Search projects… ]        [ ] Include archived

Project            Services  Last deployment          Updated      ⋮
──────────────────────────────────────────────────────────────────────
checkout-api       4        ✕ failed · 6 min ago      2 h ago      ⋮
  Groups payments services…
storefront         2        ✓ running · 1 h ago       1 h ago      ⋮
internal-tools     0        Never deployed            3 d ago      ⋮
```

- Sort moves into the column heads (`aria-sort`); the standalone `Select`
  (`projects-view.tsx:325-351`) is deleted (F-16).
- Row actions collapse to one kebab: Open, Settings, Rename, Transfer ownership,
  Archive, Delete. Delete keeps typed confirmation (`project-dialogs.tsx:149-214`).
- Mobile: the table becomes the same card list the table is built from —
  name, last-deploy badge, one "Open" tap. No actions needing five columns.

### Shell

```
← Projects
checkout-api   [owner: ada]   environments: production · staging · preview
Groups payments services…                         [New service]  [⋯]

Overview  Services  Deployments  Environments  Team  Settings
──────────────────────────────────────────────────────────────
```

- Six tabs, one `PROJECT_SECTIONS` array (route, label, icon, required
  permission) consumed by both the nav and the active-segment map; the ternary
  chain at `project-detail-layout-inner.tsx:64-81` and the duplicate list at
  `project-section-nav.tsx:54-63` are deleted (`P05`).
- Header carries owner and environment chips (pause state visible from every
  tab), so a paused environment is not discoverable only on one page (`P02`).
- `New service` and the kebab are gated by `useProjectCan`; a read-only member
  gets `ProjectViewerNote`, not disabled buttons with no reason (`P03`).

### Page inventory

| Current path | Target | Action |
|---|---|---|
| `/projects` | `/projects?q=&sort=&dir=&archived=` | keep, filters + paging to URL |
| `/projects/:id` | same | keep (overview) |
| `/projects/:id/services` | same | keep (slice 40) |
| `/projects/:id/deployments` | same | keep (slice 42) |
| `/projects/:id/environments` | same | keep, gains pause/resume + linkable `?env=` |
| `/projects/:id/dependencies` | `/projects/:id/services?view=graph` | merge; delete route |
| `/projects/:id/domains` | `/projects/:id/settings/domains` | merge into Settings (slice 36 owns body) |
| `/projects/:id/secrets` | — | delete route + tab (`P04`) |
| `/projects/:id/team` | same | keep |
| `/projects/:id/configuration` | `/projects/:id/settings` | rename, anchored sections |
| `/projects/:id/configuration/environments/:envId` | — | delete read-only dead end (`P12`) |

### Component inventory

- Keep: `ProjectFormDialog` (the slice's only correct form:
  `project-dialogs.tsx:58-107`), `ConfirmDialog`, `ScopedSectionNav`,
  `EnvironmentsTable`/`ServiceEnvironmentMatrix`, `DomainVerificationSteps`,
  `RoleMatrix`.
- Extract: `PROJECT_SECTIONS`; `ProjectRowActions` (kebab + permission props);
  role label map beside `projectRoleSchema` (F-14).
- Delete: `secrets-view.tsx`, `environment-view.tsx` (detail), `overview`'s
  `StatStrip` (`overview-view.tsx:140-195`) and the list's (`projects-view.tsx:253-273`)
  — the app's own rule forbids top KPI strips (apps/web/AGENTS.md); replace with
  a header status sentence + inline chips.
- Delete the duplicate "Open" button next to the name link
  (`projects-view.tsx:461-475`).

## Destructive actions

| Delete | Why | Evidence | Prerequisite |
|---|---|---|---|
| Secrets tab and route | Permanent tab that cannot do anything; internal ticket and `authSecretRef` in operator copy | `secrets-view.tsx:81-104`, `:134-136`, `:152`; `P04` | Provider refs stay readable on the service provider config (one owner) |
| Environment detail page | Read-only duplicate of the Environments table plus a "go edit it elsewhere" paragraph; the only inbound link is the paused callout | `environment-view.tsx:43`, `:112-123`; `P12` | Name becomes a link to `?env=`, Edit dialog opens from URL |
| Dependencies tab | Read-only graph with no add/remove and no pointer to where edges are declared | `P15` | Graph renders under Services `?view=graph`; cycle members link to service config |
| Domains tab | Third surface for the same domain facts | `P18`; slice 36 | `/settings/domains` renders the same rows |
| "Invitation" vocabulary | API requires an existing account, creates the collaborator row immediately, and never sets `acceptedAt` — so "pending" is permanent and "sent" is false | `project.service.ts:252-257`, `repository.ts:465-472`, `MembersTable.tsx:185-203`, `team-view.tsx:158`; F-10 | Rename to "Add member"; drop pending badge + revoke-undo |
| Sort `Select`, 4 icon buttons, `StatStrip` | Same facts have a better home (column heads, kebab, header) | `projects-view.tsx:325-351`, `:461-529`; F-16 | None |
| `useState` filters/sort | Back/forward and links lose the view | `projects-view.tsx:114-116`; F-08 | `useTableFilters` + URL schema |

Risk: removing tabs breaks bookmarks. Every deleted route redirects (308) to its
target for one release; `/secrets` redirects to `/settings` on the project, not
to the fleet secret page.

## New features & actions

| # | Feature | Value | Surface | Data / API need | Effort | Dep |
|---|---|---|---|---|---|---|
| 1 | Project templates | First service + env set without nine steps | Create dialog "Start from template" | `templateContract.list/findById` exists (`packages/contracts/bff/modules/template`); project create takes `templateId` | M | — |
| 2 | Archive / restore | Retire a project without destroying evidence | List filter, kebab, Settings danger zone | `archivedAt` on project, exclude by default, `?archived=1` | M | migration |
| 3 | Transfer ownership | The only way out for a departing owner | Member row action + list kebab | `POST /projects/{id}/transfer` `{userId}`; demote previous owner | M | new endpoint (`P10`) |
| 4 | Activity feed | "What changed here" without leaving the project | Overview card | audit list with `targetId` (= project id); contract already accepts it (F-01) | M | — |
| 5 | Resource summary | One read for services/domains/envs/last deploy | Overview header chips | list returns `_count` + `latestDeployment` (`projectWithStatsSchema`) | S | contract |
| 6 | Bulk environment ops | Clone an env and enable the same services; pause several | Environments toolbar, selection | clone copies rows server-side, or client loop over `upsertServiceEnvironmentLink` | M | #7 |
| 7 | Real environment lifecycle | Pause, resume, clone with a stated payload | Environments row menu | add `isActive` to `projectUpdateEnvironmentContract` body (`project/modules/project/environments/update.ts:17-30`) | S | API |
| 8 | Member identities in one read | Team works without `user:list` and beyond 100 users | Team table | collaborator response carries name/email/avatar (`team-view.tsx:82-90` currently gates on `user:list` and a 100-row window) | S | contract |

## Implementation plan

**Phase 1 — orientation and deletions.** Add `PROJECT_SECTIONS` and delete both
tab lists; remove `secrets`, `dependencies`, environment detail and the
`/configuration` → `/settings` rename with redirects. Acceptance: every path in
the inventory table resolves; `aria-current` is correct on all six tabs;
`bun run web -- test` project tests pass.

**Phase 2 — gate every project write.** Gate invite/role/remove
(`team-view.tsx:119-123`, `MembersTable.tsx:137-151`), env create/edit/clone/
delete and matrix toggles (`environments-view.tsx:262-270`, `:323-326`),
domains (`domains-view.tsx:185-193`), settings cards
(`GeneralConfigCard.tsx:169-179`, `ConfigSectionCard.tsx:139-148`) with
`useProjectCan(...)` and render `ProjectViewerNote`. Acceptance: a `member`
sees no enabled control that the API would 403; every hidden control has a note.

**Phase 3 — team tells the truth.** Rename invite → "Add member" with an account
lookup (email → existing user; 404 becomes "No account with that address — invite
them in Settings → Users"). Delete the pending state, `MailWarning`, and
invitation-revoke undo. Add self-removal/self-demotion copy and guard (`P11`),
role labels from `projectRoleMeta` (F-14), and Transfer ownership (`P10`).
Acceptance: no string in the team surface mentions email delivery; the owner row
has a working transfer path.

**Phase 4 — environments.** Add `isActive` to the update contract/service; add
Pause/Resume to the row menu; make the name a link to `?env=` that opens the edit
dialog; extend `EnvironmentFormDialog` with rules and a clone checklist naming
what is copied (`project.service.ts:592-604`). Point
`PAUSED_ENVIRONMENT.settingsLabel` at this control. Acceptance: an environment
paused via API can be resumed in the console; a clone states that service links
and variables are not copied.

**Phase 5 — list truth.** Server-side `projectId` filters and paging (P09), column
sorting, `q`/`sort`/`archived` in the URL, kebab actions, mobile cards, and a
header status sentence replacing the `StatStrip`. Until the list can return
`_count`, render "showing first 100 of N" and disable search when the window is
full — never `100 of 100`.

**Phase 6 — capabilities.** Archive, templates, activity feed, bulk environment
ops. Each ships behind a capability and an empty state that explains the
prerequisite; no success toast without a mutation.

**Phase 7 — frames and copy.** Pass a real `PageFrame` fallback on every project
tab (only `projects/page.tsx:32` has one today); delete the project-local
relative-time fork (F-11); remove ticket IDs and `authSecretRef` from copy.

## Acceptance criteria

1. `/projects/:id/secrets`, `/dependencies`, `/configuration/environments/:envId`
   and `/projects/:id/domains` return 308 to their targets; no tab strip entry
   points at a deleted route.
2. A member (read-only) sees no enabled write control on Team, Environments,
   Domains or Settings, and `ProjectViewerNote` explains the boundary once per
   page.
3. Adding a member shows no "invitation", "sent" or "pending" copy; removing a
   member you are yourself names the consequence before the mutation.
4. An environment with `isActive=false` can be resumed from the Environments
   row, and the paused callout in Deployments links to that row — not to a
   read-only page.
5. The project list has `q`, `sort`, `dir` and `archived` in the URL, sorts from
   the column heads, and never reports a count that disagrees with the rows.
6. Every project tab has a `fallback` whose header and box match the real page;
   no project surface renders a top KPI strip.

## Open questions

- Do environments belong at top level or under Settings? Pause/clone is
  operational, not administrative, so this proposal keeps the tab; revisit if
  Environments becomes mostly a setup screen.
- Does "archive" also stop deployments and container runs, or is it visibility
  only? The confirmation copy depends on the answer.
- Who may transfer ownership — current owner only, or platform admin too?
  `P10` assumes owner-only; the API must agree.
- If project-level invites are really "add an existing account", should project
  admins be allowed to create accounts (the Settings invite flow), or is that
  deliberately a platform-admin job?
