# 15 — Access: people, person, roles, team, element by element

Wave-4 slice 15. Lens: every cell, dialog and guard on the access surfaces. Settled
input (not reopened): `wave-3/29-users-roles.md` (one area, two objects, matrix not
`<details>`), `wave-3/38-access.md` (person ledger, ownership preflight, transfer,
access audit), `wave-3/REWORK.md` §4.3 (29/05 win the route map), §5 (no modal that
creates an object; no control whose capability the console cannot resolve). No code
changes.

## 1. Scope & method

Read: `settings/users/users-view.tsx` (838) + its 8 components and `_models`/`_utils`;
`settings/roles/{roles-view.tsx (368), page.tsx}` + `role-dialog.tsx` (393);
`components/auth/role-matrix.tsx` (130); `lib/access/*`; `use-settings-areas.ts`;
`projects/[projectId]/team/*` and `projects/_components/team/*`. Server:
`invitation/{crud,schema}.ts` + controller, `role.service.ts`, `user.controller.ts`,
`project.service.ts`, `project.repository.ts`, `project/deployment.ts`,
`platform-audit-events.ts`.

Enumerated: **4 surfaces** (users ×2 lenses, roles, team); **0 person routes**
(`settings/users/` has no child dir); **1 table of 4 columns** + **1 strip of 5 row
buttons** (`users-view.tsx:597-697`); **13 dialogs** (8 people, 2 roles, 3 team); **1 role
table of 5 columns** with `<details>` per capability cell; **1 `<dl>` of N role
descriptions** on the *people* page; **1 team table of 4 columns** plus a mobile card
list; **0 owner rows**, **0 transfer controls**, **0 audit links**, **1 unused transfer
hook** (`hooks.ts:307`).

## 2. Current state, element by element

### 2.1 `/settings/users` — directory

| Element | Read | Mutation | Guard | Verdict |
|---|---|---|---|---|
| Header + `N accounts` badge | `user.list` `meta.total` | none | `settings:manage`, whole-page error (`:350-357`) | rewrite: `/settings/access` |
| Refresh · Invite user · pagination | `refetch()`, `page` | opens dialog, `setQuery` | `isLoading` | keep; invite → one `AddAccessDialog` (38) |
| Role `<dl>` (N descriptions) | `GET /roles` | none | none | **delete** (29 §3.3) |
| `PendingInvitationsCard` | `invite.list` | `invite.create` (re-send) | none | rewrite: `?view=invitations` lens |
| Lens pair (`role="group"`) | `?view=` | `setQuery` | none | rewrite: two links, counts in labels |
| Search + role + status | `?q=&role=&status=` → server | `setQuery` | none | keep; delete the explainer at `:544-548` (prose about the implementation) |
| Name cell | `user.name` + `You` | none | none | rewrite: link to the person route |
| Role `<Select>` in cell | `user.role`, catalogue | `user:set-role` via dialog | self, `!canSetRole`, pending | keep dialog; control → person + `⋯` |
| Status cell | `user.banned` | none | none | rewrite: `bg-green-600` (`:342`) is off-palette |
| Row: Ban/Unban | `user.banned` | `user:ban` | `canBan`, never self | → `⋯` |
| Row: Sessions · Password | none | `session:list` · `user:set-password` | per capability | move to person |
| Row: Impersonate | none | `user:impersonate` | `canImpersonate`, self | → `⋯` |
| Row: Remove | none | `user:delete` (+approval digest) | self | → `⋯`, last; deletes projects (4.1) |

### 2.2 The 8 people dialogs

| Dialog | Writes | Stays open on failure | Guard | Verdict |
|---|---|---|---|---|
| Invite user | `invite.create` + N `inviteCollaborator` | no: partial failure is a toast *after* success | server rank cap | rewrite: `AddAccessDialog` |
| Change role | `user:set-role` | yes (`:42-52`) | self blocked pre-open (`:161-163`) | keep; add gained/lost diff (29 #5) |
| Ban | `user:ban` | yes (`:191-207`) | self blocked | keep |
| Remove | `user:delete` → approval | yes, digests the refusal (`:240-258`) | self blocked | keep; **owned-project preflight** |
| Impersonate | `impersonate` | **no**: closes before the write resolves (`:780-781`) | reason ≥5 chars | fix: await |
| Set password | `user:set-password` | **no**: same fire-and-close (`:818-819`) | ≥8 chars | fix: await; move to person |
| Sessions | `session:revoke` per row | toast only | `session:list` | move to person; mark current device |
| Request approval | `requestApproval` | no (toast) | none | fix copy: "Settings → Approvals" (`:50`) |

### 2.3 `/settings/roles`

| Element | Read | Mutation | Guard | Verdict |
|---|---|---|---|---|
| Header + `N roles` badge + New role | `GET /roles`, platform only (`:71-73`) | opens editor | `settings:manage` (`:112-119`), `role:write` | rewrite: matrix; editor becomes `/access/roles/new` |
| Card + 5-column table | role, slug, holders, capabilities, actions | none | none | rewrite: `PERMISSIONS` × roles matrix |
| Accounts cell | `user.count` per role | none | `user:list` | keep value, make it a link (38 #6) |
| Capabilities cell | `role.permissions` ∩ catalogue | none | none | delete `<details>`; presence is a cell |
| Actions cell | none | edit/delete | `role:write`, `!isSystem` | built-ins print "re-seeded from code" inside Actions (`:286-288`) |
| Delete state | `holderCounts[name]` | delete | disabled while held (`:265-276`) | keep (29 kept it) |
| `RoleDialog` | catalogue, templates | `role:create`/`role:update` | rank + subset server-side | **delete as modal** (REWORK §5) |

### 2.4 Project access (`/[projectId]/team`)

| Element | Read | Mutation | Guard | Verdict |
|---|---|---|---|---|
| Header count · Add member · read-only note | `members.length` = collaborators | opens dialog | `member:invite`; note when none | rewrite: count includes the owner; merge the dialog |
| Table: Member, Role, Status, Actions | `collaborators` + `user.list` (100-cap) | none | none | rewrite: owner row first |
| Owner row | — | — | — | **absent** (`project.service.ts:229-233`) |
| Role `<Select>` | stored role, incl. `owner` | `member:role:write` | disabled for `owner`, sole owner | keep; `countOwners` is wrong (4.9) |
| Status cell | `Badge "Has access"` | none | none | delete: claims access for `acceptedAt: null` |
| Remove icon · mobile card list | none | `member:remove` | `member:remove`, sole owner | keep; add audit (4.14) |
| Invite dialog | `email` → `inviteCollaborator` | yes | email only, no `userId` | rewrite (38 #2); copy says "Settings → Users" |
| Role-change dialog + 10 s undo · remove confirm | `member:role:write` | yes | server outranks | keep; undo ≠ audit |
| `permissions` jsonb | — | written at invite/update | **read by nothing** | **delete the column** (38 §2) |
| Recent changes / audit | — | — | — | **absent** |

## 3. Target specification

**`/settings/access`** — `list` template, 1536. Header: eyebrow, h1 Access, count line, one `Invite`.
Four lens links (`People · Review · Invitations · Roles`) with counts, then one table of **5 columns**
(Person, Email, Role, State, `⋯`). No `<dl>`, no card, no in-cell select: role is text plus a link to
the person. `⋯` = Change role, Impersonate, Suspend, Remove. Sessions and Password live on the person.

**`/settings/access/[userId]`** — `detail` template. Header: name, email, `role.label` + slug in
mono, state chip, actions. Body: *Platform access* (capabilities by resource, catalogue description,
risk dot), *Project access* (project, role, granted by, since, revoke), *Sessions*, *Danger zone*
with the owned-project preflight. Each section links to `/operations/audit?target={userId}`.

**`/access/roles`** — `list` template. One matrix: rows = `PERMISSIONS` by resource, columns =
`GET /roles` by rank, sticky first column and header, search filters rows only. A cell is a 2 px bar
or empty space, never `×`. Header: `N built-in · M custom` + `New role`; Accounts links to the
filtered directory.

**`/access/roles/[roleId]`** and `/new` — `form` template, 880. Name immutable after create; label,
rank, description, capabilities by resource; `CapabilityDiff` inline instead of a second dialog
state; holders by name; one save bar. Built-ins read-only with a reason, not a disabled Save.

**Project access section** — inside `/projects/[id]` at `section=access`. Owner row first (from
`ownerId`, not a collaborator row), role read-only, owner-only transfer with a typed confirm; then
collaborators with the directory's `⋯` vocabulary; then *Recent access changes* (audit by
`projectId`) with an explicit "needs audit:read" state.

## 4. Defect ledger

1. **Removing a person deletes their projects.** `owner_id` is `onDelete: 'cascade'`
   (`project/deployment.ts:70-72`); the confirm only says "their account is deleted
   permanently" (`users-view.tsx:794`).
2. **The invite ledger never loads and Copy writes `undefined`.** The card casts
   `result.data` to `{ invitations }` (`pending-invitations-card.tsx:57-60`) but the
   contract answers `{ data }` (`invitation/crud.ts:44-52`); the list omits `token`
   (`invitation/schema.ts:14-24`) while `copy()` reads it (`:97-100`).
3. **The card says revoke does not exist; it does.** "Not exposed by the API yet" (`:210-214`)
   against `invitationRevokeContract` (`crud.ts:56-64`), implemented
   (`invitation.controller.ts:48`).
4. **Five buttons per row, widest = destructive.** Ban, Sessions, Password, Impersonate,
   Remove at once (`users-view.tsx:597-697`): the safest action is the smallest target.
5. **Three copies of the role catalogue on one screen.** The `<dl>` (`:400-412`), the roles
   description cell (`roles-view.tsx:200-205`) and `RoleDescription` (`:103-130`).
6. **The lens is not a lens.** `PendingInvitationsCard` sits above the switch (`:414`), so
   `?view=review` shows it above the counts; the pair are `<Button>`s, not links.
7. **`permissions` jsonb is write-only.** Written on invite and update
   (`project.repository.ts:494,522`), read by no authorization check, rendered nowhere.
8. **The owner is invisible on both sides.** The team table lists collaborators only
   (`project.service.ts:229-233`), so a project with 1 owner and 0 collaborators reads
   "0 members" and offers "Add your first teammate" to the person who owns it.
9. **`countOwners` counts a role nobody holds.** It filters collaborator rows for
   `role === 'owner'` (`_utils/team.ts:17-19`), but ownership is `projects.ownerId` and
   has no row: the count is always 0, so the last-owner guard never engages here.
10. **Transfer deletes both rows.** `transferOwnership` removes the target's row and
    the previous owner's, then re-inserts the previous owner as `maintainer`
    (`project.repository.ts:604-635`): the new owner has no row, so a hand-over renders
    as the target *disappearing*. No UI calls it (`hooks.ts:307`).
11. **A custom role resolves to zero capability in the console.** `useCapabilities()`
    expands the role *name* through the static built-in map
    (`lib/access/permissions.ts:18-21`), `[]` for an unknown name: no settings area
    (`use-settings-areas.ts:145-151`), no row action, "Not for this account".
12. **Page gates disagree with API gates.** Users render on `settings:manage`
    (`:350-357`) but the list needs `user:list` (`user.controller.ts:33`); Roles render
    on `settings:manage` (`roles-view.tsx:112-119`) while nav and API use `role:read`
    (`use-settings-areas.ts:79-101`, `role.service.ts:171-173`).
13. **Impersonate and Set password close before the write resolves.**
    `impersonate({...}); setImpersonateTarget(null)` (`:780-781`), same for password
    (`:818-819`): a step-up refusal closes the dialog and the retry hits the same wall.
14. **Project membership writes no audit row.** `updateCollaborator` emits nothing
    (`project.service.ts:309-368`); `removeCollaborator` emits an event
    `PLATFORM_AUDIT_ACTIONS` does not map (`platform-audit-events.ts:13-24`).
15. **Stale path copy.** "Settings → Users" (`InviteMemberDialog.tsx:76-77`) and "Settings
    → Approvals" (`request-approval-dialog.tsx:50`); neither exists after §4.3.
16. **Sessions revokes blind.** Every row has a bare Revoke: no confirm, no "this device"
    marker, no per-row error surface.

## 5. New features & actions

| # | Capability | Value | Surface | Data need | Effort |
|---|---|---|---|---|---|
| 1 | My access | "What am I allowed to do" without asking an admin | `/settings/account` | person payload, self-scoped | S |
| 2 | Project count column | Directory answers "who has project access" in one screen | `/settings/access` | `collaborators.listForUser` | S/M |
| 3 | Non-escalating picker | A tick you cannot grant is disabled *with the reason* | `/access/roles/[id]` | none: diff against the viewer's set | S |
| 4 | Invitation provenance | "Who invited this address, when does it die" | `?view=invitations` | `invitedBy` on `invitationSchema` | S/M |

## 6. Acceptance criteria + cross-slice notes

1. `/settings/users` and `/settings/roles` 308 in one hop each; one `Access` row in the catalogue.
2. The directory table has 5 columns, one `⋯` per row, zero destructive buttons in the row, and the
   role cell is text, not a `<Select>`.
3. Removing a person who owns a project is impossible: the dialog names each owned project and
   offers its transfer control.
4. `?view=invitations` lists `{data}` rows with status, expiry and a working Revoke; Copy link
   appears only on the create response.
5. Every team row is a person who has access: owner first, a transfer moves the owner row in place
   and leaves the previous owner as `maintainer`, header count equals rows.
6. The last-owner guard is computed from `projects.ownerId`: the sole owner cannot be demoted,
   removed or transferred to nobody.
7. Impersonate and Set password keep their dialog open on a step-up refusal; a closed dialog always
   means the write succeeded.
8. A custom role holding `settings:read` sees the Settings area and the Access entry, and no
   `role === 'admin'` comparison decides a control under `settings/`, `lib/access/`,
   `components/auth/` or `projects/**/team`.
9. Invite, role change, removal and transfer each write one audit row with actor, subject, project
   and role before/after, and the person and project pages link to it.
10. The roles page is one matrix — rows from `PERMISSIONS`, columns from `GET /roles`, no `<details>`
    and no `<dl>` in the access area.

Cross-slice: 28 owns the settings hub and the `Access` row (do not restate its split); 19
owns the confirm/undo policy applied here; 21 owns the project shell and `section=access`,
so the team table moves there, not twice; 27 owns audit filters and approval labels.
`RolePicker`, `CapabilityMatrix` and `AddAccessDialog` are shared with 38/39, under
`components/access/`.
