import { Context, type Effect } from 'effect'

import type { PlatformDbConnection } from './platform-db-backup.rules'
import type { RuntimeInvalid } from '../../../core/runtime.errors'

/**
 * Where the platform backup service and its scheduler read the database
 * connection and the backup policy from.
 *
 * The runtime's pool resolves the global database from `MANAGED_GLOBAL_DB_*`
 * first, then from the node config's persisted `database_url`; this port is the
 * ONE reader of that precedence for backups, so the dump cannot target a
 * different database than the platform itself uses.
 */
export type PlatformDbBackupConfigShape = {
    /** The database the dump/restore connects to, or a named gap. */
    readonly connection: () => Effect.Effect<
        PlatformDbConnection,
        RuntimeInvalid
    >
    /** Completed backups kept by automatic retention; at least 1. */
    readonly retentionKeep: () => number
    /** Scheduled backup cadence in seconds; 0 disables the scheduler. */
    readonly intervalSeconds: () => number
    /** Drill each scheduled backup into a scratch database after it completes. */
    readonly drillAfterBackup: () => boolean
}

export class PlatformDbBackupConfigPort extends Context.Service<
    PlatformDbBackupConfigPort,
    PlatformDbBackupConfigShape
>()('runtime/PlatformDbBackupConfigPort') {}
