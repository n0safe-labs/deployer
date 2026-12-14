# Group access

Status: **implemented server-side** — contract, project tier, BFF and dashboard all use the
same five procedures. The earlier design proposed a group-scoped `ScopeResolver`, a subtree
switch and environment-kind limits; that design was not built, and this page describes what
shipped.

A grant is held on one group and decides who may act on that group and everything below it:
`viewer < developer < maintainer < owner`. The project service owns the rows and makes every
decision; the BFF forwards the caller, and the dashboard renders the result.

## Data

`group_grants` (`packages/schema/src/global/project/group.ts`, migration
`packages/schema/migrations/global/20261208192332_0099_group_grants`; owned by the
project service in `packages/schema/src/ownership/table-ownership.ts`):

| column                   | meaning                                                                                       |
| ------------------------ | --------------------------------------------------------------------------------------------- |
| `id`                     | uuid primary key                                                                              |
| `groupId`                | the group the grant is held on; foreign key to `groups.id` with `on delete cascade`           |
| `subjectType`            | `'user'` or `'role'`                                                                          |
| `subjectId`              | an identity user id for `'user'`; a role name for `'role'`                                    |
| `role`                   | `viewer`, `developer`, `maintainer` or `owner`                                                |
| `createdBy`              | the identity user id that wrote the grant; no foreign key, so the record outlives the account |
| `createdAt`, `updatedAt` | timestamps                                                                                    |

`(groupId, subjectType, subjectId)` is unique: one subject holds at most one role on one
group. Changing the role updates that row; it does not add a second one.

## Subjects

A grant names exactly one subject: one account (`subjectType: 'user'`, with a user id) or one
role name (`subjectType: 'role'`). There is no team, group or wildcard subject.

## Role ladder

The ladder is fixed at `viewer < developer < maintainer < owner` (`GROUP_ROLE_ORDER` in
`packages/auth/src/authz/group-access/group-access.ts`, `groupRoleSchema` in the contract), and each rank
holds everything the rank below holds. `groupRoleToProjectRole` maps `developer` to the
project `deployer` and `viewer` to `member`, so a group role's capabilities are resolved from
the project role bundles while both models run.

## Inheritance

A grant applies to the group it is held on and to every group and service below it, up to the
project root. The chain is the group itself, then each ancestor, stopping after the first node
whose `projectId` is set or whose `parentId` is null; the walk is capped at the group store's
depth limit (8). Inheritance is unconditional: there is no `applyToSubtree` flag and no
`envKinds` limit in the table or the resolver. A grant on a group outside the chain — a
sibling, or another tree — never applies.

## Effective access

`resolveGroupEffectiveAccess` (`packages/auth/src/authz/group-access/group-access.ts`) unions:

- every grant on a chain node whose subject is the person: a `user` grant for their id, or a
  `role` grant for a role name they hold;
- an implicit `owner` entry for every chain node whose `ownerId` is the person, so the account
  that owns a group needs no stored owner grant.

The highest matching role wins; no match means no access. The `effective` response reports
that role, every stored grant that reaches the group (with `sourceGroupId`, `sourcePath` and
`inherited`) and the `resource:action` permissions the role projects onto. The implicit owner
entry raises `effectiveRole` but is not returned in `entries`, which describe grants.

## Write authority

`owner` and `maintainer` may create, update and remove grants; `viewer` may read the list and
the effective view. Every write resolves the actor's effective role on the same chain and
refuses a requested role above it with `canAssignGroupRole`, so nobody can hand out a rank
they do not hold. The chain is read from `groups.parentId` by `GroupAccessRepository.chain`;
it never comes from caller input, so a request cannot nominate the groups whose grants apply
(cross-project safety). A write is accepted only where that chain gives the actor `maintainer`
or `owner`.

## Authorization integration

`group` is a `ScopeKind` in `packages/auth/src/authz/builder/builder.ts` and a `RoleScope` in
`packages/auth/src/authz/custom-role-scope/custom-role-scope.ts`, so the scope vocabulary and the custom-role
scope checks accept it. The middleware machinery carries a `GroupScope` tag
(`packages/nest/effect/src/access/scope.ts`, listed in `scopeTags` and the `resolverService`
switch), but no live resolver is provided and no procedure declares a group-scoped capability
check. Group access is enforced by `GroupAccessService`: the controller declares
`accessSelf(...)` with the caller's own id — an identity check, not a capability gate — and the
service resolves the effective group role from the stored tree on every call. A live
`GroupScope` resolver is only needed if a group-scoped capability check is introduced.

## API

`projectServiceContract.groupAccess` (`packages/contracts/project/modules/group-access/index.ts`):

| procedure   | route                                           | result                                                             |
| ----------- | ----------------------------------------------- | ------------------------------------------------------------------ |
| `list`      | `GET /groups/:groupId/access/grants`            | the grants held directly on the group                              |
| `create`    | `POST /groups/access/grants`                    | the new grant; body `{ groupId, subjectType, subjectId, role }`    |
| `update`    | `PATCH /groups/access/grants/:grantId`          | `{ ok: true }`; body `{ role? }`                                   |
| `remove`    | `DELETE /groups/access/grants/:grantId`         | `{ ok: true }`                                                     |
| `effective` | `GET /groups/:groupId/access/effective?userId=` | effective role, reaching grants and permissions; `userId` optional |

The BFF re-exports the same contracts from `packages/contracts/bff/modules/groups/group-access.ts`;
its controller declares `accessDelegated` and forwards to `projects.effect.groupAccess.*`. The
dashboard reads `groupAccess.list` and `groupAccess.effective` and writes through
`groupAccess.create` / `update` / `remove`
(`apps/dashboard/src/domains/tree/hooks/access-store.ts`,
`apps/dashboard/src/domains/tree/components/access/`).

Every write publishes a domain event through the project bus after the row is written:
`groupGrantCreated`, `groupGrantUpdated` (only when the role changes) and `groupGrantRemoved`.
Each carries `{ groupId, grantId, actorId, subjectType, subjectId, role, timestamp }`; the
contracts live in `apps/api/tier/project/src/modules/project/services/project-event.service.ts`.
`GroupAccessService` and its controller are hosted by `ProjectDomainModule` so the service can
yield `ProjectEventService`; `GroupDomainModule` exports the repository instead of providing the
service (no module cycle). The events are journaled and published on the project bus; they are
not yet selected into the project event stream's UI projection.

## Where it lives

| Piece             | File                                                                                                                                                                                                                                                                             |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Contract          | `packages/contracts/project/modules/group-access/index.ts`, composed as `groupAccess` in `packages/contracts/project/index.ts`                                                                                                                                                   |
| Pure rules        | `packages/auth/src/authz/group-access/group-access.ts` (`resolveGroupEffectiveAccess`, `canAssignGroupRole`, `groupRoleToProjectRole`)                                                                                                                                                        |
| Schema            | `packages/schema/src/global/project/group.ts` (`groupGrants`) and migration `20261208192332_0099_group_grants`                                                                                                                                                              |
| Project tier      | `controllers/group-access.controller.ts`, `services/group-access.service.ts`, `repositories/group-access.repository.ts` under `apps/api/tier/project/src/modules/group/`; the controller and service are hosted by `ProjectDomainModule` (the repository by `GroupDomainModule`) |
| Events            | `apps/api/tier/project/src/modules/project/services/project-event.service.ts` (`groupGrantCreated/Updated/Removed`)                                                                                                                                                              |
| BFF               | `packages/contracts/bff/modules/groups/group-access.ts`, `apps/api/tier/bff/src/modules/group-access/`                                                                                                                                                                                  |
| Dashboard         | `apps/dashboard/src/domains/tree/hooks/access-store.ts` and `apps/dashboard/src/domains/tree/components/access/`                                                                                                                                                                       |
| Declaration audit | `apps/api/tier/project/src/authz-declarations.spec.ts` (five `groupAccess` procedures, all declared)                                                                                                                                                                             |

## Remaining work

- **Live `GroupScope` resolver.** Add a `lineage`/`facts` implementation over
  `groups.parentId` only if group-scoped capability checks are added; nothing today checks a
  `group:*` capability.
- **Role-subject matching for another user.** `effective(userId)` matches `role` grants only
  when `userId` is the caller, because the group tier has no identity reader to load someone
  else's role names. For another account, only explicit `user` grants count.
- **Project-collaborator migration.** Implemented by migration
  `20261209090000_0108_service_catalog_scope_grants`: every `project_collaborators` row is copied
  into a `user` grant on the project's top-level group (`deployer` → `developer`, `maintainer` →
  `maintainer`, `viewer` → `viewer`, project `owner` skipped because ownership is the project row).
  The copy is `ON CONFLICT DO NOTHING`, so it is idempotent and never overrides a grant written
  after it ran. While both models run, an `AFTER INSERT OR UPDATE OR DELETE` trigger mirrors legacy
  membership writes into grants, and `GroupAccessService` mirrors user grants on project groups back
  into `project_collaborators`; the group tree's membership read uses grants. The legacy table stays
  until verified. Rollback: drop the trigger and function, then
  `DELETE FROM group_grants WHERE created_by = 'migration:0108'`.
