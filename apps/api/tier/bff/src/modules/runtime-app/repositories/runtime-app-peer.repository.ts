import { and, desc, eq, gt, isNull, or } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import type {
    RuntimeAppPeerGrant,
    RuntimeAppPeerGrantListQuery,
    RuntimeAppPeerKey,
    RuntimeAppPeerKeyListQuery,
} from '@deployer/bff-contracts/modules/runtime-app/peer'
import { services } from '@deployer/schema/global/project/deployment'
import { environments } from '@deployer/schema/global/project/environment'
import {
    runtimeAppAuditEvents,
    type RuntimeAppAuditEventInsert,
} from '@deployer/schema/global/runtime/runtime-app-audit'
import {
    runtimeAppPeerAudiences,
    runtimeAppPeerGrants,
    runtimeAppPeerKeys,
    runtimeAppPeerRevocations,
    type RuntimeAppPeerGrantRow,
    type RuntimeAppPeerKeyRow,
} from '@deployer/schema/global/runtime/runtime-app-peer'
import {
    DatabasePort,
    storage,
    type StorageFailure,
} from '@deployer/shared/core/modules/database/storage'
import { currentOrganizationId } from '@deployer/shared/core/modules/tenant/tenant-context'

export type NewRuntimeAppPeerGrantRecord = {
    readonly projectId: string | null
    readonly environmentId: string | null
    readonly sourceServiceId: string
    readonly targetServiceId: string
    readonly allowedScopes: readonly string[]
    readonly allowedAudiences: readonly string[]
    readonly enabled: boolean
    readonly expiresAt: Date | null
    readonly reason: string | null
    readonly createdBy: string
}

export type RevokeRuntimeAppPeerGrantRecord = {
    readonly id: string
    readonly expectedRevision: number
    readonly revokedBy: string
    readonly reason: string | null
}

export type NewRuntimeAppPeerKeyRecord = {
    readonly organizationId: string
    readonly grantId: string
    readonly sourceServiceId: string
    readonly targetServiceId: string
    readonly keyId: string
    readonly keyHash: string
    readonly algorithm: 'hmac-sha256'
    readonly status: 'active'
    readonly generation: number
    readonly notBefore: Date
    readonly expiresAt: Date | null
    readonly metadata: Record<string, unknown> | null
    readonly createdAt: Date
    readonly updatedAt: Date
}

export type RotateRuntimeAppPeerKeyRecord = {
    readonly grantId: string
    readonly expectedRevision: number
    readonly overlapSeconds: number
    readonly now: Date
    readonly key: NewRuntimeAppPeerKeyRecord
}

export type RuntimeAppPeerKeyTransition =
    | { readonly status: 'updated'; readonly key: RuntimeAppPeerKey }
    | { readonly status: 'unchanged'; readonly key: RuntimeAppPeerKey }
    | { readonly status: 'not_found'; readonly key: null }
    | { readonly status: 'revoked'; readonly key: null }

export type ServiceOwnerRecord = {
    readonly organizationId: string
    readonly projectId: string
}

export type RuntimeAppPeerRepositoryShape = {
    readonly list: (
        filter: RuntimeAppPeerGrantListQuery
    ) => Effect.Effect<
        readonly RuntimeAppPeerGrant[],
        StorageFailure,
        DatabasePort
    >
    readonly findById: (
        id: string
    ) => Effect.Effect<RuntimeAppPeerGrant | null, StorageFailure, DatabasePort>
    readonly findActivePair: (input: {
        readonly sourceServiceId: string
        readonly targetServiceId: string
        readonly environmentId: string | null
    }) => Effect.Effect<boolean, StorageFailure, DatabasePort>
    readonly findServiceOwner: (
        serviceId: string
    ) => Effect.Effect<ServiceOwnerRecord | null, StorageFailure, DatabasePort>
    readonly findEnvironmentOwner: (
        environmentId: string
    ) => Effect.Effect<ServiceOwnerRecord | null, StorageFailure, DatabasePort>
    readonly insert: (
        input: NewRuntimeAppPeerGrantRecord
    ) => Effect.Effect<RuntimeAppPeerGrant, StorageFailure, DatabasePort>
    readonly revoke: (
        input: RevokeRuntimeAppPeerGrantRecord
    ) => Effect.Effect<RuntimeAppPeerGrant | null, StorageFailure, DatabasePort>
    readonly listKeys: (
        grantId: string,
        filter?: RuntimeAppPeerKeyListQuery
    ) => Effect.Effect<
        readonly RuntimeAppPeerKey[],
        StorageFailure,
        DatabasePort
    >
    readonly rotateKey: (input: RotateRuntimeAppPeerKeyRecord) => Effect.Effect<
        {
            readonly grant: RuntimeAppPeerGrant
            readonly key: RuntimeAppPeerKey
        } | null,
        StorageFailure,
        DatabasePort
    >
    readonly retireKey: (input: {
        readonly grantId: string
        readonly keyId: string
        readonly now: Date
    }) => Effect.Effect<
        RuntimeAppPeerKeyTransition,
        StorageFailure,
        DatabasePort
    >
    readonly revokeKey: (input: {
        readonly grantId: string
        readonly keyId: string
        readonly actorId: string
        readonly reason: string | null
        readonly now: Date
    }) => Effect.Effect<
        RuntimeAppPeerKeyTransition,
        StorageFailure,
        DatabasePort
    >
    readonly recordAudit: (
        event: RuntimeAppAuditEventInsert
    ) => Effect.Effect<void, StorageFailure, DatabasePort>
}

export function toRuntimeAppPeerGrantRecord(
    row: RuntimeAppPeerGrantRow
): RuntimeAppPeerGrant {
    return {
        id: row.id,
        organizationId: row.organizationId,
        projectId: row.projectId,
        environmentId: row.environmentId,
        sourceServiceId: row.sourceServiceId,
        targetServiceId: row.targetServiceId,
        allowedScopes: row.allowedScopes,
        allowedAudiences: row.allowedAudiences,
        status: row.status,
        enabled: row.enabled,
        expiresAt: row.expiresAt === null ? null : row.expiresAt.toISOString(),
        createdBy: row.createdBy,
        reason: row.reason,
        revision: row.revision,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
    }
}

/** What the previous active peer keys become during a rotation overlap window. */
export function peerKeyOverlapUpdate(
    now: Date,
    overlapSeconds: number
): {
    readonly status?: 'retired'
    readonly expiresAt: Date
    readonly updatedAt: Date
} {
    if (overlapSeconds <= 0) {
        return { status: 'retired', expiresAt: now, updatedAt: now }
    }
    return {
        expiresAt: new Date(now.getTime() + overlapSeconds * 1_000),
        updatedAt: now,
    }
}

/**
 * Previous keys the rotation overlap may touch: only active rows that are not
 * already expired. Updating an expired row would extend its expiry and
 * resurrect a key that had already lapsed.
 */
export function peerKeyOverlapWhere(now: Date) {
    return and(
        eq(runtimeAppPeerKeys.status, 'active'),
        or(
            isNull(runtimeAppPeerKeys.expiresAt),
            gt(runtimeAppPeerKeys.expiresAt, now)
        )
    )
}

export function toRuntimeAppPeerKeyRecord(
    row: RuntimeAppPeerKeyRow
): RuntimeAppPeerKey {
    return {
        id: row.id,
        organizationId: row.organizationId,
        grantId: row.grantId,
        sourceServiceId: row.sourceServiceId,
        targetServiceId: row.targetServiceId,
        keyId: row.keyId,
        algorithm: row.algorithm,
        status: row.status,
        generation: row.generation,
        notBefore: row.notBefore.toISOString(),
        expiresAt: row.expiresAt === null ? null : row.expiresAt.toISOString(),
        metadata: row.metadata,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
    }
}

export class RuntimeAppPeerRepository extends Context.Service<
    RuntimeAppPeerRepository,
    RuntimeAppPeerRepositoryShape
>()('bff/RuntimeAppPeerRepository') {
    static readonly live = class RuntimeAppPeerRepositoryImpl implements RuntimeAppPeerRepositoryShape {
        list(
            filter: RuntimeAppPeerGrantListQuery
        ): ReturnType<RuntimeAppPeerRepositoryShape['list']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const organizationId = currentOrganizationId()
                return yield* storage(database, async (db) => {
                    const clauses = [
                        eq(runtimeAppPeerGrants.organizationId, organizationId),
                        ...(filter.sourceServiceId === undefined
                            ? []
                            : [
                                  eq(
                                      runtimeAppPeerGrants.sourceServiceId,
                                      filter.sourceServiceId
                                  ),
                              ]),
                        ...(filter.targetServiceId === undefined
                            ? []
                            : [
                                  eq(
                                      runtimeAppPeerGrants.targetServiceId,
                                      filter.targetServiceId
                                  ),
                              ]),
                        ...(filter.status === undefined
                            ? []
                            : [eq(runtimeAppPeerGrants.status, filter.status)]),
                    ]
                    const rows = await db
                        .select()
                        .from(runtimeAppPeerGrants)
                        .where(and(...clauses))
                        .orderBy(desc(runtimeAppPeerGrants.createdAt))
                    return rows.map(toRuntimeAppPeerGrantRecord)
                })
            })
        }

        findById(
            id: string
        ): ReturnType<RuntimeAppPeerRepositoryShape['findById']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const organizationId = currentOrganizationId()
                return yield* storage(database, async (db) => {
                    const [row] = await db
                        .select()
                        .from(runtimeAppPeerGrants)
                        .where(
                            and(
                                eq(runtimeAppPeerGrants.id, id),
                                eq(
                                    runtimeAppPeerGrants.organizationId,
                                    organizationId
                                )
                            )
                        )
                        .limit(1)
                    return row === undefined
                        ? null
                        : toRuntimeAppPeerGrantRecord(row)
                })
            })
        }

        findActivePair(input: {
            readonly sourceServiceId: string
            readonly targetServiceId: string
            readonly environmentId: string | null
        }): ReturnType<RuntimeAppPeerRepositoryShape['findActivePair']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const organizationId = currentOrganizationId()
                return yield* storage(database, async (db) => {
                    const [row] = await db
                        .select({ id: runtimeAppPeerGrants.id })
                        .from(runtimeAppPeerGrants)
                        .where(
                            and(
                                eq(
                                    runtimeAppPeerGrants.organizationId,
                                    organizationId
                                ),
                                eq(
                                    runtimeAppPeerGrants.sourceServiceId,
                                    input.sourceServiceId
                                ),
                                eq(
                                    runtimeAppPeerGrants.targetServiceId,
                                    input.targetServiceId
                                ),
                                eq(runtimeAppPeerGrants.status, 'active'),
                                input.environmentId === null
                                    ? isNull(runtimeAppPeerGrants.environmentId)
                                    : eq(
                                          runtimeAppPeerGrants.environmentId,
                                          input.environmentId
                                      )
                            )
                        )
                        .limit(1)
                    return row !== undefined
                })
            })
        }

        findServiceOwner(
            serviceId: string
        ): ReturnType<RuntimeAppPeerRepositoryShape['findServiceOwner']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const [row] = await db
                        .select({
                            organizationId: services.organizationId,
                            projectId: services.projectId,
                        })
                        .from(services)
                        .where(eq(services.id, serviceId))
                        .limit(1)
                    return row ?? null
                })
            })
        }

        findEnvironmentOwner(
            environmentId: string
        ): ReturnType<RuntimeAppPeerRepositoryShape['findEnvironmentOwner']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const [row] = await db
                        .select({
                            organizationId: environments.organizationId,
                            projectId: environments.projectId,
                        })
                        .from(environments)
                        .where(eq(environments.id, environmentId))
                        .limit(1)
                    return row ?? null
                })
            })
        }

        insert(
            input: NewRuntimeAppPeerGrantRecord
        ): ReturnType<RuntimeAppPeerRepositoryShape['insert']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const organizationId = currentOrganizationId()
                const now = new Date()
                return yield* storage(database, async (db) => {
                    const created = await db.transaction(async (tx) => {
                        const [row] = await tx
                            .insert(runtimeAppPeerGrants)
                            .values({
                                organizationId,
                                projectId: input.projectId,
                                environmentId: input.environmentId,
                                sourceServiceId: input.sourceServiceId,
                                targetServiceId: input.targetServiceId,
                                allowedScopes: [...input.allowedScopes],
                                allowedAudiences: [...input.allowedAudiences],
                                status: 'active',
                                enabled: input.enabled,
                                expiresAt: input.expiresAt,
                                createdBy: input.createdBy,
                                reason: input.reason,
                                revision: 1,
                                createdAt: now,
                                updatedAt: now,
                            })
                            .returning()
                        if (row === undefined) {
                            throw new Error('peer grant insert returned no row')
                        }
                        await tx
                            .insert(runtimeAppPeerAudiences)
                            .values(
                                input.allowedAudiences.map((audience) => ({
                                    grantId: row.id,
                                    audience,
                                    createdAt: now,
                                }))
                            )
                            .onConflictDoNothing()
                        return row
                    })
                    return toRuntimeAppPeerGrantRecord(created)
                })
            })
        }

        revoke(
            input: RevokeRuntimeAppPeerGrantRecord
        ): ReturnType<RuntimeAppPeerRepositoryShape['revoke']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const organizationId = currentOrganizationId()
                const now = new Date()
                return yield* storage(database, async (db) => {
                    return db.transaction(async (tx) => {
                        const [row] = await tx
                            .update(runtimeAppPeerGrants)
                            .set({
                                status: 'revoked',
                                enabled: false,
                                revision: rowRevision(input.expectedRevision),
                                reason: input.reason,
                                updatedAt: now,
                            })
                            .where(
                                and(
                                    eq(runtimeAppPeerGrants.id, input.id),
                                    eq(
                                        runtimeAppPeerGrants.organizationId,
                                        organizationId
                                    ),
                                    eq(
                                        runtimeAppPeerGrants.revision,
                                        input.expectedRevision
                                    )
                                )
                            )
                            .returning()
                        if (row === undefined) return null
                        await tx
                            .insert(runtimeAppPeerRevocations)
                            .values({
                                organizationId,
                                grantId: row.id,
                                revokedAt: now,
                                revokedBy: input.revokedBy,
                                reason: input.reason,
                                createdAt: now,
                            })
                            .onConflictDoNothing()
                        return toRuntimeAppPeerGrantRecord(row)
                    })
                })
            })
        }

        listKeys(
            grantId: string,
            filter: RuntimeAppPeerKeyListQuery = {}
        ): ReturnType<RuntimeAppPeerRepositoryShape['listKeys']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const organizationId = currentOrganizationId()
                return yield* storage(database, async (db) => {
                    const rows = await db
                        .select()
                        .from(runtimeAppPeerKeys)
                        .where(
                            and(
                                eq(
                                    runtimeAppPeerKeys.organizationId,
                                    organizationId
                                ),
                                eq(runtimeAppPeerKeys.grantId, grantId),
                                ...(filter.status === undefined
                                    ? []
                                    : [
                                          eq(
                                              runtimeAppPeerKeys.status,
                                              filter.status
                                          ),
                                      ])
                            )
                        )
                        .orderBy(
                            desc(runtimeAppPeerKeys.generation),
                            desc(runtimeAppPeerKeys.createdAt)
                        )
                    return rows.map(toRuntimeAppPeerKeyRecord)
                })
            })
        }

        rotateKey(
            input: RotateRuntimeAppPeerKeyRecord
        ): ReturnType<RuntimeAppPeerRepositoryShape['rotateKey']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const organizationId = currentOrganizationId()
                const now = input.now
                return yield* storage(database, async (db) => {
                    return db.transaction(async (tx) => {
                        const [grant] = await tx
                            .update(runtimeAppPeerGrants)
                            .set({
                                revision: input.expectedRevision + 1,
                                updatedAt: now,
                            })
                            .where(
                                and(
                                    eq(runtimeAppPeerGrants.id, input.grantId),
                                    eq(
                                        runtimeAppPeerGrants.organizationId,
                                        organizationId
                                    ),
                                    eq(
                                        runtimeAppPeerGrants.revision,
                                        input.expectedRevision
                                    ),
                                    eq(runtimeAppPeerGrants.status, 'active')
                                )
                            )
                            .returning()
                        if (grant === undefined) return null

                        await tx
                            .update(runtimeAppPeerKeys)
                            .set(
                                peerKeyOverlapUpdate(now, input.overlapSeconds)
                            )
                            .where(
                                and(
                                    eq(
                                        runtimeAppPeerKeys.organizationId,
                                        organizationId
                                    ),
                                    eq(
                                        runtimeAppPeerKeys.grantId,
                                        input.grantId
                                    ),
                                    peerKeyOverlapWhere(now)
                                )
                            )

                        const [key] = await tx
                            .insert(runtimeAppPeerKeys)
                            .values({
                                ...input.key,
                                createdAt: now,
                                updatedAt: now,
                            })
                            .returning()
                        if (key === undefined) {
                            throw new Error('peer key insert returned no row')
                        }
                        return {
                            grant: toRuntimeAppPeerGrantRecord(grant),
                            key: toRuntimeAppPeerKeyRecord(key),
                        }
                    })
                })
            })
        }

        retireKey(input: {
            readonly grantId: string
            readonly keyId: string
            readonly now: Date
        }): ReturnType<RuntimeAppPeerRepositoryShape['retireKey']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const organizationId = currentOrganizationId()
                return yield* storage(database, async (db) => {
                    return db.transaction(async (tx) => {
                        const [row] = await tx
                            .select()
                            .from(runtimeAppPeerKeys)
                            .where(
                                and(
                                    eq(
                                        runtimeAppPeerKeys.organizationId,
                                        organizationId
                                    ),
                                    eq(
                                        runtimeAppPeerKeys.grantId,
                                        input.grantId
                                    ),
                                    eq(runtimeAppPeerKeys.keyId, input.keyId)
                                )
                            )
                            .limit(1)
                        if (row === undefined) {
                            return { status: 'not_found' as const, key: null }
                        }
                        if (row.status === 'revoked') {
                            return { status: 'revoked' as const, key: null }
                        }
                        if (row.status === 'retired') {
                            return {
                                status: 'unchanged' as const,
                                key: toRuntimeAppPeerKeyRecord(row),
                            }
                        }
                        const [updated] = await tx
                            .update(runtimeAppPeerKeys)
                            .set({
                                status: 'retired',
                                expiresAt: input.now,
                                updatedAt: input.now,
                            })
                            .where(
                                and(
                                    eq(
                                        runtimeAppPeerKeys.organizationId,
                                        organizationId
                                    ),
                                    eq(runtimeAppPeerKeys.id, row.id)
                                )
                            )
                            .returning()
                        if (updated === undefined) {
                            return { status: 'not_found' as const, key: null }
                        }
                        return {
                            status: 'updated' as const,
                            key: toRuntimeAppPeerKeyRecord(updated),
                        }
                    })
                })
            })
        }

        revokeKey(input: {
            readonly grantId: string
            readonly keyId: string
            readonly actorId: string
            readonly reason: string | null
            readonly now: Date
        }): ReturnType<RuntimeAppPeerRepositoryShape['revokeKey']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const organizationId = currentOrganizationId()
                return yield* storage(database, async (db) => {
                    return db.transaction(async (tx) => {
                        const [row] = await tx
                            .select()
                            .from(runtimeAppPeerKeys)
                            .where(
                                and(
                                    eq(
                                        runtimeAppPeerKeys.organizationId,
                                        organizationId
                                    ),
                                    eq(
                                        runtimeAppPeerKeys.grantId,
                                        input.grantId
                                    ),
                                    eq(runtimeAppPeerKeys.keyId, input.keyId)
                                )
                            )
                            .limit(1)
                        if (row === undefined) {
                            return { status: 'not_found' as const, key: null }
                        }
                        if (row.status === 'revoked') {
                            return {
                                status: 'unchanged' as const,
                                key: toRuntimeAppPeerKeyRecord(row),
                            }
                        }
                        const [updated] = await tx
                            .update(runtimeAppPeerKeys)
                            .set({
                                status: 'revoked',
                                updatedAt: input.now,
                            })
                            .where(
                                and(
                                    eq(
                                        runtimeAppPeerKeys.organizationId,
                                        organizationId
                                    ),
                                    eq(runtimeAppPeerKeys.id, row.id)
                                )
                            )
                            .returning()
                        if (updated === undefined) {
                            return { status: 'not_found' as const, key: null }
                        }
                        await tx
                            .insert(runtimeAppPeerRevocations)
                            .values({
                                organizationId,
                                grantId: input.grantId,
                                keyId: row.keyId,
                                revokedAt: input.now,
                                revokedBy: input.actorId,
                                reason: input.reason,
                                createdAt: input.now,
                            })
                            .onConflictDoNothing()
                        return {
                            status: 'updated' as const,
                            key: toRuntimeAppPeerKeyRecord(updated),
                        }
                    })
                })
            })
        }

        recordAudit(
            event: RuntimeAppAuditEventInsert
        ): ReturnType<RuntimeAppPeerRepositoryShape['recordAudit']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    await db.insert(runtimeAppAuditEvents).values(event)
                })
            })
        }
    }
}

function rowRevision(expectedRevision: number): number {
    return expectedRevision + 1
}
