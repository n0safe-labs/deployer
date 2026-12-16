import {
    BACKUP_SCHEDULE_INTERVAL_MAX_SECONDS,
    BACKUP_SCHEDULE_INTERVAL_MIN_SECONDS,
    BACKUP_SCHEDULE_RETENTION_MAX,
    BACKUP_SCHEDULE_RETENTION_MIN,
    type BackupCopySource,
    type BackupDrillResult,
    type BackupEncryptionState,
    type BackupEncryptionStatus,
    type BackupsItem,
    type BackupsRun,
    type BackupsSchedule,
    type BackupsStatus,
    type BackupRemoteStatus,
} from '@deployer/bff-contracts'

export interface BackupStatusMark {
    tone: 'live' | 'motion' | 'fault' | 'idle'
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

// ─── The control plane's own schedule and attempt ledger ───────────────────

/** The bounds the contract and the schedule table agree on. */
export const SCHEDULE_INTERVAL_MIN_SECONDS =
    BACKUP_SCHEDULE_INTERVAL_MIN_SECONDS
export const SCHEDULE_INTERVAL_MAX_SECONDS =
    BACKUP_SCHEDULE_INTERVAL_MAX_SECONDS
export const SCHEDULE_RETENTION_MIN = BACKUP_SCHEDULE_RETENTION_MIN
export const SCHEDULE_RETENTION_MAX = BACKUP_SCHEDULE_RETENTION_MAX

/** The five cadences the panel offers, in seconds. */
export const SCHEDULE_INTERVALS = [
    { value: 3_600, label: '1 hour' },
    { value: 21_600, label: '6 hours' },
    { value: 43_200, label: '12 hours' },
    { value: 86_400, label: '1 day' },
    { value: 604_800, label: '7 days' },
] as const

const INTERVAL_LABELS = new Map<number, string>(
    SCHEDULE_INTERVALS.map((entry) => [entry.value, entry.label] as const)
)

/**
 * A stored cadence as words. A value the panel does not offer (set through the
 * API or seeded by an operator) is named honestly instead of rounded to a
 * neighbour the operator did not choose.
 */
export function scheduleIntervalLabel(seconds: number): string {
    return INTERVAL_LABELS.get(seconds) ?? `Every ${String(seconds)} seconds`
}

/**
 * The next attempt the stored schedule implies.
 *
 * `Disabled` comes from `enabled`, never from a missing date: a disabled row and
 * an enabled row whose first tick has not been planned are different facts.
 */
export function nextRunLabel(
    schedule: Pick<BackupsSchedule, 'enabled' | 'nextRunAt'>
): string {
    if (!schedule.enabled) return 'Disabled'
    return schedule.nextRunAt ?? 'Due on the next tick'
}

export interface ScheduleValidationIssue {
    field: 'intervalSeconds' | 'retentionKeep'
    message: string
}

/**
 * The bounds the Save button enforces before the request.
 *
 * The contract and the table enforce the same range; checking here keeps an
 * impossible value from ever being sent and names which field to fix.
 */
export function scheduleValidation(input: {
    readonly intervalSeconds: number
    readonly retentionKeep: number
}): ScheduleValidationIssue[] {
    const issues: ScheduleValidationIssue[] = []
    if (
        !Number.isSafeInteger(input.intervalSeconds) ||
        input.intervalSeconds < SCHEDULE_INTERVAL_MIN_SECONDS ||
        input.intervalSeconds > SCHEDULE_INTERVAL_MAX_SECONDS
    ) {
        issues.push({
            field: 'intervalSeconds',
            message: `Choose an interval between ${String(SCHEDULE_INTERVAL_MIN_SECONDS)} seconds and 31 days.`,
        })
    }
    if (
        !Number.isSafeInteger(input.retentionKeep) ||
        input.retentionKeep < SCHEDULE_RETENTION_MIN ||
        input.retentionKeep > SCHEDULE_RETENTION_MAX
    ) {
        issues.push({
            field: 'retentionKeep',
            message: `Keep between ${String(SCHEDULE_RETENTION_MIN)} and ${String(SCHEDULE_RETENTION_MAX)} completed backups.`,
        })
    }
    return issues
}

export interface SchedulerCredentialState {
    ready: boolean
    tone: 'live' | 'idle'
    word: string
    detail: string
}

/**
 * Whether a scheduled tick can authenticate at all.
 *
 * The scheduler is a background fiber with no request session. Without the
 * BFF's background key the runtime refuses the call, so the panel must say so
 * before the first failed tick — and must not imply the schedule is broken when
 * only its credential is missing. Manual backups are unaffected.
 */
export function schedulerCredentialState(
    schedule: Pick<BackupsSchedule, 'backgroundCredentialConfigured'>
): SchedulerCredentialState {
    if (schedule.backgroundCredentialConfigured) {
        return {
            ready: true,
            tone: 'live',
            word: 'Ready',
            detail: 'The scheduler has a background credential for runtime calls.',
        }
    }
    return {
        ready: false,
        tone: 'idle',
        word: 'Not configured',
        detail: 'The scheduler has no background credential (OBSERVABILITY_BACKGROUND_API_KEY). Scheduled runs will be refused until it is set for the BFF; manual backups use your own session and still work.',
    }
}

/** The ledger's status words; `running` is a tick in flight, not a failure. */
export function runStatusMark(status: BackupsRun['status']): BackupStatusMark {
    if (status === 'completed') return { tone: 'live', word: 'Completed' }
    if (status === 'failed') return { tone: 'fault', word: 'Failed' }
    return { tone: 'motion', word: 'Running' }
}

/** `Scheduled` / `Manual`, as the ledger's trigger column. */
export function runTriggerLabel(trigger: BackupsRun['trigger']): string {
    return trigger === 'scheduled' ? 'Scheduled' : 'Manual'
}

// ─── Scheduled service-volume backups ───────────────────────────────────────

export function volumeScheduleStatusMark(
    status: 'running' | 'succeeded' | 'failed' | null
): BackupStatusMark {
    if (status === 'succeeded') return { tone: 'live', word: 'Succeeded' }
    if (status === 'failed') return { tone: 'fault', word: 'Failed' }
    if (status === 'running') return { tone: 'motion', word: 'Running' }
    return { tone: 'idle', word: 'Never run' }
}

export function volumeScheduleNextRun(
    schedule: Pick<
        { readonly enabled: boolean; readonly nextRunAt: Date | string | null },
        'enabled' | 'nextRunAt'
    >
): string {
    if (!schedule.enabled) return 'Disabled'
    if (schedule.nextRunAt === null) return 'Not scheduled'
    return typeof schedule.nextRunAt === 'string'
        ? schedule.nextRunAt
        : schedule.nextRunAt.toISOString()
}

/** A drill that was not requested is not a passed drill. */
export function runDrillMark(
    status: BackupsRun['drillStatus']
): BackupStatusMark {
    if (status === 'passed') return { tone: 'live', word: 'Passed' }
    if (status === 'failed') return { tone: 'fault', word: 'Failed' }
    return { tone: 'idle', word: 'Not requested' }
}
