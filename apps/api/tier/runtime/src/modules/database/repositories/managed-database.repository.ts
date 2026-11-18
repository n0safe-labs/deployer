import { randomUUID } from 'node:crypto'

import {
    and,
    asc,
    count,
    desc,
    eq,
    ilike,
    inArray,
    lte,
    sql,
    type SQL,
} from 'drizzle-orm'
import { Context, Effect } from 'effect'

import type {
    DatabaseBackupExecution,
    DatabaseBackupSchedule,
    DatabaseBackupScheduleCreateInput,
    ManagedDatabase,
    ManagedDatabaseCreateInput,
} from '@deployer/contracts-entities'
import { services } from '@deployer/nest-schema/global/project/deployment'
import {
    databaseBackupExecutions,
    databaseBackupSchedules,
    managedDatabases,
} from '@deployer/nest-schema/global/runtime/managed-database'

import { RuntimeDb } from '../../../core/database/runtime-db'
import { RuntimeConflict, RuntimeNotFound } from '../../../core/runtime.errors'

type DatabaseRow = typeof managedDatabases.$inferSelect
type ScheduleRow = typeof databaseBackupSchedules.$inferSelect
type ExecutionRow = typeof databaseBackupExecutions.$inferSelect

export type ManagedDatabaseStoreShape = ManagedDatabaseStoreImpl

export function toManagedDatabase(row: DatabaseRow): ManagedDatabase {
    // `password` is intentionally omitted: the DTO never carries the secret.
    return {
        id: row.id,
        projectId: row.projectId,
        serviceId: row.serviceId,
        name: row.name,
        engine: row.engine,
        image: row.image,
        port: row.port,
        databaseName: row.databaseName,
        username: row.username,
        volumeName: row.volumeName,
        status: row.status,
        publicPort: row.publicPort ?? null,
        publicPortExpiresAt: row.publicPortExpiresAt ?? null,
        metadata: row.metadata ?? null,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    }
}

export function toBackupSchedule(row: ScheduleRow): DatabaseBackupSchedule {
    return {
        id: row.id,
        databaseId: row.databaseId,
        cron: row.cron,
        enabled: row.enabled,
        retentionCount: row.retentionCount,
        retentionDays: row.retentionDays,
        maxStorageBytes: row.maxStorageBytes,
        destination: row.destination,
        lastRunAt: row.lastRunAt ?? null,
        nextRunAt: row.nextRunAt ?? null,
        createdBy: row.createdBy,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    }
}

export function toBackupExecution(
    row: ExecutionRow
): DatabaseBackupExecution {
    return {
        id: row.id,
        databaseId: row.databaseId,
        scheduleId: row.scheduleId ?? null,
        status: row.status,
        startedAt: row.startedAt,
        finishedAt: row.finishedAt ?? null,
        sizeBytes: row.sizeBytes,
        storageKey: row.storageKey ?? null,
        checksum: row.checksum ?? null,
        encryption: row.encryption,
        error: row.error ?? null,
        prunedCount: row.prunedCount,
    }
}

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

export class ManagedDatabaseStoreImpl {
    /** The service the database belongs to; proves project and type before provisioning. */
    findService(serviceId: string) {
        return wrap(
            'Failed to read the service',
            Effect.gen(function* () {
                const database = yield* RuntimeDb
                return yield* database.use(async (db) => {
                    const [row] = await db
                        .select({
                            id: services.id,
                            projectId: services.projectId,
                            name: services.name,
                            type: services.type,
                        })
                        .from(services)
                        .where(eq(services.id, serviceId))
                        .limit(1)
                    return row ?? null
                })
            })
        )
    }

    insert(
        input: ManagedDatabaseCreateInput & {
            serviceId: string
            image: string
            port: number
            databaseName: string
            username: string
            password: string
            volumeName: string
            status: ManagedDatabase['status']
        }
    ) {
        return wrap(
            'Failed to create the managed database',
            Effect.gen(function* () {
                const database = yield* RuntimeDb
                const row = yield* database.use(async (db) => {
                    const [created] = await db
                        .insert(managedDatabases)
                        .values({
                            id: randomUUID(),
                            projectId: input.projectId,
                            serviceId: input.serviceId,
                            name: input.name,
                            engine: input.engine,
                            image: input.image,
                            port: input.port,
                            databaseName: input.databaseName,
                            username: input.username,
                            password: input.password,
                            volumeName: input.volumeName,
                            status: input.status,
                            publicPort: null,
                            publicPortExpiresAt: null,
                            createdAt: new Date(),
                            updatedAt: new Date(),
                        })
                        .returning()
                    return created ?? null
                })
                if (row === null)
                    return yield* Effect.fail(
                        new RuntimeConflict({
                            reason: 'The managed database row was not created',
                        })
                    )
                return toManagedDatabase(row)
            })
        )
    }

    /** The row WITHOUT the password column: list/find never decrypt it. */
    findById(id: string) {
        return wrap(
            'Failed to read the managed database',
            Effect.gen(function* () {
                const database = yield* RuntimeDb
                return yield* database.use(async (db) => {
                    const [row] = await db
                        .select({
                            id: managedDatabases.id,
                            projectId: managedDatabases.projectId,
                            serviceId: managedDatabases.serviceId,
                            name: managedDatabases.name,
                            engine: managedDatabases.engine,
                            image: managedDatabases.image,
                            port: managedDatabases.port,
                            databaseName: managedDatabases.databaseName,
                            username: managedDatabases.username,
                            volumeName: managedDatabases.volumeName,
                            status: managedDatabases.status,
                            publicPort: managedDatabases.publicPort,
                            publicPortExpiresAt:
                                managedDatabases.publicPortExpiresAt,
                            metadata: managedDatabases.metadata,
                            createdAt: managedDatabases.createdAt,
                            updatedAt: managedDatabases.updatedAt,
                        })
                        .from(managedDatabases)
                        .where(eq(managedDatabases.id, id))
                        .limit(1)
                    return row ?? null
                })
            })
        )
    }

    /** The only read that touches the sealed column: the one-shot connection reveal. */
    findCredentials(id: string) {
        return wrap(
            'Failed to read the database credentials',
            Effect.gen(function* () {
                const database = yield* RuntimeDb
                return yield* database.use(async (db) => {
                    const [row] = await db
                        .select()
                        .from(managedDatabases)
                        .where(eq(managedDatabases.id, id))
                        .limit(1)
                    if (row === undefined) return null
                    return {
                        ...toManagedDatabase(row),
                        password: row.password,
                    }
                })
            })
        )
    }

    list(input: {
        limit?: number
        offset?: number
        filter?: {
            projectId?: string
            engine?: ManagedDatabase['engine']
            status?: ManagedDatabase['status']
            name?: string
        }
    }) {
        return wrap(
            'Failed to list managed databases',
            Effect.gen(function* () {
                const database = yield* RuntimeDb
                return yield* database.use(async (db) => {
                    const filters: SQL[] = []
                    const filter = input.filter ?? {}
                    if (filter.projectId)
                        filters.push(
                            eq(managedDatabases.projectId, filter.projectId)
                        )
                    if (filter.engine)
                        filters.push(eq(managedDatabases.engine, filter.engine))
                    if (filter.status)
                        filters.push(eq(managedDatabases.status, filter.status))
                    if (filter.name)
                        filters.push(
                            ilike(managedDatabases.name, `%${filter.name}%`)
                        )
                    const where =
                        filters.length === 0 ? sql`true` : and(...filters)
                    const limit = input.limit ?? 20
                    const offset = input.offset ?? 0
                    const rows = await db
                        .select()
                        .from(managedDatabases)
                        .where(where)
                        .orderBy(desc(managedDatabases.updatedAt))
                        .limit(limit)
                        .offset(offset)
                    const [total] = await db
                        .select({ value: count() })
                        .from(managedDatabases)
                        .where(where)
                    const totalCount = total?.value ?? 0
                    return {
                        data: rows.map(toManagedDatabase),
                        meta: {
                            total: totalCount,
                            limit,
                            offset,
                            hasMore: offset + rows.length < totalCount,
                        },
                    }
                })
            })
        )
    }

    updateStatus(
        id: string,
        status: ManagedDatabase['status'],
        publicPort?: { port: number | null; expiresAt: Date | null }
    ) {
        return wrap(
            'Failed to update the managed database',
            Effect.gen(function* () {
                const database = yield* RuntimeDb
                const row = yield* database.use(async (db) => {
                    const [updated] = await db
                        .update(managedDatabases)
                        .set({
                            status,
                            updatedAt: new Date(),
                            ...(publicPort === undefined
                                ? {}
                                : {
                                      publicPort: publicPort.port,
                                      publicPortExpiresAt:
                                          publicPort.expiresAt,
                                  }),
                        })
                        .where(eq(managedDatabases.id, id))
                        .returning()
                    return updated ?? null
                })
                if (row === null)
                    return yield* Effect.fail(
                        new RuntimeNotFound({
                            reason: `Managed database "${id}" was not found`,
                        })
                    )
                return toManagedDatabase(row)
            })
        )
    }

    remove(id: string) {
        return wrap(
            'Failed to remove the managed database',
            Effect.gen(function* () {
                const database = yield* RuntimeDb
                return yield* database.use(async (db) => {
                    const [row] = await db
                        .delete(managedDatabases)
                        .where(eq(managedDatabases.id, id))
                        .returning()
                    return row !== undefined
                })
            })
        )
    }

    // ── Schedules ───────────────────────────────────────────────────────────

    createSchedule(
        input: DatabaseBackupScheduleCreateInput & {
            createdBy: string
            nextRunAt: Date | null
        }
    ) {
        return wrap(
            'Failed to create the backup schedule',
            Effect.gen(function* () {
                const database = yield* RuntimeDb
                const row = yield* database.use(async (db) => {
                    const [created] = await db
                        .insert(databaseBackupSchedules)
                        .values({
                            id: randomUUID(),
                            databaseId: input.databaseId,
                            cron: input.cron,
                            enabled: input.enabled,
                            retentionCount: input.retentionCount,
                            retentionDays: input.retentionDays,
                            maxStorageBytes: input.maxStorageBytes,
                            destination: 'local',
                            nextRunAt: input.nextRunAt,
                            createdBy: input.createdBy,
                            createdAt: new Date(),
                            updatedAt: new Date(),
                        })
                        .returning()
                    return created ?? null
                })
                if (row === null)
                    return yield* Effect.fail(
                        new RuntimeConflict({
                            reason: 'The backup schedule was not created',
                        })
                    )
                return toBackupSchedule(row)
            })
        )
    }

    listSchedules(databaseId?: string) {
        return wrap(
            'Failed to list backup schedules',
            Effect.gen(function* () {
                const database = yield* RuntimeDb
                return yield* database.use(async (db) => {
                    const rows = await db
                        .select()
                        .from(databaseBackupSchedules)
                        .where(
                            databaseId === undefined
                                ? sql`true`
                                : eq(
                                      databaseBackupSchedules.databaseId,
                                      databaseId
                                  )
                        )
                        .orderBy(desc(databaseBackupSchedules.createdAt))
                    return rows.map(toBackupSchedule)
                })
            })
        )
    }

    findScheduleById(id: string) {
        return wrap(
            'Failed to read the backup schedule',
            Effect.gen(function* () {
                const database = yield* RuntimeDb
                return yield* database.use(async (db) => {
                    const [row] = await db
                        .select()
                        .from(databaseBackupSchedules)
                        .where(eq(databaseBackupSchedules.id, id))
                        .limit(1)
                    return row === undefined ? null : toBackupSchedule(row)
                })
            })
        )
    }

    deleteSchedule(id: string) {
        return wrap(
            'Failed to delete the backup schedule',
            Effect.gen(function* () {
                const database = yield* RuntimeDb
                const removed = yield* database.use(async (db) => {
                    const [row] = await db
                        .delete(databaseBackupSchedules)
                        .where(eq(databaseBackupSchedules.id, id))
                        .returning()
                    return row !== undefined
                })
                if (!removed)
                    return yield* Effect.fail(
                        new RuntimeNotFound({
                            reason: `Backup schedule "${id}" was not found`,
                        })
                    )
                return { deleted: true as const, id }
            })
        )
    }

    dueSchedules(now: Date) {
        return wrap(
            'Failed to read due backup schedules',
            Effect.gen(function* () {
                const database = yield* RuntimeDb
                return yield* database.use(async (db) => {
                    const rows = await db
                        .select()
                        .from(databaseBackupSchedules)
                        .where(
                            and(
                                eq(databaseBackupSchedules.enabled, true),
                                lte(databaseBackupSchedules.nextRunAt, now)
                            )
                        )
                        .orderBy(asc(databaseBackupSchedules.nextRunAt))
                        .limit(50)
                    return rows.map(toBackupSchedule)
                })
            })
        )
    }

    markScheduleRun(id: string, lastRunAt: Date, nextRunAt: Date | null) {
        return wrap(
            'Failed to record the schedule run',
            Effect.gen(function* () {
                const database = yield* RuntimeDb
                return yield* database.use(async (db) => {
                    await db
                        .update(databaseBackupSchedules)
                        .set({ lastRunAt, nextRunAt, updatedAt: new Date() })
                        .where(eq(databaseBackupSchedules.id, id))
                })
            })
        )
    }

    // ── Executions ──────────────────────────────────────────────────────────

    startExecution(input: { databaseId: string; scheduleId?: string }) {
        return wrap(
            'Failed to record the backup execution',
            Effect.gen(function* () {
                const database = yield* RuntimeDb
                const row = yield* database.use(async (db) => {
                    const [created] = await db
                        .insert(databaseBackupExecutions)
                        .values({
                            id: randomUUID(),
                            databaseId: input.databaseId,
                            scheduleId: input.scheduleId ?? null,
                            status: 'running',
                            startedAt: new Date(),
                            encryption: 'aes-256-gcm',
                        })
                        .returning()
                    return created ?? null
                })
                if (row === null)
                    return yield* Effect.fail(
                        new RuntimeConflict({
                            reason: 'The backup execution was not recorded',
                        })
                    )
                return toBackupExecution(row)
            })
        )
    }

    finishExecution(
        id: string,
        result: {
            status: 'succeeded' | 'failed'
            sizeBytes?: number
            storageKey?: string | null
            checksum?: string | null
            error?: string | null
            prunedCount?: number
        }
    ) {
        return wrap(
            'Failed to finish the backup execution',
            Effect.gen(function* () {
                const database = yield* RuntimeDb
                const row = yield* database.use(async (db) => {
                    const [updated] = await db
                        .update(databaseBackupExecutions)
                        .set({
                            status: result.status,
                            finishedAt: new Date(),
                            sizeBytes: result.sizeBytes ?? 0,
                            storageKey: result.storageKey ?? null,
                            checksum: result.checksum ?? null,
                            error: result.error ?? null,
                            prunedCount: result.prunedCount ?? 0,
                        })
                        .where(eq(databaseBackupExecutions.id, id))
                        .returning()
                    return updated ?? null
                })
                if (row === null)
                    return yield* Effect.fail(
                        new RuntimeNotFound({
                            reason: `Backup execution "${id}" was not found`,
                        })
                    )
                return toBackupExecution(row)
            })
        )
    }

    listExecutions(input: { databaseId?: string; limit?: number }) {
        return wrap(
            'Failed to list backup executions',
            Effect.gen(function* () {
                const database = yield* RuntimeDb
                return yield* database.use(async (db) => {
                    const rows = await db
                        .select()
                        .from(databaseBackupExecutions)
                        .where(
                            input.databaseId === undefined
                                ? sql`true`
                                : eq(
                                      databaseBackupExecutions.databaseId,
                                      input.databaseId
                                  )
                        )
                        .orderBy(desc(databaseBackupExecutions.startedAt))
                        .limit(input.limit ?? 50)
                    return rows.map(toBackupExecution)
                })
            })
        )
    }

    /** Succeeded artifacts, newest first — what retention prunes from. */
    succeededArtifacts(databaseId: string) {
        return wrap(
            'Failed to read backup artifacts',
            Effect.gen(function* () {
                const database = yield* RuntimeDb
                return yield* database.use(async (db) => {
                    const rows = await db
                        .select()
                        .from(databaseBackupExecutions)
                        .where(
                            and(
                                eq(
                                    databaseBackupExecutions.databaseId,
                                    databaseId
                                ),
                                eq(databaseBackupExecutions.status, 'succeeded')
                            )
                        )
                        .orderBy(desc(databaseBackupExecutions.startedAt))
                    return rows.map(toBackupExecution)
                })
            })
        )
    }

    deleteExecutions(ids: readonly string[]) {
        return wrap(
            'Failed to prune backup executions',
            Effect.gen(function* () {
                if (ids.length === 0) return 0
                const database = yield* RuntimeDb
                return yield* database.use(async (db) => {
                    const rows = await db
                        .delete(databaseBackupExecutions)
                        .where(
                            inArray(databaseBackupExecutions.id, [...ids])
                        )
                        .returning({ id: databaseBackupExecutions.id })
                    return rows.length
                })
            })
        )
    }
}

export class ManagedDatabaseStore extends Context.Service<
    ManagedDatabaseStore,
    ManagedDatabaseStoreShape
>()('runtime/ManagedDatabaseStore') {
    static readonly live: ManagedDatabaseStoreShape =
        new ManagedDatabaseStoreImpl()
}
