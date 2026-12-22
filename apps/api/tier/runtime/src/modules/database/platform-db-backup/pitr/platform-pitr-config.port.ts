import { Context, Effect } from 'effect'

import { PlatformDbBackupConfigPort } from '../platform-db-backup.ports'

import {
    PLATFORM_PITR_DEFAULT_ARCHIVE_DESTINATION,
    PLATFORM_PITR_DEFAULT_ARCHIVE_VOLUME,
    PLATFORM_PITR_DEFAULT_BASE_INTERVAL_SECONDS,
    PLATFORM_PITR_DEFAULT_BASE_RETENTION_DAYS,
    PLATFORM_PITR_DEFAULT_WAL_RETENTION_DAYS,
    PLATFORM_PITR_IMAGE,
} from './platform-pitr.rules'

import type { RuntimeInvalid } from '../../../../core/runtime.errors'
import type { PlatformDbConnection } from '../platform-db-backup.rules'

/**
 * Platform PITR configuration: the global database connection (delegated to
 * the existing platform backup config so both agree on the target), the
 * one-shot Postgres image and the default archive/policy values.
 */
export type PlatformPitrConfigShape = {
    readonly connection: () => Effect.Effect<
        PlatformDbConnection,
        RuntimeInvalid,
        PlatformDbBackupConfigPort
    >
    readonly image: () => string
    readonly archiveVolume: () => string
    readonly archiveDestination: () => string
    readonly baseIntervalSeconds: () => number
    readonly baseRetentionDays: () => number
    readonly walRetentionDays: () => number
}

export class PlatformPitrConfigPort extends Context.Service<
    PlatformPitrConfigPort,
    PlatformPitrConfigShape
>()('runtime/PlatformPitrConfigPort') {
    static readonly live = class PlatformPitrConfigImpl implements PlatformPitrConfigShape {
        connection(): ReturnType<PlatformPitrConfigShape['connection']> {
            return Effect.gen(function* () {
                const backupConfig = yield* PlatformDbBackupConfigPort
                return yield* backupConfig.connection()
            })
        }

        image(): string {
            return PLATFORM_PITR_IMAGE
        }

        archiveVolume(): string {
            return PLATFORM_PITR_DEFAULT_ARCHIVE_VOLUME
        }

        archiveDestination(): string {
            return PLATFORM_PITR_DEFAULT_ARCHIVE_DESTINATION
        }

        baseIntervalSeconds(): number {
            return PLATFORM_PITR_DEFAULT_BASE_INTERVAL_SECONDS
        }

        baseRetentionDays(): number {
            return PLATFORM_PITR_DEFAULT_BASE_RETENTION_DAYS
        }

        walRetentionDays(): number {
            return PLATFORM_PITR_DEFAULT_WAL_RETENTION_DAYS
        }
    }
}
