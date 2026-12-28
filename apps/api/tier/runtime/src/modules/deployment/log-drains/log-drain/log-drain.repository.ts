import { and, desc, eq, lt, or } from 'drizzle-orm'
import { Effect } from 'effect'

import {
    logDrainDeliveries,
    logDrains,
} from '@deployer/schema/global/runtime/log-drain'
import type {
    LogDrainDeliveryStatus,
    LogDrainFilter,
} from '@deployer/runtime-contracts'
import {
    storage,
    type DatabaseShape,
    StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

import { normalizeLogDrainFilter } from './log-drain.rules'

import type {
    LogDrainDeliveryRecord,
    LogDrainDestination,
} from './log-drain.types'

type LogDrainRow = typeof logDrains.$inferSelect
type DeliveryRow = typeof logDrainDeliveries.$inferSelect

export type LogDrainCreateInput = {
    readonly name: string
    readonly kind: LogDrainDestination['kind']
    readonly url: string
    readonly enabled: boolean
    readonly headers: Readonly<Record<string, string>> | null
    readonly token: string | null
    readonly filters: LogDrainFilter
    readonly batchSize: number
    readonly flushIntervalMs: number
}

export type LogDrainUpdateInput = {
    readonly name?: string | undefined
    readonly kind?: LogDrainDestination['kind'] | undefined
    readonly url?: string | undefined
    readonly enabled?: boolean | undefined
    readonly headers?: Readonly<Record<string, string>> | null | undefined
    readonly token?: string | null | undefined
    readonly filters?: LogDrainFilter | null | undefined
    readonly batchSize?: number | undefined
    readonly flushIntervalMs?: number | undefined
}

export type LogDrainDeliveryCreateInput = {
    readonly drainId: string
    readonly status: LogDrainDeliveryStatus
    readonly batchSize: number
    readonly attempts: number
    readonly statusCode: number | null
    readonly error: string | null
    readonly firstAttemptAt: Date
    readonly lastAttemptAt: Date
    readonly deliveredAt: Date | null
}

export type LogDrainDeliveryPatch = {
    readonly status?: LogDrainDeliveryStatus | undefined
    readonly attempts?: number | undefined
    readonly statusCode?: number | null | undefined
    readonly error?: string | null | undefined
    readonly lastAttemptAt?: Date | undefined
    readonly deliveredAt?: Date | null | undefined
}

export type LogDrainDeliveryListInput = {
    readonly drainId?: string | undefined
    readonly status?: LogDrainDeliveryStatus | undefined
    readonly limit?: number | undefined
    /** Keyset position: only rows older than this (createdAt, id) are returned. */
    readonly cursor?:
        { readonly createdAt: Date; readonly id: string } | undefined
}

/** The persistence surface the dispatcher needs, so a spec can fake it without the database. */
export type LogDrainStoreShape = {
    readonly list: () => Effect.Effect<LogDrainDestination[], StorageFailure>
    readonly findById: (
        id: string
    ) => Effect.Effect<LogDrainDestination | null, StorageFailure>
    readonly insertDelivery: (
        input: LogDrainDeliveryCreateInput
    ) => Effect.Effect<LogDrainDeliveryRecord, StorageFailure>
    readonly updateDelivery: (
        id: string,
        patch: LogDrainDeliveryPatch
    ) => Effect.Effect<void, StorageFailure>
}

const toDestination = (row: LogDrainRow): LogDrainDestination => ({
    id: row.id,
    name: row.name,
    kind: row.kind,
    url: row.url,
    enabled: row.enabled,
    headers: row.headers,
    token: row.token ?? null,
    filters: normalizeLogDrainFilter(row.filters),
    batchSize: row.batchSize,
    flushIntervalMs: row.flushIntervalMs,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
})

const toDelivery = (row: DeliveryRow): LogDrainDeliveryRecord => ({
    id: row.id,
    drainId: row.drainId,
    status: row.status,
    batchSize: row.batchSize,
    attempts: row.attempts,
    statusCode: row.statusCode ?? null,
    error: row.error ?? null,
    firstAttemptAt: row.firstAttemptAt,
    lastAttemptAt: row.lastAttemptAt,
    deliveredAt: row.deliveredAt ?? null,
    createdAt: row.createdAt,
})

/**
 * The drain rows and their delivery ledger.
 *
 * Encryption is the schema codec's job: `headers` and `token` come out decrypted and are
 * sealed again on every insert/update. A read of this repository is only ever used by the
 * dispatcher and the admin service, never returned from a controller as-is.
 */
export class LogDrainRepository implements LogDrainStoreShape {
    constructor(private readonly databaseService: DatabaseShape) {}

    list(): ReturnType<LogDrainStoreShape['list']> {
        return storage(this.databaseService, (db) =>
            db
                .select()
                .from(logDrains)
                .orderBy(desc(logDrains.createdAt))
        ).pipe(Effect.map((rows) => rows.map(toDestination)))
    }

    findById(id: string): ReturnType<LogDrainStoreShape['findById']> {
        return storage(this.databaseService, (db) =>
            db
                .select()
                .from(logDrains)
                .where(eq(logDrains.id, id))
                .limit(1)
        ).pipe(
            Effect.map(([row]) =>
                row === undefined ? null : toDestination(row)
            )
        )
    }

    create(
        input: LogDrainCreateInput
    ): Effect.Effect<LogDrainDestination, StorageFailure> {
        return Effect.gen({ self: this }, function* () {
            const rows = yield* storage(this.databaseService, (db) =>
                db
                    .insert(logDrains)
                    .values({
                        name: input.name,
                        kind: input.kind,
                        url: input.url,
                        enabled: input.enabled,
                        headers: input.headers,
                        token: input.token,
                        filters: input.filters,
                        batchSize: input.batchSize,
                        flushIntervalMs: input.flushIntervalMs,
                    })
                    .returning()
            )
            const row = rows[0]
            if (row === undefined)
                return yield* Effect.fail(
                    new StorageFailure({
                        cause: new Error(
                            'log drain insert returned no row'
                        ),
                    })
                )
            return toDestination(row)
        })
    }

    update(
        id: string,
        input: LogDrainUpdateInput
    ): Effect.Effect<LogDrainDestination | null, StorageFailure> {
        return Effect.gen({ self: this }, function* () {
            const current = yield* this.findById(id)
            if (current === null) return null
            const rows = yield* storage(this.databaseService, (db) =>
                db
                    .update(logDrains)
                    .set({
                        name: input.name ?? current.name,
                        kind: input.kind ?? current.kind,
                        url: input.url ?? current.url,
                        enabled: input.enabled ?? current.enabled,
                        headers:
                            input.headers === undefined
                                ? current.headers
                                : input.headers,
                        token:
                            input.token === undefined
                                ? current.token
                                : input.token,
                        filters:
                            input.filters === undefined
                                ? current.filters
                                : (input.filters ??
                                  normalizeLogDrainFilter(null)),
                        batchSize: input.batchSize ?? current.batchSize,
                        flushIntervalMs:
                            input.flushIntervalMs ?? current.flushIntervalMs,
                        updatedAt: new Date(),
                    })
                    .where(eq(logDrains.id, id))
                    .returning()
            )
            const row = rows[0]
            return row === undefined ? null : toDestination(row)
        })
    }

    remove(id: string): Effect.Effect<boolean, StorageFailure> {
        return storage(this.databaseService, (db) =>
            db
                .delete(logDrains)
                .where(eq(logDrains.id, id))
                .returning({ id: logDrains.id })
        ).pipe(Effect.map((rows) => rows.length > 0))
    }

    insertDelivery(
        input: LogDrainDeliveryCreateInput
    ): ReturnType<LogDrainStoreShape['insertDelivery']> {
        return Effect.gen({ self: this }, function* () {
            const rows = yield* storage(this.databaseService, (db) =>
                db
                    .insert(logDrainDeliveries)
                    .values({
                        drainId: input.drainId,
                        status: input.status,
                        batchSize: input.batchSize,
                        attempts: input.attempts,
                        statusCode: input.statusCode,
                        error: input.error,
                        firstAttemptAt: input.firstAttemptAt,
                        lastAttemptAt: input.lastAttemptAt,
                        deliveredAt: input.deliveredAt,
                    })
                    .returning()
            )
            const row = rows[0]
            if (row === undefined)
                return yield* Effect.fail(
                    new StorageFailure({
                        cause: new Error(
                            'log drain delivery insert returned no row'
                        ),
                    })
                )
            return toDelivery(row)
        })
    }

    updateDelivery(
        id: string,
        patch: LogDrainDeliveryPatch
    ): ReturnType<LogDrainStoreShape['updateDelivery']> {
        return Effect.gen({ self: this }, function* () {
            const rows = yield* storage(this.databaseService, (db) =>
                db
                    .update(logDrainDeliveries)
                    .set({
                        ...(patch.status === undefined
                            ? {}
                            : { status: patch.status }),
                        ...(patch.attempts === undefined
                            ? {}
                            : { attempts: patch.attempts }),
                        ...(patch.statusCode === undefined
                            ? {}
                            : { statusCode: patch.statusCode }),
                        ...(patch.error === undefined
                            ? {}
                            : { error: patch.error }),
                        ...(patch.lastAttemptAt === undefined
                            ? {}
                            : { lastAttemptAt: patch.lastAttemptAt }),
                        ...(patch.deliveredAt === undefined
                            ? {}
                            : { deliveredAt: patch.deliveredAt }),
                    })
                    .where(eq(logDrainDeliveries.id, id))
                    .returning({ id: logDrainDeliveries.id })
            )
            if (rows[0] === undefined)
                return yield* Effect.fail(
                    new StorageFailure({
                        cause: new Error(`Delivery '${id}' not found`),
                    })
                )
        })
    }

    listDeliveries(
        input: LogDrainDeliveryListInput = {}
    ): Effect.Effect<LogDrainDeliveryRecord[], StorageFailure> {
        return storage(this.databaseService, (db) => {
            const conditions = [
                ...(input.drainId === undefined
                    ? []
                    : [eq(logDrainDeliveries.drainId, input.drainId)]),
                ...(input.status === undefined
                    ? []
                    : [eq(logDrainDeliveries.status, input.status)]),
                ...(input.cursor === undefined
                    ? []
                    : [
                          or(
                              lt(
                                  logDrainDeliveries.createdAt,
                                  input.cursor.createdAt
                              ),
                              and(
                                  eq(
                                      logDrainDeliveries.createdAt,
                                      input.cursor.createdAt
                                  ),
                                  lt(
                                      logDrainDeliveries.id,
                                      input.cursor.id
                                  )
                              )
                          ),
                      ]),
            ]
            const where =
                conditions.length === 0
                    ? undefined
                    : conditions.length === 1
                      ? conditions[0]
                      : and(...conditions)
            return db
                .select()
                .from(logDrainDeliveries)
                .where(where)
                .orderBy(
                    desc(logDrainDeliveries.createdAt),
                    desc(logDrainDeliveries.id)
                )
                .limit(input.limit ?? 50)
        }).pipe(Effect.map((rows) => rows.map(toDelivery)))
    }

    /**
     * The newest delivery per drain, for the list/status read.
     *
     * `DISTINCT ON` reads one row per drain instead of taking the newest 500
     * ledger rows and hoping every drain is in that window. An old drain with a
     * recent delivery therefore still shows it, which is the fact the screen
     * claims to display.
     */
    latestDeliveryByDrain(): Effect.Effect<
        Map<string, LogDrainDeliveryRecord>,
        StorageFailure
    > {
        return storage(this.databaseService, (db) =>
            db
                .selectDistinctOn([logDrainDeliveries.drainId])
                .from(logDrainDeliveries)
                .orderBy(
                    logDrainDeliveries.drainId,
                    desc(logDrainDeliveries.createdAt),
                    desc(logDrainDeliveries.id)
                )
        ).pipe(
            Effect.map((rows) => {
                const byDrain = new Map<string, LogDrainDeliveryRecord>()
                for (const row of rows) {
                    byDrain.set(row.drainId, toDelivery(row))
                }
                return byDrain
            })
        )
    }
}
