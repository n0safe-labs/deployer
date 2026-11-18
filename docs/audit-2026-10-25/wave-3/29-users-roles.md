# 29 — Users & roles

Scope: `apps/web/src/app/dashboard/settings/{users,roles}/**`, `lib/access/**`,
`components/auth/{role-matrix,Require*}.tsx`, `projects/[projectId]/team/**`, the
settings nav, and the identity contracts they read. Baseline: wave-2 shipped
server-side filters, the role-change dialog, holder-counted deletion, role
templates and the capability diff.

## 1. Modern direction

**The idea: access is a ledger with two objects, not two admin pages.** "Who can
do what" is split across People (`users-view.tsx`) and Roles (`roles-view.tsx`),
and neither answers for a single account. Merge them into one area with a person
object, a role object and a review lens.

**Type.** Names and role labels use the table face; counts are tabular. Monospace
is reserved for role slugs (`user.role`, immutable) and capability keys
(`user:set-role`). A key always renders with its catalogue `description` — never a
bare token, never `"12 granted"`.

**Colour.** A grant is a solid 2px bar in `--foreground` at 60%; absence is empty
space, not an `×` (which would claim a denial the model does not make). Risk is the
only colour: capabilities declared `risk: 'destructive'`/`'admin'` in
`packages/auth/src/authz/definition.ts` carry a 4px dot in `--status-warning` or
`--status-critical`. `role.color` stops being rendered.

**Density & layout.** Master–detail, 32px rows: list two-thirds, inspector
one-third, hairline between. The inspector swaps in place on row selection — no
modal for a read. Below 1024px the inspector becomes the person route.

**Motion.** 120ms height transition when a capability group opens; nothing else
animates. A role save does not fade a page in — the diff is the feedback.

**Matrix.** Rows are capabilities grouped by resource; columns are roles ordered
by rank; header and first column sticky; below 1024px it becomes role cards. Search
filters rows, not roles: "secret" leaves two lines and their four cells — that is
how "who can reveal a secret" gets answered.

```
Settings › Access › Roles      5 built-in · 1 custom     [+ New role]
[🔍 capability]                   Rank 0   1      2      custom
▾ user
    List platform users              ·    ✓      ✓        ✓
    Remove a user from the platform  ·    ·      ·        ·
▾ platform.secret                risk
    Reveal a platform secret         ·    ·      ·        ✓
```

## 2. Page organisation

| Current | Target | Action |
|---|---|---|
| `/dashboard/settings/users` | `/settings/access` | move + rename |
| — | `/settings/access/[userId]` | **add** person detail (identity, role, effective access, sessions, danger) |
| `/dashboard/settings/roles` | `/settings/access/roles` | move; becomes the matrix, not per-row `<details>` |
| — | `/settings/access/roles/[roleId]`, `/roles/new` | **add** editor as routes (a role is linkable; a dialog is not) |
| `?view=review` button pair | `/settings/access?view=review` | keep lens; counts move into the tab labels |
| `PendingInvitationsCard` in People | `/settings/access?view=invitations` | **merge** into the lens set |
| `/projects/[id]/team` | same | keep; reuse `CapabilityMatrix` + `RolePicker`, add copy-link invite |

The settings nav loses one entry: `Users & access` + `Roles` become `Access`
(`use-settings-areas.ts:79-101`). The two areas answer one question; two entries
teach that the objects are unrelated. Redirects are 308 and keep the sub-path.

**Job of each page.** Directory: find a person, change one thing. Person: answer
"why can this account do that", then suspend, remove or re-role. Roles: compare
what roles grant. Role editor: change one role with its blast radius visible.

**One rule:** never render a role name as a proxy for access. It currently fails
at the root — `useCapabilities()` expands the session role name through the static
built-in map (`lib/access/permissions.ts:18-21`), so a custom role resolves to `[]`
while the API grants it. Phase 0 is a prerequisite, not a nice-to-have.

## 3. Destructive actions

1. **Delete the name-based gates.** `useIsPlatformAdmin` (`platform-role.ts:46-48`),
   `useCanManageNetwork` (`:58-60`), `usePlatformRole` (`:68-82`),
   `RequirePlatformRole.tsx` (one consumer: `admin/layout.tsx:43`),
   `RequireProjectPermission.tsx` (none) and the `useCan` role-name path are three
   spellings of one question. Replace with `useAccess(permission, { projectId? })`
   + `<Gate>`; delete the rest.

2. **Delete the fake invitation actions.** The card casts the list response to
   `{ invitations?: … }` while the contract answers `{ data }`
   (`pending-invitations-card.tsx:50-58` vs
   `packages/contracts/identity/modules/invitation/crud.ts:44-52`), and `copy()`
   builds a link from a `token` the list contract never includes
   (`invitation/schema.ts:14-24`). The ledger therefore shows an error or an empty
   list, and Copy writes `undefined`. Keep list + revoke (`invitationRevokeContract`
   exists, unexposed); show the link only in the create response.
3. **Delete the prose role catalogue on People** (`users-view.tsx:399-412`): five
   role descriptions above the table duplicate the matrix. The picker keeps the
   selected description; the matrix owns comparison.
4. **Delete the five-button row strip** (`users-view.tsx:597-697`). Ban, Unban,
   Sessions, Password, Impersonate, Remove render at once, so the most destructive
   action is the widest target. One `⋯` menu, each item naming its reason; Sessions
   and Password move to person detail.
5. **Delete the page-local shell.** `container … max-w-350 py-8` (`:360`)
   double-pads inside the shell; `surfaceCardClass` (`:264`, `:453`) is the only
   `bg-card/40 backdrop-blur-xl` card left in settings. Delete
   `settings/users/layout.tsx` too: it exists only for `metadata`, and `page.tsx`
   can export it.
6. **Delete maintenance from settings indexing** (`use-settings-areas.ts:110-118`
   routes it to the hub): a card that leads to itself. Already on `DELETE-LIST.md`.

Kept: holder-counted role deletion (`roles-view.tsx:262-283`), `ChangeRoleDialog`,
`RoleDialog`'s capability diff, `ConfirmDestructive` levels, and the honest 2FA row
(`access-review.tsx:157-169`) — the template for an unavailable fact.

## 4. New features & actions

| # | Capability | User value | Surface | Data / API need | Effort | Depends on |
|---|---|---|---|---|---|---|
| 1 | Effective-access inspector | "Why can Grace delete a project?" without opening an editor | Person detail | `GET /users/{id}/access` → `{platform: Permission[], projects: [{projectId, role, permissions}]}`; until then: platform from the role catalogue, projects from collaborators | M | — |
| 2 | Capability matrix | "Who can reveal secrets" is one row, not five expanders | `/access/roles` | none — `GET /roles` × `PERMISSIONS` (row builder exists in `role-matrix.ts`) | S | — |
| 3 | Access review queue | Exceptions with an owner and an age, not three counts | `/access?view=review` | `role`/`banned` filters and counts exist; add `createdAt` sort for dormant admins | S | #1 |
| 4 | Invitation ledger | Pending/used/expired/revoked, revocable before it lands | `/access?view=invitations` | `invite.list?status=` + `invite.revoke` exist; no token in list, by design | S | — |
| 5 | Role change simulator | Before/after capability delta, session revocation, holder count in one confirm | `⋯` → Change role; `RoleDialog` save | none; reuses `PERMISSIONS` + catalogue row | S | #1 |
| 6 | Capability → holders drilldown | From a matrix cell to the accounts it reaches | Matrix cell → directory `?q=` | `user.list` `role` filter + `meta.total` | S | #2, #4 |
| 7 | Last-owner and self-action guards | The refusal arrives as a reason, not a server error after the click | Person danger zone; role matrix | API already refuses (`grants.service.ts` rank + last-owner guards) | S | #1 |
| — | SSO / SCIM / directory sync | — | — | no provider config, no tenant model, no mapping contract | — | **not proposed** — the shell would be the fake control |

## 5. Implementation plan

**Phase 0 — one gate (prerequisite).** Add `lib/access/access.ts` with
`useAccess(permission, scope?)` → `{allowed, pending, reason}` and `Gate`
(`mode`, reason via `aria-describedby`). Resolve the platform set from the server
session's capabilities, falling back to the catalogue row for the session's role
name (`useRoles('platform')`), then `capabilitiesOfRole`. Fold `useProjectCan` in
and fix its over-grant: platform `admin` satisfies project `member:invite`
client-side (`project-permissions.ts:26-33`) while the API resolves the project
role from `ownerId` + collaborators only. *Accept:* a custom role holding
`settings:read` sees Settings; nothing renders before `pending` resolves; no
`role === 'admin'` comparison remains under `settings/`, `lib/access/`,
`components/auth/` or `projects/**/team`.

**Phase 1 — directory + person.** Move to `/settings/access` with 308s; add
`[userId]`; one `⋯` menu; delete the local shell, the `<dl>` and the clipped
containers; move `SessionsDialog`/`SetPasswordDialog` into person detail.
*Accept:* a person is linkable; reload keeps `?q=&role=&status=&page=`; a failed
remove keeps the dialog open with the server message.

**Phase 2 — roles.** Matrix at `/access/roles`; editor at `[roleId]`/`new` with the
existing diff; templates become named presets (`auditor` = viewer + `platform-read`
+ `audit:read` + `user:list`). *Accept:* built-in roles are read-only with no
Edit/Delete; a held role cannot be deleted from the UI.

**Phase 3 — review + invitations.** Lens links with counts, the queue from #3, the
ledger from #4, and the inspector once the endpoint exists. *Accept:* an expired
invitation is revocable; no control offers a token the list did not return.

## 6. Acceptance criteria

1. `grep -r "settings:manage"` under `app/dashboard/settings` and `components/auth`
   returns no component; every gated control is rendered by `Gate`.
2. `/settings/users` and `/settings/roles` each 308 in one hop; the settings area
   list has one `Access` entry; `?view=review` is linkable and survives reload.
3. The matrix renders rows from `PERMISSIONS` and columns from `GET /roles`; a key
   not in the catalogue is absent (not an empty column); each row shows its
   description; a built-in role has no Edit or Delete control on the page.
4. Changing a role opens a dialog naming `from → to`, gained/lost capabilities and
   session revocation; cancelling leaves the stored role unchanged on the row.
5. The invitations lens lists only states the API returns; revoking a pending
   invitation removes it after refetch; a failed revoke reports inline.
6. At 390px the directory is a card list with no clipped actions and no role
   column needs horizontal scroll; a row opens the person route.

## Cross-slice notes

- Slice 28 owns the settings audience split; this slice removes one entry and must
  not restate the gate. Slices 38/39 share `RolePicker`, `CapabilityMatrix` and
  copy-link invite: build them under `components/access/`.
- Slice 46 owns audit (`/operations/audit?target={userId}`); slice 27 owns
  approvals, so the remove path stays a dialog that files a request.

**Open questions.** Can an account hold more than one platform role? Every screen
assumes `user.role` is singular (`user/admin.ts:11-20`); if multi-role is planned,
the matrix gains a dimension now. Do project roles become rows? `role/crud.ts:16-24`
hardcodes `scope: 'platform'` — hence no project tab.
