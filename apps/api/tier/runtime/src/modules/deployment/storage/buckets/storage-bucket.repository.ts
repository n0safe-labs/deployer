import { randomUUID } from 'node:crypto'

import { and, desc, eq, ilike, sql, type SQL } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    storageBucketUsageSamples,
    storageBuckets,
    type StorageBucketCorsRule,
    type StorageBucketLifecycleRule,
    type StorageBucketBackend,
    type StorageBucketStatus,
} from '@deployer/schema/global/platform/index'
import {
    databaseTransaction,
    DatabasePort,
    storage,
} from '@deployer/shared/core/modules/database/storage'
import {
    projectInternalReadsContract,
    type PeerReads,
} from '@deployer/shared/core/modules/peer-reads/index'

import {
    RuntimeConflict,
    RuntimeNotFound,
} from '../../../../core/runtime.errors'
import { deploymentPeerReadsFromContext } from '../../peer-reads/deployment-peer-reads'

/**
 * A bucket as the runtime holds it. `endpoint` is the INTERNAL provisioning
 * endpoint; the service replaces it with the public endpoint in a contract
 * view. The sealed credential is never part of this record.
 */
export type StorageBucketRecord = {
    readonly id: string
    readonly projectId: string | null
    readonly name: string
    readonly backend: StorageBucketBackend
    readonly endpoint: string
    readonly region: string
    readonly bucketName: string
    readonly prefix: string | null
    readonly forcePathStyle: boolean
    readonly accessKeyId: string
    readonly hasSecret: boolean
    readonly status: StorageBucketStatus
    readonly cors: StorageBucketCorsRule[] | null
    readonly lifecycle: StorageBucketLifecycleRule[] | null
    readonly retentionDays: number | null
    readonly sizeBytes: number
    readonly objectCount: number
    readonly lastMeasuredAt: Date | null
    readonly lastError: string | null
    readonly createdAt: Date
    readonly updatedAt: Date
}

/** The internal read that opens the sealed column; never returned to a caller. */
export type StorageBucketCredentialRecord = StorageBucketRecord & {
    readonly sealedSecret: string
    readonly revokedAccessKeyIds: string[]
}

export type StorageBucketUsageSampleRecord = {
    readonly measuredAt: Date
    readonly sizeBytes: number
    readonly objectCount: number
}

export type StorageBucketListFilter = {
    readonly projectId?: string | undefined
    readonly status?: StorageBucketStatus | undefined
    readonly name?: string | undefined
    readonly limit: number
    readonly offset: number
}

export type StorageBucketInsert = {
    readonly projectId: string | null
    readonly name: string
    readonly backend: StorageBucketBackend
    readonly endpoint: string
    readonly region: string
    readonly bucketName: string
    readonly prefix: string | null
    readonly forcePathStyle: boolean
    readonly accessKeyId: string
    readonly sealedSecret: string
    readonly status: StorageBucketStatus
    readonly cors: StorageBucketCorsRule[] | null
    readonly lifecycle: StorageBucketLifecycleRule[] | null
    readonly retentionDays: number | null
}

export type StorageBucketUpdate = {
    readonly accessKeyId?: string
    readonly sealedSecret?: string
    readonly revokedAccessKeyIds?: string[]
    readonly status?: StorageBucketStatus
    readonly cors?: StorageBucketCorsRule[] | null
    readonly lifecycle?: StorageBucketLifecycleRule[] | null
    readonly retentionDays?: number | null
    readonly lastError?: string | null
}

export type StorageBucketRepositoryShape = StorageBucketRepositoryImpl

function wrap<A, E, R>(
    label: string,
    effect: Effect.Effect<A, E, R>
): Effect.Effect<A, RuntimeConflict, R> {
    return effect.pipe(
        Effect.catch((cause) =>
            Effect.fail(
                new RuntimeConflict({
                    reason: `${label}: ${cause instanceof Error ? cause.message : String(cause)}`,
                })
            )
        )
    )
}

/** Every safe column; the sealed credential is deliberately absent. */
const SAFE_COLUMNS = {
    id: storageBuckets.id,
    projectId: storageBuckets.projectId,
    name: storageBuckets.name,
    backend: storageBuckets.backend,
    endpoint: storageBuckets.endpoint,
    region: storageBuckets.region,
    bucketName: storageBuckets.bucketName,
    prefix: storageBuckets.prefix,
    forcePathStyle: storageBuckets.forcePathStyle,
    accessKeyId: storageBuckets.accessKeyId,
    status: storageBuckets.status,
    cors: storageBuckets.cors,
    lifecycle: storageBuckets.lifecycle,
    retentionDays: storageBuckets.retentionDays,
    sizeBytes: storageBuckets.sizeBytes,
    objectCount: storageBuckets.objectCount,
    lastMeasuredAt: storageBuckets.lastMeasuredAt,
    lastError: storageBuckets.lastError,
    createdAt: storageBuckets.createdAt,
    updatedAt: storageBuckets.updatedAt,
    // SQL length, not the column value: the codec never opens the secret.
    hasSecret: sql<boolean>`length(${storageBuckets.secretAccessKeySealed}) > 0`,
} as const

type SafeRow = {
    readonly id: string
    readonly projectId: string | null
    readonly name: string
    readonly backend: StorageBucketBackend
    readonly endpoint: string
    readonly region: string
    readonly bucketName: string
    readonly prefix: string | null
    readonly forcePathStyle: boolean
    readonly accessKeyId: string
    readonly status: StorageBucketStatus
    readonly cors: StorageBucketCorsRule[] | null
    readonly lifecycle: StorageBucketLifecycleRule[] | null
    readonly retentionDays: number | null
    readonly sizeBytes: number
    readonly objectCount: number
    readonly lastMeasuredAt: Date | null
    readonly lastError: string | null
    readonly createdAt: Date
    readonly updatedAt: Date
    readonly hasSecret: boolean
}

export function toStorageBucketRecord(row: SafeRow): StorageBucketRecord {
    return {
        id: row.id,
        projectId: row.projectId,
        name: row.name,
        backend: row.backend,
        endpoint: row.endpoint,
        region: row.region,
        bucketName: row.bucketName,
        prefix: row.prefix,
        forcePathStyle: row.forcePathStyle,
        accessKeyId: row.accessKeyId,
        hasSecret: row.hasSecret,
        status: row.status,
        cors: row.cors ?? null,
        lifecycle: row.lifecycle ?? null,
        retentionDays: row.retentionDays ?? null,
        sizeBytes: row.sizeBytes,
        objectCount: row.objectCount,
        lastMeasuredAt: row.lastMeasuredAt ?? null,
        lastError: row.lastError ?? null,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    }
}

export class StorageBucketRepositoryImpl {
    constructor(private readonly peer?: PeerReads) {}

    insert(input: StorageBucketInsert) {
        return wrap(
            'Failed to create the storage bucket row',
            Effect.gen(function* () {
                const database = yield* DatabasePort
                const now = new Date()
                const row = yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [created] = yield* db
                            .insert(storageBuckets)
                            .values({
                                id: randomUUID(),
                                projectId: input.projectId,
                                name: input.name,
                                backend: input.backend,
                                endpoint: input.endpoint,
                                region: input.region,
                                bucketName: input.bucketName,
                                prefix: input.prefix,
                                forcePathStyle: input.forcePathStyle,
                                accessKeyId: input.accessKeyId,
                                secretAccessKeySealed: input.sealedSecret,
                                status: input.status,
                                cors: input.cors,
                                lifecycle: input.lifecycle,
                                retentionDays: input.retentionDays,
                                createdAt: now,
                                updatedAt: now,
                            })
                            .returning(SAFE_COLUMNS)
                        return created ?? null
                    })
                )
                if (row === null) {
                    return yield* Effect.fail(
                        new RuntimeConflict({
                            reason: 'The storage bucket row was not created',
                        })
                    )
                }
                return toStorageBucketRecord(row)
            })
        )
    }

    findById(id: string) {
        return wrap(
            'Failed to read the storage bucket',
            Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [row] = yield* db
                            .select(SAFE_COLUMNS)
                            .from(storageBuckets)
                            .where(eq(storageBuckets.id, id))
                            .limit(1)
                        return row === undefined
                            ? null
                            : toStorageBucketRecord(row)
                    })
                )
            })
        )
    }

    /** The only read that opens the sealed column, for backend I/O and rotation. */
    findByIdWithCredential(id: string) {
        return wrap(
            'Failed to read the storage bucket credential',
            Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [row] = yield* db
                            .select()
                            .from(storageBuckets)
                            .where(eq(storageBuckets.id, id))
                            .limit(1)
                        if (row === undefined) return null
                        return {
                            ...toStorageBucketRecord({
                                ...row,
                                hasSecret:
                                    row.secretAccessKeySealed.trim().length >
                                    0,
                            }),
                            sealedSecret: row.secretAccessKeySealed,
                            revokedAccessKeyIds: row.revokedAccessKeyIds,
                        }
                    })
                )
            })
        )
    }

    findByName(name: string) {
        return wrap(
            'Failed to read the storage bucket',
            Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [row] = yield* db
                            .select(SAFE_COLUMNS)
                            .from(storageBuckets)
                            .where(eq(storageBuckets.name, name))
                            .limit(1)
                        return row === undefined
                            ? null
                            : toStorageBucketRecord(row)
                    })
                )
            })
        )
    }

    /** The service's project; the bucket binding is checked against it. */
    findServiceProjectId(serviceId: string) {
        return wrap(
            'Failed to read the service project',
            Effect.gen({ self: this }, function* () {
                const peer =
                    this.peer ??
                    (yield* deploymentPeerReadsFromContext())
                const { services } = yield* peer.call(
                    'project',
                    projectInternalReadsContract,
                    (client) =>
                        client.serviceRefs({ ids: [serviceId], limit: 1 })
                )
                return (
                    services.find((row) => row.id === serviceId)?.projectId ??
                    null
                )
            })
        )
    }

    /** Used on a 409: another row may already own this backend bucket. */
    findByBackendBucket(endpoint: string, bucketName: string) {
        return wrap(
            'Failed to read the owning storage bucket',
            Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [row] = yield* db
                            .select(SAFE_COLUMNS)
                            .from(storageBuckets)
                            .where(
                                and(
                                    eq(storageBuckets.endpoint, endpoint),
                                    eq(storageBuckets.bucketName, bucketName)
                                )
                            )
                            .limit(1)
                        return row === undefined
                            ? null
                            : toStorageBucketRecord(row)
                    })
                )
            })
        )
    }

    list(filter: StorageBucketListFilter) {
        return wrap(
            'Failed to list storage buckets',
            Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const conditions: SQL[] = []
                        if (filter.projectId !== undefined) {
                            conditions.push(
                                eq(storageBuckets.projectId, filter.projectId)
                            )
                        }
                        if (filter.status !== undefined) {
                            conditions.push(
                                eq(storageBuckets.status, filter.status)
                            )
                        }
                        if (filter.name !== undefined) {
                            conditions.push(
                                ilike(storageBuckets.name, `%${filter.name}%`)
                            )
                        }
                        const where =
                            conditions.length === 0
                                ? sql`true`
                                : and(...conditions)
                        const rows = yield* db
                            .select(SAFE_COLUMNS)
                            .from(storageBuckets)
                            .where(where)
                            .orderBy(desc(storageBuckets.createdAt))
                            .limit(filter.limit)
                            .offset(filter.offset)
                        const [count] = yield* db
                            .select({
                                total: sql<number>`count(*)::int`,
                            })
                            .from(storageBuckets)
                            .where(where)
                        return {
                            data: rows.map(toStorageBucketRecord),
                            total: count?.total ?? 0,
                        }
                    })
                )
            })
        )
    }

    update(id: string, patch: StorageBucketUpdate) {
        return wrap(
            'Failed to update the storage bucket',
            Effect.gen(function* () {
                const database = yield* DatabasePort
                const set: Partial<typeof storageBuckets.$inferInsert> = {
                    updatedAt: new Date(),
                }
                if (patch.accessKeyId !== undefined)
                    set.accessKeyId = patch.accessKeyId
                if (patch.sealedSecret !== undefined)
                    set.secretAccessKeySealed = patch.sealedSecret
                if (patch.revokedAccessKeyIds !== undefined)
                    set.revokedAccessKeyIds = [...patch.revokedAccessKeyIds]
                if (patch.status !== undefined) set.status = patch.status
                if (patch.cors !== undefined) set.cors = patch.cors
                if (patch.lifecycle !== undefined)
                    set.lifecycle = patch.lifecycle
                if (patch.retentionDays !== undefined)
                    set.retentionDays = patch.retentionDays
                if (patch.lastError !== undefined)
                    set.lastError = patch.lastError

                const row = yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [updated] = yield* db
                            .update(storageBuckets)
                            .set(set)
                            .where(eq(storageBuckets.id, id))
                            .returning(SAFE_COLUMNS)
                        return updated ?? null
                    })
                )
                if (row === null) {
                    return yield* Effect.fail(
                        new RuntimeNotFound({
                            reason: `Storage bucket "${id}" was not found`,
                        })
                    )
                }
                return toStorageBucketRecord(row)
            })
        )
    }

    /** Totals on the row plus one history sample, in one transaction. */
    recordUsage(
        id: string,
        usage: {
            readonly sizeBytes: number
            readonly objectCount: number
            readonly measuredAt: Date
        }
    ) {
        return wrap(
            'Failed to record storage bucket usage',
            Effect.gen(function* () {
                const database = yield* DatabasePort
                const row = yield* databaseTransaction(database, (tx) =>
                    Effect.gen(function* () {
                        const [updated] = yield* tx
                            .update(storageBuckets)
                            .set({
                                sizeBytes: usage.sizeBytes,
                                objectCount: usage.objectCount,
                                lastMeasuredAt: usage.measuredAt,
                                updatedAt: new Date(),
                            })
                            .where(eq(storageBuckets.id, id))
                            .returning(SAFE_COLUMNS)
                        if (updated === undefined) return null
                        yield* tx.insert(storageBucketUsageSamples).values({
                            id: randomUUID(),
                            bucketId: id,
                            measuredAt: usage.measuredAt,
                            sizeBytes: usage.sizeBytes,
                            objectCount: usage.objectCount,
                        })
                        return updated
                    })
                )
                if (row === null) {
                    return yield* Effect.fail(
                        new RuntimeNotFound({
                            reason: `Storage bucket "${id}" was not found`,
                        })
                    )
                }
                return toStorageBucketRecord(row)
            })
        )
    }

    listUsageSamples(bucketId: string, limit: number) {
        return wrap(
            'Failed to read storage bucket usage samples',
            Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
                            .select({
                                measuredAt:
                                    storageBucketUsageSamples.measuredAt,
                                sizeBytes: storageBucketUsageSamples.sizeBytes,
                                objectCount:
                                    storageBucketUsageSamples.objectCount,
                            })
                            .from(storageBucketUsageSamples)
                            .where(
                                eq(
                                    storageBucketUsageSamples.bucketId,
                                    bucketId
                                )
                            )
                            .orderBy(
                                desc(storageBucketUsageSamples.measuredAt)
                            )
                            .limit(limit)
                        return rows.map((row) => ({
                            measuredAt: row.measuredAt,
                            sizeBytes: row.sizeBytes,
                            objectCount: row.objectCount,
                        }))
                    })
                )
            })
        )
    }

    /** Rows a metering sweep may visit: everything not mid-provision or mid-delete. */
    measurementCandidates(limit: number) {
        return wrap(
            'Failed to read storage bucket measurement candidates',
            Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
                            .select()
                            .from(storageBuckets)
                            .where(
                                sql`${storageBuckets.status} in ('ready', 'degraded')`
                            )
                            .orderBy(desc(storageBuckets.updatedAt))
                            .limit(limit)
                        return rows.map((row) => ({
                            ...toStorageBucketRecord({
                                ...row,
                                hasSecret:
                                    row.secretAccessKeySealed.trim().length >
                                    0,
                            }),
                            sealedSecret: row.secretAccessKeySealed,
                            revokedAccessKeyIds: row.revokedAccessKeyIds,
                        }))
                    })
                )
            })
        )
    }

    remove(id: string) {
        return wrap(
            'Failed to remove the storage bucket row',
            Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [row] = yield* db
                            .delete(storageBuckets)
                            .where(eq(storageBuckets.id, id))
                            .returning({ id: storageBuckets.id })
                        return row !== undefined
                    })
                )
            })
        )
    }
}

export class StorageBucketRepository extends Context.Service<
    StorageBucketRepository,
    StorageBucketRepositoryShape
>()('runtime/StorageBucketRepository') {
    static readonly live: StorageBucketRepositoryShape =
        new StorageBucketRepositoryImpl()
}
