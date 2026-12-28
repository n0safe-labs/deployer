import { and, desc, eq, sql } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import type {
    OrchestratorBackupRunFinishInput,
    OrchestratorBackupRunRecordDrillInput,
    OrchestratorBackupRunRecordPrunedInput,
    OrchestratorBackupRunRow,
    OrchestratorBackupRunStartInput,
    OrchestratorBackupScheduleClaimLeaseInput,
    OrchestratorBackupScheduleMarkAttemptInput,
    OrchestratorBackupScheduleMarkErrorInput,
    OrchestratorBackupScheduleMarkSuccessInput,
    OrchestratorBackupScheduleRow,
    OrchestratorBackupScheduleUpdateInput,
} from '@deployer/orchestrator-contracts'
import {
    platformBackupRuns,
    platformBackupSchedules,
} from '@deployer/schema/global/platform/platform-backup'
import {
    PlatformDatabasePort,
    storage,
    StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

/** The singleton: the schema's CHECK constraint admits no other id. */
export const PLATFORM_BACKUP_SCHEDULE_ID = 'default'

/** The newest rows the screen reads; bounded again by the contract's query. */
const BACKUP_RUN_LIST_LIMIT_MAX = 50

/** A safe sentence never grows past this; a run row is evidence, not a stack trace. */
const SAFE_ERROR_MAX_LENGTH = 1_000

const safeText = (value: string | null): string | null =>
    value === null ? null : value.slice(0, SAFE_ERROR_MAX_LENGTH)

export type PlatformBackupRepositoryShape = {
    readonly readSchedule: () => Effect.Effect<
        OrchestratorBackupScheduleRow | null,
        StorageFailure,
        PlatformDatabasePort
    >
    readonly ensureSchedule: () => Effect.Effect<
        OrchestratorBackupScheduleRow,
        StorageFailure,
        PlatformDatabasePort
    >
    readonly updateSchedule: (
        input: OrchestratorBackupScheduleUpdateInput
    ) => Effect.Effect<
        OrchestratorBackupScheduleRow,
        StorageFailure,
        PlatformDatabasePort
    >
    readonly claimLease: (
        input: OrchestratorBackupScheduleClaimLeaseInput
    ) => Effect.Effect<
        { readonly claimed: boolean },
        StorageFailure,
        PlatformDatabasePort
    >
    readonly releaseLease: (
        owner: string
    ) => Effect.Effect<void, StorageFailure, PlatformDatabasePort>
    readonly markAttempt: (
        input: OrchestratorBackupScheduleMarkAttemptInput
    ) => Effect.Effect<void, StorageFailure, PlatformDatabasePort>
    readonly markSuccess: (
        input: OrchestratorBackupScheduleMarkSuccessInput
    ) => Effect.Effect<void, StorageFailure, PlatformDatabasePort>
    readonly markError: (
        input: OrchestratorBackupScheduleMarkErrorInput
    ) => Effect.Effect<void, StorageFailure, PlatformDatabasePort>
    readonly startRun: (
        input: OrchestratorBackupRunStartInput
    ) => Effect.Effect<
        OrchestratorBackupRunRow,
        StorageFailure,
        PlatformDatabasePort
    >
    readonly finishRun: (
        input: OrchestratorBackupRunFinishInput
    ) => Effect.Effect<
        OrchestratorBackupRunRow | null,
        StorageFailure,
        PlatformDatabasePort
    >
    readonly recordDrill: (
        input: OrchestratorBackupRunRecordDrillInput
    ) => Effect.Effect<void, StorageFailure, PlatformDatabasePort>
    readonly recordPruned: (
        input: OrchestratorBackupRunRecordPrunedInput
    ) => Effect.Effect<void, StorageFailure, PlatformDatabasePort>
    readonly listRuns: (
        limit: number
    ) => Effect.Effect<
        { readonly runs: OrchestratorBackupRunRow[] },
        StorageFailure,
        PlatformDatabasePort
    >
}

/** Platform database access for the backup schedule and attempt ledger. */
export class PlatformBackupRepository extends Context.Service<
    PlatformBackupRepository,
    PlatformBackupRepositoryShape
>()('orchestrator/PlatformBackupRepository') {
    static readonly live = class PlatformBackupRepositoryImpl implements PlatformBackupRepositoryShape {
        readSchedule(): ReturnType<
            PlatformBackupRepositoryShape['readSchedule']
        > {
            return Effect.gen(function* () {
                const database = yield* PlatformDatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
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
                )
            })
        }

        ensureSchedule(): ReturnType<
            PlatformBackupRepositoryShape['ensureSchedule']
        > {
            return Effect.gen(function* () {
                const database = yield* PlatformDatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const inserted = yield* db
                            .insert(platformBackupSchedules)
                            .values({ id: PLATFORM_BACKUP_SCHEDULE_ID })
                            .onConflictDoNothing()
                            .returning()
                        const row = inserted[0]
                        if (row !== undefined) return row
                        const rows = yield* db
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
                            return yield* Effect.fail(
                                new StorageFailure({
                                    cause: new Error(
                                        'The platform backup schedule row could not be created'
                                    ),
                                })
                            )
                        }
                        return existing
                    })
                )
            })
        }

        updateSchedule(
            input: OrchestratorBackupScheduleUpdateInput
        ): ReturnType<PlatformBackupRepositoryShape['updateSchedule']> {
            return Effect.gen(function* () {
                const database = yield* PlatformDatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const now = new Date()
                        const rows = yield* db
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
                            return yield* Effect.fail(
                                new StorageFailure({
                                    cause: new Error(
                                        'The platform backup schedule upsert returned no row'
                                    ),
                                })
                            )
                        }
                        return written
                    })
                )
            })
        }

        claimLease(
            input: OrchestratorBackupScheduleClaimLeaseInput
        ): ReturnType<PlatformBackupRepositoryShape['claimLease']> {
            return Effect.gen(function* () {
                const database = yield* PlatformDatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const result = yield* db.execute(sql`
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
                        return { claimed: result.rows.length > 0 }
                    })
                )
            })
        }

        releaseLease(
            owner: string
        ): ReturnType<PlatformBackupRepositoryShape['releaseLease']> {
            return Effect.gen(function* () {
                const database = yield* PlatformDatabasePort
                yield* storage(database, (db) =>
                    db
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
                        .pipe(Effect.asVoid)
                )
            })
        }

        markAttempt(
            input: OrchestratorBackupScheduleMarkAttemptInput
        ): ReturnType<PlatformBackupRepositoryShape['markAttempt']> {
            return Effect.gen(function* () {
                const database = yield* PlatformDatabasePort
                yield* storage(database, (db) =>
                    db
                        .update(platformBackupSchedules)
                        .set({
                            lastAttemptAt: input.at,
                            updatedAt: input.at,
                        })
                        .where(
                            eq(
                                platformBackupSchedules.id,
                                PLATFORM_BACKUP_SCHEDULE_ID
                            )
                        )
                        .pipe(Effect.asVoid)
                )
            })
        }

        markSuccess(
            input: OrchestratorBackupScheduleMarkSuccessInput
        ): ReturnType<PlatformBackupRepositoryShape['markSuccess']> {
            return Effect.gen(function* () {
                const database = yield* PlatformDatabasePort
                yield* storage(database, (db) =>
                    db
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
                        .pipe(Effect.asVoid)
                )
            })
        }

        markError(
            input: OrchestratorBackupScheduleMarkErrorInput
        ): ReturnType<PlatformBackupRepositoryShape['markError']> {
            return Effect.gen(function* () {
                const database = yield* PlatformDatabasePort
                yield* storage(database, (db) =>
                    db
                        .update(platformBackupSchedules)
                        .set({
                            lastError: input.error.slice(
                                0,
                                SAFE_ERROR_MAX_LENGTH
                            ),
                            updatedAt: new Date(),
                        })
                        .where(
                            eq(
                                platformBackupSchedules.id,
                                PLATFORM_BACKUP_SCHEDULE_ID
                            )
                        )
                        .pipe(Effect.asVoid)
                )
            })
        }

        startRun(
            input: OrchestratorBackupRunStartInput
        ): ReturnType<PlatformBackupRepositoryShape['startRun']> {
            return Effect.gen(function* () {
                const database = yield* PlatformDatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
                            .insert(platformBackupRuns)
                            .values({
                                trigger: input.trigger,
                                status: 'running',
                                startedAt: input.startedAt,
                            })
                            .returning()
                        const written = rows[0]
                        if (written === undefined) {
                            return yield* Effect.fail(
                                new StorageFailure({
                                    cause: new Error(
                                        'The platform backup run insert returned no row'
                                    ),
                                })
                            )
                        }
                        return written
                    })
                )
            })
        }

        finishRun(
            input: OrchestratorBackupRunFinishInput
        ): ReturnType<PlatformBackupRepositoryShape['finishRun']> {
            return Effect.gen(function* () {
                const database = yield* PlatformDatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
                            .update(platformBackupRuns)
                            .set({
                                status: input.status,
                                backupId: input.backupId,
                                sizeBytes: input.sizeBytes,
                                sha256: input.sha256,
                                drillStatus: input.drillStatus,
                                drillMessage: safeText(input.drillMessage),
                                pruned: input.pruned,
                                error: safeText(input.error),
                                finishedAt: input.finishedAt,
                            })
                            .where(eq(platformBackupRuns.id, input.id))
                            .returning()
                        return rows[0] ?? null
                    })
                )
            })
        }

        recordDrill(
            input: OrchestratorBackupRunRecordDrillInput
        ): ReturnType<PlatformBackupRepositoryShape['recordDrill']> {
            return Effect.gen(function* () {
                const database = yield* PlatformDatabasePort
                yield* storage(database, (db) =>
                    db
                        .update(platformBackupRuns)
                        .set({
                            drillStatus: input.drillStatus,
                            drillMessage: safeText(input.drillMessage),
                        })
                        .where(eq(platformBackupRuns.id, input.id))
                        .pipe(Effect.asVoid)
                )
            })
        }

        recordPruned(
            input: OrchestratorBackupRunRecordPrunedInput
        ): ReturnType<PlatformBackupRepositoryShape['recordPruned']> {
            return Effect.gen(function* () {
                const database = yield* PlatformDatabasePort
                yield* storage(database, (db) =>
                    db
                        .update(platformBackupRuns)
                        .set({ pruned: input.pruned })
                        .where(eq(platformBackupRuns.id, input.id))
                        .pipe(Effect.asVoid)
                )
            })
        }

        listRuns(
            limit: number
        ): ReturnType<PlatformBackupRepositoryShape['listRuns']> {
            return Effect.gen(function* () {
                const database = yield* PlatformDatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
                            .select()
                            .from(platformBackupRuns)
                            .orderBy(
                                desc(platformBackupRuns.startedAt),
                                desc(platformBackupRuns.id)
                            )
                            .limit(
                                Math.min(
                                    Math.max(1, Math.trunc(limit)),
                                    BACKUP_RUN_LIST_LIMIT_MAX
                                )
                            )
                        return { runs: rows }
                    })
                )
            })
        }
    }
}
