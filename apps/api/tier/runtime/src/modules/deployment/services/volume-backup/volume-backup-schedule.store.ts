import { randomUUID } from 'node:crypto'

import { and, desc, eq, lte, asc, sql } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    serviceVolumeBackupRuns,
    serviceVolumeBackupSchedules,
} from '@deployer/schema/global/runtime/volume-backup'
import type {
    ServiceVolumeBackupRun,
    ServiceVolumeBackupSchedule,
} from '@deployer/runtime-contracts'

import { RuntimeDb } from '../../../../core/database/runtime-db'
import {
    RuntimeConflict,
    RuntimeNotFound,
} from '../../../../core/runtime.errors'

type ScheduleRow = typeof serviceVolumeBackupSchedules.$inferSelect
type RunRow = typeof serviceVolumeBackupRuns.$inferSelect

export type ServiceVolumeBackupScheduleRecord = ServiceVolumeBackupSchedule
export type ServiceVolumeBackupRunRecord = ServiceVolumeBackupRun

export type ServiceVolumeBackupScheduleStoreShape =
    ServiceVolumeBackupScheduleStoreImpl

export function toScheduleRow(
    row: ScheduleRow
): ServiceVolumeBackupScheduleRecord {
    return {
        id: row.id,
        serviceId: row.serviceId,
        volumeName: row.volumeName,
        cron: row.cron,
        enabled: row.enabled,
        retention: row.retention,
        lastRunAt: row.lastRunAt ?? null,
        nextRunAt: row.nextRunAt ?? null,
        lastStatus: row.lastStatus ?? null,
        lastError: row.lastError ?? null,
        createdBy: row.createdBy,
        updatedBy: row.updatedBy,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    }
}

export function toRunRow(row: RunRow): ServiceVolumeBackupRunRecord {
    return {
        id: row.id,
        scheduleId: row.scheduleId ?? null,
        serviceId: row.serviceId,
        volumeName: row.volumeName,
        trigger: row.triggerKind,
        status: row.status,
        backupId: row.backupId ?? null,
        sizeBytes: row.sizeBytes,
        error: row.error ?? null,
        startedAt: row.startedAt,
        finishedAt: row.finishedAt ?? null,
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
                    reason: `${label}: ${
                        cause instanceof Error ? cause.message : String(cause)
                    }`,
                })
            )
        )
    )
}

export class ServiceVolumeBackupScheduleStoreImpl {
    list(input: { readonly serviceId?: string; readonly limit: number }) {
        return wrap(
            'Failed to list service-volume backup schedules',
            Effect.gen(function* () {
                const database = yield* RuntimeDb
                return yield* database.use(async (db) => {
                    const rows = await db
                        .select()
                        .from(serviceVolumeBackupSchedules)
                        .where(
                            input.serviceId === undefined
                                ? sql`true`
                                : eq(
                                      serviceVolumeBackupSchedules.serviceId,
                                      input.serviceId
                                  )
                        )
                        .orderBy(
                            desc(serviceVolumeBackupSchedules.createdAt),
                            desc(serviceVolumeBackupSchedules.id)
                        )
                        .limit(input.limit)
                    return rows.map(toScheduleRow)
                })
            })
        )
    }

    findById(id: string) {
        return wrap(
            'Failed to read the service-volume backup schedule',
            Effect.gen(function* () {
                const database = yield* RuntimeDb
                return yield* database.use(async (db) => {
                    const [row] = await db
                        .select()
                        .from(serviceVolumeBackupSchedules)
                        .where(eq(serviceVolumeBackupSchedules.id, id))
                        .limit(1)
                    return row === undefined ? null : toScheduleRow(row)
                })
            })
        )
    }

    findByServiceVolume(serviceId: string, volumeName: string) {
        return wrap(
            'Failed to read the service-volume backup schedule',
            Effect.gen(function* () {
                const database = yield* RuntimeDb
                return yield* database.use(async (db) => {
                    const [row] = await db
                        .select()
                        .from(serviceVolumeBackupSchedules)
                        .where(
                            and(
                                eq(
                                    serviceVolumeBackupSchedules.serviceId,
                                    serviceId
                                ),
                                eq(
                                    serviceVolumeBackupSchedules.volumeName,
                                    volumeName
                                )
                            )
                        )
                        .limit(1)
                    return row === undefined ? null : toScheduleRow(row)
                })
            })
        )
    }

    create(input: {
        readonly serviceId: string
        readonly volumeName: string
        readonly cron: string
        readonly enabled: boolean
        readonly retention: number
        readonly nextRunAt: Date | null
        readonly actor: string
    }) {
        return wrap(
            'Failed to create the service-volume backup schedule',
            Effect.gen(function* () {
                const database = yield* RuntimeDb
                const now = new Date()
                const result = yield* database.use(async (db) => {
                    const [created] = await db
                        .insert(serviceVolumeBackupSchedules)
                        .values({
                            id: randomUUID(),
                            serviceId: input.serviceId,
                            volumeName: input.volumeName,
                            cron: input.cron,
                            enabled: input.enabled,
                            retention: input.retention,
                            nextRunAt: input.nextRunAt,
                            createdBy: input.actor,
                            updatedBy: input.actor,
                            createdAt: now,
                            updatedAt: now,
                        })
                        .onConflictDoNothing()
                        .returning()
                    if (created !== undefined) {
                        return {
                            ok: true as const,
                            row: toScheduleRow(created),
                        }
                    }
                    const [existing] = await db
                        .select()
                        .from(serviceVolumeBackupSchedules)
                        .where(
                            and(
                                eq(
                                    serviceVolumeBackupSchedules.serviceId,
                                    input.serviceId
                                ),
                                eq(
                                    serviceVolumeBackupSchedules.volumeName,
                                    input.volumeName
                                )
                            )
                        )
                        .limit(1)
                    return {
                        ok: false as const,
                        exists: existing !== undefined,
                    }
                })
                if (result.ok) return result.row
                return yield* Effect.fail(
                    new RuntimeConflict({
                        reason: result.exists
                            ? `A backup schedule already exists for volume '${input.volumeName}' of this service`
                            : 'The service-volume backup schedule was not created',
                    })
                )
            })
        )
    }

    update(
        id: string,
        patch: {
            readonly cron?: string
            readonly enabled?: boolean
            readonly retention?: number
            readonly nextRunAt?: Date | null
            readonly actor: string
        }
    ) {
        return wrap(
            'Failed to update the service-volume backup schedule',
            Effect.gen(function* () {
                const database = yield* RuntimeDb
                return yield* database.use(async (db) => {
                    const [updated] = await db
                        .update(serviceVolumeBackupSchedules)
                        .set({
                            updatedAt: new Date(),
                            updatedBy: patch.actor,
                            ...(patch.cron === undefined
                                ? {}
                                : { cron: patch.cron }),
                            ...(patch.enabled === undefined
                                ? {}
                                : { enabled: patch.enabled }),
                            ...(patch.retention === undefined
                                ? {}
                                : { retention: patch.retention }),
                            ...(patch.nextRunAt === undefined
                                ? {}
                                : { nextRunAt: patch.nextRunAt }),
                        })
                        .where(eq(serviceVolumeBackupSchedules.id, id))
                        .returning()
                    return updated === undefined ? null : toScheduleRow(updated)
                })
            })
        )
    }

    delete(id: string) {
        return wrap(
            'Failed to delete the service-volume backup schedule',
            Effect.gen(function* () {
                const database = yield* RuntimeDb
                return yield* database.use(async (db) => {
                    const [removed] = await db
                        .delete(serviceVolumeBackupSchedules)
                        .where(eq(serviceVolumeBackupSchedules.id, id))
                        .returning()
                    return removed !== undefined
                })
            })
        )
    }

    due(now: Date, limit = 50) {
        return wrap(
            'Failed to read due service-volume backup schedules',
            Effect.gen(function* () {
                const database = yield* RuntimeDb
                return yield* database.use(async (db) => {
                    const rows = await db
                        .select()
                        .from(serviceVolumeBackupSchedules)
                        .where(
                            and(
                                eq(serviceVolumeBackupSchedules.enabled, true),
                                lte(serviceVolumeBackupSchedules.nextRunAt, now)
                            )
                        )
                        .orderBy(
                            asc(serviceVolumeBackupSchedules.nextRunAt),
                            asc(serviceVolumeBackupSchedules.id)
                        )
                        .limit(limit)
                    return rows.map(toScheduleRow)
                })
            })
        )
    }

    /**
     * Atomically advance a due schedule's nextRunAt only if it is still due;
     * false means another replica already claimed this tick.
     */
    claimDue(id: string, now: Date, nextRunAt: Date | null) {
        return wrap(
            'Failed to claim the service-volume backup schedule',
            Effect.gen(function* () {
                const database = yield* RuntimeDb
                const row = yield* database.use(async (db) => {
                    const [claimed] = await db
                        .update(serviceVolumeBackupSchedules)
                        .set({
                            lastRunAt: now,
                            nextRunAt,
                            updatedAt: now,
                        })
                        .where(
                            and(
                                eq(serviceVolumeBackupSchedules.id, id),
                                eq(serviceVolumeBackupSchedules.enabled, true),
                                lte(serviceVolumeBackupSchedules.nextRunAt, now)
                            )
                        )
                        .returning({ id: serviceVolumeBackupSchedules.id })
                    return claimed ?? null
                })
                return row !== null
            })
        )
    }

    markRunResult(
        id: string,
        input: {
            readonly lastRunAt?: Date
            readonly nextRunAt?: Date | null
            readonly status: 'running' | 'succeeded' | 'failed'
            readonly error: string | null
        }
    ) {
        return wrap(
            'Failed to record the service-volume backup run state',
            Effect.gen(function* () {
                const database = yield* RuntimeDb
                const updated = yield* database.use(async (db) => {
                    const [row] = await db
                        .update(serviceVolumeBackupSchedules)
                        .set({
                            lastStatus: input.status,
                            lastError: input.error,
                            updatedAt: new Date(),
                            ...(input.lastRunAt === undefined
                                ? {}
                                : { lastRunAt: input.lastRunAt }),
                            ...(input.nextRunAt === undefined
                                ? {}
                                : { nextRunAt: input.nextRunAt }),
                        })
                        .where(eq(serviceVolumeBackupSchedules.id, id))
                        .returning()
                    return row === undefined ? null : toScheduleRow(row)
                })
                if (updated === null) {
                    return yield* Effect.fail(
                        new RuntimeNotFound({
                            reason: `Service-volume backup schedule "${id}" was not found`,
                        })
                    )
                }
                return updated
            })
        )
    }

    startRun(input: {
        readonly scheduleId: string | null
        readonly serviceId: string
        readonly volumeName: string
        readonly trigger: 'scheduled' | 'manual'
    }) {
        return wrap(
            'Failed to record the service-volume backup run',
            Effect.gen(function* () {
                const database = yield* RuntimeDb
                const now = new Date()
                const created = yield* database.use(async (db) => {
                    const [row] = await db
                        .insert(serviceVolumeBackupRuns)
                        .values({
                            id: randomUUID(),
                            scheduleId: input.scheduleId,
                            serviceId: input.serviceId,
                            volumeName: input.volumeName,
                            triggerKind: input.trigger,
                            status: 'running',
                            sizeBytes: 0,
                            startedAt: now,
                            createdAt: now,
                        })
                        .returning()
                    return row === undefined ? null : toRunRow(row)
                })
                if (created === null) {
                    return yield* Effect.fail(
                        new RuntimeConflict({
                            reason: 'The service-volume backup run was not recorded',
                        })
                    )
                }
                return created
            })
        )
    }

    finishRun(
        id: string,
        result: {
            readonly status: 'succeeded' | 'failed'
            readonly backupId?: string | null
            readonly sizeBytes?: number
            readonly error?: string | null
        }
    ) {
        return wrap(
            'Failed to finish the service-volume backup run',
            Effect.gen(function* () {
                const database = yield* RuntimeDb
                const updated = yield* database.use(async (db) => {
                    const [row] = await db
                        .update(serviceVolumeBackupRuns)
                        .set({
                            status: result.status,
                            backupId: result.backupId ?? null,
                            sizeBytes: Math.max(0, result.sizeBytes ?? 0),
                            error: result.error ?? null,
                            finishedAt: new Date(),
                        })
                        .where(eq(serviceVolumeBackupRuns.id, id))
                        .returning()
                    return row === undefined ? null : toRunRow(row)
                })
                if (updated === null) {
                    return yield* Effect.fail(
                        new RuntimeNotFound({
                            reason: `Service-volume backup run "${id}" was not found`,
                        })
                    )
                }
                return updated
            })
        )
    }

    listRuns(scheduleId: string, limit: number) {
        return wrap(
            'Failed to list service-volume backup runs',
            Effect.gen(function* () {
                const database = yield* RuntimeDb
                return yield* database.use(async (db) => {
                    const rows = await db
                        .select()
                        .from(serviceVolumeBackupRuns)
                        .where(
                            eq(serviceVolumeBackupRuns.scheduleId, scheduleId)
                        )
                        .orderBy(
                            desc(serviceVolumeBackupRuns.startedAt),
                            desc(serviceVolumeBackupRuns.id)
                        )
                        .limit(limit)
                    return rows.map(toRunRow)
                })
            })
        )
    }
}

export class ServiceVolumeBackupScheduleStore extends Context.Service<
    ServiceVolumeBackupScheduleStore,
    ServiceVolumeBackupScheduleStoreShape
>()('runtime/ServiceVolumeBackupScheduleStore') {
    static readonly live: ServiceVolumeBackupScheduleStoreShape =
        new ServiceVolumeBackupScheduleStoreImpl()
}
