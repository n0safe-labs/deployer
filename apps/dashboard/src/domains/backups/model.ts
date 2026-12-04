import type { BackupsItem, BackupsStatus } from '@deployer/bff-contracts'

export type BackupStatusMark = {
    tone: 'live' | 'motion' | 'fault'
    word: string
}

/** The status words the backups table uses; "creating" is work in flight, not an error. */
export function backupStatus(status: BackupsStatus): BackupStatusMark {
    if (status === 'completed') return { tone: 'live', word: 'Completed' }
    if (status === 'failed') return { tone: 'fault', word: 'Failed' }
    return { tone: 'motion', word: 'Creating' }
}

/** Newest first, without mutating the API's array. */
export function sortBackupsNewestFirst(
    backups: readonly BackupsItem[]
): BackupsItem[] {
    return [...backups].sort(
        (left, right) =>
            Date.parse(right.createdAt) - Date.parse(left.createdAt)
    )
}

/** The newest backup that actually produced an archive, or null. */
export function lastCompletedBackup(
    backups: readonly BackupsItem[]
): BackupsItem | null {
    return (
        sortBackupsNewestFirst(backups).find(
            (backup) => backup.status === 'completed'
        ) ?? null
    )
}

export function totalBackupBytes(backups: readonly BackupsItem[]): number {
    return backups.reduce((total, backup) => total + backup.sizeBytes, 0)
}

/** A short checksum for the table; the full value stays in the detail row. */
export function shortChecksum(value: string | null): string {
    return value === null ? '—' : value.slice(0, 12)
}
