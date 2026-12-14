import { Context, Effect } from 'effect'

import { CurrentActor, type Ambient } from '@n0safe-labs/effect-core'

import { isPlatformAdministrator } from '@deployer/auth/authz'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import {
    actorFromCurrent,
    type Actor,
} from '@deployer/shared/core/utils/actor.utils'
import { AuditService } from '@identity/modules/audit/audit.service'
import { StepUpService } from '@identity/modules/step-up/step-up.service'

import {
    OrganizationConflict,
    OrganizationForbidden,
    OrganizationInvalid,
    OrganizationMemberNotFound,
    OrganizationNotFound,
    type OrganizationFailure,
} from '../organization.errors'
import {
    assertAtLeast,
    assertLastOwnerRemains,
    assertOrganizationName,
    canChangeRole,
    canRemoveMember,
    normalizeOrganizationSlug,
    rankOf,
    slugifyOrganizationName,
    type OrganizationRole,
} from '../organization.rules'
import {
    OrganizationRepository,
    type MemberRecord,
    type OrganizationRecord,
    type OrganizationWithRole,
} from '../repositories/organization.repository'

export type OrganizationScope = {
    readonly actor: Actor
    readonly role: OrganizationRole
    readonly membership: { readonly role: OrganizationRole } | null
}

export type OrganizationServiceShape = {
    readonly list: () => Effect.Effect<
        {
            readonly organizations: OrganizationWithRole[]
            readonly activeOrganizationId: string | null
        },
        OrganizationFailure,
        Ambient | DatabasePort | OrganizationRepository
    >
    readonly create: (input: {
        readonly name: string
        readonly slug?: string | undefined
        readonly logo?: string | null | undefined
    }) => Effect.Effect<
        OrganizationWithRole,
        OrganizationFailure,
        Ambient | DatabasePort | OrganizationRepository | AuditService
    >
    readonly get: (
        id: string
    ) => Effect.Effect<
        OrganizationWithRole,
        OrganizationFailure,
        Ambient | DatabasePort | OrganizationRepository
    >
    readonly update: (
        id: string,
        patch: {
            readonly name?: string | undefined
            readonly slug?: string | undefined
            readonly logo?: string | null | undefined
        }
    ) => Effect.Effect<
        OrganizationWithRole,
        OrganizationFailure,
        Ambient | DatabasePort | OrganizationRepository | AuditService
    >
    readonly remove: (
        id: string
    ) => Effect.Effect<
        void,
        OrganizationFailure,
        | Ambient
        | DatabasePort
        | OrganizationRepository
        | AuditService
        | StepUpService
    >
    readonly switchContext: (id: string) => Effect.Effect<
        {
            readonly organization: OrganizationWithRole
            readonly role: OrganizationRole
        },
        OrganizationFailure,
        Ambient | DatabasePort | OrganizationRepository | AuditService
    >
    readonly listMembers: (
        organizationId: string
    ) => Effect.Effect<
        MemberRecord[],
        OrganizationFailure,
        Ambient | DatabasePort | OrganizationRepository
    >
    readonly setMemberRole: (
        organizationId: string,
        userId: string,
        role: OrganizationRole
    ) => Effect.Effect<
        MemberRecord,
        OrganizationFailure,
        Ambient | DatabasePort | OrganizationRepository | AuditService
    >
    readonly removeMember: (
        organizationId: string,
        userId: string
    ) => Effect.Effect<
        void,
        OrganizationFailure,
        Ambient | DatabasePort | OrganizationRepository | AuditService
    >
    readonly leave: (
        organizationId: string
    ) => Effect.Effect<
        void,
        OrganizationFailure,
        Ambient | DatabasePort | OrganizationRepository | AuditService
    >
    readonly transferOwnership: (
        organizationId: string,
        userId: string
    ) => Effect.Effect<
        void,
        OrganizationFailure,
        | Ambient
        | DatabasePort
        | OrganizationRepository
        | AuditService
        | StepUpService
    >
}

/** `Ambient` is the actor/correlation/request triple every Effect boundary supplies. */

const asWithRole = (
    record: OrganizationRecord,
    role: OrganizationRole,
    memberCount: number
): OrganizationWithRole => ({ ...record, role, memberCount })

/**
 * Tenancy: organizations, their membership ladder and the active-organization
 * switch.
 *
 * Authorization is the substance of this service. Every mutation loads the
 * caller's membership for the TARGET organization and refuses when it is absent;
 * a platform administrator is the one deliberate bypass, and it never bypasses the
 * last-owner invariant.
 */
export class OrganizationService extends Context.Service<
    OrganizationService,
    OrganizationServiceShape
>()('identity/OrganizationService') {
    static readonly live = class OrganizationServiceImpl implements OrganizationServiceShape {
        /**
         * The caller's effective scope in one organization.
         *
         * A platform administrator may manage any tenant without a membership and
         * therefore acts as `owner`; everyone else must have a row, and the role on
         * that row is the ceiling.
         */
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

        /** The same scope, then the minimum-rank rule. */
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

        private requireOrganization(
            id: string
        ): Effect.Effect<
            OrganizationRecord,
            OrganizationFailure,
            DatabasePort | OrganizationRepository
        > {
            return Effect.gen(function* () {
                const repository = yield* OrganizationRepository
                const organization = yield* repository.findById(id)
                if (organization === null) {
                    return yield* new OrganizationNotFound({ id })
                }
                return organization
            })
        }

        list(): ReturnType<OrganizationServiceShape['list']> {
            return Effect.gen(function* () {
                const current = yield* CurrentActor
                const actor = actorFromCurrent(current)
                const repository = yield* OrganizationRepository
                const platform = isPlatformAdministrator(actor.role)

                // Lazy backfill: an account created after boot still lands in the
                // default organization instead of seeing an empty switcher.
                yield* repository.ensureDefaultMembership(
                    actor.userId,
                    platform
                )

                const organizations = platform
                    ? yield* Effect.forEach(
                          yield* repository.listAll(),
                          (organization) =>
                              repository
                                  .memberCount(organization.id)
                                  .pipe(
                                      Effect.map((memberCount) =>
                                          asWithRole(
                                              organization,
                                              'owner',
                                              memberCount
                                          )
                                      )
                                  ),
                          { concurrency: 1 }
                      )
                    : yield* repository.listForUser(actor.userId)

                // The BFF needs the session's active tenant on reload. An id that
                // the caller can no longer enter (removed, deleted, switched away)
                // is reported as null so the shell picks a live one.
                const stored =
                    current.kind === 'user' && current.sessionId !== null
                        ? yield* repository.activeOrganizationForSession(
                              current.sessionId
                          )
                        : null
                const activeOrganizationId =
                    stored !== null &&
                    organizations.some(
                        (organization) => organization.id === stored
                    )
                        ? stored
                        : null

                return { organizations, activeOrganizationId }
            })
        }

        create(
            input: Parameters<OrganizationServiceShape['create']>[0]
        ): ReturnType<OrganizationServiceShape['create']> {
            return Effect.gen(function* () {
                const current = yield* CurrentActor
                if (current.kind !== 'user') {
                    return yield* new OrganizationForbidden({
                        reason: 'creating an organization needs a user session',
                    })
                }
                const actor = actorFromCurrent(current)

                const name = input.name.trim()
                const nameRefusal = assertOrganizationName(name)
                if (nameRefusal !== null) return yield* nameRefusal

                const explicitSlug =
                    input.slug === undefined
                        ? null
                        : normalizeOrganizationSlug(input.slug)
                if (input.slug !== undefined && explicitSlug === null) {
                    return yield* new OrganizationInvalid({
                        reason: 'a slug is lowercase letters, digits and hyphens, 2 to 48 characters',
                    })
                }
                const base = explicitSlug ?? slugifyOrganizationName(name)

                const repository = yield* OrganizationRepository
                const logo = input.logo ?? null
                let lastSlug = base
                for (let attempt = 1; attempt <= 5; attempt += 1) {
                    const slug =
                        attempt === 1
                            ? base
                            : `${base.slice(0, 44)}-${String(attempt)}`
                    lastSlug = slug
                    const created = yield* repository.createWithOwner({
                        name,
                        slug,
                        logo,
                        createdBy: actor.userId,
                    })
                    if (created !== null) {
                        const audit = yield* AuditService
                        yield* audit.record({
                            action: 'organization-created',
                            actorId: actor.userId,
                            targetId: created.id,
                            detail: { name, slug },
                        })
                        return asWithRole(created, 'owner', 1)
                    }
                    // An operator-chosen slug that is taken is a conflict, not a
                    // reason to silently publish under a different name.
                    if (explicitSlug !== null) break
                }

                return yield* new OrganizationConflict({
                    reason: `the slug "${lastSlug}" is already in use`,
                })
            })
        }

        get(id: string): ReturnType<OrganizationServiceShape['get']> {
            return Effect.gen({ self: this }, function* () {
                const scope = yield* this.scopeFor(id)
                const organization = yield* this.requireOrganization(id)
                const repository = yield* OrganizationRepository
                return asWithRole(
                    organization,
                    scope.role,
                    yield* repository.memberCount(id)
                )
            })
        }

        update(
            id: string,
            patch: Parameters<OrganizationServiceShape['update']>[1]
        ): ReturnType<OrganizationServiceShape['update']> {
            return Effect.gen({ self: this }, function* () {
                const scope = yield* this.requireRole(id, 'admin')
                yield* this.requireOrganization(id)
                const repository = yield* OrganizationRepository

                const next: {
                    name?: string
                    slug?: string
                    logo?: string | null
                } = {}
                if (patch.name !== undefined) {
                    const name = patch.name.trim()
                    const refusal = assertOrganizationName(name)
                    if (refusal !== null) return yield* refusal
                    next.name = name
                }
                if (patch.slug !== undefined) {
                    const slug = normalizeOrganizationSlug(patch.slug)
                    if (slug === null) {
                        return yield* new OrganizationInvalid({
                            reason: 'a slug is lowercase letters, digits and hyphens, 2 to 48 characters',
                        })
                    }
                    next.slug = slug
                }
                if (patch.logo !== undefined) next.logo = patch.logo

                const updated = yield* repository.update(id, next)
                if (updated === null) {
                    return yield* new OrganizationConflict({
                        reason: 'that slug is already in use',
                    })
                }

                const audit = yield* AuditService
                yield* audit.record({
                    action: 'organization-updated',
                    actorId: scope.actor.userId,
                    targetId: id,
                    detail: {
                        name: updated.name,
                        slug: updated.slug,
                        changed: Object.keys(next),
                    },
                })
                return asWithRole(
                    updated,
                    scope.role,
                    yield* repository.memberCount(id)
                )
            })
        }

        remove(id: string): ReturnType<OrganizationServiceShape['remove']> {
            return Effect.gen({ self: this }, function* () {
                const scope = yield* this.scopeFor(id)
                // Deletion is owner-only and never platform-admin-bypassed: an
                // administrator who is not the owner can inspect and edit, not erase.
                if (scope.membership?.role !== 'owner') {
                    return yield* new OrganizationForbidden({
                        reason: 'only an owner may delete this organization',
                    })
                }
                yield* this.requireOrganization(id)

                const stepUp = yield* StepUpService
                yield* stepUp.assertCritical().pipe(
                    Effect.mapError(
                        () =>
                            new OrganizationForbidden({
                                reason: 'step-up required: verify with a passkey and retry',
                            })
                    )
                )

                const repository = yield* OrganizationRepository
                const deleted = yield* repository.delete(id)
                if (!deleted) {
                    return yield* new OrganizationNotFound({ id })
                }

                const audit = yield* AuditService
                yield* audit.record({
                    action: 'organization-deleted',
                    actorId: scope.actor.userId,
                    targetId: id,
                })
            })
        }

        switchContext(
            id: string
        ): ReturnType<OrganizationServiceShape['switchContext']> {
            return Effect.gen({ self: this }, function* () {
                const current = yield* CurrentActor
                if (current.kind !== 'user' || current.sessionId === null) {
                    return yield* new OrganizationForbidden({
                        reason: 'switching organizations needs a user session',
                    })
                }
                const scope = yield* this.scopeFor(id)
                const organization = yield* this.requireOrganization(id)
                const repository = yield* OrganizationRepository
                const written = yield* repository.setSessionOrganization(
                    current.sessionId,
                    id
                )
                if (!written) {
                    return yield* new OrganizationInvalid({
                        reason: 'the current session no longer exists; sign in again',
                    })
                }

                const audit = yield* AuditService
                yield* audit.record({
                    action: 'organization-switched',
                    actorId: scope.actor.userId,
                    targetId: id,
                    detail: { sessionId: current.sessionId },
                })

                return {
                    organization: asWithRole(
                        organization,
                        scope.role,
                        yield* repository.memberCount(id)
                    ),
                    role: scope.role,
                }
            })
        }

        listMembers(
            organizationId: string
        ): ReturnType<OrganizationServiceShape['listMembers']> {
            return Effect.gen({ self: this }, function* () {
                yield* this.scopeFor(organizationId)
                const repository = yield* OrganizationRepository
                return yield* repository.members(organizationId)
            })
        }

        setMemberRole(
            organizationId: string,
            userId: string,
            role: OrganizationRole
        ): ReturnType<OrganizationServiceShape['setMemberRole']> {
            return Effect.gen({ self: this }, function* () {
                const scope = yield* this.requireRole(organizationId, 'admin')
                const repository = yield* OrganizationRepository
                const target = yield* repository.membershipOf(
                    organizationId,
                    userId
                )
                if (target === null) {
                    return yield* new OrganizationMemberNotFound({ userId })
                }

                if (!canChangeRole(scope.role, role)) {
                    return yield* new OrganizationForbidden({
                        reason:
                            role === 'owner'
                                ? 'ownership moves only through transferOwnership'
                                : `a ${scope.role} may not grant the ${role} role`,
                    })
                }
                // An administrator may not touch a peer or a superior, even to
                // demote them; only an owner may re-role another owner.
                if (
                    scope.role !== 'owner' &&
                    rankOf(target.role) >= rankOf(scope.role)
                ) {
                    return yield* new OrganizationForbidden({
                        reason: `a ${scope.role} may not change a ${target.role}`,
                    })
                }

                if (target.role === 'owner') {
                    const owners = yield* repository.countOwners(organizationId)
                    const refusal = assertLastOwnerRemains(owners, true)
                    if (refusal !== null) return yield* refusal
                }

                const changed = yield* repository.setMemberRole(
                    organizationId,
                    userId,
                    role
                )
                if (!changed) {
                    return yield* new OrganizationMemberNotFound({ userId })
                }

                const audit = yield* AuditService
                yield* audit.record({
                    action: 'organization-member-role-changed',
                    actorId: scope.actor.userId,
                    targetId: userId,
                    detail: { organizationId, from: target.role, to: role },
                })

                const members = yield* repository.members(organizationId)
                const updated = members.find(
                    (member) => member.userId === userId
                )
                if (updated === undefined) {
                    return yield* new OrganizationMemberNotFound({ userId })
                }
                return updated
            })
        }

        removeMember(
            organizationId: string,
            userId: string
        ): ReturnType<OrganizationServiceShape['removeMember']> {
            return Effect.gen({ self: this }, function* () {
                const scope = yield* this.requireRole(organizationId, 'admin')
                if (scope.actor.userId === userId) {
                    return yield* new OrganizationForbidden({
                        reason: 'use leave to remove yourself',
                    })
                }
                const repository = yield* OrganizationRepository
                const target = yield* repository.membershipOf(
                    organizationId,
                    userId
                )
                if (target === null) {
                    return yield* new OrganizationMemberNotFound({ userId })
                }
                if (!canRemoveMember(scope.role, target.role)) {
                    return yield* new OrganizationForbidden({
                        reason: `a ${scope.role} may not remove a ${target.role}`,
                    })
                }
                if (target.role === 'owner') {
                    const owners = yield* repository.countOwners(organizationId)
                    const refusal = assertLastOwnerRemains(owners, true)
                    if (refusal !== null) return yield* refusal
                }

                const removed = yield* repository.removeMember(
                    organizationId,
                    userId
                )
                if (!removed) {
                    return yield* new OrganizationMemberNotFound({ userId })
                }

                const audit = yield* AuditService
                yield* audit.record({
                    action: 'organization-member-removed',
                    actorId: scope.actor.userId,
                    targetId: userId,
                    detail: { organizationId, role: target.role },
                })
            })
        }

        leave(
            organizationId: string
        ): ReturnType<OrganizationServiceShape['leave']> {
            return Effect.gen(function* () {
                const actor = actorFromCurrent(yield* CurrentActor)
                const repository = yield* OrganizationRepository
                const membership = yield* repository.membershipOf(
                    organizationId,
                    actor.userId
                )
                if (membership === null) {
                    return yield* new OrganizationForbidden({
                        reason: 'you are not a member of this organization',
                    })
                }
                if (membership.role === 'owner') {
                    const owners = yield* repository.countOwners(organizationId)
                    const refusal = assertLastOwnerRemains(owners, true)
                    if (refusal !== null) return yield* refusal
                }

                const removed = yield* repository.removeMember(
                    organizationId,
                    actor.userId
                )
                if (!removed) {
                    return yield* new OrganizationMemberNotFound({
                        userId: actor.userId,
                    })
                }

                const audit = yield* AuditService
                yield* audit.record({
                    action: 'organization-member-left',
                    actorId: actor.userId,
                    targetId: actor.userId,
                    detail: { organizationId, role: membership.role },
                })
            })
        }

        transferOwnership(
            organizationId: string,
            userId: string
        ): ReturnType<OrganizationServiceShape['transferOwnership']> {
            return Effect.gen(function* () {
                const actor = actorFromCurrent(yield* CurrentActor)
                const repository = yield* OrganizationRepository
                const membership = yield* repository.membershipOf(
                    organizationId,
                    actor.userId
                )
                if (membership?.role !== 'owner') {
                    return yield* new OrganizationForbidden({
                        reason: 'only an owner may transfer ownership',
                    })
                }
                if (actor.userId === userId) {
                    return yield* new OrganizationInvalid({
                        reason: 'you already own this organization',
                    })
                }

                const target = yield* repository.membershipOf(
                    organizationId,
                    userId
                )
                if (target === null) {
                    return yield* new OrganizationMemberNotFound({ userId })
                }

                const stepUp = yield* StepUpService
                yield* stepUp.assertCritical().pipe(
                    Effect.mapError(
                        () =>
                            new OrganizationForbidden({
                                reason: 'step-up required: verify with a passkey and retry',
                            })
                    )
                )

                const outcome = yield* repository.transferOwnership(
                    organizationId,
                    actor.userId,
                    userId
                )
                if (outcome === 'target_missing') {
                    return yield* new OrganizationMemberNotFound({ userId })
                }
                if (outcome === 'already_owner') {
                    return yield* new OrganizationConflict({
                        reason: 'that member already owns this organization',
                    })
                }

                const audit = yield* AuditService
                yield* audit.record({
                    action: 'organization-ownership-transferred',
                    actorId: actor.userId,
                    targetId: userId,
                    detail: { organizationId, from: actor.userId },
                })
            })
        }
    }
}
