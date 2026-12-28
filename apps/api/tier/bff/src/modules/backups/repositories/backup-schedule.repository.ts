import { Context, Effect } from 'effect'

import type { PlatformBackupScheduleRow } from '@deployer/schema/global/platform/platform-backup'
import type { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import type { StorageFailure } from '@deployer/shared/core/modules/database/storage-failure'
import type { ServiceClients } from '@deployer/shared/server'

import { callOrchestratorPlatform } from '../../platform-audit/repositories/platform-internal.client'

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
        ServiceClients | PlatformSecret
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
        ServiceClients | PlatformSecret
    >

    /** Replace the schedule; the row's own columns are the single source. */
    readonly update: (
        input: BackupScheduleUpdate
    ) => Effect.Effect<
        PlatformBackupScheduleRow,
        StorageFailure,
        ServiceClients | PlatformSecret
    >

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
    }) => Effect.Effect<boolean, StorageFailure, ServiceClients | PlatformSecret>

    /** Release the lease, but only when this tick still owns it. */
    readonly releaseLease: (
        owner: string
    ) => Effect.Effect<void, StorageFailure, ServiceClients | PlatformSecret>

    /** Record that a tick started, before the runtime is called. */
    readonly markAttempt: (
        at: Date
    ) => Effect.Effect<void, StorageFailure, ServiceClients | PlatformSecret>

    /** Record an archive-producing success and clear the previous error. */
    readonly markSuccess: (input: {
        readonly at: Date
        readonly backupId: string
    }) => Effect.Effect<void, StorageFailure, ServiceClients | PlatformSecret>

    /** Record a safe failure sentence without touching `last_success_at`. */
    readonly markError: (
        error: string
    ) => Effect.Effect<void, StorageFailure, ServiceClients | PlatformSecret>
}

export class BackupScheduleRepository extends Context.Service<
    BackupScheduleRepository,
    BackupScheduleRepositoryShape
>()('bff/BackupScheduleRepository') {
    static readonly live = class BackupScheduleRepositoryImpl implements BackupScheduleRepositoryShape {
        read(): ReturnType<BackupScheduleRepositoryShape['read']> {
            return callOrchestratorPlatform((client) =>
                client.readBackupSchedule({})
            )
        }

        ensure(): ReturnType<BackupScheduleRepositoryShape['ensure']> {
            return callOrchestratorPlatform((client) =>
                client.ensureBackupSchedule({})
            )
        }

        update(
            input: BackupScheduleUpdate
        ): ReturnType<BackupScheduleRepositoryShape['update']> {
            return callOrchestratorPlatform((client) =>
                client.updateBackupSchedule(input)
            )
        }

        claimLease(
            input: Parameters<BackupScheduleRepositoryShape['claimLease']>[0]
        ): ReturnType<BackupScheduleRepositoryShape['claimLease']> {
            return callOrchestratorPlatform((client) =>
                client
                    .claimBackupScheduleLease(input)
                    .pipe(Effect.map((result) => result.claimed))
            )
        }

        releaseLease(
            owner: string
        ): ReturnType<BackupScheduleRepositoryShape['releaseLease']> {
            return callOrchestratorPlatform((client) =>
                client
                    .releaseBackupScheduleLease({ owner })
                    .pipe(Effect.asVoid)
            )
        }

        markAttempt(
            at: Date
        ): ReturnType<BackupScheduleRepositoryShape['markAttempt']> {
            return callOrchestratorPlatform((client) =>
                client.markBackupScheduleAttempt({ at }).pipe(Effect.asVoid)
            )
        }

        markSuccess(
            input: Parameters<BackupScheduleRepositoryShape['markSuccess']>[0]
        ): ReturnType<BackupScheduleRepositoryShape['markSuccess']> {
            return callOrchestratorPlatform((client) =>
                client
                    .markBackupScheduleSuccess({
                        at: input.at,
                        backupId: input.backupId,
                    })
                    .pipe(Effect.asVoid)
            )
        }

        markError(
            error: string
        ): ReturnType<BackupScheduleRepositoryShape['markError']> {
            return callOrchestratorPlatform((client) =>
                client
                    .markBackupScheduleError({ error })
                    .pipe(Effect.asVoid)
            )
        }
    }
}
