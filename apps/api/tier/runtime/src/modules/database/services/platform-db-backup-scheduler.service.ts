import { Context, Duration, Effect } from 'effect'

import { DockerEngine } from '@deployer/docker'

import { BackupDestination } from '../../../core/backup/backup-destination.service'
import { BackupEncryption } from '../../../core/backup/backup-encryption.service'
import { PlatformDbBackupConfigPort } from '../platform-db-backup.ports'

import { PlatformDbBackupService } from './platform-db-backup.service'

type PlatformDbBackupSchedulerShape = {
    readonly run: () => Effect.Effect<
        void,
        unknown,
        | DockerEngine
        | PlatformDbBackupConfigPort
        | PlatformDbBackupService
        | BackupDestination
        | BackupEncryption
    >
}

/**
 * Optional periodic platform database backup.
 *
 * `PLATFORM_DB_BACKUP_INTERVAL_SECONDS=0` (the default) disables it: the loop
 * parks on `Effect.never` and is interrupted at shutdown like every other
 * lifecycle. When enabled, each tick is one dump followed by retention.
 *
 * A failed tick is logged and the next interval still runs; a backup never
 * takes the platform down. The scheduler does not restore anything — restore
 * is a manual, confirmation-gated operation.
 */
export class PlatformDbBackupScheduler extends Context.Service<
    PlatformDbBackupScheduler,
    PlatformDbBackupSchedulerShape
>()('runtime/PlatformDbBackupScheduler') {
    static readonly live = class PlatformDbBackupSchedulerImpl {
        run(): Effect.Effect<
            void,
            unknown,
            | DockerEngine
            | PlatformDbBackupConfigPort
            | PlatformDbBackupService
            | BackupDestination
            | BackupEncryption
        > {
            return Effect.gen(function* () {
                const config = yield* PlatformDbBackupConfigPort
                const interval = config.intervalSeconds()
                if (interval <= 0) {
                    yield* Effect.logInfo(
                        'Scheduled platform database backups are disabled (PLATFORM_DB_BACKUP_INTERVAL_SECONDS=0)'
                    )
                    return yield* Effect.never
                }

                const backups = yield* PlatformDbBackupService
                yield* Effect.forever(
                    Effect.gen(function* () {
                        yield* Effect.sleep(Duration.seconds(interval))
                        yield* backups.createScheduledBackup().pipe(
                            Effect.tap((backup) =>
                                Effect.logInfo(
                                    `Platform database backup ${backup.id} completed (${String(backup.sizeBytes)} bytes)`
                                )
                            ),
                            Effect.catchCause((cause) =>
                                Effect.logWarning(
                                    `Scheduled platform database backup failed: ${String(cause)}`
                                )
                            )
                        )
                    })
                )
            })
        }
    }
}
