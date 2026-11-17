# Concurrency audit — fleet / project / identity (2026-11-17)

Scope: concurrent updates, read-then-write flows, idempotency keys, lock ordering and duplicate
event delivery in `svc-fleet`, `svc-project`, `svc-identity` and their repositories
(`packages/node-state`, `packages/nest/schema`). The runtime queue/deployment path, the authz
catalogue declarations, mesh and web were **not** touched.

Method: for every flow below, two concurrent requests were reasoned about against the actual
statement order, then pinned by a test. Fixes use a database constraint, a conditional
statement (`WHERE` carries the precondition) or a single transaction — never an in-process mutex.
No Postgres harness exists in this tier, so the tests are fake-repository interleavings that model
the SQL statement's semantics; the constraint/conditional statement is what actually serialises in
production.

## Verdicts

| # | Flow | Verdict before | Fix |
|---|------|----------------|-----|
| 1 | Fleet admission decision | **Race** — double decide | conditional `UPDATE … WHERE status='pending'` |
| 2 | Fleet allocation upsert | **Race** — create/create constraint failure, stale update | `INSERT … ON CONFLICT (server_node_id) DO UPDATE` |
| 3 | Node inventory "mark missing down" | **Race** — stale list clobbers a fresh `active` | one conditional `UPDATE` bounded by the sweep start |
| 4 | Project collaborator invite | **Race** — duplicate membership + duplicate event | unique index `(project_id,user_id)` + `ON CONFLICT DO NOTHING` |
| 5 | Project settings writes (7 updaters) | **Lost update** | single JSONB `||` merge statement |
| 6 | Role delete vs role grant | **Race** — dangling `user.role` | conditional `DELETE … WHERE NOT EXISTS (holder)` |
| 7 | Authz epoch / permission cache | **Window** — write commits, bump does not; re-seed never bumps | bump inside the same transaction |
| 8 | Invitation redemption (double-redeem) | Safe | — (verified) |
| 9 | Last-owner checks (`SEC-081`) | Safe | — (verified) |
| 10 | Webhook idempotency | Safe | — (verified) |
| 11 | Enrollment / node registration | Safe | — (verified) |
| 12 | Environment health/status | Safe (self-healing cache) | — (verified) |
| 13 | `node.up`/`node.down` across replicas | Duplicate delivery | unfixed (see below) |
| 14 | `claimMaster` CAS | Not a CAS | unfixed, dead code (see below) |

## Fixes

### 1. Fleet admission decision — `svc-fleet`

`FleetServiceImpl.resolveAdmissionRequest` read the request, then wrote a decision by id with no
status condition. Two reviewers (or one double-submit) both wrote; the last decision won, both got
a 200, and an approved request could be silently flipped to rejected afterwards.

- `FleetRepository.decideAdmissionRequestIfPending` — `UPDATE … SET status, reviewer, reviewedAt
  … WHERE id = $1 AND status = 'pending' RETURNING *` (replaces `updateAdmissionRequestDecision`).
- The service refuses an obviously settled request early for a clear message, then treats a `null`
  row as "someone else decided": it re-reads and answers `FleetInvalid` with the actual status.
- Tests (`fleet.service.spec.ts`): `lets exactly one of two concurrent decisions win` (one
  fulfilled, one `FleetInvalid`, stored status = the winner's), `refuses a request that is no
  longer pending`.

### 2. Fleet allocation upsert — `svc-fleet`

`upsertAllocation` was `findAllocation` then `updateAllocation` / `insertAllocation`. Two
concurrent first writes both saw "absent"; one insert died on
`cluster_server_allocations_unique_ux` (a 500 instead of convergence), and the update path could
overwrite a row inserted by the other request.

- `FleetRepository.upsertAllocation` — one `INSERT … ON CONFLICT (server_node_id) DO UPDATE …`
  `RETURNING`; `findAllocation`/`updateAllocation`/`insertAllocation` deleted.
- Test: `lets two concurrent upserts of the same node converge on one row` (one row in the store,
  both calls succeed with the same id).

### 3. Node inventory down-marking — `packages/node-state`

`ClusterNodeInventoryRepository.markMissingNodeDown` listed every row, then wrote `state='down'`
for each node absent from a list it had read earlier. Every API replica runs the inventory timer,
so overlapping sweeps could write `down` over a row another sweep had just re-observed as
`active` — a false `node.down` for the notification subscriber.

- One conditional `UPDATE … SET state='down' WHERE state='active' AND
  last_seen_at < :sweepStartedAt AND node_id NOT IN (:seen)`, returning the row count.
- The sweep start (`syncOnce`) is passed in, so a newer observation (`last_seen_at >=` start) is
  never overwritten. Readers/writers were not reordered — no lock, just a recency guard in the
  statement.
- Tests: `nodes.spec.ts` — `leaves a node another sweep re-observed alone`, `is a no-op on a node
  already marked down`; `node-inventory.service.spec.ts` asserts the start instant is passed.

### 4. Project collaborator invite — `svc-project`

`inviteCollaborator` checked for an existing membership and then inserted. Two concurrent invites
of the same person both passed the check and created two rows (two grants, two
`projectCollaboratorInvited` events), and `findCollaboratorByUserAndProject` silently returned
whichever row came first.

- Schema: `uniqueIndex('project_collaborators_project_user_uniq').on(projectId, userId)` plus a
  `user_id` lookup index. Migration `20261118100000_0053_project_collaborator_unique` collapses
  existing duplicates (keeps the oldest row) before creating the index, so it is safe on a dirty
  database.
- `ProjectStore.createCollaborator` uses `ON CONFLICT (project_id,user_id) DO NOTHING` and returns
  `null`; the service maps `null` to `ProjectConflict` before emitting anything.
- Test: `lets exactly one of two concurrent invites win, with one event`.

### 5. Project settings writes — `svc-project`

`updateGeneralConfig`, `updateEnvironmentConfig`, `updateDeploymentConfig`,
`updateSecurityConfig`, `updateResourceConfig`, `updateNotificationConfig` and the deprecated
`updateProjectSettings` all did read-`settings` → spread → write the whole object. Two people
editing different settings at once each wrote a snapshot without the other's key: one edit lost.

- `ProjectStore.patchSettings` — one `UPDATE projects SET settings = coalesce(settings,
  '{}'::jsonb) || :patch::jsonb, … , updated_at = now()`, with `name`/`description`/`baseDomain`
  written in the same statement when supplied. Same-key edits still resolve last-writer-wins (that
  is a semantic conflict, not a lost update).
- Tests: `keeps both keys when two config edits run concurrently`, `patches the whole settings
  object, never a copy it read first`.

### 6. Role delete vs role grant — `svc-identity`

`RoleService.remove` counted holders and then deleted. A grant committing between the count and
the delete left `user.role` naming a role that no longer exists — every capability check for that
account silently denies.

- `RoleRepository.delete` — `DELETE FROM roles WHERE id = $1 AND NOT EXISTS (SELECT 1 FROM user
  WHERE user.role = roles.name) RETURNING id`, inside one transaction; answers
  `'deleted' | 'held' | 'missing'`, and the service translates them to `RoleInvalid` /
  `RoleNotFound`.
- Tests: `refuses to delete a role an account still holds (the DELETE itself refuses)`,
  `answers NotFound when the row vanished before the delete`, `deletes an unused custom role`.

### 7. Authz epoch / permission cache — `svc-identity`

A reader caches the catalogue against `authz_epoch.value`. Role writes and `bumpEpoch()` were
separate statements: a write that commits while the bump does not leaves every process pinned at
the old epoch — the permission change is stored and never reloaded. Separately, the boot re-seed
(`upsertRoles`) rewrites built-in role permissions and never bumped the epoch at all, so a
deployment adding a permission took effect only after a restart.

- `bumpAuthzEpoch(db)` (one `INSERT … ON CONFLICT DO UPDATE value = value + 1`) is called inside
  the same transaction as `roles` create/update/delete and as `upsertRoles`.
- `loadCatalogue` documents and keeps the epoch-before-roles read order, so a concurrent commit
  can only produce a snapshot stamped with the older epoch, which the next check reloads.
- `RoleService` no longer bumps separately; it reloads and installs the snapshot after the write.

## Verified safe (no change)

- **Invitation redemption.** `InvitationRepository.accept` claims the token with
  `UPDATE invitations SET used_at = now() WHERE token_hash = $1 AND used_at IS NULL AND revoked_at
  IS NULL AND expires_at > now() RETURNING *`, then creates the user and credential row in the
  same transaction. Two concurrent accepts produce one claim; a failed insert rolls the claim
  back. Pinned by `invitation.service.spec.ts: accepts a token exactly once and reports a spent one
  as invalid`.
- **Last-owner (`SEC-081`).** `UserRepository.delete` and `applySecurityChange` select the active
  `superAdmin` rows `FOR UPDATE` and refuse via `ownerRemovalRefusal` inside the same
  transaction; the loser of two concurrent demotions re-reads one remaining owner and refuses.
  The service-level `countActiveByRole` is only the friendly pre-check. Also used by
  `deleteSelf`, `setBanned`, `update` (ban/demote) and `GrantsService.change`. Pinned by
  `user.repository.sql.spec.ts` (refusal matrix) and `user.service.spec.ts` (last-owner guard).
- **Webhook idempotency.** `github_webhook_events.delivery_id` is unique and the claim is
  `INSERT … ON CONFLICT DO NOTHING RETURNING`; the in-memory set is an advisory fast path.
- **Enrollment.** `registerOrUpdateNode` is `ON CONFLICT (node_id) DO UPDATE`; the prior read only
  labels `registered` vs `updated`, so a concurrent enrol converges on one row.
- **Environment status.** Recomputed from the latest deployments on every read and persisted as a
  cache; a stale last-writer loses nothing an invariant depends on.
- **Grants path.** `applySecurityChange` bumps `authz_epoch` in the same transaction as the
  `user.role` write (landed in this batch by the grants work), so a role change cannot be cached
  against an old catalogue.

## Unfixed

- **`node.up`/`node.down` across replicas.** `NodeTransitionSubscriber` keeps its "previous state"
  in a process-local map, so every replica emits its own transition for the same change. Deduping
  needs a persisted per-node last-announced state (or a consumer-side dedupe key); that belongs to
  the notification consumer (`OBS`), not to the fleet inventory, so it was left as is.
- **`ClusterNodeRepository.claimMaster` is not a CAS.** It reads `masterTerm` and then updates
  unconditionally, and `upsertFromSnapshot` overwrites `masterTerm` from the engine snapshot, so a
  claim can be replayed. It has no production caller (CLUSTER-014 deleted the election; only
  `nodes.spec.ts` uses it). Deleting it is the honest fix; making it atomic without a caller would
  be dead code with a lock.

## Not mine, but blocking the package gate

The working tree is shared with other in-flight work. `turbo run type-check` for
`svc-fleet`/`svc-project` still fails on **other agents' files**:

- `src/contract-surface.spec.ts` (new, both services): uses `import.meta.glob`, which needs Vite's
  client types in that workspace's tsconfig.
- `svc-project` only: `src/modules/domain/services/domain-project.service.spec.ts` (5),
  `src/main.ts` module-claim audit (3: `Missing<[ManifestController, …]>`),
  `src/modules/service/services/service.service.spec.ts` (1),
  `src/modules/manifest/services/manifest.service.ts` (1).

Two of them blocked the compile of files in this batch's path and were fixed minimally: the
untracked `env-resolver.ts` template-literal syntax error, and `setManifestLock` narrowed to the
`deploy` access level the method documents (it passed `'write'`, which is not a `ProjectAccess`).

`svc-identity` type-checks clean; `svc-fleet` is clean outside `contract-surface.spec.ts`; and
`svc-project`'s `project.service.ts`, `project.service.spec.ts` and
`project/repositories/project.repository.ts` have no errors. `@deployer/node-state` type-checks
clean.

## Validation

```
bun x turbo run type-check --only --filter=@deployer/svc-fleet --filter=@deployer/svc-identity --filter=@deployer/node-state
  → pass (re-run after the last edit: identity clean, fleet clean, node-state clean)

bun x turbo run type-check --only --filter=@deployer/svc-project
  → only other agents' files (see above); no error in the three files this batch changed

bun x turbo run test --only --filter=@deployer/svc-fleet  -- src/modules/fleet/services/fleet.service.spec.ts       27 passed
bun x turbo run test --only --filter=@deployer/svc-fleet  -- src/modules/fleet/controllers/fleet.controller.spec.ts    8 passed
bun x turbo run test --only --filter=@deployer/svc-project -- src/modules/project/services/project.service.spec.ts   50 passed
bun x turbo run test --only --filter=@deployer/svc-project -- src/modules/project/services/collaborator-role-matrix.spec.ts  37 passed
bun x turbo run test --only --filter=@deployer/svc-identity -- src/modules/role/role.service.spec.ts                 12 passed
bun x turbo run test --only --filter=@deployer/svc-identity -- <user.service|grants.service|user.repository.sql>    120 passed
bun x turbo run test --only --filter=@deployer/node-state                                                           41 passed
bun x turbo run test --only --filter=@deployer/shared -- <node-inventory.service.spec.ts>                             6 passed
```

`src/contract-surface.spec.ts` was added by another agent after this batch's runs; it fails
type-check in both `svc-fleet` and `svc-project` (`import.meta.glob` without Vite client types).
