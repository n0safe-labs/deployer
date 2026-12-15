# F10 integration — access governance

Bundle **F10** of the F-wave roadmap (`docs/feature-wave/F00-roadmap.md`): access reviews over
project collaborators and group grants with a real revoke path; reviewer-gated decisions plus a
reviewer directory; effective-access explain/simulate parity. Worktree
`/Users/mathis/.local/share/opencode/worktree/fwave`, branch `fwave`. No manager or worker committed
or pushed. Other bundles' files were not reverted.

## Slots and tables claimed

- Migration **0266** — `packages/schema/migrations/global/20261216002700_0266_access_review_project_grants/migration.sql`
  widens `access_review_item_grant_kind_check` to `project_collaborator` and `group_grant`.
- Migration **0267** — `packages/schema/migrations/global/20261216002800_0267_access_review_reviewer_backfill/migration.sql`
  backfills legacy campaigns whose `reviewer_user_ids = []` with `created_by`, so the new strict
  reviewer gate does not orphan existing campaigns.
- Slot **0268** — intentionally unused.
- No new tables. Changed table: `access_review_item` (check constraint). Existing ownership
  remains `access_review_item: 'bff'`; no ownership-registry entry is needed.
- F10 revokes rows in `project_collaborators` / `group_grants` only through identity's existing
  `role.unassign` path, matching project-service removal semantics (mirrored rows cleaned up);
  the table-ownership registry still names `project` as writer, so the primary may decide whether
  to route this through the project service instead. See "Degraded paths".

## What is real

### 1. Access reviews over project collaborators and group grants

- Project-scope snapshots now freeze `project_collaborators` and the project's group-grant subtree
  (root group plus descendants, capped at the group store's depth), not only authz role grants.
- New item kinds `project_collaborator` and `group_grant`; grant refs keep the existing strict
  `{organizationId, role, scopeType, scopeId, grantId}` shape (`scopeType: 'project' | 'group'`).
- The 0108 mirror is deduplicated: a root-group user grant that matches a collaborator row is one
  access fact, represented by the collaborator item; revoking it cannot delete two review items.
- Role-subject group grants are frozen with a synthetic `role:<subject>` id and are revocable by
  grant id; no user account is invented.
- Apply calls identity's `role.unassign` for the new grant ids. Identity's unassign was extended to
  revoke a project collaborator or group grant by id when no authz assignment matches, deleting the
  mirrored collaborator/root-grant counterpart in the same transaction and recording
  `role-unassigned` audit detail with the grant kind. Missing grant ids produce a typed
  per-item apply error and `outcome: 'partial'`, never a fake completion.
- `access_review_event` keeps `decision-recorded`, `applied`, `apply-failed`; full completion still
  writes the platform-audit `access-review.completed` row.

### 2. Reviewer-gated decisions and reviewer directory

- `review.reviewers` (`GET /access/reviewers`) exposes the active organization's members with id,
  name, email, organization role and label. The create form uses it, and campaign headers resolve
  reviewer ids through it, keeping raw ids visible when an account disappeared.
- Create requires at least one reviewer and validates every id against that directory, with typed
  `validation` refusals for empty/unknown reviewers; duplicates are deduplicated before persistence.
- `decide`, `complete`, `retry` and `cancel` require the actor's id to be in the campaign's frozen
  `reviewerUserIds` (typed `forbidden` refusal), after the tenant check and before state/item
  checks. Existing capability + platform-role middleware remains the first gate; membership is the
  additional, reviewer-specific gate.
- Legacy campaigns with empty reviewer lists are backfilled to their creator by 0267.

### 3. Effective-access explain/simulate parity

- Request facts are explicit on both procedures: optional `requestIp` and
  `requestEnvironmentKind`. When supplied they evaluate `ip` and `environment` grant conditions;
  when absent the answer stays a refusal naming the missing fact. IP is never silently taken from
  the admin preview request.
- Group grants are folded where the ladder is defined: `isGroupRole` → `groupRoleToProjectRole` →
  catalog capabilities, at group scope for grants on the requested group's ancestry, and at
  project/environment scope only for the project's root group. Grants that cannot be mapped
  (unknown role, outside the requested scope) remain in `unattributed`.
- Ungrouped/undeclared/unresolved-role access is still reported, never dropped. Simulation now
  returns `unattributed` as well and applies the same request facts to before/after decisions.
- A raw grant condition whose kind is not one of the four declared kinds is preserved as an
  `unknown` condition and fails closed; an allow never becomes allowed because its predicate was
  dropped by the reader. Decisions expose a typed `conditionRefusal`
  (`missing-request-fact` | `unknown-condition` | `condition-not-met`).

## Shared-file integration snippets (NOT applied — primary-owned)

No new schema barrel, contracts barrel, app module, route, nav, or ownership entry is required.
The BFF contract extends the already-exported `access.ts`; identity contract extends the already-
exported `effective.ts`.

Primary/shared follow-ups:

1. Regenerate the checked-in OpenAPI snapshot and generated SDK/reference artifacts after all F
   bundles (new review route and new contract fields):
   `bun --bun scripts/generate-openapi.ts`
2. Rebuild workspace package declarations before the final type gate (contracts/schema `dist` is
   stale in this worktree).
3. Apply any new dashboard literals to the shared i18n allowlist if the coverage spec names them;
   the manager did not edit the shared allowlist.

## Degraded paths and limits

- **Project/group revoke authority**: identity's unassign path enforces the same `role:assign`
  capability and step-up as every role revocation; the project service's project/group-role rank
  checks are bypassed by this path. The mirror cleanup matches project removal. If the primary
  prefers project-service authority, replace the apply branch with the existing project
  collaborator/group-grant remove procedures; refusals must stay per-item partial.
- **Group subtree breadth**: snapshot depth follows the group store's cap (8). A cycle or a deeper
  tree is truncated, which can only omit, never invent, access.
- **Reviewer directory scope**: it lists active-organization members. A platform admin who is not
  an organization member can still operate the campaign (existing tenant rule), but cannot be
  selected as a reviewer by create validation. Existing campaign ids that no longer resolve render
  as raw ids with an "unknown" marker.
- **Decisions still need operator access**: reviewer membership is additional to the existing
  `audit:read`/`audit:export` + platform-role gate. A listed reviewer without those capabilities
  cannot open or act on the screen; the product should grant reviewers an operator role or a
  future reviewer-scoped capability.
- **Unknown conditions** are refused, not guessed. Only the four declared kinds are evaluable.
- **IP matching** is exact string equality, as the stored condition evaluator already defined; no
  CIDR expansion was invented.
- **Request facts are preview facts**, not authorization evidence: an admin-supplied IP describes
  a hypothetical request and is not recorded as the subject's real request.

## Files changed

Schema, migrations and contracts:

- `packages/schema/src/global/identity/access-review.ts`
- `packages/schema/migrations/global/20261216002700_0266_access_review_project_grants/migration.sql`
- `packages/schema/migrations/global/20261216002800_0267_access_review_reviewer_backfill/migration.sql`
- `packages/contracts/bff/modules/access/access.ts`
- `packages/contracts/identity/modules/role/effective.ts` (module file, no barrel edit)

Identity:

- `apps/api/tier/identity/src/modules/role/effective-access.ts` (+ `.spec.ts`)
- `apps/api/tier/identity/src/modules/role/role.repository.ts` (+ `.spec.ts`)
- `apps/api/tier/identity/src/modules/role/role.service.ts` (+ `.spec.ts`)
- `apps/api/tier/identity/src/modules/role/controllers/role.controller.ts`

BFF:

- `apps/api/tier/bff/src/modules/access-review/access-review.errors.ts`
- `apps/api/tier/bff/src/modules/access-review/access-review.mapper.ts`
- `apps/api/tier/bff/src/modules/access-review/controllers/access-review.controller.ts`
- `apps/api/tier/bff/src/modules/access-review/repositories/access-review.repository.ts`
- `apps/api/tier/bff/src/modules/access-review/services/access-review.rules.ts` (+ `.spec.ts`)
- `apps/api/tier/bff/src/modules/access-review/services/access-review.service.ts` (+ `.spec.ts`)
- `apps/api/tier/bff/src/modules/access/access.mapper.ts` (+ `.spec.ts`)
- `apps/api/tier/bff/src/modules/access/services/access-preview.service.spec.ts`
- `apps/api/tier/bff/src/modules/access/services/access-roles/access-roles.service.ts`

Dashboard:

- `apps/dashboard/src/app/(app)/access/review/page.tsx`
- `apps/dashboard/src/app/(app)/access/roles/access-preview-panel.tsx`
- `apps/dashboard/src/app/(app)/access/roles/assignment-editor.tsx`
- `apps/dashboard/src/domains/access/hooks.ts`
- `apps/dashboard/src/domains/access/models/template-model.ts` (+ `.spec.ts`)
- `apps/dashboard/src/domains/access-extras/endpoints.ts`
- `apps/dashboard/src/domains/access-extras/hooks.ts`
- `apps/dashboard/src/domains/access-extras/model.ts` (+ `.spec.ts`)

Docs:

- `docs/feature-wave/F10-integration.md` (this file)

## Shared-file snippets

### Dashboard i18n allowlist (`apps/dashboard/src/i18n/messages/literal-allowlist.ts`; NOT edited)

Add the new access-review/access-preview literals (the coverage spec prints the exact
entries):

```text
apps/dashboard/src/app/(app)/access/review/page.tsx
"Project collaborators, group grants and role grants scoped to this project are reviewed."
"Reviewer directory could not be read"
"Only organization members can be assigned as reviewers. The review cannot be created until the directory is read."
"Reading the reviewer directory…"
"No organization members are available to review this campaign."
"Select at least one reviewer"
"Selected: ${selectedReviewerNames.join(', ')}"
"Reviewers:"
"You are not assigned as a reviewer"
"Only assigned reviewers can record decisions or complete, retry or cancel this review. You can still read it and export its evidence."

apps/dashboard/src/app/(app)/access/roles/access-preview-panel.tsx
"Request IP"
"Request fact used to evaluate IP conditions. If left blank, a condition needing it is refused, never allowed optimistically."
"Environment kind"
"Request fact used to evaluate environment conditions, such as staging or production. If left blank, a condition needing it is refused, never allowed optimistically."
"production"
"Preview only — nothing is saved. The server evaluates the change against the same merge the gate uses and returns applied: false. Folded group grants contribute permissions; unmapped or out-of-scope group grants are reported as unattributed."

apps/dashboard/src/app/(app)/access/roles/assignment-editor.tsx
"condition is evaluated against request facts. The preview evaluates it when the request IP or environment kind is supplied; when the fact is missing the server refuses rather than allowing."
```

Remove these now-stale entries (the old copy is gone):

```text
apps/dashboard/src/app/(app)/access/review/page.tsx
"No role grants are scoped to this project. Project collaborators and group grants are a separate model and are not reviewed by this campaign."
"Only role grants scoped to this project are reviewed."
"The people list is unavailable; the review can still be created without named reviewers."

apps/dashboard/src/app/(app)/access/roles/access-preview-panel.tsx
"Preview only — nothing is saved. The server evaluates the change against the same merge the gate uses and returns applied: false."

apps/dashboard/src/app/(app)/access/roles/assignment-editor.tsx
"condition cannot be evaluated in a preview without request facts. The server stores it and evaluates it against the real caller; a preview says so rather than guessing."
```

### Generated/shared artifacts (primary)

- Regenerate the checked-in OpenAPI snapshot and SDK/reference artifacts after all F bundles
  (new `review.reviewers` route and new contract fields): `bun --bun scripts/generate-openapi.ts`.
- Rebuild package declarations (`packages/contracts/*`, `packages/schema`) before the final type
  gate; `dist/types` in this worktree predates the F-wave and causes the BFF/identity `bun check`
  noise below.
- No schema/contracts barrel, app module, ownership entry, dashboard route/nav file was edited.

## Commands actually run (manager)

| Command                                                                                                                               | Result                                                                                                                                                                                                                      |
| ------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `cd apps/api/tier/identity && bun --bun vitest run --config vitest.config.mts src/modules/role`                                       | **8 files / 116 tests passed**                                                                                                                                                                                              |
| `cd apps/api/tier/identity && bun check --no-script --no-follow-imports <7 role files>`                                               | **No type errors in 7 files**                                                                                                                                                                                               |
| `cd apps/api/tier/identity && bun check --no-script src/modules/role`                                                                 | 73 errors in 27 files, all in out-of-scope `apps/api/shared/src/**` baseline declarations; **0 in `src/modules/role`**                                                                                                      |
| `cd packages/contracts/identity && bun check --no-script modules/role/effective.ts`                                                   | **No type errors in 2 files**                                                                                                                                                                                               |
| `cd apps/api/tier/bff && bun --bun vitest run --config vitest.config.mts src/modules/access-review src/modules/access`                | **7 files / 107 tests passed**                                                                                                                                                                                              |
| `cd packages/contracts/bff && bun check --no-script modules/access/access.ts`                                                         | **No type errors in 1 file**                                                                                                                                                                                                |
| `cd apps/api/tier/bff && bun check --no-script --no-follow-imports src/modules/access-review/controllers/access-review.controller.ts` | **No type errors in 1 file**                                                                                                                                                                                                |
| `cd apps/api/tier/bff && bun check --no-script src/modules/access-review src/modules/access`                                          | **171 errors in 28 files** — owned subset is stale `identity.effect` / old `grantKind` declarations plus pre-existing unrelated `databases.ts`/`log-drains.ts`; no owned contract-shape error after the reviewers input fix |
| `cd packages/schema && bun --bun vitest run src/global-migrations.spec.ts`                                                            | **1 file / 4 tests passed**                                                                                                                                                                                                 |
| `cd packages/schema && bun check --no-script src/global/identity/access-review.ts`                                                    | **No type errors in 3 files**                                                                                                                                                                                               |
| `cd packages/schema && bun --bun vitest run src/ownership/table-ownership.spec.ts`                                                    | **blocked before tests**: cannot resolve `@deployer/contracts-common` (pre-existing missing declaration in this worktree)                                                                                                   |
| `cd apps/dashboard && bun --bun vitest run --config vitest.config.mts src/domains/access src/domains/access-extras`                   | **6 files / 80 tests passed**                                                                                                                                                                                               |
| `cd apps/dashboard && bun check --no-script --no-follow-imports <10 access files>`                                                    | **No type errors in 10 files**                                                                                                                                                                                              |
| `bun --bun scripts/check-contract-errors.ts`                                                                                          | **OK: all 1849 contract procedures declare `.errors()`**                                                                                                                                                                    |
| `bun --bun scripts/check-contract-implementations.ts`                                                                                 | **OK: 1840 procedures across 7 contract packages**                                                                                                                                                                          |
| `bun --bun scripts/check-access-requirements.ts`                                                                                      | **OK: every served procedure declares exactly one access middleware (47 legacy excepted)**                                                                                                                                  |
| `bun --bun scripts/check-dashboard-polling.ts`                                                                                        | **PASS: no new polling**                                                                                                                                                                                                    |
| `bun --bun scripts/check-effect-runtime.ts`                                                                                           | **OK**                                                                                                                                                                                                                      |
| `bun --bun scripts/check-module-claims.ts`                                                                                            | **OK**                                                                                                                                                                                                                      |
| `bun --bun scripts/check-package-subpath-imports.ts`                                                                                  | **OK: 8966 imports, every subpath exported**                                                                                                                                                                                |
| `bun --bun scripts/check-design-tokens.ts`                                                                                            | **PASS: no new findings**                                                                                                                                                                                                   |
| `bun x prettier --check <all 33 touched ts/tsx/md files>`                                                                             | **All matched files use Prettier code style**                                                                                                                                                                               |
| `cd apps/dashboard && bun --bun vitest run --config vitest.config.mts src/i18n/messages/coverage.spec.ts`                             | **fails 2/6** on the new access literals plus stale allowlist entries above and unrelated worktree literals; shared allowlist not edited                                                                                    |

## Expected failures until shared steps are applied

- `packages/schema/src/ownership/table-ownership.spec.ts` cannot load `@deployer/contracts-common`
  in this worktree (pre-existing); no new table means no ownership-registry edit is pending.
- BFF/identity workspace `bun check` reports stale declaration errors until the primary rebuilds
  `packages/contracts/*/dist/types` and `packages/schema/dist/types`; the owned source files check
  clean with `--no-follow-imports` (identity 7 files, dashboard 10 files) and the BFF controller
  checks clean individually.
- `apps/api/tier/bff/src/orpc/openapi/openapi.spec.ts` will fail until the shared OpenAPI snapshot
  is regenerated for all F bundles.
- Dashboard i18n coverage remains red until the shared allowlist snippet above is applied.

## Blockers

No blocker for the owned F10 behavior. The three shared/primary steps above are required before a
green whole-workspace gate: regenerate OpenAPI/SDK, rebuild package declarations, apply the shared
i18n allowlist delta. No migration was applied to any database; no dev stack restart; no commit or
push.

## Commit plan

None. Workers and managers never commit or push; the primary integrates.
