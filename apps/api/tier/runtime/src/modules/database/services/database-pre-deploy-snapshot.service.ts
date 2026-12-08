import { Context, Effect } from 'effect'

import type { DatabaseBackupExecutionDetail } from '@deployer/runtime-contracts'

import { ManagedDatabaseStore } from '../repositories/managed-database.repository'

import { DatabaseBackupService } from './database-backup.service'

/**
 * The pointer a deployment keeps to the snapshot taken before its migration.
 *
 * It names the backup EXECUTION, not a file: an operator restores or drills it
 * through the database backup surface, and retention deleting the execution
 * removes the pointer's target with it.
 */
export type PreDeployDatabaseSnapshot = {
    readonly databaseId: string
    readonly databaseName: string
    readonly executionId: string
    readonly status: 'succeeded' | 'failed'
    readonly sizeBytes: number
    readonly storageKey: string | null
    readonly checksum: string | null
    readonly startedAt: string
    readonly finishedAt: string | null
    readonly error: string | null
    /** How to reach the artifact from the database screen. */
    readonly restore: {
        readonly kind: 'backup-execution'
        readonly databaseId: string
        readonly executionId: string
        readonly procedure: 'databases.backupDrill'
    }
}

export type DatabasePreDeploySnapshotShape =
    DatabasePreDeploySnapshotServiceImpl

function toSnapshot(
    databaseId: string,
    databaseName: string,
    execution: DatabaseBackupExecutionDetail
): PreDeployDatabaseSnapshot {
    return {
        databaseId,
        databaseName,
        executionId: execution.id,
        status: execution.status === 'succeeded' ? 'succeeded' : 'failed',
        sizeBytes: execution.sizeBytes,
        storageKey: execution.storageKey,
        checksum: execution.checksum,
        startedAt: execution.startedAt.toISOString(),
        finishedAt: execution.finishedAt?.toISOString() ?? null,
        error: execution.error,
        restore: {
            kind: 'backup-execution',
            databaseId,
            executionId: execution.id,
            procedure: 'databases.backupDrill',
        },
    }
}

/**
 * The release phase's data-safety step (DEPLOY-054 follow-up).
 *
 * A service that asks for a pre-deploy snapshot gets one durable backup of the
 * managed database it owns BEFORE the migration command runs. The deployment
 * workflow records the returned pointer in its metadata and aborts when the
 * snapshot failed, so a migration can never run on a database whose only
 * recovery point was not written.
 */
/**
 * Take one backup of the managed database attached to the service, or return
 * null when the service owns none. A failed backup is returned (not thrown) so
 * the deployment can record the pointer and abort with the runtime's own
 * sentence.
 */
export class DatabasePreDeploySnapshotServiceImpl {
    snapshotBeforeDeploy(serviceId: string) {
        return Effect.gen(function* () {
            const store = yield* ManagedDatabaseStore
            const database = yield* store.findByServiceId(serviceId)
            if (database === null) return null
            const backups = yield* DatabaseBackupService
            const execution = yield* backups.runBackup({
                databaseId: database.id,
            })
            return toSnapshot(database.id, database.name, execution)
        })
    }
}

export class DatabasePreDeploySnapshotService extends Context.Service<
    DatabasePreDeploySnapshotService,
    DatabasePreDeploySnapshotShape
>()('runtime/DatabasePreDeploySnapshotService') {
    static readonly live = DatabasePreDeploySnapshotServiceImpl
}
