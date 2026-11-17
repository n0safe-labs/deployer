# 45 — Users, roles & permissions redesign

Paths below are under `apps/web/src/` unless they start with `packages/`.

## Verdict

Three surfaces answer one question — *who may do what* — and none of them answers it. People is a 20-row
window with page-local search (`settings/users/users-view.tsx:99-107,183-198`); Roles prints `"12 granted"`
instead of the twelve (`settings/roles/roles-view.tsx:170-174`) and cannot show a built-in role's permissions
at all (`:200-204`); and the UI asks `"role === admin?"` while the API asks `"does the capability set contain X?"`
(`lib/access/permissions.ts:18-21`). A custom role sees an empty console while the API grants it everything
(10-settings F10), and "who can reveal secrets" has nowhere to be answered.

The target is a capability console: one gate API, one vocabulary rendered from the server catalogue, and two
linkable objects — a person and a role.

## Target design

**Job:** answer "what can this account do, and why" in one screen, and make every role change a reviewed act.

### Permission model

- **Two scopes exist in the UI: platform and project.** `environment`/`service`/`node` are declared in
  `packages/contracts/identity/modules/role/schema.ts:4-10` but have no seeded role and no screen; do not invent one.
- **Capabilities are the atoms** (`PERMISSIONS` in `packages/auth/src/authz/definition.ts`); bundles are not exposed.
  Every row in the matrix is a capability with its own description. No page may render a role name as a proxy for
  access — `useIsPlatformAdmin` (`platform-role.ts:46-48`) is the remaining name check to remove.
- **System roles are read-only rows** (`isSystem`). Custom roles are platform-scope only — the contract already
  enforces it (`packages/contracts/identity/modules/role/crud.ts:14-18`). The UI must not offer a project custom role
  until that contract widens.
- **Platform and project are separate grants, and neither implies the other.** A platform `admin` is not a member of
  a project; a project `owner` cannot touch platform settings. One resolver answers both:
  `useAccess(permission, { projectId? })`.
- **Rank is hierarchy, not capability.** Show it in role detail ("who may act on whom"); delete the table column at
  `settings/roles/roles-view.tsx:169`.

### The one gate

```ts
type Access = { allowed: boolean; pending: boolean; reason: string | null }
useAccess(permission: Permission, scope?: { projectId: string }): Access

<Gate access={access} mode="hide" | "disable">…</Gate>
```

Resolution order: platform capability set (from the session's server-resolved set, falling back to the role's
catalogue row) → project role from `ownerId` + collaborators (`lib/access/project-role.rules.ts:20-40`) →
`pending = sessionQuery.isPending`.

Rendering policy, so hide-vs-disable stops being per-author taste:

| Situation | Render | Why |
|---|---|---|
| Session pending | **Disable at full size**, spinner on the control | Kills the rail/nav pop-in (`02-shell-navigation.md` N4) |
| Capability absent, page is entirely about it | **Disable + reason** inline | A blank page reads as a bug (`secrets-view.tsx:93-104` is the good precedent) |
| Capability absent, row action | **Hide** | The action is meaningless to this account |
| Step-up / approval / self / last-owner / held role | **Disable + reason** via `aria-describedby` | Conditional, not identity-based — the operator can act on it |

`reason` is copy, not a permission string: "Needs a passkey check from the last 5 minutes", "The last owner cannot be
demoted", "3 accounts still hold this role". `Gate` is the only component that renders a disabled control.

### People — `/dashboard/settings/users`

```
Settings › Users & access                                    [Invite user]
People · 128 accounts        [🔍 name or email]  Role ▾  Status ▾
┌───────────────────────────────────────────────────────────────────────────┐
│ Name              Email                 Role        Status           ⋯    │
│ Ada Lovelace (You) ada@…                Admin ▾     Active           ⋯    │
│ Grace Hopper       grace@…              Viewer      Suspended        ⋯    │
└───────────────────────────────────────────────────────────────────────────┘
Showing 1–20 of 128 · Previous · Next        ?q=&role=&status=&page=
```

- **Server-side** search/filter/paging. The list contract already accepts `name`/`email` ilike filters but not role or
  banned (`packages/contracts/identity/modules/user/list.ts:17-32`); add `role` and `banned` and pass them from the
  view. Until the contract lands, the input is labelled **"Filter this page"** and the badge is `N on this page`
  (10-settings F1, 15 F-07).
- Row `⋯` menu: Change role…, Sessions, Set password…, Impersonate…, Suspend…, Remove; each is a `Gate` with a
  reason. One control, not five buttons (`users-view.tsx:472-578`). Mobile: card list, sheet only.
- Role change opens a dialog: **"Grace: Viewer → Maintainer"**, the target description, the capability delta, and
  "ends their sessions" (`packages/contracts/identity/modules/user/admin.ts:6-11`). No select that commits on change (F12).
- Filters live in the URL (15 F-08); the row identity, role label and status come from the catalogue and `StatusBadge`,
  not raw palette (`users-view.tsx:465`, F17).

### Person — `/dashboard/settings/users/[userId]`

Identity, role card, **effective access** (platform capabilities grouped by resource; project memberships), sessions,
credentials, danger zone (Suspend, Remove). This absorbs four dialogs and makes "why can this account do that" a link.

### Roles — `/dashboard/settings/roles`

```
Settings › Roles                                       [+ New role]
Capabilities × Roles          [🔍 capability]      Platform | Project
┌───────────────────────────┬─────────┬──────────┬─────────┬──────────────┐
│ Capability                │ Admin   │ Operator │ Viewer  │ auditor (new)│
│ ▾ secrets                 │         │          │         │              │
│   Reveal a platform secret│   ✓     │    –     │    –    │      ✓       │
│ ▾ project                 │         │          │         │              │
│   Delete a project…       │   ✓     │    –     │    –    │      –       │
└───────────────────────────┴─────────┴──────────┴─────────┴──────────────┘
```

This is the view `roleMatrixRows()` was built for (10-settings F5); today its only consumer is the project invite
dialog (`components/auth/role-matrix.tsx:30-100`). Rows come from `PERMISSIONS`, columns from `GET /roles`, and an
undefined capability is dropped, never rendered (`lib/access/role-matrix.ts:33-48`).

### Role detail / editor — `/roles/[roleId]`, `/roles/new`

Identity (label, immutable slug, rank below yours, description) on the left; capability checklist grouped by resource on
the right. Right rail is live and is the point of the page:

```
Effective: 14 capabilities      vs Viewer: +2  (secret:reveal, project:delete)
Held by: 3 accounts             [Save changes]
```

- Built-in role: same page, checkboxes replaced by read-only rows and a "re-seeded from code" note.
- Custom role: Save opens a review dialog naming every **removed** capability and the affected accounts.

### Page inventory

| Current | Target | Action |
|---|---|---|
| `/dashboard/settings/users` | same | keep, rewrite (server filters, one action menu) |
| — | `/dashboard/settings/users/[userId]` | add (absorbs 4 dialogs; linkable) |
| `settings/users/layout.tsx` | — | delete: it only carries metadata; move it to `page.tsx` |
| `/dashboard/settings/roles` | same | keep, becomes the matrix |
| — | `/dashboard/settings/roles/[roleId]`, `/roles/new` | add (editor as routes, not modals) |
| `/dashboard/projects/[id]/team` | same | keep, gate writes, add copy-link invite |

### Component inventory

- **Reuse:** `PageHeader`/`PageFrame`, `DataTableShell` (slice 22), `ConfirmDialog` → `DestructiveDialog` (slice 23),
  `RequestApprovalDialog`, `useUserSessions`, `roleMatrixRows`, `RoleDescription`.
- **Extract:** `Gate` + `useAccess` (`lib/access/`), `RolePicker` (select + description + delta, used by users, invite,
  team), `CapabilityMatrix`.
- **Delete:** `components/auth/RequirePlatformRole.tsx` (its `usePlatformRole` at `:112-130` duplicates
  `lib/access/platform-role.ts:68-82`), `components/auth/RequireProjectPermission.tsx` (fold into `Gate`),
  `useCanManageNetwork`, `settings/_components/use-is-admin.ts`, the role-description `<dl>`
  (`users-view.tsx:279-291`), `surfaceCardClass` + page-local skeleton (`:200,214-238`), and the `Name`/`Rank`
  columns with the `re-seeded from code` cell (`roles-view.tsx:166-169,200-204`).

## Destructive actions

1. **Delete a custom role** is one trash click (`roles-view.tsx:187-198`, F4). Replace with `DestructiveDialog`:
   role label, "held by 3 accounts — reassign them first", confirm disabled while held. The API already refuses a
   held role (`role/crud.ts:57-58`); the UI must say so before the click, not as a toast after it.
2. **Edit a role's capabilities** — Save always opens the diff review. Removing `secret:reveal` from a role held by
   three people is a downgrade nobody sees otherwise.
3. **Change a user's role** — dialog with before/after, capability delta and session revocation (F12).
4. **Remove a user** — keep `RemoveUserDialog`, fix the swallowed failure: any non-approval error must toast and keep
   the dialog open (`users-view.tsx:165-178`, F14).
5. **Suspend** — the existing ban dialog (reason + expiry) is the deactivation model; label it "Suspend" and show
   "ends all sessions". No separate delete-adjacent "deactivate" verb.
6. **Project ownership** — no transfer control exists, and the owner select says ownership is transferred
   (`projects/_components/team/MembersTable.tsx:147-162`, 07 P10). Keep it absent until the contract lands; the last
   owner also cannot remove themselves (07 P11).
7. **Delete the duplicate gates.** Three admin checks (`settings-view.tsx:54`, `navigation.ts:358-370`,
   `settings-nav.tsx:33-48`) are the reason a custom role can be invisible while permitted. One resolver, then delete
   the other two (02 N7, 10-settings systemic issue 1).

## New features & actions

| # | Name | User value | Surface | Data / API need | Effort | Depends on |
|---|---|---|---|---|---|---|
| 1 | Effective-access preview | "What can this person actually do, here and in each project" | User detail; role detail | `GET /users/{id}/access` → `{platform: Permission[], projects: [{projectId, role, permissions}]}`; until then platform-only from the role catalogue | M | — |
| 2 | Role templates | Create `auditor` from `Viewer` instead of 60 checkboxes | `/roles/new` | none (clone `GET /roles` row) | S | — |
| 3 | Access review lens | Last super-admin, admins without 2FA, suspended accounts, pending invites in one view | `/users?view=review` | `role` + `banned` filters and a filtered `count` (the count contract is deliberately untyped today, `user/count.ts:8-18`) | M | #7 |
| 4 | Copy-link project invitations | Stop claiming "Invitation sent" when no mail exists | Project team invite | none — reuse the token flow (`settings/users/_components/invite-user-dialog.tsx:57-85`) | S | 15 F-10 |
| 5 | Capability diff on save | See exactly what a role edit grants or removes | Role editor | none (catalogue + current row) | S | — |
| 6 | Transfer project ownership | An owner who leaves can hand over the project | Project team row, owner-only | `POST /projects/{id}/transfer` `{ userId }`, typed confirm, audit event | M | 07 P10 |
| 7 | Role holder count | Know the blast radius before editing/deleting a role | Roles table + delete dialog | `role` filter on `/users` + total from `meta` | S | #3 |
| — | SSO / SCIM | — | — | none: no provider config, no directory contract, no tenant model | — | **not proposed** — a shell here would be a fake control |

## Implementation plan

**Phase 1 — one gate.** Add `useAccess`/`Gate` in `lib/access/access.ts`; resolve the platform set from the role
catalogue row for the session role (interim: `useRoles('platform')`), falling back to `capabilitiesOfRole`; fold
`useProjectCan` into it. Migrate the four settings gates, the rail and the settings tabs. Delete
`RequirePlatformRole`, `RequireProjectPermission`, `use-is-admin.ts`, `useCanManageNetwork`. *Acceptance:* a custom
role's users page and settings tabs appear when the catalogue grants them; nothing renders before the session resolves.

**Phase 2 — People.** Server filters (`?q=&role=&status=&page=`), one `⋯` action menu, role-change dialog, person route,
remove-error fix, `StatusBadge`. *Acceptance:* searching a user on page 3 finds them; reload keeps the query; a failed
remove keeps the dialog open with an error.

**Phase 3 — Roles.** Matrix from `PERMISSIONS` × `GET /roles`; role detail route; built-in read-only; create route with
templates; delete guard with holder count; capability diff dialog. *Acceptance:* "who can rotate a secret" is answerable
from one screen; a held role cannot be deleted from the UI.

**Phase 4 — Project team parity + review lens.** Gate invite/role/remove with `useAccess(..., {projectId})`
(07 P03); copy-link invite; ownership row explains "transferred, not reassigned". Then `?view=review` on People,
with counts from the filtered list/count endpoints; "last super-admin" becomes a disable-reason on self-demotion.

## Acceptance criteria

1. Every permission-dependent control in this slice is rendered by `Gate`; `grep` finds no role-name gate or
   `adminOnly` boolean in `settings/users`, `settings/roles`, `projects/**/team`, `settings-nav.tsx` or `navigation.ts`.
2. A custom platform role with `settings:read` sees Settings and the Users tab, and its row actions follow its
   capability set — no static role-name map is consulted.
3. `/settings/users?q=grace&role=viewer&page=2` returns the server-filtered result, survives reload, and its "of N"
   count comes from `meta.total`, not the loaded page.
4. The roles matrix lists each granted capability with its `PERMISSIONS` description; a built-in role has a read-only
   detail view and no Edit/Delete controls.
5. Role deletion is disabled with the holder count when anyone holds the role; role change and role edit both require a
   dialog that names the before/after.
6. A viewer on a project sees no invite, role select, remove or transfer control — each is absent or disabled with a
   stated reason, never rendered-and-refused.

## Open questions

- Can an account hold more than one platform role? `user.role` is singular (`packages/contracts/identity/modules/user/admin.ts:11-20`);
  every screen assumes one. If multi-role is planned, the matrix and the resolver change shape now, not later.
- Do project roles stay an enum, or become rows like platform roles? `role/crud.ts:16` hardcodes `scope: 'platform'`
  for custom roles, and a suspended account's role still blocks deletion (proposed: yes, and the dialog says so).
- Should the access review lens count API keys and passkeys, not only sessions? There is no aggregate read for either.
- Is `settings:manage` really the gate for People, or should it be `user:list`/`role:assign`? The tabs and the API
  currently answer differently (`settings-nav.tsx:33-48` vs `users-view.tsx:63-67`).
