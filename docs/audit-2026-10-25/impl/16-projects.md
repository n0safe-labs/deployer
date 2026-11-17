# 16 — Projects (team truth, write gating, list strip)

## Done
- Team add flow no longer claims mail delivery: "Member added" toast, "Add member" action/dialog, existing-account copy with a Settings → Users pointer — `_components/team/InviteMemberDialog.tsx`, `_components/team/MembersTable.tsx`, `[projectId]/team/team-view.tsx` — no "sent"/"invitation"/"pending" copy remains in the team surface.
- Pending/revoke-invitation branch removed: the collaborator API creates the row immediately and never sets `acceptedAt`, so every row now reads "Has access" + "added <time>" and removal is a single "Remove member" confirmation — same files — `memberState`/`inviteRevokeUndo` stay in `_utils/team.ts` for their unit tests but are no longer used by the view.
- Write controls gated per member capability: `useProjectCan(projectId, 'member:invite' | 'member:role:write' | 'member:remove')` — `[projectId]/team/team-view.tsx` — add button, role select and remove button are disabled with a title naming the project-admin requirement; a `role="note"` line explains the viewer boundary once.
- Removed the top `StatStrip` from the projects list; filters, window notice and table unchanged — `projects/projects-view.tsx` — `StatStrip`/`StatStripItem` imports and `failedCount` gone.
- Updated the team empty-state expectation (`/invite/i` → `/add member/i`) — `projects/projects.states.test.tsx` — keeps the existing state suite honest.

## Skipped
- P05 active-tab mapping — `[projectId]/_components/project-detail-layout-inner.tsx:64-81` is outside the owned paths; needs `secrets` added to a `Record<segment, ProjectSection>` instead of the ternary chain.
- P08 service name in deployments — `[projectId]/deployments/deployments-view.tsx:801-803` belongs to project task 17 (deployments), not this slice.
- Copyable invite token link — project collaborator contract returns `{ inviteId, message }` only (`packages/contracts/project/modules/project/collaborators/invite.ts:14`) and the API links an existing account (`project.service.ts:252-257`); the token/link flow exists only in `settings/users` via `authClient.invite.create`. Showing a link here would need a contract change.
- Settings/domain/environment write actions — the shell Settings button lives in the un-owned layout-inner; domains and environments files belong to tasks 15/13.

## Risks
- `useProjectCan` resolves project + collaborator queries; admin controls start disabled for one render until those hydrate.
- Changing empty-state copy required touching `projects.states.test.tsx`, which was not in the listed ownership set.
- `bun lint --no-script` on the five touched files reports only four pre-existing `import/order` warnings in import blocks this task did not modify.
