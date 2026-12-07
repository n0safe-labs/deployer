import type {
    BackupCopyCounts,
    BackupCopySource,
    BackupDrillResult,
    BackupEncryptionState,
    BackupEncryptionStatus,
    BackupsItem,
    BackupsStatus,
    BackupRemoteStatus,
} from '@deployer/bff-contracts'

export interface BackupStatusMark {
    tone: 'live' | 'motion' | 'fault'
    word: string
}

/** The status words the backups table uses; "creating" is work in flight, not an error. */
export function backupStatus(status: BackupsStatus): BackupStatusMark {
    if (status === 'completed') return { tone: 'live', word: 'Completed' }
    if (status === 'failed') return { tone: 'fault', word: 'Failed' }
    return { tone: 'motion', word: 'Creating' }
}

/**
 * The off-host copy's state. "Unverified" is deliberately not "ok": the
 * destination accepted the upload but did not prove the checksum.
 */
export function backupRemoteStatus(
    status: BackupRemoteStatus
): BackupStatusMark {
    if (status === 'ok') return { tone: 'live', word: 'Verified' }
    if (status === 'failed') return { tone: 'fault', word: 'Failed' }
    if (status === 'unverified') return { tone: 'motion', word: 'Unverified' }
    return { tone: 'motion', word: 'Local only' }
}

/** `s3://bucket/prefix`, already credential-free. */
export function destinationLabel(
    destination: BackupsItem['remote']['destination'] | null
): string {
    return destination ?? 'Not configured'
}

/** Which copy a download/restore read from. */
export function copySourceLabel(
    source: BackupCopySource | null | undefined
): string {
    if (source === 'primary') return 'Primary destination'
    if (source === 'secondary') return 'Secondary destination'
    return 'Local archive'
}

/** A one-line summary of the copy spread for the list panel. */
export function copyCountsSummary(counts: BackupCopyCounts): string {
    const parts = [
        `${String(counts.localOnly)} local only`,
        `${String(counts.primaryOnly)} primary only`,
        `${String(counts.secondaryOnly)} secondary only`,
        `${String(counts.bothRemote)} on both destinations`,
    ]
    return parts.join(' · ')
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

/** Encryption-at-rest words. `Unencrypted` is a warning, not a failure. */
export function backupEncryptionStatus(state: BackupEncryptionState): {
    tone: 'live' | 'motion' | 'fault'
    word: string
} {
    if (state.status !== 'encrypted') {
        return { tone: 'motion', word: 'Unencrypted' }
    }
    return {
        tone: 'live',
        word: state.kdfVersion === null ? 'Encrypted' : 'Encrypted (KDF)',
    }
}

/** The top-level key state: whether NEW backups will be encrypted. */
export function encryptionKeyStatus(status: BackupEncryptionStatus): string {
    if (status.misconfigured) {
        return `Misconfigured: ${status.reason ?? 'check the BACKUP_ENCRYPTION_* variables'}`
    }
    if (!status.configured) {
        return 'No key configured; new backups are stored unencrypted'
    }
    const version =
        status.activeKeyVersion === undefined
            ? ''
            : `, key v${String(status.activeKeyVersion)}`
    const ring =
        status.keyVersions === undefined || status.keyVersions.length <= 1
            ? ''
            : `; ${String(status.keyVersions.length)} versions available`
    return `Enabled (${status.algorithm ?? 'aes-256-gcm'}${version}${ring})`
}

export function drillStatus(result: BackupDrillResult | null): {
    tone: 'live' | 'motion' | 'fault'
    word: string
} {
    if (result === null) return { tone: 'motion', word: 'Never drilled' }
    if (result.status === 'passed')
        return { tone: 'live', word: 'Drill passed' }
    return { tone: 'fault', word: 'Drill failed' }
}

/** `12 tables` / `9 files`, used in the drill detail. */
export function drillDetail(result: BackupDrillResult | null): string | null {
    if (result === null) return null
    if (result.tableCount !== null) {
        return `${String(result.tableCount)} public ${result.tableCount === 1 ? 'table' : 'tables'}`
    }
    if (result.fileCount !== null) {
        return `${String(result.fileCount)} ${result.fileCount === 1 ? 'file' : 'files'}`
    }
    return null
}
