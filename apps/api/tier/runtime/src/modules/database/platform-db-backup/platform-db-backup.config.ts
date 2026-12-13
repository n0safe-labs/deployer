import { Effect } from 'effect'

import type { EnvService } from '@deployer/shared/config/env/env.module'
import type { NodeConfigSnapshotShape } from '@deployer/shared/core/modules/node-state/node-config.snapshot'

import { RuntimeInvalid } from '../../../core/runtime.errors'

import {
    resolvePlatformDbConnection,
    type PlatformDbConnection,
} from './platform-db-backup.rules'

import type { PlatformDbBackupConfigShape } from './platform-db-backup.ports'

/**
 * The environment/node-config reader behind `PlatformDbBackupConfigPort`.
 *
 * It reads the SAME managed-service block and node snapshot the global pool
 * uses. A missing connection is a named refusal (`RuntimeInvalid`), never a
 * fallback to `localhost` or to the database URL from an unrelated service.
 * The password is read here and passed straight to the dump container; this
 * class never logs it and no method returns it outside `connection()`.
 */
export class PlatformDbBackupConfig implements PlatformDbBackupConfigShape {
    constructor(
        private readonly env: EnvService,
        private readonly snapshot: NodeConfigSnapshotShape
    ) {}

    connection(): ReturnType<PlatformDbBackupConfigShape['connection']> {
        return Effect.try({
            try: (): PlatformDbConnection =>
                resolvePlatformDbConnection({
                    managedEnabled: this.env.get('MANAGED_GLOBAL_DB_ENABLED'),
                    managedUrl: this.env.get('MANAGED_GLOBAL_DB_URL'),
                    managedHost: this.env.get('MANAGED_GLOBAL_DB_HOST'),
                    managedPort: this.env.get('MANAGED_GLOBAL_DB_PORT'),
                    managedUser: this.env.get('MANAGED_GLOBAL_DB_USER'),
                    managedPassword: this.env.get('MANAGED_GLOBAL_DB_PASSWORD'),
                    managedDatabase: this.env.get('MANAGED_GLOBAL_DB_NAME'),
                    nodeDatabaseUrl:
                        this.snapshot.current()?.databaseUrl ?? null,
                    network: this.env.get('PLATFORM_DB_BACKUP_NETWORK'),
                }),
            catch: (cause) =>
                new RuntimeInvalid({
                    reason:
                        cause instanceof Error
                            ? cause.message
                            : 'The platform database connection could not be resolved',
                }),
        })
    }

    retentionKeep(): number {
        return this.env.get('PLATFORM_DB_BACKUP_KEEP')
    }

    intervalSeconds(): number {
        return this.env.get('PLATFORM_DB_BACKUP_INTERVAL_SECONDS')
    }

    drillAfterBackup(): boolean {
        return this.env.get('PLATFORM_DB_BACKUP_DRILL_AFTER') ?? false
    }
}
