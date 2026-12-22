import {
    type SQL,
    and,
    asc,
    desc,
    eq,
    inArray,
    isNull,
    lte,
    or,
    sql,
} from 'drizzle-orm'
import { Effect } from 'effect'

import {
    auditSiemCheckpoints,
    auditSiemDeliveries,
    auditSiemSinks,
    type AuditSiemCheckpointRow,
    type AuditSiemDeliveryRow,
    type AuditSiemSinkRow,
} from '@deployer/schema/global/platform/audit-siem-sink'
import type {
    GlobalDatabase,
    GlobalTransaction,
} from '@deployer/shared/core/modules/database/global/global-database/global-database.service'
import {
    DatabasePort,
    storage,
} from '@deployer/shared/core/modules/database/storage'

import {
    type AuditSiemClaim,
    type AuditSiemCheckpointRecord,
    type AuditSiemDeliveryRecord,
    type AuditSiemNewDelivery,
    type AuditSiemNewSink,
    type AuditSiemRepositoryShape,
    type AuditSiemSinkCredentialRecord,
    type AuditSiemSinkPatch,
    type AuditSiemSinkRecord,
    type AuditSiemVisibility,
} from './audit-stream.port'

const sinkViewColumns = {
    id: auditSiemSinks.id,
    organizationId: auditSiemSinks.organizationId,
    name: auditSiemSinks.name,
    kind: auditSiemSinks.kind,
    endpoint: auditSiemSinks.endpoint,
    config: auditSiemSinks.config,
    sources: auditSiemSinks.sources,
    actionPrefixes: auditSiemSinks.actionPrefixes,
    resourceTypePrefixes: auditSiemSinks.resourceTypePrefixes,
    hasCredential: sql<boolean>`${auditSiemSinks.credentialSealed} IS NOT NULL`,
    enabled: auditSiemSinks.enabled,
    retryMaxAttempts: auditSiemSinks.retryMaxAttempts,
    retryBackoffBaseMs: auditSiemSinks.retryBackoffBaseMs,
    retryBackoffMaxMs: auditSiemSinks.retryBackoffMaxMs,
    retryTimeoutMs: auditSiemSinks.retryTimeoutMs,
    batchSize: auditSiemSinks.batchSize,
    lastTestAt: auditSiemSinks.lastTestAt,
    lastTestStatus: auditSiemSinks.lastTestStatus,
    lastTestError: auditSiemSinks.lastTestError,
    createdBy: auditSiemSinks.createdBy,
    updatedBy: auditSiemSinks.updatedBy,
    rowVersion: auditSiemSinks.rowVersion,
    createdAt: auditSiemSinks.createdAt,
    updatedAt: auditSiemSinks.updatedAt,
} as const

type SinkViewRow = {
    readonly id: string
    readonly organizationId: string | null
    readonly name: string
    readonly kind: AuditSiemSinkRow['kind']
    readonly endpoint: string
    readonly config: AuditSiemSinkRow['config']
    readonly sources: AuditSiemSinkRow['sources']
    readonly actionPrefixes: AuditSiemSinkRow['actionPrefixes']
    readonly resourceTypePrefixes: AuditSiemSinkRow['resourceTypePrefixes']
    readonly hasCredential: boolean
    readonly enabled: boolean
    readonly retryMaxAttempts: number
    readonly retryBackoffBaseMs: number
    readonly retryBackoffMaxMs: number
    readonly retryTimeoutMs: number
    readonly batchSize: number
    readonly lastTestAt: Date | null
    readonly lastTestStatus: AuditSiemSinkRow['lastTestStatus']
    readonly lastTestError: string | null
    readonly createdBy: string | null
    readonly updatedBy: string | null
    readonly rowVersion: number
    readonly createdAt: Date
    readonly updatedAt: Date
}

function toSinkRecord(row: SinkViewRow): AuditSiemSinkRecord {
    return {
        id: row.id,
        organizationId: row.organizationId,
        name: row.name,
        kind: row.kind,
        endpoint: row.endpoint,
        config: row.config,
        sources: row.sources,
        actionPrefixes: row.actionPrefixes,
        resourceTypePrefixes: row.resourceTypePrefixes,
        hasCredential: row.hasCredential,
        enabled: row.enabled,
        retryPolicy: {
            maxAttempts: row.retryMaxAttempts,
            backoffBaseMs: row.retryBackoffBaseMs,
            backoffMaxMs: row.retryBackoffMaxMs,
            timeoutMs: row.retryTimeoutMs,
        },
        batchSize: row.batchSize,
        lastTestAt: row.lastTestAt,
        lastTestStatus: row.lastTestStatus,
        lastTestError: row.lastTestError,
        createdBy: row.createdBy,
        updatedBy: row.updatedBy,
        rowVersion: row.rowVersion,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    }
}

function toCheckpointRecord(
    row: AuditSiemCheckpointRow
): AuditSiemCheckpointRecord {
    return {
        sinkId: row.sinkId,
        source: row.source,
        lastDeliveredId: row.lastDeliveredId,
        lastDeliveredAt: row.lastDeliveredAt,
        leaseOwner: row.leaseOwner,
        leaseExpiresAt: row.leaseExpiresAt,
        nextAttemptAt: row.nextAttemptAt,
        consecutiveFailures: row.consecutiveFailures,
        lastAttemptAt: row.lastAttemptAt,
        lastAttemptStatus: row.lastAttemptStatus,
        lastHttpStatus: row.lastHttpStatus,
        lastError: row.lastError,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    }
}

function toDeliveryRecord(row: AuditSiemDeliveryRow): AuditSiemDeliveryRecord {
    return {
        id: row.id,
        sinkId: row.sinkId,
        source: row.source,
        batchKey: row.batchKey,
        firstEventId: row.firstEventId,
        lastEventId: row.lastEventId,
        eventCount: row.eventCount,
        attempt: row.attempt,
        status: row.status,
        httpStatus: row.httpStatus,
        error: row.error,
        startedAt: row.startedAt,
        finishedAt: row.finishedAt,
        deliveredAt: row.deliveredAt,
        createdAt: row.createdAt,
    }
}

function clampLimit(value: number, fallback = 50): number {
    if (!Number.isFinite(value)) return fallback
    return Math.min(Math.max(Math.trunc(value), 1), 200)
}

function deliveryValues(
    sinkId: string,
    delivery: AuditSiemNewDelivery
): typeof auditSiemDeliveries.$inferInsert {
    return {
        sinkId,
        source: delivery.source,
        batchKey: delivery.batchKey,
        firstEventId: delivery.firstEventId,
        lastEventId: delivery.lastEventId,
        eventCount: delivery.eventCount,
        attempt: delivery.attempt,
        status: delivery.status,
        httpStatus: delivery.httpStatus,
        error: delivery.error,
        startedAt: delivery.startedAt,
        finishedAt: delivery.finishedAt,
        deliveredAt: delivery.deliveredAt,
    }
}

function patchValues(patch: AuditSiemSinkPatch) {
    return {
        ...(patch.name === undefined ? {} : { name: patch.name }),
        ...(patch.endpoint === undefined ? {} : { endpoint: patch.endpoint }),
        ...(patch.config === undefined ? {} : { config: patch.config }),
        ...(patch.sources === undefined ? {} : { sources: [...patch.sources] }),
        ...(patch.actionPrefixes === undefined
            ? {}
            : { actionPrefixes: [...patch.actionPrefixes] }),
        ...(patch.resourceTypePrefixes === undefined
            ? {}
            : { resourceTypePrefixes: [...patch.resourceTypePrefixes] }),
        ...(patch.retryPolicy === undefined
            ? {}
            : {
                  retryMaxAttempts: patch.retryPolicy.maxAttempts,
                  retryBackoffBaseMs: patch.retryPolicy.backoffBaseMs,
                  retryBackoffMaxMs: patch.retryPolicy.backoffMaxMs,
                  retryTimeoutMs: patch.retryPolicy.timeoutMs,
              }),
        ...(patch.batchSize === undefined
            ? {}
            : { batchSize: patch.batchSize }),
        ...(patch.resetTest === true
            ? {
                  lastTestAt: null,
                  lastTestStatus: null,
                  lastTestError: null,
              }
            : {}),
        updatedBy: patch.updatedBy,
        updatedAt: new Date(),
    }
}

async function selectSinkViewById(
    db: GlobalDatabase | GlobalTransaction,
    id: string
): Promise<SinkViewRow | null> {
    const rows = await db
        .select(sinkViewColumns)
        .from(auditSiemSinks)
        .where(eq(auditSiemSinks.id, id))
        .limit(1)
    return rows[0] ?? null
}

class AuditSiemRepositoryImpl implements AuditSiemRepositoryShape {
    listSinks(
        visibility: AuditSiemVisibility
    ): ReturnType<AuditSiemRepositoryShape['listSinks']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const rows = yield* storage(database, (db) => {
                const conditions: SQL[] = []
                if (!visibility.superAdmin) {
                    conditions.push(
                        visibility.organizationIds.length === 0
                            ? isNull(auditSiemSinks.organizationId)
                            : (or(
                                  isNull(auditSiemSinks.organizationId),
                                  inArray(auditSiemSinks.organizationId, [
                                      ...visibility.organizationIds,
                                  ])
                              ) ?? sql`false`)
                    )
                }
                if (visibility.kind !== undefined) {
                    conditions.push(eq(auditSiemSinks.kind, visibility.kind))
                }
                if (visibility.enabled !== undefined) {
                    conditions.push(
                        eq(auditSiemSinks.enabled, visibility.enabled)
                    )
                }
                const query = db
                    .select(sinkViewColumns)
                    .from(auditSiemSinks)
                    .orderBy(
                        asc(auditSiemSinks.organizationId),
                        asc(auditSiemSinks.name)
                    )
                return conditions.length === 0
                    ? query
                    : query.where(and(...conditions))
            })
            return (rows as SinkViewRow[]).map(toSinkRecord)
        })
    }

    findSinkById(
        id: string
    ): ReturnType<AuditSiemRepositoryShape['findSinkById']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const row = yield* storage(database, (db) =>
                selectSinkViewById(db, id)
            )
            return row === null ? null : toSinkRecord(row)
        })
    }

    findSinkCredentialById(
        id: string
    ): ReturnType<AuditSiemRepositoryShape['findSinkCredentialById']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async (db) => {
                const rows = await db
                    .select({
                        ...sinkViewColumns,
                        credentialSealed: auditSiemSinks.credentialSealed,
                    })
                    .from(auditSiemSinks)
                    .where(eq(auditSiemSinks.id, id))
                    .limit(1)
                const row = rows[0]
                if (row === undefined) return null
                const record: AuditSiemSinkCredentialRecord = {
                    ...toSinkRecord(row),
                    credential: row.credentialSealed ?? null,
                }
                return record
            })
        })
    }

    findSinkByName(
        organizationId: string | null,
        name: string,
        excludeId?: string
    ): ReturnType<AuditSiemRepositoryShape['findSinkByName']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const row = yield* storage(database, async (db) => {
                const conditions = [
                    organizationId === null
                        ? isNull(auditSiemSinks.organizationId)
                        : eq(auditSiemSinks.organizationId, organizationId),
                    eq(auditSiemSinks.name, name),
                ]
                if (excludeId !== undefined) {
                    conditions.push(sql`${auditSiemSinks.id} <> ${excludeId}`)
                }
                const rows = await db
                    .select(sinkViewColumns)
                    .from(auditSiemSinks)
                    .where(and(...conditions))
                    .limit(1)
                return rows[0] ?? null
            })
            return row === null ? null : toSinkRecord(row)
        })
    }

    insertSink(
        input: AuditSiemNewSink
    ): ReturnType<AuditSiemRepositoryShape['insertSink']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async (db) => {
                const inserted = await db
                    .insert(auditSiemSinks)
                    .values({
                        organizationId: input.organizationId,
                        name: input.name,
                        kind: input.kind,
                        endpoint: input.endpoint,
                        config: input.config,
                        sources: [...input.sources],
                        actionPrefixes: [...input.actionPrefixes],
                        resourceTypePrefixes: [...input.resourceTypePrefixes],
                        credentialSealed: input.credential,
                        retryMaxAttempts: input.retryPolicy.maxAttempts,
                        retryBackoffBaseMs: input.retryPolicy.backoffBaseMs,
                        retryBackoffMaxMs: input.retryPolicy.backoffMaxMs,
                        retryTimeoutMs: input.retryPolicy.timeoutMs,
                        batchSize: input.batchSize,
                        createdBy: input.createdBy,
                        updatedBy: input.createdBy,
                        createdAt: input.now,
                        updatedAt: input.now,
                    })
                    .returning({ id: auditSiemSinks.id })
                const id = inserted[0]?.id
                if (id === undefined) {
                    throw new Error('audit_siem_sinks insert returned no row')
                }
                const row = await selectSinkViewById(db, id)
                if (row === null) {
                    throw new Error(
                        'audit_siem_sinks insert could not be read back'
                    )
                }
                return toSinkRecord(row)
            })
        })
    }

    updateSink(input: {
        readonly id: string
        readonly expectedRowVersion: number
        readonly patch: AuditSiemSinkPatch
    }): ReturnType<AuditSiemRepositoryShape['updateSink']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const row = yield* storage(database, async (db) => {
                const updated = await db
                    .update(auditSiemSinks)
                    .set({
                        ...patchValues(input.patch),
                        rowVersion: sql`${auditSiemSinks.rowVersion} + 1`,
                    })
                    .where(
                        and(
                            eq(auditSiemSinks.id, input.id),
                            eq(
                                auditSiemSinks.rowVersion,
                                input.expectedRowVersion
                            )
                        )
                    )
                    .returning({ id: auditSiemSinks.id })
                if (updated.length === 0) return null
                return selectSinkViewById(db, input.id)
            })
            return row === null ? null : toSinkRecord(row)
        })
    }

    setSinkEnabled(input: {
        readonly id: string
        readonly enabled: boolean
        readonly expectedRowVersion: number
        readonly updatedBy: string
        readonly now: Date
    }): ReturnType<AuditSiemRepositoryShape['setSinkEnabled']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const row = yield* storage(database, async (db) =>
                db.transaction(async (tx) => {
                    const updated = await tx
                        .update(auditSiemSinks)
                        .set({
                            enabled: input.enabled,
                            updatedBy: input.updatedBy,
                            updatedAt: input.now,
                            rowVersion: sql`${auditSiemSinks.rowVersion} + 1`,
                        })
                        .where(
                            and(
                                eq(auditSiemSinks.id, input.id),
                                eq(
                                    auditSiemSinks.rowVersion,
                                    input.expectedRowVersion
                                )
                            )
                        )
                        .returning({ id: auditSiemSinks.id })
                    if (updated.length === 0) return null
                    if (input.enabled) {
                        await tx
                            .update(auditSiemCheckpoints)
                            .set({
                                nextAttemptAt: input.now,
                                updatedAt: input.now,
                            })
                            .where(eq(auditSiemCheckpoints.sinkId, input.id))
                    }
                    return selectSinkViewById(tx, input.id)
                })
            )
            return row === null ? null : toSinkRecord(row)
        })
    }

    deleteSink(input: {
        readonly id: string
        readonly expectedRowVersion: number
    }): ReturnType<AuditSiemRepositoryShape['deleteSink']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const deleted = yield* storage(database, (db) =>
                db
                    .delete(auditSiemSinks)
                    .where(
                        and(
                            eq(auditSiemSinks.id, input.id),
                            eq(
                                auditSiemSinks.rowVersion,
                                input.expectedRowVersion
                            )
                        )
                    )
                    .returning({ id: auditSiemSinks.id })
            )
            return deleted.length > 0
        })
    }

    setSinkTestResult(input: {
        readonly id: string
        readonly expectedRowVersion: number
        readonly status: 'ok' | 'failed'
        readonly testedAt: Date
        readonly error: string | null
        readonly updatedBy: string
    }): ReturnType<AuditSiemRepositoryShape['setSinkTestResult']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const row = yield* storage(database, async (db) => {
                const updated = await db
                    .update(auditSiemSinks)
                    .set({
                        lastTestAt: input.testedAt,
                        lastTestStatus: input.status,
                        lastTestError: input.error,
                        updatedBy: input.updatedBy,
                        updatedAt: input.testedAt,
                        rowVersion: sql`${auditSiemSinks.rowVersion} + 1`,
                    })
                    .where(
                        and(
                            eq(auditSiemSinks.id, input.id),
                            eq(
                                auditSiemSinks.rowVersion,
                                input.expectedRowVersion
                            )
                        )
                    )
                    .returning({ id: auditSiemSinks.id })
                if (updated.length === 0) return null
                return selectSinkViewById(db, input.id)
            })
            return row === null ? null : toSinkRecord(row)
        })
    }

    rotateSinkCredential(input: {
        readonly id: string
        readonly expectedRowVersion: number
        readonly credential: string
        readonly updatedBy: string
        readonly now: Date
    }): ReturnType<AuditSiemRepositoryShape['rotateSinkCredential']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const row = yield* storage(database, async (db) => {
                const updated = await db
                    .update(auditSiemSinks)
                    .set({
                        credentialSealed: input.credential,
                        updatedBy: input.updatedBy,
                        updatedAt: input.now,
                        rowVersion: sql`${auditSiemSinks.rowVersion} + 1`,
                    })
                    .where(
                        and(
                            eq(auditSiemSinks.id, input.id),
                            eq(
                                auditSiemSinks.rowVersion,
                                input.expectedRowVersion
                            )
                        )
                    )
                    .returning({ id: auditSiemSinks.id })
                if (updated.length === 0) return null
                return selectSinkViewById(db, input.id)
            })
            return row === null ? null : toSinkRecord(row)
        })
    }

    ensureCheckpoints(
        sinkId: string,
        sources: readonly AuditSiemCheckpointRecord['source'][],
        now: Date
    ): ReturnType<AuditSiemRepositoryShape['ensureCheckpoints']> {
        return Effect.gen(function* () {
            if (sources.length === 0) return
            const database = yield* DatabasePort
            yield* storage(database, (db) =>
                db
                    .insert(auditSiemCheckpoints)
                    .values(
                        sources.map((source) => ({
                            sinkId,
                            source,
                            nextAttemptAt: now,
                            createdAt: now,
                            updatedAt: now,
                        }))
                    )
                    .onConflictDoNothing()
            )
        })
    }

    listCheckpoints(
        sinkId: string
    ): ReturnType<AuditSiemRepositoryShape['listCheckpoints']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const rows = yield* storage(database, (db) =>
                db
                    .select()
                    .from(auditSiemCheckpoints)
                    .where(eq(auditSiemCheckpoints.sinkId, sinkId))
                    .orderBy(asc(auditSiemCheckpoints.source))
            )
            return rows.map(toCheckpointRecord)
        })
    }

    claimDueCheckpoint(input: {
        readonly now: Date
        readonly leaseOwner: string
        readonly leaseExpiresAt: Date
    }): ReturnType<AuditSiemRepositoryShape['claimDueCheckpoint']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const claim = yield* storage(database, async (db) =>
                db.transaction(async (tx): Promise<AuditSiemClaim | null> => {
                    const candidates = await tx
                        .select({
                            sinkId: auditSiemCheckpoints.sinkId,
                            source: auditSiemCheckpoints.source,
                        })
                        .from(auditSiemCheckpoints)
                        .innerJoin(
                            auditSiemSinks,
                            eq(auditSiemSinks.id, auditSiemCheckpoints.sinkId)
                        )
                        .where(
                            and(
                                eq(auditSiemSinks.enabled, true),
                                lte(
                                    auditSiemCheckpoints.nextAttemptAt,
                                    input.now
                                ),
                                sql`${auditSiemSinks.sources} @> jsonb_build_array(${auditSiemCheckpoints.source})`,
                                or(
                                    isNull(auditSiemCheckpoints.leaseOwner),
                                    isNull(auditSiemCheckpoints.leaseExpiresAt),
                                    lte(
                                        auditSiemCheckpoints.leaseExpiresAt,
                                        input.now
                                    )
                                )
                            )
                        )
                        .orderBy(
                            asc(auditSiemCheckpoints.nextAttemptAt),
                            asc(auditSiemCheckpoints.sinkId),
                            asc(auditSiemCheckpoints.source)
                        )
                        .limit(1)
                        .for('update', {
                            of: auditSiemCheckpoints,
                            skipLocked: true,
                        })
                    const candidate = candidates[0]
                    if (candidate === undefined) return null
                    const updated = await tx
                        .update(auditSiemCheckpoints)
                        .set({
                            leaseOwner: input.leaseOwner,
                            leaseExpiresAt: input.leaseExpiresAt,
                            updatedAt: input.now,
                        })
                        .where(
                            and(
                                eq(
                                    auditSiemCheckpoints.sinkId,
                                    candidate.sinkId
                                ),
                                eq(
                                    auditSiemCheckpoints.source,
                                    candidate.source
                                )
                            )
                        )
                        .returning()
                    const checkpointRow = updated[0]
                    if (checkpointRow === undefined) return null
                    const sinkView = await selectSinkViewById(
                        tx,
                        candidate.sinkId
                    )
                    if (sinkView === null) return null
                    return {
                        sink: toSinkRecord(sinkView),
                        checkpoint: toCheckpointRecord(checkpointRow),
                    }
                })
            )
            return claim
        })
    }

    idleCheckpoint(input: {
        readonly sinkId: string
        readonly source: AuditSiemCheckpointRecord['source']
        readonly leaseOwner: string
        readonly nextAttemptAt: Date
        readonly now: Date
    }): ReturnType<AuditSiemRepositoryShape['idleCheckpoint']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const rows = yield* storage(database, (db) =>
                db
                    .update(auditSiemCheckpoints)
                    .set({
                        leaseOwner: null,
                        leaseExpiresAt: null,
                        nextAttemptAt: input.nextAttemptAt,
                        updatedAt: input.now,
                    })
                    .where(
                        and(
                            eq(auditSiemCheckpoints.sinkId, input.sinkId),
                            eq(auditSiemCheckpoints.source, input.source),
                            eq(
                                auditSiemCheckpoints.leaseOwner,
                                input.leaseOwner
                            )
                        )
                    )
                    .returning({ sinkId: auditSiemCheckpoints.sinkId })
            )
            return rows.length > 0
        })
    }

    advanceCheckpointWithoutDelivery(input: {
        readonly sinkId: string
        readonly source: AuditSiemCheckpointRecord['source']
        readonly leaseOwner: string
        readonly expectedLastDeliveredId: number
        readonly lastDeliveredId: number
        readonly nextAttemptAt: Date
        readonly now: Date
    }): ReturnType<
        AuditSiemRepositoryShape['advanceCheckpointWithoutDelivery']
    > {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const rows = yield* storage(database, (db) =>
                db
                    .update(auditSiemCheckpoints)
                    .set({
                        lastDeliveredId: input.lastDeliveredId,
                        leaseOwner: null,
                        leaseExpiresAt: null,
                        nextAttemptAt: input.nextAttemptAt,
                        updatedAt: input.now,
                    })
                    .where(
                        and(
                            eq(auditSiemCheckpoints.sinkId, input.sinkId),
                            eq(auditSiemCheckpoints.source, input.source),
                            eq(
                                auditSiemCheckpoints.leaseOwner,
                                input.leaseOwner
                            ),
                            eq(
                                auditSiemCheckpoints.lastDeliveredId,
                                input.expectedLastDeliveredId
                            )
                        )
                    )
                    .returning({ sinkId: auditSiemCheckpoints.sinkId })
            )
            return rows.length > 0
        })
    }

    completeCheckpointSuccess(input: {
        readonly sinkId: string
        readonly source: AuditSiemCheckpointRecord['source']
        readonly leaseOwner: string
        readonly expectedLastDeliveredId: number
        readonly lastDeliveredId: number
        readonly attempt: number
        readonly httpStatus: number | null
        readonly deliveredAt: Date
        readonly delivery: AuditSiemNewDelivery
        readonly now: Date
    }): ReturnType<AuditSiemRepositoryShape['completeCheckpointSuccess']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const ok = yield* storage(database, (db) =>
                db.transaction(async (tx) => {
                    const updated = await tx
                        .update(auditSiemCheckpoints)
                        .set({
                            lastDeliveredId: input.lastDeliveredId,
                            lastDeliveredAt: input.deliveredAt,
                            leaseOwner: null,
                            leaseExpiresAt: null,
                            nextAttemptAt: input.now,
                            consecutiveFailures: 0,
                            lastAttemptAt: input.now,
                            lastAttemptStatus: 'delivered',
                            lastHttpStatus: input.httpStatus,
                            lastError: null,
                            updatedAt: input.now,
                        })
                        .where(
                            and(
                                eq(auditSiemCheckpoints.sinkId, input.sinkId),
                                eq(auditSiemCheckpoints.source, input.source),
                                eq(
                                    auditSiemCheckpoints.leaseOwner,
                                    input.leaseOwner
                                ),
                                eq(
                                    auditSiemCheckpoints.lastDeliveredId,
                                    input.expectedLastDeliveredId
                                )
                            )
                        )
                        .returning({
                            sinkId: auditSiemCheckpoints.sinkId,
                        })
                    if (updated.length === 0) return false
                    await tx
                        .insert(auditSiemDeliveries)
                        .values(deliveryValues(input.sinkId, input.delivery))
                    return true
                })
            )
            return ok
        })
    }

    recordCheckpointFailure(input: {
        readonly sinkId: string
        readonly source: AuditSiemCheckpointRecord['source']
        readonly leaseOwner: string
        readonly expectedLastDeliveredId: number
        readonly consecutiveFailures: number
        readonly nextAttemptAt: Date
        readonly lastAttemptAt: Date
        readonly lastHttpStatus: number | null
        readonly lastError: string
        readonly delivery: AuditSiemNewDelivery
        readonly now: Date
    }): ReturnType<AuditSiemRepositoryShape['recordCheckpointFailure']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const ok = yield* storage(database, (db) =>
                db.transaction(async (tx) => {
                    const updated = await tx
                        .update(auditSiemCheckpoints)
                        .set({
                            leaseOwner: null,
                            leaseExpiresAt: null,
                            nextAttemptAt: input.nextAttemptAt,
                            consecutiveFailures: input.consecutiveFailures,
                            lastAttemptAt: input.lastAttemptAt,
                            lastAttemptStatus: 'failed',
                            lastHttpStatus: input.lastHttpStatus,
                            lastError: input.lastError,
                            updatedAt: input.now,
                        })
                        .where(
                            and(
                                eq(auditSiemCheckpoints.sinkId, input.sinkId),
                                eq(auditSiemCheckpoints.source, input.source),
                                eq(
                                    auditSiemCheckpoints.leaseOwner,
                                    input.leaseOwner
                                ),
                                eq(
                                    auditSiemCheckpoints.lastDeliveredId,
                                    input.expectedLastDeliveredId
                                )
                            )
                        )
                        .returning({
                            sinkId: auditSiemCheckpoints.sinkId,
                        })
                    if (updated.length === 0) return false
                    await tx
                        .insert(auditSiemDeliveries)
                        .values(deliveryValues(input.sinkId, input.delivery))
                    return true
                })
            )
            return ok
        })
    }

    listDeliveries(input: {
        readonly sinkId: string
        readonly source?: AuditSiemCheckpointRecord['source']
        readonly limit: number
    }): ReturnType<AuditSiemRepositoryShape['listDeliveries']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const rows = yield* storage(database, (db) => {
                const conditions = [
                    eq(auditSiemDeliveries.sinkId, input.sinkId),
                ]
                if (input.source !== undefined) {
                    conditions.push(
                        eq(auditSiemDeliveries.source, input.source)
                    )
                }
                return db
                    .select()
                    .from(auditSiemDeliveries)
                    .where(and(...conditions))
                    .orderBy(
                        desc(auditSiemDeliveries.startedAt),
                        desc(auditSiemDeliveries.id)
                    )
                    .limit(clampLimit(input.limit))
            })
            return rows.map(toDeliveryRecord)
        })
    }
}

export { AuditSiemRepositoryImpl }
export type {
    AuditSiemNewDelivery,
    AuditSiemSinkPatch,
} from './audit-stream.port'
