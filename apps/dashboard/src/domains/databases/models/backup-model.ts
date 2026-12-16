import type {
    DatabaseBackupDestinationStatus,
    DatabaseBackupExecutionDetail,
    DatabaseBackupScheduleDestination,
    DatabaseBackupScheduleDetail,
} from '@deployer/bff-contracts'

import type { StateMark } from '../model'

/**
 * The backup destination and schedule vocabulary.
 *
 * Every word comes from a state the runtime reported. An unconfigured offsite
 * destination is "not configured", never an error; an upload that was not
 * HEAD-verified is "unverified", never "ok".
 */

type DestinationSide = DatabaseBackupDestinationStatus['primary']
type BackupRemoteState = DatabaseBackupExecutionDetail['remote']

export function backupDestinationLabel(
    destination: DatabaseBackupScheduleDestination
): string {
    return destination === 's3' ? 'S3 offsite' : 'Local storage'
}

/** A paused schedule is paused even when `enabled` is still true. */
export function backupScheduleState(
    schedule: Pick<DatabaseBackupScheduleDetail, 'enabled' | 'pausedAt'>
): StateMark {
    if (schedule.pausedAt !== null) return { tone: 'idle', word: 'Paused' }
    return schedule.enabled
        ? { tone: 'live', word: 'Enabled' }
        : { tone: 'idle', word: 'Disabled' }
}

/** Who paused the schedule; null when it is not paused. */
export function backupSchedulePausedBy(
    schedule: Pick<DatabaseBackupScheduleDetail, 'pausedAt' | 'pausedBy'>
): string | null {
    return schedule.pausedAt === null ? null : schedule.pausedBy
}

export function backupDestinationStatusMark(
    status: Pick<DestinationSide, 'configured' | 'misconfigured' | 'healthy'>
): StateMark {
    if (status.misconfigured) return { tone: 'fault', word: 'Misconfigured' }
    if (!status.configured) return { tone: 'idle', word: 'Not configured' }
    if (status.healthy === true) return { tone: 'live', word: 'Healthy' }
    if (status.healthy === false) return { tone: 'fault', word: 'Unhealthy' }
    return { tone: 'motion', word: 'Not checked' }
}

/**
 * The local durable artifact directory state (DATABASE_BACKUP_DIR). When it is
 * unset backups/drills/restores are refused with
 * `backup_destination_not_configured`; this screen never claims a fallback.
 */
export function localBackupDestinationMark(
    local:
        | {
              readonly configured: boolean
              readonly reason: string | null
          }
        | undefined
): StateMark {
    if (local === undefined) {
        return { tone: 'motion', word: 'Not checked' }
    }
    return local.configured
        ? { tone: 'live', word: 'DATABASE_BACKUP_DIR set' }
        : { tone: 'fault', word: 'DATABASE_BACKUP_DIR not set' }
}

export function localBackupDestinationDetail(
    local:
        | {
              readonly configured: boolean
              readonly path: string | null
              readonly reason: string | null
          }
        | undefined
): string | null {
    if (local === undefined) return null
    if (local.configured) return local.path
    return local.reason
}

/** The whole feature's state: local-only is a valid install, not a failure. */
export function backupDestinationOverallMark(
    status: Pick<
        DatabaseBackupDestinationStatus,
        'configured' | 'misconfigured'
    >
): StateMark {
    if (status.misconfigured) {
        return { tone: 'fault', word: 'Offsite misconfigured' }
    }
    return status.configured
        ? { tone: 'live', word: 'Offsite configured' }
        : { tone: 'idle', word: 'Local only' }
}

/** One offsite copy's state; `not-configured` is honest, not a failure. */
export function backupRemoteMark(remote: BackupRemoteState): StateMark {
    switch (remote.status) {
        case 'not-configured':
            return { tone: 'idle', word: 'Not configured' }
        case 'ok':
            return { tone: 'live', word: 'Verified' }
        case 'unverified':
            return { tone: 'motion', word: 'Unverified' }
        case 'failed':
            return { tone: 'fault', word: 'Failed' }
    }
}

/** `s3://bucket/prefix/object-key`, degraded to whichever part was recorded. */
export function backupRemoteLocation(remote: BackupRemoteState): string | null {
    if (remote.destination === null) return remote.objectKey
    if (remote.objectKey === null) return remote.destination
    return `${remote.destination.replace(/\/+$/, '')}/${remote.objectKey}`
}

/** The runtime's safe failure sentence, only when the upload failed. */
export function backupRemoteError(remote: BackupRemoteState): string | null {
    return remote.status === 'failed' ? remote.error : null
}
