# E06 — access governance: integration notes

Bundle E06: role templates with capability diff, effective-access preview,
access-review lens with holder counts. This file holds the shared-file snippets
and the facts the primary needs before wiring/committing. No manager or worker
committed anything.

## What already existed, and what this bundle added

The template catalogue, the template diff, `explain`/`simulate` and holder
counts were already shipped by the earlier access wave (`AUTHZ-030/031/040/041/043`).
E06 completed the three honest gaps:

| Feature                        | Was                                                                          | E06 adds                                                                                                                                                                                           |
| ------------------------------ | ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Templates + capability diff | template list, diff, editor apply/save                                       | the saved role records **which template it came from** (`authz_roles.source_template_slug`), while still storing the resolved permission array                                                     |
| 2. Effective-access preview    | union of built-in/role/direct grants, per-capability decision + deny reasons | `unattributed[]`: group grants, catalog-undeclared permissions and dangling role grants are **reported with a reason**, never omitted                                                              |
| 3. Access-review lens          | holder counts on the role table, reviews scoped to organization/project      | role-scoped campaign: holders (assignments + `user.role`), `lastUsedAt` from the platform audit store, revoke with a required reason; platform-role holders are refused with the manual path named |

## Tables, slots, migrations

| Slot | Directory                                                                              | Change                                                                                                                                                                                                                                    |
| ---- | -------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0224 | `packages/schema/migrations/global/20261215002200_0224_authz_role_template_provenance` | `authz_roles.source_template_slug text` (nullable, no FK — a code-fallback template has no row)                                                                                                                                           |
| 0225 | `packages/schema/migrations/global/20261215002300_0225_access_review_role_scope`       | `access_review_campaign.role_id`, `.role_name`; scope check widened to `organization\|project\|role`; one-resource check rewritten; `access_review_campaign_role_idx`; `access_review_item.grant_kind` check widened with `platform_role` |
| 0226 | —                                                                                      | unused; reserved by the wave, not needed                                                                                                                                                                                                  |

Drizzle declarations live in `packages/schema/src/global/identity/authz.ts` and
`packages/schema/src/global/identity/access-review.ts`. The boot migrator
(`apps/api/shared/src/core/modules/database/migrations/global-migrations.ts`)
applies the directories in lexicographic order; there is no journal file to edit.

## Contract deltas (no new routes, no new controllers)

Identity (`@deployer/identity-contracts`):

- `roleSchema.template: string | null` — provenance only.
- `roleBodySchema.template` (create only; absent from the patch schema).
- `roleEffectiveExplainSchema.unattributed[]` with
  `source: 'group' | 'undeclared' | 'unresolved-role'`, `detail`, `permissions`.

BFF (`@deployer/bff-contracts`, `packages/contracts/bff/modules/access.ts`):

- `accessRoleBaseSchema.template: string | null`; create forwards `template` to identity.
- `accessEffectiveExplainSchema.unattributed[]` (same shape as identity).
- `accessReviewScopeSchema` adds `'role'`; campaign has `roleId`/`roleName`;
  create accepts `roleId` (required for role scope, rejected with a `projectId`);
  list accepts `roleId`.
- `accessReviewGrantKind` adds `'platform_role'`; `grantSnapshot` adds
  `lastUsedAt: string | null`, `revocable: boolean`, `revokeBlockedReason: string | null`.

## Shared files the primary must handle

1. **Regenerate the checked-in OpenAPI snapshot** (out of bundle ownership; the
   wave regenerates it once for all bundles):

    ```
    bun --bun scripts/generate-openapi.ts
    ```

    `apps/api/tier/bff/src/orpc/openapi/openapi.spec.ts` currently fails because
    the artifact is 852 operations and the shared worktree contract is 882
    (this bundle adds fields, other bundles add procedures). Regenerating is a
    primary/shared step; do not hand-edit `snapshot-v1.json`.

2. **Regenerate generated SDK/reference artifacts** if the release path needs
   them (`packages/sdk/src/generated/*`, `reference`), same reason: new output
   fields on roles, explain and review items.

3. **No nav / route / shell change.** The dashboard uses the existing
   `/access/roles` and `/access/review` pages. "Review holders" links through
   the generated route helper with query keys the route already tolerates:

    ```ts
    AccessReview(undefined, { scope: 'role', roleId: row.id })
    ```

    `apps/dashboard/src/app/(app)/access/review/route.info.ts` declares
    `search: z.looseObject({ review })`, so extra keys need no edit. If the
    primary prefers the keys to be declared, add them to that file's search
    schema and regenerate routes — do not hand-edit `src/routes/index.ts`.

4. **No access-ledger change.** No controller or procedure was added; the
   existing `accessRequired`/`accessDelegated` declarations are untouched.
   `bun --bun scripts/check-access-requirements.ts` stays green.

5. **Migrations are applied at boot**; nothing to add to a migration script.

## Degraded paths accepted (and why)

- **Group grants are not folded into the permission set.** `group_grants` is
  writable only by the project service, and the viewer → owner ladder maps to
  project-service capabilities, not platform catalog keys. Identity reads the
  rows (registered reader) and `explain` reports one `group` entry per grant
  with the group, role and subject, and `permissions: []`. Mapping the ladder
  onto platform keys would invent permissions the gate never checks.
- **Catalog-undeclared permission strings are reported, not evaluated.** A
  grant carrying a string not in `PERMISSIONS` yields one `undeclared` entry.
  This is the "capability checked in code with no declaration" case: visible,
  named, not silently dropped.
- **A grant whose role row is gone is reported** as `unresolved-role` with the
  permissions the grant carries (the join has no role permissions to show).
- **`simulate` does not carry `unattributed`.** Only `explain` does; the
  simulation is a hypothetical change and its `applied: false` contract is
  unchanged. If the drawer needs it later, add it to `roleEffectiveSimulate`
  in a follow-up.
- **Platform-role holders cannot be revoked in a review.** They hold the role
  through `user.role`, not a grant row. The snapshot freezes them as
  `platform_role` items with `revocable: false` and the reason
  `This holder keeps the role through the platform role on their account;
change it on the person screen. The review cannot revoke it.` Revoking
  writes `apply_error` and the run returns `partial`; the manual path is the
  person screen.
- **Usage is "as the audit store knows".** `lastUsedAt` is
  `max(platform_audit_events.occurred_at)` per holder, one grouped read per
  snapshot. `null` means the store has no event; the UI says
  `No recorded activity`, never "never active". Old campaigns snapshot before
  this field read back as `null` and stay readable.
- **Role provenance is past tense.** `template` is a slug recorded at create;
  the permissions array is the resolved set. Editing or deleting the template
  changes no existing role, and the UI says `Started from <slug>`.
- **Legacy platform roles.** `user.role` can hold a legacy (`roles` table)
  role whose catalogue row is not `isSystem`. The snapshot therefore enumerates
  `user.role` holders by role name for every role scope, not only system ones;
  a custom authz role never appears in `user.role`, so that read is empty for
  it.
- **A role deleted after a campaign is created** leaves `roleName` on the
  campaign; startup re-resolves by id, then by name, and enumerates holders by
  the frozen name if the row is gone. Role deletion is already refused while
  holders exist.

## Refusals added

| Where                                                    | Code                                                             | Message                                                |
| -------------------------------------------------------- | ---------------------------------------------------------------- | ------------------------------------------------------ |
| identity role create, unknown template slug              | `validation` (`RoleInvalid`)                                     | `no role template named "<slug>"`                      |
| BFF review create, role scope with unknown role          | `not_found` (`AccessReviewNotFoundError`)                        | `That access review does not exist.`                   |
| BFF review decide, role scope revoke without note        | `validation` (`AccessReviewReasonRequiredError`)                 | `A revoke needs a reason: the review is the evidence.` |
| BFF review snapshot, >100 pages of platform-role holders | `bad_gateway` (`AccessReviewIdentityUnavailableError`)           | identity read failure naming the holder read           |
| BFF review apply, platform-role revoke                   | no throw; per-item `applyError` = snapshot `revokeBlockedReason` | outcome `partial`                                      |

## Commands this manager ran (final pass)

From `/Users/mathis/.local/share/opencode/worktree/dwave`:

- `cd packages/contracts/identity && bun --bun pkg-build --types` → ok (worker W1; package-local, not root `build:types`)
- `cd packages/schema && bun --bun pkg-build --types` → ok (W1; schema dist was stale)
- `cd packages/contracts/bff && bun --bun pkg-build --types` → ok (W2)
- `cd apps/api/tier/identity && bun check --no-script` → **✓ no type errors, 379 files**
- `cd apps/api/tier/identity && bun x vitest run src/modules/role` → **8 files / 89 tests passed**
- `cd apps/api/tier/bff && bun check --no-script` → **0 errors in owned files**; 2 errors remain in other bundles' files (`src/main.ts`, `src/modules/activity/services/watch-delivery.consumer.spec.ts`)
- `cd apps/api/tier/bff && bun x vitest run src/modules/access src/modules/access-review` → **7 files / 92 tests passed**
- `cd apps/dashboard && bun check --no-script` → **0 errors in owned files**; 1 pre-existing error remains in `src/app/(app)/settings/notifications/page.tsx` (integrations channel-kind map, not E06)
- `cd apps/dashboard && bun x vitest run src/domains/access src/domains/access-extras` → **6 files / 75 tests passed**
- `bun --bun scripts/check-access-requirements.ts` → `OK: every served procedure declares exactly one access middleware (47 legacy procedures excepted)` (exit 0)
- `bun fmt --check --no-script <owned paths>` → all E06 files clean; 3 pre-existing warnings in untouched files (`access/roles/effective-preview.tsx`, two `route.info.ts`)
- `cd apps/api/tier/bff && bun x vitest run src/orpc/openapi/openapi.spec.ts` → fails by design until the shared snapshot is regenerated (852 vs 882 operations; other bundles' procedures + this bundle's fields)

## Ownership notes (files touched outside the literal bundle list)

- `apps/api/tier/bff/src/modules/access-review/**` — the access-review module is the only place the lens can live; listed here for the primary.
- `apps/dashboard/src/domains/access-extras/**` — the review hooks/models already live there.
- `apps/api/tier/bff/src/modules/platform-audit/repositories/platform-audit.repository.ts` — additive read-only `latestActivityByActor`; `.../services/platform-audit.service.spec.ts` needed the matching stub.
- `apps/api/tier/identity/src/modules/role/role-update-contract.spec.ts` — one expected-literal line for the new `template: null` create default.

## Commit plan (primary)

1. `feat(identity): record a role's template provenance and report unattributed access`
   → schema/authz.ts, 0224, identity role contracts, identity role service/repo/controller/specs.
2. `feat(bff): forward role provenance, carry unattributed explain, and review a role's holders`
   → contracts/bff/access.ts, schema/access-review.ts, 0225, bff access + access-review + platform-audit read, specs.
3. `feat(dashboard): show role provenance, unattributed access, and role-scoped reviews`
   → access roles/review pages, access + access-extras models/specs.
4. `chore(api): regenerate the OpenAPI snapshot and SDK for the wave` (shared, primary-owned)
   → snapshot-v1.json, generated artifacts.
