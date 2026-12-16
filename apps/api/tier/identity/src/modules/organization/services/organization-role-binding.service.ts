import { Context, Effect } from 'effect'

import { CurrentActor, type Ambient } from '@n0safe-labs/effect-core'

import { isPlatformAdministrator } from '@deployer/auth/authz'
import type {
    OrganizationEffectiveAccess,
    OrganizationRole,
    OrganizationRoleBindingScopeType,
    OrganizationRoleBindingSubjectType,
} from '@deployer/identity-contracts'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import {
    actorFromCurrent,
    type Actor,
} from '@deployer/shared/core/utils/actor.utils'

import { AuditService } from '@identity/modules/audit/audit.service'

import {
    assertRoleBindingRole,
    assertRoleBindingScope,
    assertRoleBindingSubject,
    canGrantRole,
    canRemoveRoleBinding,
    isOrganizationRoleBindingScopeType,
    resolveEffectiveAccess,
} from '../organization-role-binding.rules'
import {
    OrganizationConflict,
    OrganizationForbidden,
    OrganizationInvalid,
    OrganizationRoleBindingNotFound,
    type OrganizationFailure,
} from '../organization.errors'
import { assertAtLeast, canManageMembers } from '../organization.rules'
import {
    OrganizationRoleBindingRepository,
    type RoleBindingFilters,
    type RoleBindingRecord,
} from '../repositories/organization-role-binding.repository'
import { OrganizationRepository } from '../repositories/organization.repository'

type OrganizationScope = {
    readonly actor: Actor
    readonly role: OrganizationRole
    readonly membership: { readonly role: OrganizationRole } | null
}

export type CreateRoleBindingRequest = {
    readonly subjectType: OrganizationRoleBindingSubjectType
    readonly subjectId: string
    readonly role: OrganizationRole
    readonly scopeType?: OrganizationRoleBindingScopeType | undefined
    readonly scopeId?: string | null | undefined
}

export type EffectiveAccessRequest = {
    readonly subjectId?: string | undefined
    readonly scopeType?: OrganizationRoleBindingScopeType | undefined
    readonly scopeId?: string | undefined
}

export type OrganizationRoleBindingServiceShape = {
    readonly list: (
        organizationId: string,
        filters?: RoleBindingFilters
    ) => Effect.Effect<
        RoleBindingRecord[],
        OrganizationFailure,
        | Ambient
        | DatabasePort
        | OrganizationRepository
        | OrganizationRoleBindingRepository
    >
    readonly create: (
        organizationId: string,
        input: CreateRoleBindingRequest
    ) => Effect.Effect<
        RoleBindingRecord,
        OrganizationFailure,
        | Ambient
        | DatabasePort
        | OrganizationRepository
        | OrganizationRoleBindingRepository
        | AuditService
    >
    readonly remove: (
        organizationId: string,
        bindingId: string
    ) => Effect.Effect<
        void,
        OrganizationFailure,
        | Ambient
        | DatabasePort
        | OrganizationRepository
        | OrganizationRoleBindingRepository
        | AuditService
    >
    readonly effective: (
        organizationId: string,
        input?: EffectiveAccessRequest
    ) => Effect.Effect<
        OrganizationEffectiveAccess,
        OrganizationFailure,
        | Ambient
        | DatabasePort
        | OrganizationRepository
        | OrganizationRoleBindingRepository
    >
}

/**
 * Tenant-scoped organization role bindings and effective-access resolution.
 *
 * Authorization mirrors `OrganizationService`: the caller's membership is loaded
 * for the TARGET organization on every operation (a platform administrator is
 * the only bypass and acts as `owner`), then the role ladder and rank ceiling
 * decide the mutation. Narrow scope targets are verified to belong to the same
 * organization before anything is written or read.
 */
export class OrganizationRoleBindingService extends Context.Service<
    OrganizationRoleBindingService,
    OrganizationRoleBindingServiceShape
>()('identity/OrganizationRoleBindingService') {
    static readonly live = class OrganizationRoleBindingServiceImpl implements OrganizationRoleBindingServiceShape {
        private scopeFor(
            organizationId: string
        ): Effect.Effect<
            OrganizationScope,
            OrganizationFailure,
            Ambient | DatabasePort | OrganizationRepository
        > {
            return Effect.gen({ self: this }, function* () {
                const actor = actorFromCurrent(yield* CurrentActor)
                const repository = yield* OrganizationRepository
                const membership = yield* repository.membershipOf(
                    organizationId,
                    actor.userId
                )
                const platform = isPlatformAdministrator(actor.role)
                if (membership === null) {
                    if (!platform) {
                        return yield* new OrganizationForbidden({
                            reason: 'you must be a member of this organization',
                        })
                    }
                    return { actor, role: 'owner', membership: null }
                }
                return {
                    actor,
                    role: platform ? 'owner' : membership.role,
                    membership,
                }
            })
        }

        private requireRole(
            organizationId: string,
            minimum: OrganizationRole
        ): Effect.Effect<
            OrganizationScope,
            OrganizationFailure,
            Ambient | DatabasePort | OrganizationRepository
        > {
            return Effect.gen({ self: this }, function* () {
                const scope = yield* this.scopeFor(organizationId)
                const refusal = assertAtLeast(scope.role, minimum)
                if (refusal !== null) return yield* refusal
                return scope
            })
        }

        list(
            organizationId: string,
            filters: RoleBindingFilters = {}
        ): ReturnType<OrganizationRoleBindingServiceShape['list']> {
            return Effect.gen({ self: this }, function* () {
                yield* this.scopeFor(organizationId)
                const repository = yield* OrganizationRoleBindingRepository
                return yield* repository.list(organizationId, filters)
            })
        }

        create(
            organizationId: string,
            input: CreateRoleBindingRequest
        ): ReturnType<OrganizationRoleBindingServiceShape['create']> {
            return Effect.gen({ self: this }, function* () {
                const scope = yield* this.requireRole(organizationId, 'admin')

                const subjectRefusal = assertRoleBindingSubject(
                    input.subjectType,
                    input.subjectId
                )
                if (subjectRefusal !== null) return yield* subjectRefusal
                const roleRefusal = assertRoleBindingRole(input.role)
                if (roleRefusal !== null) return yield* roleRefusal

                if (!canGrantRole(scope.role, input.role)) {
                    return yield* new OrganizationForbidden({
                        reason: `a ${scope.role} may not grant the ${input.role} role`,
                    })
                }

                const scopeType = input.scopeType ?? 'organization'
                if (!isOrganizationRoleBindingScopeType(scopeType)) {
                    return yield* new OrganizationInvalid({
                        reason: `unknown role binding scope "${String(scopeType)}"`,
                    })
                }
                const scopeIdInput = input.scopeId ?? null
                const scopeRefusal = assertRoleBindingScope(
                    scopeType,
                    scopeIdInput
                )
                if (scopeRefusal !== null) return yield* scopeRefusal

                const repository = yield* OrganizationRoleBindingRepository
                let scopeId: string | null = null
                if (scopeType !== 'organization') {
                    const requested = (scopeIdInput ?? '').trim()
                    const target = yield* repository.scopeTarget(
                        organizationId,
                        scopeType,
                        requested
                    )
                    if (target === null) {
                        return yield* new OrganizationForbidden({
                            reason: 'the scope target is not part of this organization',
                        })
                    }
                    scopeId = target.scopeId
                }

                const subjectId = input.subjectId.trim()
                const duplicate = yield* repository.findDuplicate({
                    organizationId,
                    subjectType: input.subjectType,
                    subjectId,
                    role: input.role,
                    scopeType,
                    scopeId,
                })
                if (duplicate !== null) {
                    return yield* new OrganizationConflict({
                        reason: 'an identical role binding already exists',
                    })
                }

                const created = yield* repository.insert({
                    organizationId,
                    subjectType: input.subjectType,
                    subjectId,
                    role: input.role,
                    scopeType,
                    scopeId,
                    grantedBy: scope.actor.userId,
                })
                if (created === null) {
                    return yield* new OrganizationConflict({
                        reason: 'an identical role binding already exists',
                    })
                }

                const audit = yield* AuditService
                yield* audit.record({
                    action: 'role-assigned',
                    actorId: scope.actor.userId,
                    targetId: created.id,
                    detail: {
                        organizationId,
                        bindingId: created.id,
                        subjectType: created.subjectType,
                        subjectId: created.subjectId,
                        role: created.role,
                        scopeType: created.scopeType,
                        scopeId: created.scopeId,
                    },
                })
                return created
            })
        }

        remove(
            organizationId: string,
            bindingId: string
        ): ReturnType<OrganizationRoleBindingServiceShape['remove']> {
            return Effect.gen({ self: this }, function* () {
                const scope = yield* this.requireRole(organizationId, 'admin')
                const repository = yield* OrganizationRoleBindingRepository
                const binding = yield* repository.findById(
                    organizationId,
                    bindingId
                )
                if (binding === null) {
                    return yield* new OrganizationRoleBindingNotFound({
                        id: bindingId,
                    })
                }
                if (!canRemoveRoleBinding(scope.role, binding.role)) {
                    return yield* new OrganizationForbidden({
                        reason: `a ${scope.role} may not remove a ${binding.role} binding`,
                    })
                }

                const removed = yield* repository.delete(
                    organizationId,
                    bindingId
                )
                if (!removed) {
                    return yield* new OrganizationRoleBindingNotFound({
                        id: bindingId,
                    })
                }

                const audit = yield* AuditService
                yield* audit.record({
                    action: 'role-unassigned',
                    actorId: scope.actor.userId,
                    targetId: binding.id,
                    detail: {
                        organizationId,
                        bindingId: binding.id,
                        subjectType: binding.subjectType,
                        subjectId: binding.subjectId,
                        role: binding.role,
                        scopeType: binding.scopeType,
                        scopeId: binding.scopeId,
                    },
                })
            })
        }

        effective(
            organizationId: string,
            input: EffectiveAccessRequest = {}
        ): ReturnType<OrganizationRoleBindingServiceShape['effective']> {
            return Effect.gen({ self: this }, function* () {
                const scope = yield* this.scopeFor(organizationId)
                const requested = input.subjectId?.trim()
                const subjectId =
                    requested === undefined || requested === ''
                        ? scope.actor.userId
                        : requested
                if (
                    subjectId !== scope.actor.userId &&
                    !canManageMembers(scope.role)
                ) {
                    return yield* new OrganizationForbidden({
                        reason: 'you may only inspect your own effective access',
                    })
                }

                const scopeType = input.scopeType ?? 'organization'
                if (!isOrganizationRoleBindingScopeType(scopeType)) {
                    return yield* new OrganizationInvalid({
                        reason: `unknown role binding scope "${String(scopeType)}"`,
                    })
                }
                const scopeIdInput = input.scopeId ?? null
                const scopeRefusal = assertRoleBindingScope(
                    scopeType,
                    scopeIdInput
                )
                if (scopeRefusal !== null) return yield* scopeRefusal

                const bindingsRepository =
                    yield* OrganizationRoleBindingRepository
                let projectId: string | null = null
                let resolvedScopeId: string | null = null
                if (scopeType !== 'organization') {
                    const requestedScopeId = (scopeIdInput ?? '').trim()
                    const target = yield* bindingsRepository.scopeTarget(
                        organizationId,
                        scopeType,
                        requestedScopeId
                    )
                    if (target === null) {
                        return yield* new OrganizationForbidden({
                            reason: 'the scope target is not part of this organization',
                        })
                    }
                    projectId = target.projectId
                    resolvedScopeId = target.scopeId
                }

                const organizations = yield* OrganizationRepository
                const membership = yield* organizations.membershipOf(
                    organizationId,
                    subjectId
                )
                const bindings = yield* bindingsRepository.list(organizationId)
                const groupIds =
                    yield* bindingsRepository.groupIdsForUser(subjectId)

                return resolveEffectiveAccess({
                    organizationId,
                    subjectId,
                    subjectType: 'user',
                    membershipRole: membership?.role ?? null,
                    bindings,
                    groupIds,
                    target: {
                        scopeType,
                        scopeId: resolvedScopeId,
                        projectId,
                    },
                })
            })
        }
    }
}
