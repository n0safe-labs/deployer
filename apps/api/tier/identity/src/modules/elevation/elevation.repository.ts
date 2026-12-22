import { and, desc, eq, inArray, isNull, lte, or } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import { fromAbortable } from '@n0safe-labs/effect-core'

import { authzGrants } from '@deployer/schema/global/identity/authz'
import { accessElevations } from '@deployer/schema/global/identity/elevation'
import { organizationMember } from '@deployer/schema/global/identity/organization'
import {
    DatabasePort,
    type DatabaseShape,
} from '@deployer/shared/core/modules/database/storage'

import { bumpAuthzEpoch } from '@identity/modules/role/role.repository'

import { ElevationRepositoryFailure } from './elevation.errors'

import type {
    ElevationActionType,
    ElevationScopeType,
    ElevationStatus,
} from './elevation.rules'

export type ElevationRow = {
    readonly id: string
    readonly organizationId: string
    readonly requesterId: string
    readonly actionType: string
    readonly permissions: string[]
    readonly roleId: string | null
    readonly scopeType: ElevationScopeType
    readonly scopeId: string | null
    readonly reason: string
    readonly breakGlass: boolean
    readonly status: ElevationStatus
    readonly approvalRequestId: string | null
    readonly grantId: string | null
    readonly stepUpProofId: string | null
    readonly actionHash: string
    readonly resourceHash: string
    readonly ttlSec: number
    readonly expiresAt: Date
    readonly activatedAt: Date | null
    readonly revokedAt: Date | null
    readonly revokedBy: string | null
    readonly createdAt: Date
    readonly updatedAt: Date
}

export type ElevationGrantRow = {
    readonly id: string
    readonly subjectType: string
    readonly subjectId: string
    readonly roleId: string | null
    readonly permissions: string[] | null
    readonly effect: 'allow' | 'deny'
    readonly scopeType: ElevationScopeType
    readonly scopeId: string | null
    readonly source: 'elevation'
    readonly grantedBy: string | null
    readonly dedupeKey: string | null
    readonly notBefore: Date | null
    readonly expiresAt: Date | null
    readonly revokedAt: Date | null
    readonly createdAt: Date
}

export type NewElevation = {
    readonly id: string
    readonly organizationId: string
    readonly requesterId: string
    readonly actionType: ElevationActionType
    readonly permissions: readonly string[]
    readonly roleId: string | null
    readonly scopeType: ElevationScopeType
    readonly scopeId: string | null
    readonly reason: string
    readonly breakGlass: boolean
    readonly actionHash: string
    readonly resourceHash: string
    readonly ttlSec: number
    readonly expiresAt: Date
}

export type ElevationListFilter = {
    readonly organizationId: string
    readonly requesterId?: string | undefined
    readonly status?: ElevationStatus | undefined
    readonly limit?: number | undefined
}

export type ActivateElevationInput = {
    readonly elevation: ElevationRow
    readonly actorId: string
    readonly stepUpProofId: string | null
    readonly now: Date
}

export type ActivatedElevation = {
    readonly elevation: ElevationRow
    readonly grant: ElevationGrantRow
}

export type ElevationRepositoryShape = {
    readonly create: (
        input: NewElevation
    ) => Effect.Effect<ElevationRow, ElevationRepositoryFailure, DatabasePort>
    readonly attachApproval: (
        id: string,
        organizationId: string,
        approvalRequestId: string,
        now: Date
    ) => Effect.Effect<
        ElevationRow | null,
        ElevationRepositoryFailure,
        DatabasePort
    >
    readonly findById: (
        id: string,
        organizationId: string
    ) => Effect.Effect<
        ElevationRow | null,
        ElevationRepositoryFailure,
        DatabasePort
    >
    readonly list: (
        filter: ElevationListFilter
    ) => Effect.Effect<ElevationRow[], ElevationRepositoryFailure, DatabasePort>
    readonly expireStale: (
        now: Date,
        organizationId?: string
    ) => Effect.Effect<ElevationRow[], ElevationRepositoryFailure, DatabasePort>
    /**
     * Atomically insert the live `source='elevation'` grant and mark the
     * request active. The grant expires at `min(elevation.expiresAt, now + ttl)`.
     */
    readonly activate: (
        input: ActivateElevationInput
    ) => Effect.Effect<
        ActivatedElevation,
        ElevationRepositoryFailure,
        DatabasePort
    >
    /** Revoke the request and its linked elevation grant in one transaction. */
    readonly revoke: (
        id: string,
        organizationId: string,
        actorId: string,
        now: Date
    ) => Effect.Effect<
        ElevationRow | null,
        ElevationRepositoryFailure,
        DatabasePort
    >
    /** The actor's membership in the active organization, or null. */
    readonly membershipRoleOf: (
        organizationId: string,
        userId: string
    ) => Effect.Effect<string | null, ElevationRepositoryFailure, DatabasePort>
}

const elevationSelection = {
    id: accessElevations.id,
    organizationId: accessElevations.organizationId,
    requesterId: accessElevations.requesterId,
    actionType: accessElevations.actionType,
    permissions: accessElevations.permissions,
    roleId: accessElevations.roleId,
    scopeType: accessElevations.scopeType,
    scopeId: accessElevations.scopeId,
    reason: accessElevations.reason,
    breakGlass: accessElevations.breakGlass,
    status: accessElevations.status,
    approvalRequestId: accessElevations.approvalRequestId,
    grantId: accessElevations.grantId,
    stepUpProofId: accessElevations.stepUpProofId,
    actionHash: accessElevations.actionHash,
    resourceHash: accessElevations.resourceHash,
    ttlSec: accessElevations.ttlSec,
    expiresAt: accessElevations.expiresAt,
    activatedAt: accessElevations.activatedAt,
    revokedAt: accessElevations.revokedAt,
    revokedBy: accessElevations.revokedBy,
    createdAt: accessElevations.createdAt,
    updatedAt: accessElevations.updatedAt,
}

const grantSelection = {
    id: authzGrants.id,
    subjectType: authzGrants.subjectType,
    subjectId: authzGrants.subjectId,
    roleId: authzGrants.roleId,
    permissions: authzGrants.permissions,
    effect: authzGrants.effect,
    scopeType: authzGrants.scopeType,
    scopeId: authzGrants.scopeId,
    source: authzGrants.source,
    grantedBy: authzGrants.grantedBy,
    dedupeKey: authzGrants.dedupeKey,
    notBefore: authzGrants.notBefore,
    expiresAt: authzGrants.expiresAt,
    revokedAt: authzGrants.revokedAt,
    createdAt: authzGrants.createdAt,
}

function attempt<T>(
    operation: () => Promise<T>
): Effect.Effect<T, ElevationRepositoryFailure> {
    return fromAbortable(
        operation,
        (cause) => new ElevationRepositoryFailure({ cause })
    )
}

/** Durable elevation requests and their `source='elevation'` grants. */
export class ElevationRepository extends Context.Service<
    ElevationRepository,
    ElevationRepositoryShape
>()('identity/ElevationRepository') {
    static readonly live = class ElevationRepositoryImpl implements ElevationRepositoryShape {
        create(
            input: NewElevation
        ): ReturnType<ElevationRepositoryShape['create']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                return yield* attempt(async () => {
                    const [row] = await db
                        .insert(accessElevations)
                        .values({
                            id: input.id,
                            organizationId: input.organizationId,
                            requesterId: input.requesterId,
                            actionType: input.actionType,
                            permissions: [...input.permissions],
                            roleId: input.roleId,
                            scopeType: input.scopeType,
                            scopeId: input.scopeId,
                            reason: input.reason,
                            breakGlass: input.breakGlass,
                            status: 'pending',
                            actionHash: input.actionHash,
                            resourceHash: input.resourceHash,
                            ttlSec: input.ttlSec,
                            expiresAt: input.expiresAt,
                        })
                        .returning(elevationSelection)
                    if (row === undefined) {
                        throw new Error('elevation insert returned no row')
                    }
                    return row
                })
            })
        }

        attachApproval(
            id: string,
            organizationId: string,
            approvalRequestId: string,
            now: Date
        ): ReturnType<ElevationRepositoryShape['attachApproval']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                return yield* attempt(async () => {
                    const [row] = await db
                        .update(accessElevations)
                        .set({
                            approvalRequestId,
                            updatedAt: now,
                        })
                        .where(
                            and(
                                eq(accessElevations.id, id),
                                eq(
                                    accessElevations.organizationId,
                                    organizationId
                                )
                            )
                        )
                        .returning(elevationSelection)
                    return row ?? null
                })
            })
        }

        findById(
            id: string,
            organizationId: string
        ): ReturnType<ElevationRepositoryShape['findById']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                return yield* attempt(async () => {
                    const [row] = await db
                        .select(elevationSelection)
                        .from(accessElevations)
                        .where(
                            and(
                                eq(accessElevations.id, id),
                                eq(
                                    accessElevations.organizationId,
                                    organizationId
                                )
                            )
                        )
                        .limit(1)
                    return row ?? null
                })
            })
        }

        list(
            filter: ElevationListFilter
        ): ReturnType<ElevationRepositoryShape['list']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                return yield* attempt(async () => {
                    const conditions = [
                        eq(
                            accessElevations.organizationId,
                            filter.organizationId
                        ),
                    ]
                    if (filter.requesterId !== undefined) {
                        conditions.push(
                            eq(accessElevations.requesterId, filter.requesterId)
                        )
                    }
                    if (filter.status !== undefined) {
                        conditions.push(
                            eq(accessElevations.status, filter.status)
                        )
                    }
                    const rows = await db
                        .select(elevationSelection)
                        .from(accessElevations)
                        .where(and(...conditions))
                        .orderBy(desc(accessElevations.createdAt))
                        .limit(filter.limit ?? 100)
                    return rows
                })
            })
        }

        expireStale(
            now: Date,
            organizationId?: string
        ): ReturnType<ElevationRepositoryShape['expireStale']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                return yield* attempt(async () => {
                    const conditions = [
                        inArray(accessElevations.status, ['pending', 'active']),
                        lte(accessElevations.expiresAt, now),
                    ]
                    if (organizationId !== undefined) {
                        conditions.push(
                            eq(accessElevations.organizationId, organizationId)
                        )
                    }
                    const rows = await db
                        .update(accessElevations)
                        .set({ status: 'expired', updatedAt: now })
                        .where(and(...conditions))
                        .returning(elevationSelection)
                    return rows
                })
            })
        }

        activate(
            input: ActivateElevationInput
        ): ReturnType<ElevationRepositoryShape['activate']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                return yield* attempt(() =>
                    db.transaction(async (tx) => {
                        const { elevation } = input
                        const grantExpiresAt = new Date(
                            Math.min(
                                elevation.expiresAt.getTime(),
                                input.now.getTime() + elevation.ttlSec * 1_000
                            )
                        )
                        const [grant] = await tx
                            .insert(authzGrants)
                            .values({
                                subjectType: 'user',
                                subjectId: elevation.requesterId,
                                roleId: elevation.roleId,
                                permissions:
                                    elevation.roleId === null
                                        ? [...elevation.permissions]
                                        : null,
                                effect: 'allow',
                                scopeType: elevation.scopeType,
                                scopeId: elevation.scopeId,
                                source: 'elevation',
                                grantedBy: input.actorId,
                                dedupeKey: `elevation:${elevation.id}`,
                                notBefore: input.now,
                                expiresAt: grantExpiresAt,
                            })
                            .returning(grantSelection)
                        if (grant === undefined) {
                            throw new Error(
                                'elevation grant insert returned no row'
                            )
                        }
                        const elevationGrant: ElevationGrantRow = {
                            ...grant,
                            permissions:
                                grant.permissions === null
                                    ? null
                                    : [...grant.permissions],
                            source: 'elevation',
                        }

                        const [updated] = await tx
                            .update(accessElevations)
                            .set({
                                status: 'active',
                                grantId: grant.id,
                                activatedAt: input.now,
                                stepUpProofId: input.stepUpProofId,
                                updatedAt: input.now,
                            })
                            .where(
                                and(
                                    eq(accessElevations.id, elevation.id),
                                    eq(
                                        accessElevations.organizationId,
                                        elevation.organizationId
                                    ),
                                    eq(accessElevations.status, 'pending')
                                )
                            )
                            .returning(elevationSelection)
                        if (updated === undefined) {
                            throw new Error(
                                'elevation is no longer pending; activation rolled back'
                            )
                        }
                        await bumpAuthzEpoch(tx)
                        return { elevation: updated, grant: elevationGrant }
                    })
                )
            })
        }

        revoke(
            id: string,
            organizationId: string,
            actorId: string,
            now: Date
        ): ReturnType<ElevationRepositoryShape['revoke']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                return yield* attempt(() =>
                    db.transaction(async (tx) => {
                        const [updated] = await tx
                            .update(accessElevations)
                            .set({
                                status: 'revoked',
                                revokedAt: now,
                                revokedBy: actorId,
                                updatedAt: now,
                            })
                            .where(
                                and(
                                    eq(accessElevations.id, id),
                                    eq(
                                        accessElevations.organizationId,
                                        organizationId
                                    ),
                                    inArray(accessElevations.status, [
                                        'pending',
                                        'active',
                                    ])
                                )
                            )
                            .returning(elevationSelection)
                        if (updated === undefined) return null

                        const dedupeKey = `elevation:${id}`
                        const grantMatch =
                            updated.grantId === null
                                ? eq(authzGrants.dedupeKey, dedupeKey)
                                : or(
                                      eq(authzGrants.dedupeKey, dedupeKey),
                                      eq(authzGrants.id, updated.grantId)
                                  )
                        await tx
                            .update(authzGrants)
                            .set({ revokedAt: now })
                            .where(
                                and(isNull(authzGrants.revokedAt), grantMatch)
                            )
                        await bumpAuthzEpoch(tx)
                        return updated
                    })
                )
            })
        }

        membershipRoleOf(
            organizationId: string,
            userId: string
        ): ReturnType<ElevationRepositoryShape['membershipRoleOf']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                return yield* attempt(async () => {
                    const [row] = await db
                        .select({ role: organizationMember.role })
                        .from(organizationMember)
                        .where(
                            and(
                                eq(
                                    organizationMember.organizationId,
                                    organizationId
                                ),
                                eq(organizationMember.userId, userId)
                            )
                        )
                        .limit(1)
                    return row?.role ?? null
                })
            })
        }
    }
}

/** Exposed for tests that need the same projection shape. */
export type ElevationDatabase = DatabaseShape['db']
