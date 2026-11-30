# Group access

Design for access on the tree of groups. Companion to `group-settings-and-access.md`. Status: **design plus contract**. The contract is `packages/contracts/project/modules/group-access/index.ts` (list, create, update, remove, effective). Nothing in `packages/auth` or `packages/nest/effect` has changed yet.

## How the mechanism works today

- `ScopeKind` (`packages/auth/src/authz/builder.ts`) is `platform | project | environment | service | node`. A role is declared for one scope kind; a permission is checked in a scope.
- A resource (`defineResource`, `packages/nest/effect/src/access/resource.ts`) states the scope kind its permissions are checked in. `actionScopes` overrides it per action (`service:create` is checked on the project).
- `evaluate` (`access/decision.ts`) asks the scope's resolver for a **lineage**, appends the platform, asks the policy store for the capabilities in each scope of it, unions the permissions and runs `decide`. A grant on any scope of the lineage therefore applies; there is no separate inheritance rule.
- A resolver is a `ScopeResolverShape` (`access/scope.ts`): `kind`, `lineage(id)` (the scope first, then each ancestor, platform excluded) and `facts(id)` (`ownerId`, `environmentKind`). It is a Context service, one tag per kind (`ProjectScope`, `ServiceScope`, ...), found through `scopeTags` and the `resolverService` switch. The owning service provides a `live` implementation over its tables (`apps/api/tier/project/src/core/access/scope-resolvers.ts`); a service that does not own the entity provides a `remote` one over the owner's client. Same tag, same shape.
- Capabilities per scope come from the policy store. `scopeCapabilityStore` (`access/scope-capability-source.ts`) answers `platform` from the roles table and asks installed `ScopeCapabilitySource`s for every other scope (first non-`null` wins, unioned with the caller's platform capabilities). Today the only source is `ProjectScopeCapabilitySource` (`apps/api/shared/src/core/authz/project-scope-capability.source.ts`), installed by the BFF.

## The `group` scope kind

Add `group` to `ScopeKind`. The lineage of anything below a group becomes:

```
service      -> [service, its group, parent group, ..., top-level group]  (+ platform)
group        -> [group, parent group, ..., top-level group]               (+ platform)
environment  -> [environment, its group chain...]                         (+ platform)
```

A real project becomes a top-level group, so the `project` kind remains only for services not yet moved. During the migration a service's lineage is `[service, project?, group chain]`: the project entry is kept while project grants still exist, and dropped when they are migrated.

### Resolver

`GroupScope` (new tag in `access/scope.ts`, added to `scopeTags`, `resolverService` and the `ScopeServiceOf` machinery) is owned by the **project service**, which owns `groups`. `GroupScopeLive` goes in `scope-resolvers.ts`:

- `lineage(groupId)` walks `groups.parentId` up to the root and returns `[{kind:'group', id}, ...]`. One recursive query (or the tree read the store already has) per decision; groups are few, so cache per request.
- `ServiceScopeLive.lineage` changes from `[service, project]` to `[service, group, ...ancestors]` using `services.groupId`.
- `facts(groupId)` returns `ownerId` (the root group's owner, the same account that owns the legacy project) and no environment kind.
- A missing group is `ScopeNotFound`, concealed as a 404, as for projects.

### Grants

Stored per group in a new table owned by the project service (proposed `group_grants`):

| column | meaning |
|---|---|
| `id` | uuid |
| `group_id` | the group the grant is held on |
| `subject_kind`, `subject_id` | `user` or `team`, and its id |
| `role_id` | a role of the new group scope (see below) |
| `apply_to_subtree` | applies to groups and services below, not only here |
| `env_kinds` | `null` (all) or a non-empty set of `production | staging | development | custom` |

A `GroupScopeCapabilitySource` answers capabilities for scope kind `group`: it loads the actor's grants (direct and through teams) on that group, maps each role to permissions with `permissionsInRoles(SYSTEM_ROLES_TABLE, role, 'group')`, and returns `sources: ['group <path> <role>']` so the decision explains itself.

Two properties the current source interface cannot express and which need a small change to `ScopeCapabilityQuery`:

1. **Subtree.** The store is asked once per lineage entry, and does not know which entry is the origin. A grant with `applyToSubtree = false` must count only when the group *is* the origin. Add `origin: boolean` (true for `lineage[0]`) to the query, or pass `{ scope, depth }`. Without it the flag cannot be honoured.
2. **Environment kinds.** An `envKinds` limit needs the environment kind of the thing being checked. `evaluate` already loads `facts` for conditions, but the capability store never sees them. Pass `environmentKind` in the query so the source drops grants whose `envKinds` excludes it. The kind vocabulary differs and must be mapped in one place: groups use `production | staging | development | custom`, `ScopeFacts` and `Condition.notEnvironment` use `production | staging | preview | dev`. `development` maps to `dev`; `custom` has no equivalent and must be treated as "none of the above" (a limited grant does not match it).

### Roles

Roles are declared per scope kind in `packages/auth/src/authz/definition.ts`. Add group-scoped roles. Simplest: mirror `owner | maintainer | deployer | member` for `group` with the same bundles, so a migrated project owner keeps exactly what they had. Custom roles (`custom-roles.ts`, `CustomRoleScope`) stay platform or project-wide at first; allowing `group` is a follow-up. The roles table `scope` column and its seed (`seed.ts`) must accept the new kind.

### Resources

Which resources move to the group scope: `service:*` stays on the service (its lineage now reaches the group), `service:create` becomes an `actionScopes` entry `group`, `project:*` actions that manage membership become group-level (`group:read`, `group:update`, `group:delete`, `group:grant`) in a new `group` resource. The group CRUD that today uses `accessSelf` (owner filter inside the store) moves to `Group.can('update').on(...)`. `group:grant` must be `notAbove()`: nobody grants a role that outranks their own.

## Migration of project grants

1. Every project with a group (the tree already links `groups.projectId`) gets its `project_collaborators` rows copied to `group_grants` on that top-level group: `role` maps one-to-one onto the group-scope role of the same name, `apply_to_subtree = true`, `env_kinds = null`. The project owner becomes an `owner` grant.
2. Run both: lineage keeps the project entry, so nothing is lost while grants are copied. Compare decisions in `shadow` mode (the policy already supports `off | shadow | enforce`) and look for differences.
3. Move writes (invitations, role changes) to group grants; stop writing `project_collaborators`.
4. Drop the project entry from service lineages; remove `ProjectScopeCapabilitySource` once nothing resolves to a project.

## Which services need a `remote` resolver

The project service owns groups, projects, services and environments, so its resolvers are `live`. Any service that checks a permission on a service, environment or group id it does not own needs `remote` resolvers for the kinds it checks, backed by a project-client call that returns the lineage. The runtime service (deployments, docker, which act on service ids) is the main case; the BFF (it decides `accessDelegated` today, so it only needs one where it adds its own gates) and fleet (nodes are its own kind) do not need a group resolver unless they gate on a group or service. Confirm per service by grepping for `ServiceScope`/`ProjectScope` providers: today only the project service provides them, so the `remote` layer does not exist yet for any consumer and has to be built once (a `ProjectLineageClient` in `@deployer/service-client`) and reused.

The capability source must be reachable wherever the decision runs. It reads group rows, which the project service owns, so either the source calls the project service (an internal `effective` read) or the decision runs in the project service only. The existing source reads the global database directly from the BFF; prefer going through the owner for groups.

## Files that would change

Packages
- `packages/auth/src/authz/builder.ts`: `ScopeKind` gains `'group'`.
- `packages/auth/src/authz/definition.ts`: `group` resource and group-scope roles and bundles.
- `packages/auth/src/authz/seed.ts`, `roles.ts`, `custom-roles.ts`: accept the new scope kind in the roles table and its seed.
- `packages/auth/src/authz/types.ts`: environment kind vocabulary mapping (one place).
- `packages/nest/effect/src/access/scope.ts`: `GroupScope`, `scopeTags`.
- `packages/nest/effect/src/access/resource.ts`: `resolverService` switch (exhaustive, will fail to compile until `group` is added).
- `packages/nest/effect/src/access/scope-capability-source.ts`: `origin` and `environmentKind` on the query.
- `packages/nest/effect/src/access/decision.ts`: pass origin and environment kind to the store.
- `packages/nest/schema/src/global/project/group.ts`: `groupGrants` table and a migration.
- `packages/contracts/project/modules/group-access/index.ts`: already added; add to `projectServiceContract` when implemented.

Project service
- `apps/api/tier/project/src/core/access/scope-resolvers.ts`: `GroupScopeLive`, `ServiceScopeLive.lineage`, `EnvironmentScopeLive.lineage`.
- `apps/api/tier/project/src/core/access/project.resources.ts`: `Group` resource.
- `apps/api/tier/project/src/modules/group/` : grant controller, store, module providers, controllers moved from `accessSelf` to `Group.can(...)`.
- `apps/api/tier/project/src/authz-declarations.spec.ts`: the `group` count and a `groupAccess` entry.
- Capability source for groups, installed with the others.

BFF and dashboard
- `packages/contracts/bff/modules/groups.ts` and a BFF controller forwarding the five procedures.
- `apps/api/tier/bff/src/modules/groups/groups.controller.ts`.
- Dashboard access tab: replace the browser-held Preview grants with the contract.

Other services
- runtime (and any service gating on service ids): `remote` resolvers and providers in their modules.

## Risks

- **Silent widening.** A resolver bug that returns the wrong ancestor chain grants access on the wrong subtree. Mitigation: property tests on `lineage` and a shadow period.
- **Silent narrowing.** A non-subtree or env-limited grant that the source cannot evaluate (no `origin`, no environment kind) must deny, never allow. Make the source fail closed when the query lacks what it needs.
- **Moving a group changes access.** `groups.update({ parentId })` re-parents a subtree and changes every inherited grant. Require `group:grant` on both the old and the new parent, and log it.
- **Cycles and depth.** Guard `lineage` against a cycle (the store already forbids it on write; the walker must not loop forever on bad data) and cap depth.
- **Escalation.** A grant must not exceed the grantor's own permissions (`notAbove`), also across teams.
- **Per-decision cost.** Each lineage entry is one store call and each store call a query. A deep tree multiplies it; batch the group lookups per request.
- **Two vocabularies for environment kinds.** See above; a wrong mapping lets `custom` environments through or blocks `development`.
- **Dual running.** While both project and group grants exist, a revoke must remove both or the person keeps access.

## Test plan

- Unit, `packages/auth`: group-scope roles resolve the same permissions as their project twins; `group` is accepted by the roles table and seed.
- Unit, `packages/nest/effect` (`access.spec.ts` style): a `GroupScope` resolver with a three-level chain; grant at the root with subtree reaches a service three levels down; without subtree it does not reach a child group; a grant on a sibling never applies; a missing group is `ScopeNotFound`.
- Unit, capability source: subtree flag, `envKinds` limit per environment kind including `custom`, team grants, fail closed on missing query fields.
- Resolver spec next to `scope-resolvers.spec.ts` for `GroupScopeLive` and the new `ServiceScopeLive` lineage.
- Migration test: project collaborators become grants with the same effective permissions; run the old and the new decision on every project member and require equality.
- `authz-declarations.spec.ts`: every group-access procedure declares access; none is public.
- Contract spec (`access.spec.ts`): the new contracts carry no access declaration.
- End to end (shadow then enforce): re-parent a group and check the effective-access query before and after; a person with a production-limited grant can read but not deploy to staging.
