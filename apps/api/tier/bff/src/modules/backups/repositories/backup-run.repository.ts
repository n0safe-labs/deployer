import { desc, eq } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    platformBackupRuns,
    type PlatformBackupDrillStatus,
    type PlatformBackupRunRow,
    type PlatformBackupRunTrigger,
} from '@deployer/nest-schema/global/platform/platform-backup'
import {
    DatabasePort,
    storage,
    type StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

/** The newest rows the screen reads; bounded again by the contract's query. */
export const BACKUP_RUN_LIST_LIMIT_MAX = 50

/** A safe sentence never grows past this; a run row is evidence, not a stack trace. */
const SAFE_ERROR_MAX_LENGTH = 1_000

/** What a finished attempt writes when it really produced an archive. */
export type BackupRunFinish = {
    readonly id: string
    readonly status: 'completed' | 'failed'
    readonly backupId: string | null
    readonly sizeBytes: number | null
    readonly sha256: string | null
    readonly drillStatus: PlatformBackupDrillStatus
    readonly drillMessage: string | null
    readonly pruned: number
    readonly error: string | null
    readonly finishedAt: Date
}

const safeText = (value: string | null): string | null =>
    value === null ? null : value.slice(0, SAFE_ERROR_MAX_LENGTH)

export type BackupRunRepositoryShape = {
    /** Append the `running` row before the runtime is called. */
    readonly startRun: (input: {
        readonly trigger: PlatformBackupRunTrigger
        readonly startedAt: Date
    }) => Effect.Effect<PlatformBackupRunRow, StorageFailure, DatabasePort>

    /**
     * Write the terminal state.
     *
     * Returns null when the row is gone (a manual cleanup, a restored database);
     * the caller logs that instead of turning a finished backup into an error.
     */
    readonly finishRun: (
        input: BackupRunFinish
    ) => Effect.Effect<
        PlatformBackupRunRow | null,
        StorageFailure,
        DatabasePort
    >

    /** Attach the drill outcome; the run stays `completed` when a drill fails. */
    readonly recordDrill: (input: {
        readonly id: string
        readonly drillStatus: PlatformBackupDrillStatus
        readonly drillMessage: string | null
    }) => Effect.Effect<void, StorageFailure, DatabasePort>

    /** Attach the retention count once the prune step has run. */
    readonly recordPruned: (input: {
        readonly id: string
        readonly pruned: number
    }) => Effect.Effect<void, StorageFailure, DatabasePort>

    /** Newest first, bounded by the caller and the contract. */
    readonly listRuns: (
        limit: number
    ) => Effect.Effect<
        readonly PlatformBackupRunRow[],
        StorageFailure,
        DatabasePort
    >
}

export class BackupRunRepository extends Context.Service<
    BackupRunRepository,
    BackupRunRepositoryShape
>()('bff/BackupRunRepository') {
    static readonly live = class BackupRunRepositoryImpl implements BackupRunRepositoryShape {
        startRun(
            input: Parameters<BackupRunRepositoryShape['startRun']>[0]
        ): ReturnType<BackupRunRepositoryShape['startRun']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const rows = await db
                        .insert(platformBackupRuns)
                        .values({
                            trigger: input.trigger,
                            status: 'running',
                            startedAt: input.startedAt,
                        })
                        .returning()
                    const written = rows[0]
                    if (written === undefined) {
                        throw new Error(
                            'The platform backup run insert returned no row'
                        )
                    }
                    return written
                })
            })
        }

        finishRun(
            input: BackupRunFinish
        ): ReturnType<BackupRunRepositoryShape['finishRun']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const rows = await db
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
            })
        }

        recordDrill(
            input: Parameters<BackupRunRepositoryShape['recordDrill']>[0]
        ): ReturnType<BackupRunRepositoryShape['recordDrill']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                yield* storage(database, async (db) => {
                    await db
                        .update(platformBackupRuns)
                        .set({
                            drillStatus: input.drillStatus,
                            drillMessage: safeText(input.drillMessage),
                        })
                        .where(eq(platformBackupRuns.id, input.id))
                })
            })
        }

        recordPruned(
            input: Parameters<BackupRunRepositoryShape['recordPruned']>[0]
        ): ReturnType<BackupRunRepositoryShape['recordPruned']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                yield* storage(database, async (db) => {
                    await db
                        .update(platformBackupRuns)
                        .set({ pruned: input.pruned })
                        .where(eq(platformBackupRuns.id, input.id))
                })
            })
        }

        listRuns(
            limit: number
        ): ReturnType<BackupRunRepositoryShape['listRuns']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) =>
                    db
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
                )
            })
        }
    }
}
