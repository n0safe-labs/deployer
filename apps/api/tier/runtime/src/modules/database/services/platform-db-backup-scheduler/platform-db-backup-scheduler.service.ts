import { Context, Duration, Effect } from 'effect'

import { DockerEngine } from '@deployer/docker'

import { BackupDestination } from '../../../../core/backup/backup-destination/backup-destination.service'
import { BackupEncryption } from '../../../../core/backup/backup-encryption/backup-encryption.service'
import { PlatformDbBackupConfigPort } from '../../platform-db-backup/platform-db-backup.ports'

import { PlatformDbBackupService } from '../platform-db-backup/platform-db-backup.service'

type PlatformDbBackupSchedulerShape = {
    /** One tick: create the scheduled backup and optionally drill it. */
    readonly runOnce: () => Effect.Effect<
        void,
        unknown,
        | DockerEngine
        | PlatformDbBackupConfigPort
        | PlatformDbBackupService
        | BackupDestination
        | BackupEncryption
    >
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
 * takes the platform down. The scheduler does not restore the live database:
 * when `PLATFORM_DB_BACKUP_DRILL_AFTER=true`, each completed scheduled backup is
 * additionally restored into a generated scratch database and dropped again.
 * A logical restore into the live database remains manual and confirmation-gated.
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
            const runOnce = () => this.runOnce()
            return Effect.gen(function* () {
                const config = yield* PlatformDbBackupConfigPort
                const interval = config.intervalSeconds()
                if (interval <= 0) {
                    yield* Effect.logInfo(
                        'Scheduled platform database backups are disabled (PLATFORM_DB_BACKUP_INTERVAL_SECONDS=0)'
                    )
                    return yield* Effect.never
                }

                yield* Effect.forever(
                    Effect.gen(function* () {
                        yield* Effect.sleep(Duration.seconds(interval))
                        yield* runOnce().pipe(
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

        runOnce(): ReturnType<PlatformDbBackupSchedulerShape['runOnce']> {
            return Effect.gen(function* () {
                const config = yield* PlatformDbBackupConfigPort
                const backups = yield* PlatformDbBackupService
                yield* backups.createScheduledBackup().pipe(
                    Effect.tap((backup) =>
                        Effect.logInfo(
                            `Platform database backup ${backup.id} completed (${String(backup.sizeBytes)} bytes)`
                        )
                    ),
                    Effect.tap((backup) =>
                        config.drillAfterBackup()
                            ? backups
                                  .drillBackup({
                                      requesterPlatformRole: 'operator',
                                      backupId: backup.id,
                                  })
                                  .pipe(
                                      Effect.tap((outcome) =>
                                          Effect.logInfo(
                                              `Scheduled restore drill for ${backup.id}: ${outcome.message}`
                                          )
                                      ),
                                      Effect.catchCause((cause) =>
                                          Effect.logWarning(
                                              `Scheduled restore drill for ${backup.id} failed: ${String(cause)}`
                                          )
                                      )
                                  )
                            : Effect.void
                    )
                )
            })
        }
    }
}
