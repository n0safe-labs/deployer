import { Context, Effect } from 'effect'

import { CurrentActor, HttpRequest } from '@n0safe-labs/effect-core'

import {
    checkCustomRole,
    effectivePermissions,
    normalizeRoleScope,
    permissionsAllowedAtScope,
    platformRoleRank,
    roleScopeOfKind,
    scopeKindOfRoleScope,
    type Permission,
    type RoleScope,
    type ScopeKind,
    type ScopedRoleGrant,
} from '@deployer/auth/authz'
import { assertGrantable } from '@deployer/auth/permissions'
import {
    effectivePermissionsAtScope,
    installRoleSnapshot,
    permissionsOfRole,
} from '@deployer/shared/core/authz/role-catalog'

import { DatabasePort } from '@identity/core/database/database.port'
import { actorFromCurrent } from '@identity/core/utils/actor.utils'
import { AuditService } from '@identity/modules/audit/audit.service'
import { StepUpService } from '@identity/modules/step-up/step-up.service'

import { ProjectAccessService } from './project-access.service'
import {
    RoleForbidden,
    RoleInvalid,
    RoleNotFound,
    type RoleFailure,
} from './role.errors'
import {
    RoleRepository,
    type AssignmentFilter,
    type RoleAssignmentRow,
    type RoleRow,
} from './role.repository'

/** The body a create accepts. */
export type NewRole = {
    readonly name: string
    readonly scope: RoleScope
    readonly resourceId: string | null
    readonly rank: number
    readonly label: string
    readonly description: string | null
    readonly color: string | null
    readonly permissions: readonly string[]
}

/** The fields of a role an update may change. The name is immutable. */
export type RoleEdit = {
    readonly rank?: number
    readonly label?: string
    readonly description?: string | null
    readonly color?: string | null
    readonly permissions?: readonly string[]
    readonly scope?: RoleScope
    readonly resourceId?: string | null
}

/** A role in the product vocabulary: `global` is the stored `platform` scope. */
export type RoleView = Omit<RoleRow, 'scope' | 'source'> & {
    readonly scope: RoleScope
}

/** A live assignment in the product vocabulary. */
export type AssignmentView = Omit<
    RoleAssignmentRow,
    'scope' | 'roleScope' | 'createdAt' | 'rolePermissions'
> & {
    readonly scope: RoleScope
    readonly roleScope: RoleScope
    readonly createdAt: string
}

export type EffectiveView = {
    readonly subjectId: string
    readonly scope: RoleScope
    readonly scopeId: string | null
    readonly builtIn: string[]
    readonly custom: string[]
    readonly permissions: string[]
    readonly denied: string[]
    readonly sources: string[]
}

export type AssignInput = {
    readonly subjectType: 'user' | 'organization'
    readonly subjectId: string
    readonly roleId: string
    readonly scope: RoleScope
    readonly scopeId: string | null
}

export type EffectiveInput = {
    readonly subjectId: string
    readonly scope: RoleScope
    readonly scopeId: string | null
}

export type RoleServiceShape = {
    /** Internal check for the writers of `user.role`; not a capability, since it exposes nothing. */
    readonly isKnownPlatformRole: (
        name: string
    ) => Effect.Effect<boolean, never, DatabasePort>
    /** The platform role row a grant would hand out, so `Grants` can cap it by the permissions the role REALLY holds. */
    readonly platformRole: (
        name: string
    ) => Effect.Effect<RoleRow | null, never, DatabasePort>
    readonly list: (
        scope: RoleScope | undefined
    ) => Effect.Effect<
        RoleView[],
        RoleFailure,
        RoleRepository | CurrentActor | DatabasePort | HttpRequest
    >
    readonly create: (
        role: NewRole
    ) => Effect.Effect<
        RoleView,
        RoleFailure,
        | RoleRepository
        | CurrentActor
        | DatabasePort
        | ProjectAccessService
        | HttpRequest
        | AuditService
        | StepUpService
    >
    readonly update: (
        id: string,
        patch: RoleEdit
    ) => Effect.Effect<
        RoleView,
        RoleFailure,
        | RoleRepository
        | CurrentActor
        | DatabasePort
        | ProjectAccessService
        | HttpRequest
        | AuditService
        | StepUpService
    >
    readonly remove: (
        id: string
    ) => Effect.Effect<
        void,
        RoleFailure,
        | RoleRepository
        | CurrentActor
        | DatabasePort
        | ProjectAccessService
        | HttpRequest
        | AuditService
        | StepUpService
    >
    readonly assignments: (
        filter: AssignmentFilter
    ) => Effect.Effect<
        AssignmentView[],
        RoleFailure,
        RoleRepository | CurrentActor | DatabasePort | HttpRequest
    >
    readonly assign: (input: AssignInput) => Effect.Effect<
        AssignmentView,
        RoleFailure,
        | RoleRepository
        | CurrentActor
        | DatabasePort
        | ProjectAccessService
        | HttpRequest
        | AuditService
        | StepUpService
    >
    readonly unassign: (
        id: string
    ) => Effect.Effect<
        void,
        RoleFailure,
        | RoleRepository
        | CurrentActor
        | DatabasePort
        | ProjectAccessService
        | HttpRequest
        | AuditService
        | StepUpService
    >
    readonly effective: (input: EffectiveInput) => Effect.Effect<
        EffectiveView,
        RoleFailure,
        | RoleRepository
        | CurrentActor
        | DatabasePort
        | ProjectAccessService
        | HttpRequest
    >
}

function viewOf(row: RoleRow): RoleView {
    const { source: _source, ...rest } = row
    return {
        ...rest,
        scope: roleScopeOfKind(row.scope) ?? 'global',
    }
}

function assignmentView(row: RoleAssignmentRow): AssignmentView {
    const { rolePermissions: _permissions, ...rest } = row
    return {
        ...rest,
        scope: roleScopeOfKind(row.scope) ?? 'global',
        roleScope: roleScopeOfKind(row.roleScope) ?? 'global',
        createdAt: row.createdAt.toISOString(),
    }
}

function failureOf(
    verdict: Exclude<
        ReturnType<typeof checkCustomRole>,
        { readonly ok: true }
    >
): RoleFailure {
    switch (verdict.reason) {
        case 'not-held':
            return new RoleForbidden({
                reason: `you cannot grant "${verdict.permission}": you do not hold it`,
            })
        case 'system-only':
            return new RoleForbidden({
                reason: `"${verdict.permission}" can only be held by a built-in role`,
            })
        case 'unknown-permission':
            return new RoleInvalid({
                reason: `"${verdict.permission}" is not a permission this platform declares`,
            })
        case 'scope-not-allowed':
            return new RoleInvalid({
                reason: `"${verdict.permission}" cannot be granted at ${verdict.scope} scope`,
            })
        case 'system-role-name':
            return new RoleInvalid({
                reason: `"${verdict.name}" is a built-in role name`,
            })
        case 'duplicate-role':
            return new RoleInvalid({
                reason: `a role named "${verdict.name}" already exists`,
            })
        case 'role-limit':
            return new RoleInvalid({
                reason: `this scope already has the maximum of ${String(verdict.limit)} custom roles`,
            })
        case 'unknown-scope':
            return new RoleInvalid({
                reason: `"${verdict.scope}" is not a role scope`,
            })
    }
}

/** The permissions the caller effectively holds at a resource scope. */
function actorPermissionsAt(
    actor: { readonly userId: string; readonly role: string },
    scope: RoleScope,
    scopeId: string | null
): Effect.Effect<
    readonly Permission[],
    never,
    DatabasePort | ProjectAccessService
> {
    return Effect.gen(function* () {
        const platform: readonly Permission[] = permissionsOfRole(actor.role)
        if (scope === 'global') {
            return effectivePermissionsAtScope(
                actor.userId,
                { kind: 'platform' },
                platform
            ).permissions
        }
        if (scope === 'project') {
            if (scopeId === null) {
                // A resource-less project role is a platform-level template; only the actor's
                // global grants can authorise its permissions.
                return effectivePermissionsAtScope(
                    actor.userId,
                    { kind: 'platform' },
                    platform
                ).permissions
            }
            const access = yield* ProjectAccessService
            const project = yield* access.projectPermissions(
                actor.userId,
                scopeId
            )
            return effectivePermissionsAtScope(
                actor.userId,
                { kind: 'project', id: scopeId },
                [...platform, ...project]
            ).permissions
        }
        if (scope === 'environment') {
            if (scopeId === null) {
                return effectivePermissionsAtScope(
                    actor.userId,
                    { kind: 'platform' },
                    platform
                ).permissions
            }
            const access = yield* ProjectAccessService
            const projectId =
                yield* access.environmentProjectId(scopeId)
            const project =
                projectId === null
                    ? []
                    : yield* access.projectPermissions(
                          actor.userId,
                          projectId
                      )
            return effectivePermissionsAtScope(
                actor.userId,
                { kind: 'environment', id: scopeId },
                permissionsAllowedAtScope(
                    [...platform, ...project],
                    'environment'
                )
            ).permissions
        }
        return effectivePermissionsAtScope(
            actor.userId,
            { kind: 'node', ...(scopeId === null ? {} : { id: scopeId }) },
            permissionsAllowedAtScope(platform, 'node')
        ).permissions
    })
}

/**
 * Project-scoped grants require project manage access; a node grant requires node operation.
 * The global level is already gated by `role:write`/`role:assign`.
 */
function assertScopeManager(
    actor: { readonly userId: string; readonly role: string },
    scope: RoleScope,
    scopeId: string | null
): Effect.Effect<void, RoleFailure, DatabasePort | ProjectAccessService> {
    return Effect.gen(function* () {
        if (scope === 'global') return
        if (scopeId === null) {
            return yield* Effect.fail(
                new RoleForbidden({
                    reason: `a ${scope} grant needs the resource it applies to`,
                })
            )
        }
        if (scope === 'project' || scope === 'environment') {
            const access = yield* ProjectAccessService
            const projectId =
                scope === 'project'
                    ? scopeId
                    : yield* access.environmentProjectId(scopeId)
            if (projectId === null) {
                return yield* Effect.fail(
                    new RoleNotFound({ id: scopeId })
                )
            }
            const me = yield* actorPermissionsAt(
                actor,
                'project',
                projectId
            )
            if (!me.includes('project:write')) {
                return yield* Effect.fail(
                    new RoleForbidden({
                        reason: `you need project manage access on ${projectId} to grant a ${scope}-scoped role`,
                    })
                )
            }
            return
        }
        const me = yield* actorPermissionsAt(actor, 'node', scopeId)
        if (!me.includes('node:operate')) {
            return yield* Effect.fail(
                new RoleForbidden({
                    reason: `you need node:operate to grant a node-scoped role`,
                })
            )
        }
    })
}

/** The caller's rank: the code table first, then a custom role's stored rank. */
function actorRank(
    repository: RoleRepository['Service'],
    actorRole: string
): Effect.Effect<number, never, DatabasePort> {
    return Effect.gen(function* () {
        const declared = platformRoleRank(actorRole)
        if (declared >= 0) return declared
        const row = yield* repository.findPlatformByName(actorRole)
        return row?.rank ?? -1
    })
}

function assertRank(
    callerRank: number,
    rank: number
): Effect.Effect<void, RoleFailure> {
    if (rank >= callerRank) {
        return Effect.fail(
            new RoleForbidden({
                reason: 'a role must rank below your own',
            })
        )
    }
    return Effect.void
}

/** A role's permissions must be a subset of the actor's at the role's scope. */
function assertRolePermissions(input: {
    readonly name: string
    readonly scope: RoleScope
    readonly permissions: readonly string[]
    readonly actorPermissions: readonly Permission[]
    readonly existing: readonly { name: string; scopeKind: ScopeKind }[]
}): Effect.Effect<void, RoleFailure> {
    const verdict = checkCustomRole({
        draft: {
            name: input.name,
            scope: input.scope,
            permissions: input.permissions as Permission[],
        },
        actorPermissions: [...input.actorPermissions],
        existing: input.existing,
    })
    return verdict.ok ? Effect.void : Effect.fail(failureOf(verdict))
}

/**
 * Reading roles is `role:read`, managing them is `role:write`, assigning them is `role:assign`.
 *
 * ── WHY A ROLE EDIT IS CAPPED TWICE ─────────────────────────────────────────
 * A role is configuration, but it is PRIVILEGE configuration. Two independent caps stop "manage
 * roles" from becoming "grant myself everything": the rank must stay strictly below the editor's,
 * and every permission must already be the editor's own at the role's scope. Neither is inferred
 * from the other — a low-rank role can still hold a powerful permission.
 *
 * ── WHY A SCOPED ROLE IS INTERSECTED ────────────────────────────────────────
 * A project role cannot hold `user:delete` even when its creator does. The scope intersection is
 * applied when the role is written and again when capabilities are resolved, so a row that
 * predates a scope rule still cannot widen.
 */
export class RoleService extends Context.Service<
    RoleService,
    RoleServiceShape
>()('identity/RoleService') {
    static readonly live = class RoleServiceImpl implements RoleServiceShape {
        private readonly repository: RoleRepository['Service']

        constructor(repository: RoleRepository['Service']) {
            this.repository = repository
        }

        isKnownPlatformRole(
            name: string
        ): ReturnType<RoleServiceShape['isKnownPlatformRole']> {
            return this.repository.isKnownPlatformRole(name)
        }

        platformRole(
            name: string
        ): ReturnType<RoleServiceShape['platformRole']> {
            return this.repository.findPlatformByName(name)
        }

        list(
            scope: RoleScope | undefined
        ): ReturnType<RoleServiceShape['list']> {
            const repository = this.repository
            return Effect.gen(function* () {
                const actor = actorFromCurrent(yield* CurrentActor)
                if (!permissionsOfRole(actor.role).includes('role:read')) {
                    return yield* Effect.fail(
                        new RoleForbidden({ reason: 'actor lacks role:read' })
                    )
                }
                const kind =
                    scope === undefined ? undefined : scopeKindOfRoleScope(scope)
                const rows = yield* repository.list(kind)
                return rows.map(viewOf)
            })
        }

        create(role: NewRole): ReturnType<RoleServiceShape['create']> {
            const repository = this.repository
            return Effect.gen({ self: this }, function* () {
                const actor = actorFromCurrent(yield* CurrentActor)
                yield* this.assertWriter(actor.role)
                yield* this.assertStepUp()

                const scope = normalizeRoleScope(role.scope)
                if (scope === null) {
                    return yield* Effect.fail(
                        new RoleInvalid({
                            reason: `"${role.scope}" is not a role scope`,
                        })
                    )
                }
                if (scope === 'global' && role.resourceId !== null) {
                    return yield* Effect.fail(
                        new RoleInvalid({
                            reason: 'a global role is not bound to one resource',
                        })
                    )
                }
                yield* assertRank(
                    yield* actorRank(repository, actor.role),
                    role.rank
                )
                if (scope !== 'global') {
                    yield* assertScopeManager(actor, scope, role.resourceId)
                }

                const duplicate = yield* repository.findByName(role.name)
                if (duplicate !== null) {
                    return yield* Effect.fail(
                        new RoleInvalid({
                            reason: `a role named "${role.name}" already exists`,
                        })
                    )
                }

                const existing = yield* repository.list(
                    scopeKindOfRoleScope(scope)
                )
                const mine = yield* actorPermissionsAt(
                    actor,
                    scope,
                    role.resourceId
                )
                yield* assertRolePermissions({
                    name: role.name,
                    scope,
                    permissions: role.permissions,
                    actorPermissions: mine,
                    existing: existing
                        .filter((row) => !row.isSystem)
                        .map((row) => ({
                            name: row.name,
                            scopeKind: row.scope,
                        })),
                })
                if (mine.length === 0) {
                    return yield* Effect.fail(
                        new RoleForbidden({
                            reason: 'you hold no permission at this scope',
                        })
                    )
                }

                const created = yield* repository.create({
                    name: role.name,
                    scope: scopeKindOfRoleScope(scope),
                    resourceId: role.resourceId,
                    rank: role.rank,
                    label: role.label,
                    description: role.description,
                    color: role.color,
                    isSystem: false,
                    permissions: [...role.permissions],
                })

                const audit = yield* AuditService
                yield* audit.record({
                    action: 'role-created',
                    actorId: actor.userId,
                    detail: {
                        role: created.name,
                        scope,
                        resourceId: role.resourceId,
                        rank: created.rank,
                        permissions: created.permissions,
                    },
                })
                yield* this.reloadCatalogue()
                return viewOf(created)
            })
        }

        update(id: string, patch: RoleEdit): ReturnType<RoleServiceShape['update']> {
            const repository = this.repository
            return Effect.gen({ self: this }, function* () {
                const actor = actorFromCurrent(yield* CurrentActor)
                yield* this.assertWriter(actor.role)
                yield* this.assertStepUp()

                const current = yield* repository.findById(id)
                if (current === null)
                    return yield* Effect.fail(new RoleNotFound({ id }))
                if (current.isSystem) {
                    return yield* Effect.fail(
                        new RoleForbidden({
                            reason: 'a built-in role is changed by re-seeding, not by an edit',
                        })
                    )
                }

                const scope = normalizeRoleScope(
                    patch.scope ?? current.scope
                )
                if (scope === null) {
                    return yield* Effect.fail(
                        new RoleInvalid({
                            reason: `"${current.scope}" is not a role scope`,
                        })
                    )
                }
                const resourceId =
                    patch.resourceId === undefined
                        ? current.resourceId
                        : patch.resourceId
                const changingTarget =
                    scopeKindOfRoleScope(scope) !== current.scope ||
                    resourceId !== current.resourceId
                if (changingTarget && current.source === 'legacy') {
                    return yield* Effect.fail(
                        new RoleInvalid({
                            reason: 'a legacy custom role cannot become resource-scoped; create a new role instead',
                        })
                    )
                }
                if (changingTarget) {
                    const [live, holders] = yield* Effect.all([
                        repository.countLiveAssignments(id),
                        repository.countUsersWithRole(current.name),
                    ])
                    if (live + holders > 0) {
                        return yield* Effect.fail(
                            new RoleInvalid({
                                reason: `the role is assigned ${String(live + holders)} time(s); reassign them before changing its scope`,
                            })
                        )
                    }
                }
                if (scope === 'global' && resourceId !== null) {
                    return yield* Effect.fail(
                        new RoleInvalid({
                            reason: 'a global role is not bound to one resource',
                        })
                    )
                }
                if (scope !== 'global') {
                    yield* assertScopeManager(actor, scope, resourceId)
                }
                const rank = patch.rank ?? current.rank
                yield* assertRank(
                    yield* actorRank(repository, actor.role),
                    rank
                )

                const existing = yield* repository.list(
                    scopeKindOfRoleScope(scope)
                )
                const mine = yield* actorPermissionsAt(
                    actor,
                    scope,
                    resourceId
                )
                yield* assertRolePermissions({
                    name: current.name,
                    scope,
                    permissions: patch.permissions ?? current.permissions,
                    actorPermissions: mine,
                    existing: existing
                        .filter((row) => row.id !== id && !row.isSystem)
                        .map((row) => ({
                            name: row.name,
                            scopeKind: row.scope,
                        })),
                })

                const updated = yield* repository.update(id, {
                    ...(patch.rank === undefined ? {} : { rank: patch.rank }),
                    ...(patch.label === undefined
                        ? {}
                        : { label: patch.label }),
                    ...(patch.description === undefined
                        ? {}
                        : { description: patch.description }),
                    ...(patch.color === undefined
                        ? {}
                        : { color: patch.color }),
                    ...(patch.permissions === undefined
                        ? {}
                        : { permissions: patch.permissions }),
                    ...(changingTarget
                        ? {
                              scope: scopeKindOfRoleScope(scope),
                              resourceId,
                          }
                        : {}),
                })
                if (updated === null) {
                    return yield* Effect.fail(new RoleNotFound({ id }))
                }

                const audit = yield* AuditService
                yield* audit.record({
                    action: 'role-updated',
                    actorId: actor.userId,
                    detail: {
                        role: updated.name,
                        from: current.permissions,
                        to: updated.permissions,
                        scope,
                    },
                })
                yield* this.reloadCatalogue()
                return viewOf(updated)
            })
        }

        remove(id: string): ReturnType<RoleServiceShape['remove']> {
            const repository = this.repository
            return Effect.gen({ self: this }, function* () {
                const actor = actorFromCurrent(yield* CurrentActor)
                yield* this.assertWriter(actor.role)
                yield* this.assertStepUp()

                const current = yield* repository.findById(id)
                if (current === null)
                    return yield* Effect.fail(new RoleNotFound({ id }))
                if (current.isSystem) {
                    return yield* Effect.fail(
                        new RoleForbidden({
                            reason: 'a built-in role cannot be deleted',
                        })
                    )
                }

                const [assignments, holders] = yield* Effect.all([
                    repository.countLiveAssignments(id),
                    repository.countUsersWithRole(current.name),
                ])
                if (assignments + holders > 0) {
                    return yield* Effect.fail(
                        new RoleInvalid({
                            reason: `"${current.name}" is still assigned to ${String(assignments + holders)} subject(s); reassign them first`,
                        })
                    )
                }

                // The delete refuses while an account or a live grant still names it, and bumps
                // the epoch, in the repository's own transaction.
                const outcome = yield* repository.delete(id)
                if (outcome === 'held') {
                    return yield* Effect.fail(
                        new RoleInvalid({
                            reason: `accounts or assignments still hold "${current.name}"`,
                        })
                    )
                }
                if (outcome === 'missing') {
                    return yield* Effect.fail(new RoleNotFound({ id }))
                }

                const audit = yield* AuditService
                yield* audit.record({
                    action: 'role-deleted',
                    actorId: actor.userId,
                    detail: { role: current.name },
                })
                yield* this.reloadCatalogue()
            })
        }

        assignments(
            filter: AssignmentFilter
        ): ReturnType<RoleServiceShape['assignments']> {
            const repository = this.repository
            return Effect.gen(function* () {
                const actor = actorFromCurrent(yield* CurrentActor)
                if (!permissionsOfRole(actor.role).includes('role:read')) {
                    return yield* Effect.fail(
                        new RoleForbidden({ reason: 'actor lacks role:read' })
                    )
                }
                const rows = yield* repository.listAssignments(filter)
                return rows.map(assignmentView)
            })
        }

        assign(input: AssignInput): ReturnType<RoleServiceShape['assign']> {
            const repository = this.repository
            return Effect.gen({ self: this }, function* () {
                const actor = actorFromCurrent(yield* CurrentActor)
                yield* this.assertAssigner(actor.role)
                yield* this.assertStepUp()

                const role = yield* repository.findById(input.roleId)
                if (role === null)
                    return yield* Effect.fail(
                        new RoleNotFound({ id: input.roleId })
                    )
                if (role.isSystem) {
                    return yield* Effect.fail(
                        new RoleInvalid({
                            reason: 'a built-in role is assigned through the account or project membership',
                        })
                    )
                }
                if (role.source === 'legacy') {
                    return yield* Effect.fail(
                        new RoleInvalid({
                            reason: 'a legacy custom role has no scope; recreate it as a scoped role first',
                        })
                    )
                }
                const scope = normalizeRoleScope(input.scope)
                if (scope === null)
                    return yield* Effect.fail(
                        new RoleInvalid({
                            reason: `"${input.scope}" is not a role scope`,
                        })
                    )
                const roleScope =
                    roleScopeOfKind(role.scope) ?? 'global'
                if (roleScope !== scope) {
                    return yield* Effect.fail(
                        new RoleInvalid({
                            reason: `"${role.name}" is a ${roleScope} role and cannot be assigned at ${scope} scope`,
                        })
                    )
                }
                if (role.resourceId !== null && role.resourceId !== input.scopeId) {
                    return yield* Effect.fail(
                        new RoleInvalid({
                            reason: `"${role.name}" is bound to ${role.resourceId}`,
                        })
                    )
                }
                if (scope !== 'global' && input.scopeId === null) {
                    return yield* Effect.fail(
                        new RoleInvalid({
                            reason: `a ${scope} assignment needs the resource it applies to`,
                        })
                    )
                }
                if (scope === 'global' && input.scopeId !== null) {
                    return yield* Effect.fail(
                        new RoleInvalid({
                            reason: 'a global assignment has no resource id',
                        })
                    )
                }

                if (input.subjectType === 'user') {
                    const existingRole = yield* repository.userRole(
                        input.subjectId
                    )
                    if (existingRole === null) {
                        return yield* Effect.fail(
                            new RoleNotFound({ id: input.subjectId })
                        )
                    }
                }

                yield* assertScopeManager(actor, scope, input.scopeId)
                const mine = yield* actorPermissionsAt(
                    actor,
                    scope,
                    input.scopeId
                )
                const callerRank = yield* actorRank(repository, actor.role)
                const refusal = assertGrantable({
                    grantor: {
                        permissions: mine,
                        rank: callerRank,
                        role: actor.role,
                    },
                    request: {
                        effect: 'allow',
                        target: { kind: 'role', role: role.name },
                        permissions: role.permissions,
                        scope: {
                            kind: scopeKindOfRoleScope(scope),
                            ...(input.scopeId === null
                                ? {}
                                : { id: input.scopeId }),
                        },
                        rank: role.rank,
                        source: 'assign',
                    },
                })
                if (refusal !== null) {
                    return yield* Effect.fail(
                        new RoleForbidden({ reason: refusal.message })
                    )
                }

                const assigned = yield* repository.assign({
                    subjectType: input.subjectType,
                    subjectId: input.subjectId,
                    roleId: role.id,
                    scope: scopeKindOfRoleScope(scope),
                    scopeId: input.scopeId,
                    grantedBy: actor.userId,
                })
                if (assigned === null) {
                    return yield* Effect.fail(
                        new RoleNotFound({ id: input.roleId })
                    )
                }

                const audit = yield* AuditService
                yield* audit.record({
                    action: 'role-assigned',
                    actorId: actor.userId,
                    targetId: input.subjectId,
                    detail: {
                        role: role.name,
                        subjectType: input.subjectType,
                        scope,
                        scopeId: input.scopeId,
                    },
                })
                yield* this.reloadCatalogue()
                return assignmentView(assigned)
            })
        }

        unassign(id: string): ReturnType<RoleServiceShape['unassign']> {
            const repository = this.repository
            return Effect.gen({ self: this }, function* () {
                const actor = actorFromCurrent(yield* CurrentActor)
                yield* this.assertAssigner(actor.role)
                yield* this.assertStepUp()

                const assignment = yield* repository.findAssignmentById(id)
                if (assignment === null) {
                    return yield* Effect.fail(new RoleNotFound({ id }))
                }
                const outcome = yield* repository.unassign(id)
                if (outcome === 'missing') {
                    return yield* Effect.fail(new RoleNotFound({ id }))
                }
                const audit = yield* AuditService
                yield* audit.record({
                    action: 'role-unassigned',
                    actorId: actor.userId,
                    targetId: assignment.subjectId,
                    detail: {
                        role: assignment.roleName,
                        scope: roleScopeOfKind(assignment.scope),
                        scopeId: assignment.scopeId,
                    },
                })
                yield* this.reloadCatalogue()
            })
        }

        effective(input: EffectiveInput): ReturnType<RoleServiceShape['effective']> {
            const repository = this.repository
            return Effect.gen({ self: this }, function* () {
                const actor = actorFromCurrent(yield* CurrentActor)
                if (!permissionsOfRole(actor.role).includes('role:read')) {
                    return yield* Effect.fail(
                        new RoleForbidden({ reason: 'actor lacks role:read' })
                    )
                }
                const scope = normalizeRoleScope(input.scope)
                if (scope === null)
                    return yield* Effect.fail(
                        new RoleInvalid({
                            reason: `"${input.scope}" is not a role scope`,
                        })
                    )

                const builtIn = yield* this.builtInPermissions(
                    input.subjectId,
                    scope,
                    input.scopeId
                )
                const assignments = yield* repository.listAssignments({
                    subjectId: input.subjectId,
                })
                const grants: ScopedRoleGrant[] = assignments.map((row) => ({
                    id: row.id,
                    role: row.roleName,
                    roleScope: roleScopeOfKind(row.roleScope) ?? 'global',
                    scope: {
                        kind: row.scope,
                        ...(row.scopeId === null
                            ? {}
                            : { id: row.scopeId }),
                    },
                    effect: row.effect,
                    permissions: row.rolePermissions,
                }))
                // A project grant is inherited by the environments under it. The gate walks
                // the lineage; the preview is one scope, so it folds the parent grant into
                // the requested environment (the merge still intersects it with that scope).
                if (scope === 'environment' && input.scopeId !== null) {
                    const access = yield* ProjectAccessService
                    const projectId =
                        yield* access.environmentProjectId(input.scopeId)
                    if (projectId !== null) {
                        const parent = yield* repository.listAssignments({
                            subjectId: input.subjectId,
                            scope: 'project',
                            scopeId: projectId,
                        })
                        grants.push(
                            ...parent.map((row) => ({
                                id: `${row.id}:inherited`,
                                role: row.roleName,
                                roleScope:
                                    roleScopeOfKind(row.roleScope) ??
                                    'project',
                                scope: {
                                    kind: 'environment' as const,
                                    id: input.scopeId ?? undefined,
                                },
                                effect: row.effect,
                                permissions: row.rolePermissions,
                            }))
                        )
                    }
                }
                const merged = effectivePermissions({
                    requested: {
                        kind: scopeKindOfRoleScope(scope),
                        ...(input.scopeId === null
                            ? {}
                            : { id: input.scopeId }),
                    },
                    builtIn,
                    grants,
                })
                return {
                    subjectId: input.subjectId,
                    scope,
                    scopeId: input.scopeId,
                    builtIn: [...merged.builtIn],
                    custom: [...merged.custom],
                    permissions: [...merged.permissions],
                    denied: [...merged.denied],
                    sources: [...merged.sources],
                }
            })
        }

        private assertWriter(
            actorRole: string
        ): Effect.Effect<void, RoleForbidden> {
            if (!permissionsOfRole(actorRole).includes('role:write')) {
                return Effect.fail(
                    new RoleForbidden({ reason: 'actor lacks role:write' })
                )
            }
            return Effect.void
        }

        private assertAssigner(
            actorRole: string
        ): Effect.Effect<void, RoleForbidden> {
            if (!permissionsOfRole(actorRole).includes('role:assign')) {
                return Effect.fail(
                    new RoleForbidden({ reason: 'actor lacks role:assign' })
                )
            }
            return Effect.void
        }

        private assertStepUp(): Effect.Effect<
            void,
            RoleForbidden,
            CurrentActor | DatabasePort | StepUpService
        > {
            return Effect.gen(function* () {
                const stepUp = yield* StepUpService
                yield* stepUp.assertCritical().pipe(
                    Effect.mapError(
                        () =>
                            new RoleForbidden({
                                reason: 'a fresh passkey proof is required to manage roles',
                            })
                    )
                )
            })
        }

        private builtInPermissions(
            subjectId: string,
            scope: RoleScope,
            scopeId: string | null
        ): Effect.Effect<
            readonly Permission[],
            never,
            DatabasePort | ProjectAccessService | RoleRepository
        > {
            const repository = this.repository
            return Effect.gen(function* () {
                const roleName = yield* repository.userRole(subjectId)
                const platform: readonly Permission[] =
                    roleName === null ? [] : permissionsOfRole(roleName)
                if (scope === 'global') return platform
                if (scope === 'node') {
                    return permissionsAllowedAtScope(platform, 'node')
                }
                const access = yield* ProjectAccessService
                const projectId =
                    scope === 'project'
                        ? scopeId
                        : scopeId === null
                          ? null
                          : yield* access.environmentProjectId(scopeId)
                const project =
                    projectId === null
                        ? []
                        : yield* access.projectPermissions(
                              subjectId,
                              projectId
                          )
                return scope === 'project'
                    ? ([...new Set([...platform, ...project])] as Permission[])
                    : permissionsAllowedAtScope(
                          [...platform, ...project],
                          'environment'
                      )
            })
        }

        private reloadCatalogue(): Effect.Effect<
            void,
            never,
            DatabasePort | RoleRepository
        > {
            const repository = this.repository
            return Effect.gen(function* () {
                const catalogue = yield* repository.loadCatalogue()
                installRoleSnapshot(
                    catalogue.epoch,
                    catalogue.roles,
                    catalogue.assignments
                )
            })
        }
    }
}
