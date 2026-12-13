import { Context } from 'effect'

/**
 * The retention policy for named service-volume backups.
 *
 * Narrow on purpose: the backup service reads only the completed-backup count
 * it keeps, never the whole environment.
 */
export type VolumeBackupConfigShape = {
    /** Completed backups retained per service volume; at least 1. */
    readonly retentionKeep: () => number
}

export class VolumeBackupConfigPort extends Context.Service<
    VolumeBackupConfigPort,
    VolumeBackupConfigShape
>()('runtime/VolumeBackupConfigPort') {}
