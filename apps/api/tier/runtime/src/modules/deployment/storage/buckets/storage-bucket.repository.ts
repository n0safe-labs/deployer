import { randomUUID } from 'node:crypto'

import {
    and,
    desc,
    eq,
    gt,
    ilike,
    isNull,
    lte,
    or,
    sql,
    type SQL,
} from 'drizzle-orm'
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
    storageBucketMeasureRuns as measureRunsTable,
    storageBucketMeasureState as measureStateTable,
    type StorageBucketMeasureFailure as StoredMeasureFailure,
    type StorageBucketMeasureRunStatus,
    type StorageBucketMeasureTrigger,
} from '@deployer/schema/global/platform/storage-bucket-measure'
import { services } from '@deployer/schema/global/project/deployment'

import { RuntimeDb } from '../../../../core/database/runtime-db'
import {
    RuntimeConflict,
    RuntimeNotFound,
} from '../../../../core/runtime.errors'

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
    readonly lastMeasureTruncated: boolean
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
    readonly truncated: boolean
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

export type StorageBucketMeasurementCandidate = StorageBucketCredentialRecord

export type StorageBucketMeasureFailureRecord = {
    readonly bucketId: string
    readonly reason: string
}

export type StorageBucketMeasureRunRecord = {
    readonly id: string
    readonly trigger: StorageBucketMeasureTrigger
    readonly status: StorageBucketMeasureRunStatus
    readonly measured: number
    readonly failed: StorageBucketMeasureFailureRecord[]
    readonly truncated: boolean
    readonly error: string | null
    readonly actorId: string | null
    readonly startedAt: Date
    readonly finishedAt: Date | null
}

export type StorageBucketMeasureLeaseRecord = {
    readonly owner: string | null
    readonly expiresAt: Date | null
}

export type ClaimMeasureLeaseResult =
    | { readonly acquired: true; readonly expiresAt: Date }
    | {
          readonly acquired: false
          readonly owner: string | null
          readonly expiresAt: Date | null
      }

/** Deterministic sweep order: unmeasured first, then oldest measurement. */
export function measurementCandidateOrder(): SQL[] {
    return [
        sql`${storageBuckets.lastMeasuredAt} ASC NULLS FIRST`,
        sql`${storageBuckets.createdAt} ASC`,
        sql`${storageBuckets.id} ASC`,
    ]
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
    lastMeasureTruncated: storageBuckets.lastMeasureTruncated,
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
    readonly lastMeasureTruncated: boolean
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
        lastMeasureTruncated: row.lastMeasureTruncated ?? false,
        lastError: row.lastError ?? null,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    }
}

export class StorageBucketRepositoryImpl {
    insert(input: StorageBucketInsert) {
        return wrap(
            'Failed to create the storage bucket row',
            Effect.gen(function* () {
                const database = yield* RuntimeDb
                const now = new Date()
                const row = yield* database.use(async (db) => {
                    const [created] = await db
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
                const database = yield* RuntimeDb
                return yield* database.use(async (db) => {
                    const [row] = await db
                        .select(SAFE_COLUMNS)
                        .from(storageBuckets)
                        .where(eq(storageBuckets.id, id))
                        .limit(1)
                    return row === undefined ? null : toStorageBucketRecord(row)
                })
            })
        )
    }

    /** The only read that opens the sealed column, for backend I/O and rotation. */
    findByIdWithCredential(id: string) {
        return wrap(
            'Failed to read the storage bucket credential',
            Effect.gen(function* () {
                const database = yield* RuntimeDb
                return yield* database.use(async (db) => {
                    const [row] = await db
                        .select()
                        .from(storageBuckets)
                        .where(eq(storageBuckets.id, id))
                        .limit(1)
                    if (row === undefined) return null
                    return {
                        ...toStorageBucketRecord({
                            ...row,
                            hasSecret:
                                row.secretAccessKeySealed.trim().length > 0,
                        }),
                        sealedSecret: row.secretAccessKeySealed,
                        revokedAccessKeyIds: row.revokedAccessKeyIds,
                    }
                })
            })
        )
    }

    findByName(name: string) {
        return wrap(
            'Failed to read the storage bucket',
            Effect.gen(function* () {
                const database = yield* RuntimeDb
                return yield* database.use(async (db) => {
                    const [row] = await db
                        .select(SAFE_COLUMNS)
                        .from(storageBuckets)
                        .where(eq(storageBuckets.name, name))
                        .limit(1)
                    return row === undefined ? null : toStorageBucketRecord(row)
                })
            })
        )
    }

    /** The service's project; the bucket binding is checked against it. */
    findServiceProjectId(serviceId: string) {
        return wrap(
            'Failed to read the service project',
            Effect.gen(function* () {
                const database = yield* RuntimeDb
                return yield* database.use(async (db) => {
                    const [row] = await db
                        .select({ projectId: services.projectId })
                        .from(services)
                        .where(eq(services.id, serviceId))
                        .limit(1)
                    return row?.projectId ?? null
                })
            })
        )
    }

    /** Used on a 409: another row may already own this backend bucket. */
    findByBackendBucket(endpoint: string, bucketName: string) {
        return wrap(
            'Failed to read the owning storage bucket',
            Effect.gen(function* () {
                const database = yield* RuntimeDb
                return yield* database.use(async (db) => {
                    const [row] = await db
                        .select(SAFE_COLUMNS)
                        .from(storageBuckets)
                        .where(
                            and(
                                eq(storageBuckets.endpoint, endpoint),
                                eq(storageBuckets.bucketName, bucketName)
                            )
                        )
                        .limit(1)
                    return row === undefined ? null : toStorageBucketRecord(row)
                })
            })
        )
    }

    list(filter: StorageBucketListFilter) {
        return wrap(
            'Failed to list storage buckets',
            Effect.gen(function* () {
                const database = yield* RuntimeDb
                return yield* database.use(async (db) => {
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
                        conditions.length === 0 ? sql`true` : and(...conditions)
                    const rows = await db
                        .select(SAFE_COLUMNS)
                        .from(storageBuckets)
                        .where(where)
                        .orderBy(desc(storageBuckets.createdAt))
                        .limit(filter.limit)
                        .offset(filter.offset)
                    const [count] = await db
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
            })
        )
    }

    update(id: string, patch: StorageBucketUpdate) {
        return wrap(
            'Failed to update the storage bucket',
            Effect.gen(function* () {
                const database = yield* RuntimeDb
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

                const row = yield* database.use(async (db) => {
                    const [updated] = await db
                        .update(storageBuckets)
                        .set(set)
                        .where(eq(storageBuckets.id, id))
                        .returning(SAFE_COLUMNS)
                    return updated ?? null
                })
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
            readonly truncated: boolean
        }
    ) {
        return wrap(
            'Failed to record storage bucket usage',
            Effect.gen(function* () {
                const database = yield* RuntimeDb
                const row = yield* database.use(async (db) =>
                    db.transaction(async (tx) => {
                        const [updated] = await tx
                            .update(storageBuckets)
                            .set({
                                sizeBytes: usage.sizeBytes,
                                objectCount: usage.objectCount,
                                lastMeasuredAt: usage.measuredAt,
                                lastMeasureTruncated: usage.truncated,
                                updatedAt: new Date(),
                            })
                            .where(eq(storageBuckets.id, id))
                            .returning(SAFE_COLUMNS)
                        if (updated === undefined) return null
                        await tx.insert(storageBucketUsageSamples).values({
                            id: randomUUID(),
                            bucketId: id,
                            measuredAt: usage.measuredAt,
                            sizeBytes: usage.sizeBytes,
                            objectCount: usage.objectCount,
                            truncated: usage.truncated,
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
                const database = yield* RuntimeDb
                return yield* database.use(async (db) => {
                    const rows = await db
                        .select({
                            measuredAt: storageBucketUsageSamples.measuredAt,
                            sizeBytes: storageBucketUsageSamples.sizeBytes,
                            objectCount: storageBucketUsageSamples.objectCount,
                            truncated: storageBucketUsageSamples.truncated,
                        })
                        .from(storageBucketUsageSamples)
                        .where(eq(storageBucketUsageSamples.bucketId, bucketId))
                        .orderBy(desc(storageBucketUsageSamples.measuredAt))
                        .limit(limit)
                    return rows.map((row) => ({
                        measuredAt: row.measuredAt,
                        sizeBytes: row.sizeBytes,
                        objectCount: row.objectCount,
                        truncated: row.truncated,
                    }))
                })
            })
        )
    }

    /** Rows a metering sweep may visit: everything not mid-provision or mid-delete. */
    measurementCandidates(limit: number) {
        return wrap(
            'Failed to read storage bucket measurement candidates',
            Effect.gen(function* () {
                const database = yield* RuntimeDb
                return yield* database.use(async (db) => {
                    const rows = await db
                        .select()
                        .from(storageBuckets)
                        .where(
                            sql`${storageBuckets.status} in ('ready', 'degraded')`
                        )
                        .orderBy(...measurementCandidateOrder())
                        .limit(limit)
                    return rows.map((row) => ({
                        ...toStorageBucketRecord({
                            ...row,
                            hasSecret:
                                row.secretAccessKeySealed.trim().length > 0,
                        }),
                        sealedSecret: row.secretAccessKeySealed,
                        revokedAccessKeyIds: row.revokedAccessKeyIds,
                    }))
                })
            })
        )
    }

    remove(id: string) {
        return wrap(
            'Failed to remove the storage bucket row',
            Effect.gen(function* () {
                const database = yield* RuntimeDb
                return yield* database.use(async (db) => {
                    const [row] = await db
                        .delete(storageBuckets)
                        .where(eq(storageBuckets.id, id))
                        .returning({ id: storageBuckets.id })
                    return row !== undefined
                })
            })
        )
    }

    // ── Measure-all run ledger and singleton lease ──────────────────────────

    /**
     * Atomically claim the singleton sweep lease. One conditional upsert: a
     * missing state row or an expired/unowned lease is replaced, while a live
     * lease returns the current holder instead of taking it over.
     */
    claimMeasureLease(owner: string, now: Date, leaseMs: number) {
        return wrap(
            'Failed to claim the storage measurement lease',
            Effect.gen(function* () {
                const database = yield* RuntimeDb
                const expiresAt = new Date(now.getTime() + leaseMs)
                return yield* database.use(async (db) => {
                    const [claimed] = await db
                        .insert(measureStateTable)
                        .values({
                            id: 'global',
                            leaseOwner: owner,
                            leaseExpiresAt: expiresAt,
                            updatedAt: now,
                        })
                        .onConflictDoUpdate({
                            target: measureStateTable.id,
                            set: {
                                leaseOwner: owner,
                                leaseExpiresAt: expiresAt,
                                updatedAt: now,
                            },
                            where: or(
                                isNull(measureStateTable.leaseOwner),
                                lte(measureStateTable.leaseExpiresAt, now)
                            ),
                        })
                        .returning({
                            leaseOwner: measureStateTable.leaseOwner,
                        })
                    if (claimed !== undefined) {
                        return {
                            acquired: true as const,
                            expiresAt,
                        }
                    }
                    const [current] = await db
                        .select({
                            leaseOwner: measureStateTable.leaseOwner,
                            leaseExpiresAt: measureStateTable.leaseExpiresAt,
                        })
                        .from(measureStateTable)
                        .where(eq(measureStateTable.id, 'global'))
                        .limit(1)
                    return {
                        acquired: false as const,
                        owner: current?.leaseOwner ?? null,
                        expiresAt: current?.leaseExpiresAt ?? null,
                    }
                })
            })
        )
    }

    /**
     * Extend a still-live lease only when this owner still holds it. Returns the
     * new expiry, or null when ownership was lost/expired (the sweep must abort).
     */
    renewMeasureLease(owner: string, now: Date, leaseMs: number) {
        return wrap(
            'Failed to renew the storage measurement lease',
            Effect.gen(function* () {
                const database = yield* RuntimeDb
                const expiresAt = new Date(now.getTime() + leaseMs)
                return yield* database.use(async (db) => {
                    const [row] = await db
                        .update(measureStateTable)
                        .set({ leaseExpiresAt: expiresAt, updatedAt: now })
                        .where(
                            and(
                                eq(measureStateTable.id, 'global'),
                                eq(measureStateTable.leaseOwner, owner),
                                gt(measureStateTable.leaseExpiresAt, now)
                            )
                        )
                        .returning({
                            leaseExpiresAt: measureStateTable.leaseExpiresAt,
                        })
                    return row?.leaseExpiresAt ?? null
                })
            })
        )
    }

    /** Release only the lease this owner holds; a stale holder cannot clear a new lease. */
    releaseMeasureLease(owner: string, now = new Date()) {
        return wrap(
            'Failed to release the storage measurement lease',
            Effect.gen(function* () {
                const database = yield* RuntimeDb
                return yield* database.use(async (db) => {
                    const rows = await db
                        .update(measureStateTable)
                        .set({
                            leaseOwner: null,
                            leaseExpiresAt: null,
                            updatedAt: now,
                        })
                        .where(
                            and(
                                eq(measureStateTable.id, 'global'),
                                eq(measureStateTable.leaseOwner, owner)
                            )
                        )
                        .returning({ id: measureStateTable.id })
                    return rows.length > 0
                })
            })
        )
    }

    getMeasureState() {
        return wrap(
            'Failed to read the storage measurement lease state',
            Effect.gen(function* () {
                const database = yield* RuntimeDb
                return yield* database.use(async (db) => {
                    const [row] = await db
                        .select({
                            leaseOwner: measureStateTable.leaseOwner,
                            leaseExpiresAt: measureStateTable.leaseExpiresAt,
                        })
                        .from(measureStateTable)
                        .where(eq(measureStateTable.id, 'global'))
                        .limit(1)
                    return {
                        owner: row?.leaseOwner ?? null,
                        expiresAt: row?.leaseExpiresAt ?? null,
                    }
                })
            })
        )
    }

    createMeasureRun(input: {
        readonly trigger: StorageBucketMeasureTrigger
        readonly actorId: string | null
        readonly startedAt: Date
    }) {
        return wrap(
            'Failed to create the storage measurement run',
            Effect.gen(function* () {
                const database = yield* RuntimeDb
                const row = yield* database.use(async (db) => {
                    const [created] = await db
                        .insert(measureRunsTable)
                        .values({
                            id: randomUUID(),
                            trigger: input.trigger,
                            status: 'running',
                            measured: 0,
                            failed: [],
                            truncated: false,
                            error: null,
                            actorId: input.actorId,
                            startedAt: input.startedAt,
                            finishedAt: null,
                        })
                        .returning()
                    if (created === undefined) {
                        throw new Error('measure run insert returned no row')
                    }
                    return toMeasureRunRecord(created)
                })
                return row
            })
        )
    }

    finishMeasureRun(
        id: string,
        input: {
            readonly status: Exclude<StorageBucketMeasureRunStatus, 'running'>
            readonly measured: number
            readonly failed: readonly StorageBucketMeasureFailureRecord[]
            readonly truncated: boolean
            readonly error: string | null
            readonly finishedAt: Date
        }
    ) {
        return wrap(
            'Failed to finish the storage measurement run',
            Effect.gen(function* () {
                const database = yield* RuntimeDb
                const row = yield* database.use(async (db) => {
                    const [updated] = await db
                        .update(measureRunsTable)
                        .set({
                            status: input.status,
                            measured: input.measured,
                            failed: [...input.failed],
                            truncated: input.truncated,
                            error: input.error,
                            finishedAt: input.finishedAt,
                        })
                        .where(eq(measureRunsTable.id, id))
                        .returning()
                    return updated ?? null
                })
                if (row === null) {
                    return yield* Effect.fail(
                        new RuntimeNotFound({
                            reason: `Storage measurement run "${id}" was not found`,
                        })
                    )
                }
                return toMeasureRunRecord(row)
            })
        )
    }

    listMeasureRuns(limit: number) {
        return wrap(
            'Failed to list storage measurement runs',
            Effect.gen(function* () {
                const database = yield* RuntimeDb
                const rows = yield* database.use(async (db) =>
                    db
                        .select()
                        .from(measureRunsTable)
                        .orderBy(desc(measureRunsTable.startedAt))
                        .limit(limit)
                )
                return rows.map(toMeasureRunRecord)
            })
        )
    }
}

function toMeasureRunRecord(row: {
    readonly id: string
    readonly trigger: StorageBucketMeasureTrigger
    readonly status: StorageBucketMeasureRunStatus
    readonly measured: number
    readonly failed: readonly StoredMeasureFailure[]
    readonly truncated: boolean
    readonly error: string | null
    readonly actorId: string | null
    readonly startedAt: Date
    readonly finishedAt: Date | null
}): StorageBucketMeasureRunRecord {
    return {
        id: row.id,
        trigger: row.trigger,
        status: row.status,
        measured: row.measured,
        failed: (row.failed ?? []).map((failure) => ({
            bucketId: failure.bucketId,
            reason: failure.reason,
        })),
        truncated: row.truncated,
        error: row.error,
        actorId: row.actorId,
        startedAt: row.startedAt,
        finishedAt: row.finishedAt,
    }
}

export class StorageBucketRepository extends Context.Service<
    StorageBucketRepository,
    StorageBucketRepositoryShape
>()('runtime/StorageBucketRepository') {
    static readonly live: StorageBucketRepositoryShape =
        new StorageBucketRepositoryImpl()
}
