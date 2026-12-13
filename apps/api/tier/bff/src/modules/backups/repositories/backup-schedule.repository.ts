import { and, eq, sql } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    platformBackupSchedules,
    type PlatformBackupScheduleRow,
} from '@deployer/nest-schema/global/platform/platform-backup'
import {
    DatabasePort,
    storage,
    type StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

/** The singleton: the schema's CHECK constraint admits no other id. */
export const PLATFORM_BACKUP_SCHEDULE_ID = 'default'

/** The complete replacement an operator's save writes; `updated_by` is the session. */
export type BackupScheduleUpdate = {
    readonly enabled: boolean
    readonly intervalSeconds: number
    readonly retentionKeep: number
    readonly drillAfter: boolean
    readonly updatedBy: string | null
}

/** A safe sentence never grows past this; the column is for a reason, not a stack. */
const SAFE_ERROR_MAX_LENGTH = 1_000

/**
 * When the schedule next becomes due.
 *
 * A disabled row has no next run. A row that never attempted a run is due now,
 * which is what makes enabling a schedule take effect on the next tick instead
 * of after one whole interval.
 */
export function nextRunAtOf(
    row: Pick<
        PlatformBackupScheduleRow,
        'enabled' | 'intervalSeconds' | 'lastAttemptAt'
    >,
    now: Date
): Date | null {
    if (!row.enabled) return null
    if (row.lastAttemptAt === null) return now
    return new Date(row.lastAttemptAt.getTime() + row.intervalSeconds * 1_000)
}

/**
 * Is this tick due?
 *
 * `last_attempt_at` is written before the dump, so a failed attempt also waits
 * a whole interval. That is deliberate: a broken runtime must not turn a daily
 * schedule into a busy retry loop.
 */
export function isScheduleDue(
    row: Pick<
        PlatformBackupScheduleRow,
        'enabled' | 'intervalSeconds' | 'lastAttemptAt'
    >,
    now: Date
): boolean {
    if (!row.enabled) return false
    if (row.lastAttemptAt === null) return true
    return (
        now.getTime() - row.lastAttemptAt.getTime() >=
        row.intervalSeconds * 1_000
    )
}

export type BackupScheduleRepositoryShape = {
    /** The stored row, or null before the seed migration ran. */
    readonly read: () => Effect.Effect<
        PlatformBackupScheduleRow | null,
        StorageFailure,
        DatabasePort
    >

    /**
     * The stored row, inserting the disabled singleton when it is missing.
     *
     * The migration seeds it, so this only matters for a database restored from
     * a volume that kept the schema but lost the seed. A missing row is never
     * read as "enabled": the insert carries the schema's disabled default.
     */
    readonly ensure: () => Effect.Effect<
        PlatformBackupScheduleRow,
        StorageFailure,
        DatabasePort
    >

    /** Replace the schedule; the row's own columns are the single source. */
    readonly update: (
        input: BackupScheduleUpdate
    ) => Effect.Effect<PlatformBackupScheduleRow, StorageFailure, DatabasePort>

    /**
     * Claim the tick lease in ONE statement.
     *
     * The predicate is the whole coordination: an enabled row whose lease is
     * absent or expired can be claimed; a second replica's UPDATE matches no
     * row and reports `false`. `lease_until` is computed by PostgreSQL so a BFF
     * replica with a skewed clock cannot steal a fresh lease.
     */
    readonly claimLease: (input: {
        readonly owner: string
        readonly ttlMs: number
    }) => Effect.Effect<boolean, StorageFailure, DatabasePort>

    /** Release the lease, but only when this tick still owns it. */
    readonly releaseLease: (
        owner: string
    ) => Effect.Effect<void, StorageFailure, DatabasePort>

    /** Record that a tick started, before the runtime is called. */
    readonly markAttempt: (
        at: Date
    ) => Effect.Effect<void, StorageFailure, DatabasePort>

    /** Record an archive-producing success and clear the previous error. */
    readonly markSuccess: (input: {
        readonly at: Date
        readonly backupId: string
    }) => Effect.Effect<void, StorageFailure, DatabasePort>

    /** Record a safe failure sentence without touching `last_success_at`. */
    readonly markError: (
        error: string
    ) => Effect.Effect<void, StorageFailure, DatabasePort>
}

export class BackupScheduleRepository extends Context.Service<
    BackupScheduleRepository,
    BackupScheduleRepositoryShape
>()('bff/BackupScheduleRepository') {
    static readonly live = class BackupScheduleRepositoryImpl implements BackupScheduleRepositoryShape {
        read(): ReturnType<BackupScheduleRepositoryShape['read']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const rows = await db
                        .select()
                        .from(platformBackupSchedules)
                        .where(
                            eq(
                                platformBackupSchedules.id,
                                PLATFORM_BACKUP_SCHEDULE_ID
                            )
                        )
                        .limit(1)
                    return rows[0] ?? null
                })
            })
        }

        ensure(): ReturnType<BackupScheduleRepositoryShape['ensure']> {
            return Effect.gen({ self: this }, function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const inserted = await db
                        .insert(platformBackupSchedules)
                        .values({ id: PLATFORM_BACKUP_SCHEDULE_ID })
                        .onConflictDoNothing()
                        .returning()
                    const row = inserted[0]
                    if (row !== undefined) return row
                    const rows = await db
                        .select()
                        .from(platformBackupSchedules)
                        .where(
                            eq(
                                platformBackupSchedules.id,
                                PLATFORM_BACKUP_SCHEDULE_ID
                            )
                        )
                        .limit(1)
                    const existing = rows[0]
                    if (existing === undefined) {
                        throw new Error(
                            'The platform backup schedule row could not be created'
                        )
                    }
                    return existing
                })
            })
        }

        update(
            input: BackupScheduleUpdate
        ): ReturnType<BackupScheduleRepositoryShape['update']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const now = new Date()
                    const rows = await db
                        .insert(platformBackupSchedules)
                        .values({
                            id: PLATFORM_BACKUP_SCHEDULE_ID,
                            enabled: input.enabled,
                            intervalSeconds: input.intervalSeconds,
                            retentionKeep: input.retentionKeep,
                            drillAfter: input.drillAfter,
                            updatedBy: input.updatedBy,
                            updatedAt: now,
                        })
                        .onConflictDoUpdate({
                            target: platformBackupSchedules.id,
                            set: {
                                enabled: input.enabled,
                                intervalSeconds: input.intervalSeconds,
                                retentionKeep: input.retentionKeep,
                                drillAfter: input.drillAfter,
                                updatedBy: input.updatedBy,
                                updatedAt: now,
                            },
                        })
                        .returning()
                    const written = rows[0]
                    if (written === undefined) {
                        throw new Error(
                            'The platform backup schedule upsert returned no row'
                        )
                    }
                    return written
                })
            })
        }

        claimLease(
            input: Parameters<BackupScheduleRepositoryShape['claimLease']>[0]
        ): ReturnType<BackupScheduleRepositoryShape['claimLease']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const result = await db.execute(sql`
                        UPDATE "platform_backup_schedules"
                        SET
                            "lease_owner" = ${input.owner},
                            "lease_until" = now() + ${`${String(input.ttlMs)} milliseconds`}::interval,
                            "updated_at" = now()
                        WHERE "id" = ${PLATFORM_BACKUP_SCHEDULE_ID}
                            AND "enabled"
                            AND (
                                "lease_until" IS NULL
                                OR "lease_until" < now()
                            )
                        RETURNING "id"
                    `)
                    return result.rows.length > 0
                })
            })
        }

        releaseLease(
            owner: string
        ): ReturnType<BackupScheduleRepositoryShape['releaseLease']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                yield* storage(database, async (db) => {
                    await db
                        .update(platformBackupSchedules)
                        .set({
                            leaseOwner: null,
                            leaseUntil: null,
                            updatedAt: new Date(),
                        })
                        .where(
                            and(
                                eq(
                                    platformBackupSchedules.id,
                                    PLATFORM_BACKUP_SCHEDULE_ID
                                ),
                                eq(platformBackupSchedules.leaseOwner, owner)
                            )
                        )
                })
            })
        }

        markAttempt(
            at: Date
        ): ReturnType<BackupScheduleRepositoryShape['markAttempt']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                yield* storage(database, async (db) => {
                    await db
                        .update(platformBackupSchedules)
                        .set({ lastAttemptAt: at, updatedAt: at })
                        .where(
                            eq(
                                platformBackupSchedules.id,
                                PLATFORM_BACKUP_SCHEDULE_ID
                            )
                        )
                })
            })
        }

        markSuccess(
            input: Parameters<BackupScheduleRepositoryShape['markSuccess']>[0]
        ): ReturnType<BackupScheduleRepositoryShape['markSuccess']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                yield* storage(database, async (db) => {
                    await db
                        .update(platformBackupSchedules)
                        .set({
                            lastSuccessAt: input.at,
                            lastBackupId: input.backupId,
                            lastError: null,
                            updatedAt: input.at,
                        })
                        .where(
                            eq(
                                platformBackupSchedules.id,
                                PLATFORM_BACKUP_SCHEDULE_ID
                            )
                        )
                })
            })
        }

        markError(
            error: string
        ): ReturnType<BackupScheduleRepositoryShape['markError']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                yield* storage(database, async (db) => {
                    await db
                        .update(platformBackupSchedules)
                        .set({
                            lastError: error.slice(0, SAFE_ERROR_MAX_LENGTH),
                            updatedAt: new Date(),
                        })
                        .where(
                            eq(
                                platformBackupSchedules.id,
                                PLATFORM_BACKUP_SCHEDULE_ID
                            )
                        )
                })
            })
        }
    }
}
