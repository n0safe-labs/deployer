import { Context, Effect } from 'effect'

import type {
    PlatformBackupDrillStatus,
    PlatformBackupRunRow,
    PlatformBackupRunTrigger,
} from '@deployer/schema/global/platform/platform-backup'
import type { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import type { StorageFailure } from '@deployer/shared/core/modules/database/storage-failure'
import type { ServiceClients } from '@deployer/shared/server'

import { callOrchestratorPlatform } from '../../platform-audit/repositories/platform-internal.client'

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
    }) => Effect.Effect<
        PlatformBackupRunRow,
        StorageFailure,
        ServiceClients | PlatformSecret
    >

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
        ServiceClients | PlatformSecret
    >

    /** Attach the drill outcome; the run stays `completed` when a drill fails. */
    readonly recordDrill: (input: {
        readonly id: string
        readonly drillStatus: PlatformBackupDrillStatus
        readonly drillMessage: string | null
    }) => Effect.Effect<void, StorageFailure, ServiceClients | PlatformSecret>

    /** Attach the retention count once the prune step has run. */
    readonly recordPruned: (input: {
        readonly id: string
        readonly pruned: number
    }) => Effect.Effect<void, StorageFailure, ServiceClients | PlatformSecret>

    /** Newest first, bounded by the caller and the contract. */
    readonly listRuns: (
        limit: number
    ) => Effect.Effect<
        readonly PlatformBackupRunRow[],
        StorageFailure,
        ServiceClients | PlatformSecret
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
            return callOrchestratorPlatform((client) =>
                client.startBackupRun({
                    trigger: input.trigger,
                    startedAt: input.startedAt,
                })
            )
        }

        finishRun(
            input: BackupRunFinish
        ): ReturnType<BackupRunRepositoryShape['finishRun']> {
            return callOrchestratorPlatform((client) =>
                client.finishBackupRun({
                    id: input.id,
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
            )
        }

        recordDrill(
            input: Parameters<BackupRunRepositoryShape['recordDrill']>[0]
        ): ReturnType<BackupRunRepositoryShape['recordDrill']> {
            return callOrchestratorPlatform((client) =>
                client
                    .recordBackupRunDrill({
                        id: input.id,
                        drillStatus: input.drillStatus,
                        drillMessage: safeText(input.drillMessage),
                    })
                    .pipe(Effect.asVoid)
            )
        }

        recordPruned(
            input: Parameters<BackupRunRepositoryShape['recordPruned']>[0]
        ): ReturnType<BackupRunRepositoryShape['recordPruned']> {
            return callOrchestratorPlatform((client) =>
                client
                    .recordBackupRunPruned({
                        id: input.id,
                        pruned: input.pruned,
                    })
                    .pipe(Effect.asVoid)
            )
        }

        listRuns(
            limit: number
        ): ReturnType<BackupRunRepositoryShape['listRuns']> {
            return callOrchestratorPlatform((client) =>
                client
                    .listBackupRuns({
                        limit: Math.min(
                            Math.max(1, Math.trunc(limit)),
                            BACKUP_RUN_LIST_LIMIT_MAX
                        ),
                    })
                    .pipe(Effect.map((result) => result.runs))
            )
        }
    }
}
