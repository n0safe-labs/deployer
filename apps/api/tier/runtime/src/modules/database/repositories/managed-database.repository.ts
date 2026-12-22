import { randomUUID } from 'node:crypto'

import { and, asc, desc, eq, inArray, isNull, lte, sql } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import type {
    ManagedDatabase,
    ManagedDatabaseCreateInput,
} from '@deployer/contracts-entities'
import {
    backupRemoteStateSchema,
    databaseBackupDrillResultSchema,
    notConfiguredRemote,
    type BackupRemoteState,
    type DatabaseBackupDrillResult,
    type DatabaseBackupExecutionDetail,
    type DatabaseBackupScheduleDestination,
    type DatabaseBackupScheduleDetail,
    type DatabaseBackupScheduleEvent,
    type DatabaseBackupScheduleEventKind,
    type DatabaseListInput,
} from '@deployer/runtime-contracts'
import { services } from '@deployer/schema/global/project/deployment'
import {
    databaseBackupDestinationStates,
    databaseBackupExecutions,
    databaseBackupScheduleEvents,
    databaseBackupSchedules,
    managedDatabases,
} from '@deployer/schema/global/runtime/managed-database'
import { listBuilder } from '@deployer/shared/core/utils/drizzle-filter/drizzle-filter.utils'

import { RuntimeDb } from '../../../core/database/runtime-db'
import { RuntimeConflict, RuntimeNotFound } from '../../../core/runtime.errors'

type DatabaseRow = typeof managedDatabases.$inferSelect
type ScheduleRow = typeof databaseBackupSchedules.$inferSelect
type ExecutionRow = typeof databaseBackupExecutions.$inferSelect
type ScheduleEventRow = typeof databaseBackupScheduleEvents.$inferSelect

type CreateScheduleInput = {
    readonly databaseId: string
    readonly cron: string
    readonly enabled: boolean
    readonly retentionCount: number
    readonly retentionDays: number
    readonly maxStorageBytes: number
    readonly destination?: DatabaseBackupScheduleDestination
    readonly createdBy: string
    readonly nextRunAt: Date | null
}

type SchedulePatch = {
    readonly cron?: string
    readonly enabled?: boolean
    readonly retentionCount?: number
    readonly retentionDays?: number
    readonly maxStorageBytes?: number
    readonly destination?: DatabaseBackupScheduleDestination
    readonly nextRunAt?: Date | null
    readonly pausedAt?: Date | null
    readonly pausedBy?: string | null
}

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
        cpuLimitMillicores: row.cpuLimitMillicores ?? null,
        memoryLimitMb: row.memoryLimitMb ?? null,
        metadata: row.metadata ?? null,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    }
}

export function toBackupSchedule(
    row: ScheduleRow
): DatabaseBackupScheduleDetail {
    return {
        id: row.id,
        databaseId: row.databaseId,
        cron: row.cron,
        enabled: row.enabled,
        retentionCount: row.retentionCount,
        retentionDays: row.retentionDays,
        maxStorageBytes: row.maxStorageBytes,
        destination: row.destination === 's3' ? 's3' : 'local',
        lastRunAt: row.lastRunAt ?? null,
        nextRunAt: row.nextRunAt ?? null,
        pausedAt: row.pausedAt ?? null,
        pausedBy: row.pausedBy ?? null,
        createdBy: row.createdBy,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    }
}

export function toBackupScheduleEvent(
    row: ScheduleEventRow
): DatabaseBackupScheduleEvent {
    return {
        id: row.id,
        scheduleId: row.scheduleId ?? null,
        databaseId: row.databaseId,
        cron: row.cron,
        kind: row.kind,
        actor: row.actor ?? null,
        summary: row.summary,
        changes: row.changes ?? null,
        createdAt: row.createdAt,
    }
}

function toRemoteState(value: unknown): BackupRemoteState {
    const parsed = backupRemoteStateSchema.safeParse(value)
    return parsed.success ? parsed.data : notConfiguredRemote()
}

export function toBackupExecution(
    row: ExecutionRow
): DatabaseBackupExecutionDetail {
    const parsedDrill = databaseBackupDrillResultSchema.safeParse(row.drill)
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
        destination: row.destination === 's3' ? 's3' : 'local',
        remote: toRemoteState(row.remote),
        secondary: toRemoteState(row.secondary),
        encryption: row.encryption,
        error: row.error ?? null,
        prunedCount: row.prunedCount,
        lastDrill: parsedDrill.success ? parsedDrill.data : null,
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
                            cpuLimitMillicores:
                                managedDatabases.cpuLimitMillicores,
                            memoryLimitMb: managedDatabases.memoryLimitMb,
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

    /**
     * The managed database attached to a service, if any. A deployment asks
     * this before a pre-deploy snapshot: one service can own at most one
     * managed database (`managed_databases_service_uidx`).
     */
    findByServiceId(serviceId: string) {
        return wrap(
            'Failed to read the managed database of the service',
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
                            cpuLimitMillicores:
                                managedDatabases.cpuLimitMillicores,
                            memoryLimitMb: managedDatabases.memoryLimitMb,
                            metadata: managedDatabases.metadata,
                            createdAt: managedDatabases.createdAt,
                            updatedAt: managedDatabases.updatedAt,
                        })
                        .from(managedDatabases)
                        .where(eq(managedDatabases.serviceId, serviceId))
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

    list(input: DatabaseListInput) {
        return wrap(
            'Failed to list managed databases',
            Effect.gen(function* () {
                const database = yield* RuntimeDb
                return yield* database.use(async (db) => {
                    const result = await listBuilder(input.filter)
                        .filter({
                            projectId: managedDatabases.projectId,
                            engine: managedDatabases.engine,
                            status: managedDatabases.status,
                            name: managedDatabases.name,
                        })
                        .order(
                            input.sortBy,
                            input.sortDirection,
                            {
                                createdAt: managedDatabases.createdAt,
                                updatedAt: managedDatabases.updatedAt,
                                name: managedDatabases.name,
                                engine: managedDatabases.engine,
                            },
                            managedDatabases.updatedAt
                        )
                        .pagination({
                            limit: input.limit,
                            offset: input.offset,
                        })
                        .execute(db, managedDatabases)

                    return {
                        data: result.data.map(toManagedDatabase),
                        meta: result.meta,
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
                                      publicPortExpiresAt: publicPort.expiresAt,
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

    /**
     * Persist a rotated credential. The ONLY write of the sealed column after
     * create; it returns no secret and the caller never echoes it.
     */
    updatePassword(id: string, password: string) {
        return wrap(
            'Failed to update the database credentials',
            Effect.gen(function* () {
                const database = yield* RuntimeDb
                const row = yield* database.use(async (db) => {
                    const [updated] = await db
                        .update(managedDatabases)
                        .set({ password, updatedAt: new Date() })
                        .where(eq(managedDatabases.id, id))
                        .returning({ id: managedDatabases.id })
                    return updated ?? null
                })
                if (row === null)
                    return yield* Effect.fail(
                        new RuntimeNotFound({
                            reason: `Managed database "${id}" was not found`,
                        })
                    )
                return { id: row.id }
            })
        )
    }

    /**
     * Persist what the last successful provider update applied: the image and
     * the CPU/memory limits. Written only AFTER `reconcile` answered, so the
     * row never claims a resize the engine did not accept.
     */
    updateApplication(
        id: string,
        patch: {
            readonly image?: string
            readonly cpuLimitMillicores?: number
            readonly memoryLimitMb?: number
        }
    ) {
        return wrap(
            'Failed to update the managed database application',
            Effect.gen(function* () {
                const database = yield* RuntimeDb
                const row = yield* database.use(async (db) => {
                    const [updated] = await db
                        .update(managedDatabases)
                        .set({
                            ...(patch.image === undefined
                                ? {}
                                : { image: patch.image }),
                            ...(patch.cpuLimitMillicores === undefined
                                ? {}
                                : {
                                      cpuLimitMillicores:
                                          patch.cpuLimitMillicores,
                                  }),
                            ...(patch.memoryLimitMb === undefined
                                ? {}
                                : { memoryLimitMb: patch.memoryLimitMb }),
                            updatedAt: new Date(),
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

    createSchedule(input: CreateScheduleInput) {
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
                            destination: input.destination ?? 'local',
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

    updateSchedule(id: string, patch: SchedulePatch) {
        return wrap(
            'Failed to update the backup schedule',
            Effect.gen(function* () {
                const database = yield* RuntimeDb
                const row = yield* database.use(async (db) => {
                    const [updated] = await db
                        .update(databaseBackupSchedules)
                        .set({
                            ...(patch.cron === undefined
                                ? {}
                                : { cron: patch.cron }),
                            ...(patch.enabled === undefined
                                ? {}
                                : { enabled: patch.enabled }),
                            ...(patch.retentionCount === undefined
                                ? {}
                                : { retentionCount: patch.retentionCount }),
                            ...(patch.retentionDays === undefined
                                ? {}
                                : { retentionDays: patch.retentionDays }),
                            ...(patch.maxStorageBytes === undefined
                                ? {}
                                : {
                                      maxStorageBytes: patch.maxStorageBytes,
                                  }),
                            ...(patch.destination === undefined
                                ? {}
                                : { destination: patch.destination }),
                            ...(patch.nextRunAt === undefined
                                ? {}
                                : { nextRunAt: patch.nextRunAt }),
                            ...(patch.pausedAt === undefined
                                ? {}
                                : { pausedAt: patch.pausedAt }),
                            ...(patch.pausedBy === undefined
                                ? {}
                                : { pausedBy: patch.pausedBy }),
                            updatedAt: new Date(),
                        })
                        .where(eq(databaseBackupSchedules.id, id))
                        .returning()
                    return updated ?? null
                })
                if (row === null)
                    return yield* Effect.fail(
                        new RuntimeNotFound({
                            reason: `Backup schedule "${id}" was not found`,
                        })
                    )
                return toBackupSchedule(row)
            })
        )
    }

    insertScheduleEvent(input: {
        readonly scheduleId: string | null
        readonly databaseId: string
        readonly cron: string
        readonly kind: DatabaseBackupScheduleEventKind
        readonly actor: string | null
        readonly summary: string
        readonly changes?: Record<string, unknown> | null
    }) {
        return wrap(
            'Failed to record the backup schedule event',
            Effect.gen(function* () {
                const database = yield* RuntimeDb
                const row = yield* database.use(async (db) => {
                    const [created] = await db
                        .insert(databaseBackupScheduleEvents)
                        .values({
                            id: randomUUID(),
                            scheduleId: input.scheduleId,
                            databaseId: input.databaseId,
                            cron: input.cron,
                            kind: input.kind,
                            actor: input.actor,
                            summary: input.summary,
                            changes: input.changes ?? null,
                            createdAt: new Date(),
                        })
                        .returning()
                    return created ?? null
                })
                if (row === null) {
                    return yield* Effect.fail(
                        new RuntimeConflict({
                            reason: 'The backup schedule event was not recorded',
                        })
                    )
                }
                return toBackupScheduleEvent(row)
            })
        )
    }

    listScheduleEvents(databaseId: string, limit: number) {
        return wrap(
            'Failed to read the backup schedule events',
            Effect.gen(function* () {
                const database = yield* RuntimeDb
                const rows = yield* database.use(async (db) =>
                    db
                        .select()
                        .from(databaseBackupScheduleEvents)
                        .where(
                            eq(
                                databaseBackupScheduleEvents.databaseId,
                                databaseId
                            )
                        )
                        .orderBy(desc(databaseBackupScheduleEvents.createdAt))
                        .limit(limit)
                )
                return rows.map(toBackupScheduleEvent)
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
                                isNull(databaseBackupSchedules.pausedAt),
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

    startExecution(input: {
        databaseId: string
        scheduleId?: string
        destination?: DatabaseBackupScheduleDestination
    }) {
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
                            destination: input.destination ?? 'local',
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
            remote?: BackupRemoteState | null
            secondary?: BackupRemoteState | null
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
                            remote: result.remote ?? null,
                            secondary: result.secondary ?? null,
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

    /** One execution row, or null; used by a drill and by the job read. */
    findExecution(id: string) {
        return wrap(
            'Failed to read the backup execution',
            Effect.gen(function* () {
                const database = yield* RuntimeDb
                return yield* database.use(async (db) => {
                    const [row] = await db
                        .select()
                        .from(databaseBackupExecutions)
                        .where(eq(databaseBackupExecutions.id, id))
                        .limit(1)
                    return row === undefined ? null : toBackupExecution(row)
                })
            })
        )
    }

    /** The artifact a drill defaults to: newest successful backup of a database. */
    latestSucceededExecution(databaseId: string) {
        return wrap(
            'Failed to read the latest backup artifact',
            Effect.gen(function* () {
                const database = yield* RuntimeDb
                return yield* database.use(async (db) => {
                    const [row] = await db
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
                        .limit(1)
                    return row === undefined ? null : toBackupExecution(row)
                })
            })
        )
    }

    /**
     * The newest succeeded artifact per database, for the drill scheduler. One
     * query, de-duplicated here: an execution count is small (retention caps
     * it), so a window function would be more machinery than the sweep needs.
     */
    drillCandidates(limit = 500) {
        return wrap(
            'Failed to read backup drill candidates',
            Effect.gen(function* () {
                const database = yield* RuntimeDb
                return yield* database.use(async (db) => {
                    const rows = await db
                        .select()
                        .from(databaseBackupExecutions)
                        .where(eq(databaseBackupExecutions.status, 'succeeded'))
                        .orderBy(
                            desc(databaseBackupExecutions.startedAt),
                            desc(databaseBackupExecutions.createdAt)
                        )
                        .limit(limit)
                    const newest = new Map<
                        string,
                        DatabaseBackupExecutionDetail
                    >()
                    for (const row of rows) {
                        if (!newest.has(row.databaseId)) {
                            newest.set(row.databaseId, toBackupExecution(row))
                        }
                    }
                    return [...newest.values()]
                })
            })
        )
    }

    /** Persist one drill result beside the artifact it verified. */
    recordDrill(id: string, drill: DatabaseBackupDrillResult) {
        return wrap(
            'Failed to record the backup drill',
            Effect.gen(function* () {
                const database = yield* RuntimeDb
                const row = yield* database.use(async (db) => {
                    const [updated] = await db
                        .update(databaseBackupExecutions)
                        .set({ drill })
                        .where(eq(databaseBackupExecutions.id, id))
                        .returning()
                    return updated ?? null
                })
                if (row === null) {
                    return yield* Effect.fail(
                        new RuntimeNotFound({
                            reason: `Backup execution "${id}" was not found`,
                        })
                    )
                }
                return toBackupExecution(row)
            })
        )
    }

    /** Persist the last observed local backup destination state for a database. */
    upsertBackupDestinationState(input: {
        readonly databaseId: string
        readonly localConfigured: boolean
        readonly localRoot: string | null
        readonly reason: string | null
        readonly checkedAt: Date
    }) {
        return wrap(
            'Failed to record the backup destination status',
            Effect.gen(function* () {
                const database = yield* RuntimeDb
                yield* database.use(async (db) => {
                    const now = new Date()
                    await db
                        .insert(databaseBackupDestinationStates)
                        .values({
                            id: randomUUID(),
                            databaseId: input.databaseId,
                            localConfigured: input.localConfigured,
                            localRoot: input.localRoot,
                            reason: input.reason,
                            checkedAt: input.checkedAt,
                            createdAt: now,
                            updatedAt: now,
                        })
                        .onConflictDoUpdate({
                            target: databaseBackupDestinationStates.databaseId,
                            set: {
                                localConfigured: input.localConfigured,
                                localRoot: input.localRoot,
                                reason: input.reason,
                                checkedAt: input.checkedAt,
                                updatedAt: now,
                            },
                        })
                })
            })
        )
    }

    findBackupDestinationState(databaseId: string) {
        return wrap(
            'Failed to read the backup destination status',
            Effect.gen(function* () {
                const database = yield* RuntimeDb
                return yield* database.use(async (db) => {
                    const [row] = await db
                        .select()
                        .from(databaseBackupDestinationStates)
                        .where(
                            eq(
                                databaseBackupDestinationStates.databaseId,
                                databaseId
                            )
                        )
                        .limit(1)
                    return row ?? null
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
                        .where(inArray(databaseBackupExecutions.id, [...ids]))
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
