import type {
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
 * "Not configured" means the destination was never enabled for this install,
 * not that the archive is local-only.
 */
export function backupRemoteStatus(
    status: BackupRemoteStatus
): BackupStatusMark {
    if (status === 'ok') return { tone: 'live', word: 'Verified' }
    if (status === 'failed') return { tone: 'fault', word: 'Failed' }
    if (status === 'unverified') return { tone: 'motion', word: 'Unverified' }
    return { tone: 'motion', word: 'Not configured' }
}

/** `s3://bucket/prefix`, already credential-free. */
export function destinationLabel(
    destination: BackupsItem['remote']['destination'] | null
): string {
    return destination ?? 'Not configured'
}

/** Which copy a download/restore reads from, as a sentence. */
export function copySourceLabel(
    source: BackupCopySource | null | undefined
): string {
    if (source === 'primary') return 'Read from the primary destination'
    if (source === 'secondary') return 'Read from the secondary destination'
    if (source === 'local') return 'Read from the local archive'
    return 'Read source not recorded'
}

/**
 * The read source a row records. A local row reads its archive; a remote-only
 * row names the destination it was observed at, and leaves the question open
 * when the sidecar did not record one.
 */
export function backupReadSource(
    backup: Pick<BackupsItem, 'source' | 'sourceDestination'>
): BackupCopySource | null {
    if (backup.source === 'local') return 'local'
    return backup.sourceDestination
}

/** `Read from primary` / `Read from secondary` for a remote-only row. */
export function sourceDestinationLabel(
    destination: BackupsItem['sourceDestination']
): string | null {
    if (destination === 'primary') return 'Read from primary'
    if (destination === 'secondary') return 'Read from secondary'
    return null
}

/** A destination copy is present when it accepted the archive, verified or not. */
function destinationCopyPresent(state: BackupsItem['remote']): boolean {
    return state.status === 'ok' || state.status === 'unverified'
}

export interface BackupCopySpread {
    localOnly: number
    primaryOnly: number
    secondaryOnly: number
    bothDestinations: number
    remoteOnly: number
}

/**
 * The list's copy spread, from completed rows only.
 *
 * The server's `copyCounts` also counts failed or creating rows (as
 * `localOnly`) and calls a remote-only row `bothRemote` even when it was
 * observed at one destination. This projection is the one the screen shows, so
 * a failed dump never reads as an archive that exists locally.
 */
export function backupCopySpread(
    backups: readonly BackupsItem[]
): BackupCopySpread {
    const spread: BackupCopySpread = {
        localOnly: 0,
        primaryOnly: 0,
        secondaryOnly: 0,
        bothDestinations: 0,
        remoteOnly: 0,
    }
    for (const backup of backups) {
        if (backup.status !== 'completed') continue
        if (backup.source === 'remote') {
            spread.remoteOnly += 1
            continue
        }
        const primary = destinationCopyPresent(backup.remote)
        const secondary = destinationCopyPresent(backup.secondary)
        if (primary && secondary) spread.bothDestinations += 1
        else if (primary) spread.primaryOnly += 1
        else if (secondary) spread.secondaryOnly += 1
        else spread.localOnly += 1
    }
    return spread
}

/** A one-line summary of the completed rows' copy spread. */
export function copySpreadSummary(backups: readonly BackupsItem[]): string {
    const spread = backupCopySpread(backups)
    return [
        `${String(spread.localOnly)} local only`,
        `${String(spread.primaryOnly)} primary only`,
        `${String(spread.secondaryOnly)} secondary only`,
        `${String(spread.bothDestinations)} on both destinations`,
        `${String(spread.remoteOnly)} remote only`,
    ].join(' · ')
}

/**
 * Whether the copy action has something real to do: a completed local archive
 * with a configured destination that is `failed` or `not-configured`.
 * `unverified` is present to the runtime, so the action is not offered there.
 */
export function backupNeedsCopy(
    backup: BackupsItem,
    destinations: { readonly primary: boolean; readonly secondary: boolean }
): boolean {
    if (backup.status !== 'completed' || backup.source !== 'local') return false
    const primaryMissing =
        destinations.primary &&
        (backup.remote.status === 'failed' ||
            backup.remote.status === 'not-configured')
    const secondaryMissing =
        destinations.secondary &&
        (backup.secondary.status === 'failed' ||
            backup.secondary.status === 'not-configured')
    return primaryMissing || secondaryMissing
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

export interface BackupArchiveCounts {
    /** Completed rows, wherever their bytes live. */
    completed: number
    /** Completed rows whose local archive is still on disk. */
    local: number
    /** Bytes actually on disk (completed local archives only). */
    localBytes: number
    /** Completed rows whose local archive is gone and that live in a destination. */
    remoteOnly: number
    failed: number
}

/**
 * The archive facts the panel may state. Failed rows have no archive on disk
 * and a remote-only row's bytes are not counted locally.
 */
export function backupArchiveCounts(
    backups: readonly BackupsItem[]
): BackupArchiveCounts {
    const counts: BackupArchiveCounts = {
        completed: 0,
        local: 0,
        localBytes: 0,
        remoteOnly: 0,
        failed: 0,
    }
    for (const backup of backups) {
        if (backup.status === 'failed') counts.failed += 1
        if (backup.status !== 'completed') continue
        counts.completed += 1
        if (backup.source === 'local') {
            counts.local += 1
            counts.localBytes += backup.sizeBytes
        } else {
            counts.remoteOnly += 1
        }
    }
    return counts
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
