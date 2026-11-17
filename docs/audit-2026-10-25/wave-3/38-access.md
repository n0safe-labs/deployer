# 38 — Access journey

Scope: platform users, project team, roles, approvals and audit — the path a person
takes from "invite" to "removed, and here is the proof". Baseline is this worktree
(wave-2 cut). Paths are `apps/web/src/` unless they start with `packages/` or `apps/api/`.

## 1. Modern direction

**The journey today is five pages and four ledgers.** The platform user list
(`settings/users`), the project team (`projects/[projectId]/team`), the platform roles
table (`settings/roles`), the approval queue (`operations`) and the audit log each own
a fragment. No surface answers "what can this person do, and why" because no surface
holds both grants and memberships.

| Step | Where it happens | What actually happens |
|---|---|---|
| Add a person | `settings/users` → Invite user | Creates the account and a copy-link token. The same dialog also loops project grants by email (`invite-user-dialog.tsx:99-119`), warning only after the fact if some fail. |
| Give a platform role | Same table, inline select | Opens `ChangeRoleDialog`; the server also needs a fresh passkey, which the dialog does not mention (`users-view.tsx:748-762`, `grants.service.ts:100-108`). |
| Give project access | Project team → Add member | A second, different invite dialog. It resolves an existing account by email only (`InviteMemberDialog.tsx:73-78`); a super admin who is not a member of that project is shown the control but refused by the API (`useProjectCan` ORs the platform set, `project-permissions.ts:42-44`; `project-access.ts:50-52` has no admin override). |
| Review | `settings/users?view=review` | Counts only: super admins, admins, suspended, 2FA "Not available" (`access-review.tsx`). Nothing reviews project membership or role holders. |
| Remove | Users table → Remove | Confirmation says the account is deleted; it never says the database cascades to every project they own (`deployment.ts:70-72`, `users-view.tsx:792-799`). |
| Audit | `operations/audit` | Platform role changes are recorded. Project membership changes are not: no event on update, no audit mapping on invite/remove/transfer (`project.service.ts:309-368`, `platform-audit-events.ts:13-24`). |

**Direction: the access ledger.** Treat a person as the page and access as a ledger of
entries, not a set of cards. A person page is a header (name, email, current platform
role, account state) and two columns at ≥1280px: *Platform access* — capabilities
grouped by resource, each with its catalogue description and risk — and *Project
access* — one row per membership (project, project role, granted by, since), with the
grant/revoke action on the row. The same capability list, read-only, is the right rail
of the role page: "what this role grants" and "who this person is" become the same
component in two modes.

The visual language is the instrument panel, not an admin dashboard. Body 14px sans;
IDs, slugs, permission keys and action hashes 12–13px mono, never prose. Section labels
are 11px uppercase with 0.08em tracking. Rows are 40px; one hairline rule between
sections and no nested cards — `Card` is the only surface, `data-surface="inset"` for
the ledger lists. Risk uses the existing semantic tones only: read neutral, write
neutral with a 2px left rule, admin amber, destructive red, reveal the catalogue's own
reveal tone; no
`text-green-600` or `bg-card/40 backdrop-blur` (`users-view.tsx:342,453`). The roles
matrix is a real table: sticky capability column, one column per role, ✓ and — at
12px, scope chips (Platform / Project) above it. Motion is one 120ms opacity/translate
on row expansion and on a changed capability; nothing animates the matrix; reduced
motion removes both.

On a phone the person page reads and the matrix scrolls horizontally with the
capability column pinned. Authoring (role edit, transfer, remove) refuses below 1024px
with the escape hatch, per D11 — do not transplant a checkbox matrix.

## 2. Page organisation

| Current | Target | Action | Job it serves |
|---|---|---|---|
| `settings/users` | same | keep, tighten | Find a person, see role and state, invite. Two lenses stay (`?view=people` / `?view=review`). |
| — | `settings/users/[userId]` | **add** | One person: platform capabilities, project memberships, sessions, danger zone. Absorbs the Sessions, Password, Impersonate and role-change dialogs. |
| `settings/roles` | same | keep, becomes the matrix | Answer "who can reveal a secret / delete a project" in one screen. Accounts cell links to the filtered people list. |
| `RoleDialog` modal | `settings/roles/[roleId]`, `settings/roles/new` | **move** | A role is an object with holders and a diff; a modal cannot be linked, reviewed or reopened. |
| `projects/[projectId]/team` | same | keep, rewrite | Who can see/change this project. Must show the **owner row** (today only collaborator rows are listed, `project.service.ts:231-236`), transfer, and recent access changes. |
| `operations` | same | keep | Approvals queue. Fix the stale toast "Settings → Approvals" (`request-approval-dialog.tsx:50`). |
| `operations/audit` | same | keep, add filters | Raw history, now with project and person deep links. |
| `settings/users/layout.tsx` | — | **delete** | Metadata-only wrapper; move `metadata` to the server page, as `settings/roles/page.tsx` already does. |
| users `<dl>` role glossary + `surfaceCardClass` + local container | — | **delete** | Duplicates the roles matrix and breaks the shell grid (`users-view.tsx:360,400-412,453`). |
| `InviteUserDialog` project-checkbox loop | one `AddAccessDialog` | **merge** | Two invite implementations write the same collaborator row. One component, two entry points (person, project team). |
| collaborator `permissions` jsonb | — | **delete** | Written by invite/update, read by no authorization check (`project.repository.ts:494,522`); keeping it invites a fake per-member permission UI. |
| `memberState`, `memberSummary`, `inviteRevokeUndo` | — | **delete** | Only tests import them; the team table shows "Has access" for a row whose `acceptedAt` is `null` on every invite (`team.ts:6-40`, `MembersTable.tsx:167`, `project.repository.ts:497`). |

`useSettingsAreas` already unifies hub, tab strip and rail — but its gate and the pages
disagree: Users is shown on `settings:manage` while the list API needs `user:list`;
Roles is shown on `role:read` while `roles-view.tsx:112-119` demands `settings:manage`.
One area, one capability, or a stated reason.

## 3. Destructive actions

1. **Remove a platform user — preflight, do not cascade blindly.** The dialog must
   list every project the person owns and every project they belong to, and block
   until ownership is transferred. Today `project.owner_id` cascades
   (`deployment.ts:70-72`), so a normal "clean up the account" silently deletes those
   projects and their services. This is the highest-value fix in the slice.
2. **Transfer project ownership.** The contract, service and web hook already exist
   (`transfer.ts`, `hooks.ts:309`) and no surface calls it. Add an owner-only row action
   with a typed confirm; the previous owner becomes `maintainer`, the target leaves the
   collaborator list because ownership is the `ownerId` column. Without this, #1 cannot
   be satisfied and the sole owner can never leave.
3. **Remove a project member.** Audit it; today the collaborator delete emits an event
   that no audit consumer maps (`project.service.ts:408-416`). Keep the ten-second undo,
   but make the event the source of truth, not the toast.
4. **Change a project role.** Same audit gap, plus `updateCollaborator` emits nothing at
   all (`project.service.ts:309-368`). The undo is not a substitute for a ledger entry.
5. **Edit a role's capabilities.** Keep the diff review and holder count. Add the
   affected accounts by name, not only `N accounts hold`.
6. **Delete a custom role.** Keep the blocked-while-held guard. Its `Accounts` count
   must become a link, so "reassign them first" is actionable.
7. **Suspend / revoke sessions.** Suspend keeps project memberships; say so. Revoke from
   the person page, mark the current device and disable its own revoke.
8. **Role changes are step-up, not approval.** Do not add an approval hop where the
   API requires a passkey: state the passkey price in the dialog and offer the step-up
   surface instead of surfacing a raw `step-up required` string.

## 4. New features & actions

| # | Name | User value | Surface | Data / API need | Effort | Depends on |
|---|---|---|---|---|---|---|
| 1 | Person access ledger | "What can this person do, here and in each project" | `/settings/users/[userId]` | `GET /users/{id}/access` composed by the BFF: platform capabilities from the session/role catalogue + project memberships from the project service. Add a memberships-by-user read (`collaborators.listForUser`). | M | — |
| 2 | Grant project access from the person | One journey: add person → role → projects, without bouncing to each team page | Person page; same dialog as team invite | Accept `userId` in the collaborator invite body (one of `userId`/`email`), so a known account needs no re-lookup by email. | S | #1 |
| 3 | Ownership preflight on removal | Stops account cleanup from deleting projects | Remove dialog | `ownedProjects` from #1's payload; block confirm while non-empty with a transfer link per project. | S | #1, #4 |
| 4 | Transfer ownership UI | An owner who leaves can hand over; last-owner lockout has an exit | Project team owner row | None beyond the existing `POST /projects/{id}/transfer`; wire `useTransferProjectOwnership` and invalidate the project, list and collaborators. | S | — |
| 5 | Access-change audit | "Review → change → audit" closes | Audit + person + team history | Map `projectCollaboratorInvited/Updated/Removed` and `projectOwnershipTransferred` into audit (target = the affected person, `detail.projectId` + role before/after); add the missing `projectCollaboratorUpdated` event and `actorId` to payloads. Add a `projectId` audit filter. | M | — |
| 6 | Role holder drill-down | "Who holds this role" from the count | Roles `Accounts` cell | Reuse `/settings/users?role=<slug>`; no new read. | S | — |
| 7 | Recent access changes on the team page | See who added/removed whom without leaving the project | Project team footer | Audit filtered by `projectId` (from #5), gated by `audit:read`; hide the panel with the reason when absent. | S | #5 |
| 8 | Review coverage for project access | The review lens currently ignores the other half of access | `?view=review` | Counts per project membership/role; needs the membership read from #1, and a separate "owners without 2FA" read or an honest "not available". | M | #1 |

Not proposed: SSO/SCIM, time-bound grants, access campaigns, or per-member
permission overrides. The first three need a directory/tenant model or scheduler that
does not exist; the fourth already has a write-only column and should be deleted, not
surfaced.

## 5. Implementation plan

**Phase 0 — stop the bleeding (S).** Add the owned-projects/membership preview to the
remove dialog and block on owned projects; fix the roles/people gate mismatch; delete
the stale "Settings → Approvals" copy. *Check:* removing a user who owns a project is
impossible until a transfer is offered.

**Phase 1 — one person object (M).** Add `collaborators.listForUser` in the project
contract/service, `GET /users/{id}/access` in the BFF, the person route and the ledger
components. Update the people row link and the audit target cell to point at the person.
*Check:* a person with three projects shows three memberships and their effective
capability set, with no request per project.

**Phase 2 — ownership (S/M).** Show the owner row on the team page from `project.ownerId`
(composed with collaborators), wire transfer, fix `countOwners` to use the row rather
than collaborator `role === 'owner'`, and route the preflight's blocked state here.
*Check:* a transfer moves the owner row in place and the former owner remains as
maintainer; the last owner cannot be removed or demoted.

**Phase 3 — one write path for access (M).** Emit `projectCollaboratorUpdated`;
add `actorId` to all membership events; extend `PLATFORM_AUDIT_ACTIONS` and the audit
mapping; add the `projectId` filter. Migrate the two invite dialogs into one
`AddAccessDialog` that accepts an existing account or an email. *Check:* every membership
mutation writes one audit row naming actor, subject, project and role delta.

**Phase 4 — review (S/M).** Link role holder counts to the filtered people list; add
the team history panel; extend the review lens with project counts or an explicit
unavailable badge. *Check:* "who holds auditor" and "what changed on this project" are
each one click from the page that shows the number.

## 6. Acceptance criteria

1. `/dashboard/settings/users/[userId]` renders identity, platform capabilities grouped
   by resource with catalogue descriptions, and every project membership with its role.
2. Removing a user who owns a project is blocked; the dialog names each owned project
   and links to its transfer control. No path in the UI deletes a project implicitly.
3. The project team page always includes the owner, including a project created before
   any collaborator row existed and after a transfer.
4. Transfer is owner-only, requires a typed confirm, and leaves exactly one owner; the
   previous owner appears as `maintainer` and the last owner cannot be demoted or removed.
5. Invite, role change, removal and transfer each produce one audit row with actor,
   subject, project and role before/after; the person page and team page can filter to
   those rows without typing an id.
6. The roles `Accounts` cell links to `/dashboard/settings/users?role=<slug>` and the
   filtered list total matches the count.
7. Users and Roles are visible under exactly the capability their APIs require; an
   account with `role:read` but not `settings:manage` does not see a tab that errors.
8. A custom platform role holding `settings:read` sees Settings; no static role-name map
   decides UI capability (`permissions.ts:18-21` must read the session's server-resolved
   set or the catalogue row).

## Cross-slice notes

- Slice 21 (Projects): the team tab depends on the owner row fix here; do not duplicate
  the transfer dialog there.
- Slice 27 (Operations): the audit filters and approval card labels belong to that
  slice's inbox; this slice only supplies the access rows and the person/project links.
- Slice 28 (Settings): deleting the `maintenance` area entry that points at the hub
  (`use-settings-areas.ts:127-136`) is a settings cleanup, not an access one.
- Slice 29 (Users & roles): if it ships a person route first, skip Phase 1's route and
  keep only the access payload and the membership read.
