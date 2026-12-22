import type {
    PlatformPitrBaseBackup,
    PlatformPitrRestorePlan,
    PlatformPitrStatusResponse,
    PlatformPitrWalRef,
    PlatformPitrWalSegment,
    PlatformPitrWalSummary,
    PlatformPitrConfig,
} from '@deployer/runtime-contracts/modules/platform-db-pitr'

import {
    PITR_DEFAULT_BASE_INTERVAL_SECONDS,
    PITR_DEFAULT_BASE_RETENTION_DAYS,
    PITR_DEFAULT_WAL_RETENTION_DAYS,
    PITR_RESTORE_COMMAND,
    PITR_WAL_ARCHIVE_PATH,
    compareWalSegments,
    nextWalSegment,
    parsePitrArchiveListing,
    walSegmentName,
} from '../../pitr/pitr.rules'


/**
 * Pure rules for platform/global Postgres PITR (I05-4, design 44).
 *
 * The platform database is ONE database with no `managed_databases` FK, so the
 * planner works over the platform-owned base/WAL ledger. Reused from the
 * managed-database PITR rules: LSN and WAL-segment arithmetic, archive listing
 * parsing, and the constants pinned by the archive/restore commands.
 */

export const PLATFORM_PITR_DEFAULT_ARCHIVE_VOLUME = 'deployer-platform-pitr-wal'
export const PLATFORM_PITR_DEFAULT_ARCHIVE_DESTINATION = 'local-volume'
export const PLATFORM_PITR_DEFAULT_BASE_INTERVAL_SECONDS =
    PITR_DEFAULT_BASE_INTERVAL_SECONDS
export const PLATFORM_PITR_DEFAULT_BASE_RETENTION_DAYS =
    PITR_DEFAULT_BASE_RETENTION_DAYS
export const PLATFORM_PITR_DEFAULT_WAL_RETENTION_DAYS =
    PITR_DEFAULT_WAL_RETENTION_DAYS
/** The one-shot container image used for archive scans and scratch recovery. */
export const PLATFORM_PITR_IMAGE = 'postgres:16-alpine'
export const PLATFORM_PITR_WAL_ARCHIVE_PATH = PITR_WAL_ARCHIVE_PATH
export const PLATFORM_PITR_RESTORE_COMMAND = PITR_RESTORE_COMMAND
export const PLATFORM_PITR_SCRATCH_VOLUME_PREFIX =
    'deployer-platform-pitr-restore-'
export const PLATFORM_PITR_ROLLBACK_VOLUME_PREFIX =
    'deployer-platform-pitr-rollback-'

export const PLATFORM_PITR_ARCHIVE_MANUAL_PATH =
    'Mount the platform PITR WAL archive volume (platform_pitr_config.archive_volume, default deployer-platform-pitr-wal) at /wal-archive on the Docker engine, verify its files are readable, then re-plan the restore.'
export const PLATFORM_PITR_BASE_MANUAL_PATH =
    'Take a completed base backup (pg_basebackup -Ft -z -Xstream) into the platform WAL archive volume and record it in platform_base_backups (or keep a base archive under base/<uuid>/ referenced by the ledger), then re-plan the restore.'
export const PLATFORM_PITR_WAL_MANUAL_PATH =
    'Ensure archive_mode=on with archive_command writing every WAL segment of the planned range to the separate archive volume, verify no segment is missing, then re-plan the restore.'
export const PLATFORM_PITR_WINDOW_MANUAL_PATH =
    'Choose a target time between the oldest completed base backup and the newest archived WAL segment reported by GET /platform-db/pitr.'
export const PLATFORM_PITR_CUTOVER_MANUAL_PATH =
    'Run the documented manual platform PITR cutover: stop the platform Postgres container/service, preserve its live data volume, restore the verified scratch volume data into the live data volume, start the service and verify connectivity.'
export const PLATFORM_PITR_CONNECTION_MANUAL_PATH =
    'Configure MANAGED_GLOBAL_DB_* (or the node database URL) so the runtime resolves the platform database connection, then retry.'

const VOLUME_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/
const TOKEN_PATTERN = /^[a-z0-9]{8,24}$/
const BASE_BACKUP_ID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const BASE_STORAGE_SEGMENT_PATTERN =
    /(?:^|\/)(base\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:\/|$)/i

export function assertPlatformPitrArchiveVolume(volume: string): void {
    if (!VOLUME_PATTERN.test(volume)) {
        throw new Error(
            `The platform PITR archive volume '${volume}' is not a valid Docker volume name`
        )
    }
}

export function assertPlatformPitrArchiveDestination(label: string): void {
    const value = label.trim()
    if (value === '' || /[\0\r\n]/.test(value)) {
        throw new Error(
            'The platform PITR archive destination must be a non-empty label'
        )
    }
    if (value.length > 200) {
        throw new Error(
            'The platform PITR archive destination label is too long (max 200)'
        )
    }
    if (/^[a-z][a-z0-9+.-]*:\/\/[^/\s@]*@/i.test(value)) {
        throw new Error(
            'The platform PITR archive destination must not contain credentials; store a label, not a credential URI'
        )
    }
}

export function platformPitrScratchVolumeName(token: string): string {
    if (!TOKEN_PATTERN.test(token)) {
        throw new Error(`'${token}' is not a valid scratch-volume token`)
    }
    return `${PLATFORM_PITR_SCRATCH_VOLUME_PREFIX}${token}`
}

export function platformPitrRollbackVolumeName(token: string): string {
    if (!TOKEN_PATTERN.test(token)) {
        throw new Error(`'${token}' is not a valid rollback-volume token`)
    }
    return `${PLATFORM_PITR_ROLLBACK_VOLUME_PREFIX}${token}`
}

export function isPlatformPitrBaseBackupId(value: string): boolean {
    return BASE_BACKUP_ID_PATTERN.test(value)
}

export function platformPitrBaseBackupStorageKey(id: string): string {
    if (!isPlatformPitrBaseBackupId(id)) {
        throw new Error(`'${id}' is not a valid platform base-backup id`)
    }
    return `base/${id}`
}

export function assertPlatformPitrBaseBackupStorageKey(
    storageKey: string
): void {
    if (!/^base\/[0-9a-f-]{36}$/i.test(storageKey)) {
        throw new Error(
            `'${storageKey}' is not a valid platform PITR base-backup storage key`
        )
    }
    if (!isPlatformPitrBaseBackupId(storageKey.slice('base/'.length))) {
        throw new Error(
            `'${storageKey}' is not a valid platform PITR base-backup storage key`
        )
    }
}

// ─── Archive scan parsing ────────────────────────────────────────────────────

export type PlatformPitrArchiveFile = {
    readonly path: string
    /** Path relative to the archive root, no leading `./` or `/wal-archive/`. */
    readonly relativePath: string
    readonly sizeBytes: number
    readonly mtimeSeconds: number
}

export function normalizePlatformPitrArchivePath(path: string): string {
    let value = path.trim()
    const mountPrefix = `${PLATFORM_PITR_WAL_ARCHIVE_PATH}/`
    if (value.startsWith(mountPrefix)) {
        value = value.slice(mountPrefix.length)
    }
    while (value.startsWith('./')) value = value.slice(2)
    return value.replace(/^\/+/, '')
}

/** Parse `find ... -exec stat -c '%n|%s|%Y' {} ;` output. */
export function parsePlatformPitrArchiveFileListing(
    output: string
): PlatformPitrArchiveFile[] {
    const files: PlatformPitrArchiveFile[] = []
    const seen = new Set<string>()
    for (const line of output.split('\n')) {
        const trimmed = line.trim()
        if (trimmed === '') continue
        const parts = trimmed.split('|')
        if (parts.length < 3) continue
        const rawPath = parts[0] ?? ''
        const size = Number(parts[1])
        const mtime = Number(parts[2])
        if (!Number.isSafeInteger(size) || size < 0) continue
        if (!Number.isFinite(mtime) || mtime < 0) continue
        const relativePath = normalizePlatformPitrArchivePath(rawPath)
        if (
            relativePath === '' ||
            relativePath.includes('..') ||
            relativePath.startsWith('/')
        ) {
            continue
        }
        if (seen.has(relativePath)) continue
        seen.add(relativePath)
        files.push({
            path: rawPath,
            relativePath,
            sizeBytes: size,
            mtimeSeconds: mtime,
        })
    }
    return files.sort((left, right) =>
        left.relativePath.localeCompare(right.relativePath)
    )
}

export function platformPitrArchiveFile(
    files: readonly PlatformPitrArchiveFile[],
    relativePath: string
): PlatformPitrArchiveFile | null {
    const wanted = normalizePlatformPitrArchivePath(relativePath)
    return files.find((file) => file.relativePath === wanted) ?? null
}

export function platformPitrArchiveWalSegments(
    files: readonly PlatformPitrArchiveFile[]
): ReturnType<typeof parsePitrArchiveListing> {
    const lines = files
        .map(
            (file) =>
                `${file.relativePath}|${String(file.sizeBytes)}|${String(file.mtimeSeconds)}`
        )
        .join('\n')
    return parsePitrArchiveListing(lines)
}

export type PlatformPitrArchiveBaseCandidate = {
    readonly storageKey: string
    readonly id: string
    readonly hasManifest: boolean
    readonly hasArchive: boolean
    readonly stoppedAt: Date
}

/** Base directories visible in the archive listing. */
export function platformPitrArchiveBaseCandidates(
    files: readonly PlatformPitrArchiveFile[]
): PlatformPitrArchiveBaseCandidate[] {
    const candidates = new Map<
        string,
        {
            hasManifest: boolean
            hasArchive: boolean
            stoppedAtMs: number
        }
    >()
    for (const file of files) {
        const match = BASE_STORAGE_SEGMENT_PATTERN.exec(file.relativePath)
        if (match === null) continue
        const storageKey = match[1]
        if (storageKey === undefined) continue
        const id = storageKey.slice('base/'.length)
        if (!isPlatformPitrBaseBackupId(id)) continue
        const current = candidates.get(storageKey) ?? {
            hasManifest: false,
            hasArchive: false,
            stoppedAtMs: 0,
        }
        if (file.relativePath.endsWith('/backup_manifest')) {
            current.hasManifest = true
        }
        if (file.relativePath.endsWith('/base.tar.gz')) {
            current.hasArchive = true
        }
        current.stoppedAtMs = Math.max(
            current.stoppedAtMs,
            file.mtimeSeconds * 1000
        )
        candidates.set(storageKey, current)
    }
    return [...candidates.entries()]
        .map(([storageKey, value]) => ({
            storageKey,
            id: storageKey.slice('base/'.length),
            hasManifest: value.hasManifest,
            hasArchive: value.hasArchive,
            stoppedAt: new Date(value.stoppedAtMs),
        }))
        .sort((left, right) => left.storageKey.localeCompare(right.storageKey))
}

export const PLATFORM_PITR_LIST_ARCHIVE_SCRIPT =
    'cd /wal-archive 2>/dev/null || exit 0; find . -maxdepth 5 -type f -exec stat -c "%n|%s|%Y" {} \\;'

// ─── Port result types ──────────────────────────────────────────────────────

export type PlatformPitrCommandResult = {
    readonly exitCode: number
    readonly output: string
}

export type PlatformPitrArchiveScanOutcome =
    | {
          readonly ok: true
          readonly files: PlatformPitrArchiveFile[]
      }
    | {
          readonly ok: false
          readonly code: 'archive_volume_missing' | 'wal_archive_unavailable'
          readonly dependency: string
          readonly manualPath: string
          readonly reason: string
      }

export type PlatformPitrScratchOutcome =
    | {
          readonly ok: true
          readonly scratchVolume: string
          readonly recoveryContainerId: string
      }
    | {
          readonly ok: false
          readonly code:
              | 'archive_volume_missing'
              | 'base_backup_unavailable'
              | 'wal_archive_unavailable'
              | 'verification_failed'
          readonly dependency: string | null
          readonly manualPath: string | null
          readonly reason: string
      }

export type PlatformPitrCutoverOutcome =
    | {
          readonly ok: true
          readonly recoveredVolume: string
          readonly previousVolume: string
          readonly targetContainerId: string | null
      }
    | {
          readonly ok: false
          readonly code: 'cutover_failed' | 'cutover_target_unavailable'
          readonly dependency: string | null
          readonly manualPath: string | null
          readonly reason: string
      }

export type PlatformPitrVerificationOutcome = {
    readonly systemIdentifier: string
    readonly timeline: number
    readonly inRecovery: boolean
    readonly canary: boolean
    readonly scratchVolume: string
    readonly verifiedAt: Date
}

// ─── Retention ───────────────────────────────────────────────────────────────

export type PlatformPitrPolicy = {
    readonly baseIntervalSeconds: number
    readonly baseRetentionDays: number
    readonly walRetentionDays: number
}

export type PlatformPitrRetentionPlan = {
    readonly keepBaseBackupIds: string[]
    readonly pruneBaseBackupIds: string[]
    readonly keepWalSegments: PlatformPitrWalRef[]
    readonly pruneWalSegments: PlatformPitrWalRef[]
    readonly oldestRecoverableAt: Date | null
}

const DAY_MS = 24 * 60 * 60 * 1000

/**
 * Base backups older than the policy are prune candidates, but the newest
 * completed base is never pruned. WAL is prune-eligible only when it predates
 * the oldest retained base AND is older than the minimum WAL retention window;
 * a segment still needed by any retained base is kept.
 */
export function planPlatformPitrRetention(input: {
    readonly bases: readonly PlatformPitrBaseBackup[]
    readonly segments: readonly PlatformPitrWalSegment[]
    readonly baseRetentionDays: number
    readonly walRetentionDays: number
    readonly now: Date
}): PlatformPitrRetentionPlan {
    const completed = input.bases
        .filter((base) => base.status === 'completed')
        .sort(
            (left, right) =>
                left.startedAt.getTime() - right.startedAt.getTime()
        )
    const newest = completed.at(-1)
    const cutoff =
        input.now.getTime() - Math.max(1, input.baseRetentionDays) * DAY_MS
    const pruneBaseBackupIds: string[] = []
    const retained: PlatformPitrBaseBackup[] = []
    for (const base of completed) {
        if (base.id !== newest?.id && base.startedAt.getTime() < cutoff) {
            pruneBaseBackupIds.push(base.id)
        } else {
            retained.push(base)
        }
    }
    const oldest = retained[0]
    const pruneWalSegments: PlatformPitrWalRef[] = []
    if (oldest !== undefined) {
        const walCutoff =
            input.now.getTime() - Math.max(1, input.walRetentionDays) * DAY_MS
        for (const segment of input.segments) {
            if (
                segment.status === 'archived' &&
                segment.archivedAt !== null &&
                segment.archivedAt.getTime() < oldest.startedAt.getTime() &&
                segment.archivedAt.getTime() < walCutoff
            ) {
                pruneWalSegments.push({
                    timeline: segment.timeline,
                    segment: segment.segment,
                })
            }
        }
        pruneWalSegments.sort(compareWalSegments)
    }
    const prunedBaseIds = new Set(pruneBaseBackupIds)
    const prunedSegments = new Set(
        pruneWalSegments.map(
            (segment) => `${String(segment.timeline)}:${segment.segment}`
        )
    )
    return {
        keepBaseBackupIds: completed
            .filter((base) => !prunedBaseIds.has(base.id))
            .map((base) => base.id),
        pruneBaseBackupIds,
        keepWalSegments: input.segments
            .filter(
                (segment) =>
                    segment.status === 'archived' &&
                    !prunedSegments.has(
                        `${String(segment.timeline)}:${segment.segment}`
                    )
            )
            .sort(compareWalSegments)
            .map((segment) => ({
                timeline: segment.timeline,
                segment: segment.segment,
            })),
        pruneWalSegments,
        oldestRecoverableAt: oldest?.startedAt ?? null,
    }
}

// ─── Status / window ────────────────────────────────────────────────────────

export function platformPitrWalSummary(
    segments: readonly PlatformPitrWalSegment[]
): PlatformPitrWalSummary {
    const archived = segments.filter((segment) => segment.status === 'archived')
    const sorted = [...archived].sort(compareWalSegments)
    const last = sorted.at(-1)
    return {
        archived: archived.length,
        missing: segments.filter((segment) => segment.status === 'missing')
            .length,
        pruned: segments.filter((segment) => segment.status === 'pruned')
            .length,
        totalBytes: archived.reduce(
            (total, segment) => total + segment.sizeBytes,
            0
        ),
        firstSegment: sorted[0]?.segment ?? null,
        lastSegment: last?.segment ?? null,
        lastArchivedAt: last?.archivedAt ?? null,
    }
}

export function recoverablePlatformWindow(
    bases: readonly PlatformPitrBaseBackup[],
    segments: readonly PlatformPitrWalSegment[]
): { readonly from: Date | null; readonly to: Date | null } {
    const completed = bases
        .filter((base) => base.status === 'completed')
        .sort(
            (left, right) =>
                left.startedAt.getTime() - right.startedAt.getTime()
        )
    return {
        from: completed[0]?.startedAt ?? null,
        to: platformPitrWalSummary(segments).lastArchivedAt,
    }
}

export function buildPlatformPitrStatus(input: {
    readonly config: PlatformPitrConfig | null
    readonly bases: readonly PlatformPitrBaseBackup[]
    readonly segments: readonly PlatformPitrWalSegment[]
}): PlatformPitrStatusResponse {
    const window = recoverablePlatformWindow(input.bases, input.segments)
    return {
        configured: input.config !== null,
        config: input.config,
        recoverableFrom: window.from,
        recoverableTo: window.to,
        baseBackups: input.bases.filter((base) => base.status !== 'pruned'),
        wal: platformPitrWalSummary(input.segments),
        lastArchiveFailure: input.config?.lastArchiveFailure ?? null,
    }
}

// ─── Restore planner ────────────────────────────────────────────────────────

export type PlatformPitrRestorePlanFailure = {
    readonly ok: false
    readonly code:
        | 'target_invalid'
        | 'target_out_of_window'
        | 'base_backup_unavailable'
        | 'wal_archive_unavailable'
    readonly dependency: string | null
    readonly manualPath: string | null
    readonly reason: string
}

export type PlatformPitrRestorePlanResult =
    | {
          readonly ok: true
          readonly plan: PlatformPitrRestorePlan
          readonly baseBackup: PlatformPitrBaseBackup
      }
    | PlatformPitrRestorePlanFailure

/**
 * Resolve a wall-clock target against the archive's recorded base/WAL times
 * (never the caller's clock). Produces a base backup plus a contiguous WAL
 * range, or a typed refusal naming the missing dependency.
 */
export function planPlatformPitrRestore(input: {
    readonly targetTime: Date
    readonly bases: readonly PlatformPitrBaseBackup[]
    readonly segments: readonly PlatformPitrWalSegment[]
}): PlatformPitrRestorePlanResult {
    if (Number.isNaN(input.targetTime.getTime())) {
        return {
            ok: false,
            code: 'target_invalid',
            dependency: null,
            manualPath: null,
            reason: 'The restore target is not a valid timestamp',
        }
    }
    const completed = input.bases
        .filter(
            (base) =>
                base.status === 'completed' &&
                base.stoppedAt !== null &&
                base.stopLsn !== null &&
                base.timeline !== null
        )
        .sort(
            (left, right) =>
                left.startedAt.getTime() - right.startedAt.getTime()
        )
    const oldest = completed[0]
    if (oldest === undefined) {
        return {
            ok: false,
            code: 'base_backup_unavailable',
            dependency: 'platform_base_backup',
            manualPath: PLATFORM_PITR_BASE_MANUAL_PATH,
            reason: 'No completed platform base backup exists, so no point in time can be recovered',
        }
    }
    if (input.targetTime.getTime() < oldest.startedAt.getTime()) {
        return {
            ok: false,
            code: 'target_out_of_window',
            dependency: null,
            manualPath: PLATFORM_PITR_WINDOW_MANUAL_PATH,
            reason: `The target ${input.targetTime.toISOString()} is before the oldest completed base backup (${oldest.startedAt.toISOString()})`,
        }
    }
    const archived = input.segments
        .filter(
            (segment) =>
                segment.status === 'archived' && segment.archivedAt !== null
        )
        .sort(compareWalSegments)
    const latest = archived.at(-1)
    if (latest === undefined) {
        return {
            ok: false,
            code: 'wal_archive_unavailable',
            dependency: 'wal_archive',
            manualPath: PLATFORM_PITR_WAL_MANUAL_PATH,
            reason: 'No WAL segment has been archived, so there is no recovery range',
        }
    }
    if (latest.archivedAt === null) {
        return {
            ok: false,
            code: 'wal_archive_unavailable',
            dependency: 'wal_archive',
            manualPath: PLATFORM_PITR_WAL_MANUAL_PATH,
            reason: 'No WAL segment has been archived, so there is no recovery range',
        }
    }
    if (input.targetTime.getTime() > latest.archivedAt.getTime()) {
        return {
            ok: false,
            code: 'target_out_of_window',
            dependency: null,
            manualPath: PLATFORM_PITR_WINDOW_MANUAL_PATH,
            reason: `The target ${input.targetTime.toISOString()} is after the newest archived WAL (${latest.archivedAt.toISOString()})`,
        }
    }
    const candidate = completed
        .filter(
            (base) =>
                base.stoppedAt !== null &&
                base.stoppedAt.getTime() <= input.targetTime.getTime()
        )
        .sort(
            (left, right) =>
                (right.stoppedAt?.getTime() ?? 0) -
                (left.stoppedAt?.getTime() ?? 0)
        )[0]
    if (candidate === undefined) {
        return {
            ok: false,
            code: 'base_backup_unavailable',
            dependency: 'platform_base_backup',
            manualPath: PLATFORM_PITR_BASE_MANUAL_PATH,
            reason: 'No completed base backup finished before the requested target',
        }
    }
    if (candidate.timeline === null) {
        return {
            ok: false,
            code: 'base_backup_unavailable',
            dependency: 'platform_base_backup',
            manualPath: PLATFORM_PITR_BASE_MANUAL_PATH,
            reason: 'No completed base backup finished before the requested target',
        }
    }
    if (candidate.stopLsn === null) {
        return {
            ok: false,
            code: 'base_backup_unavailable',
            dependency: 'platform_base_backup',
            manualPath: PLATFORM_PITR_BASE_MANUAL_PATH,
            reason: 'The chosen base backup has no stop LSN',
        }
    }
    const timeline = candidate.timeline
    const firstRequired = walSegmentName(timeline, candidate.stopLsn)
    if (firstRequired === null) {
        return {
            ok: false,
            code: 'base_backup_unavailable',
            dependency: 'platform_base_backup',
            manualPath: PLATFORM_PITR_BASE_MANUAL_PATH,
            reason: `The base backup's stop LSN '${candidate.stopLsn}' is not a valid LSN`,
        }
    }
    const onTimeline = input.segments
        .filter((segment) => segment.timeline === timeline)
        .sort(compareWalSegments)
    const archivedOnTimeline = onTimeline.filter(
        (segment) =>
            segment.status === 'archived' &&
            segment.archivedAt !== null &&
            compareWalSegments(segment, {
                timeline,
                segment: firstRequired,
            }) >= 0
    )
    const latestOnTimeline = archivedOnTimeline.at(-1)
    if (latestOnTimeline === undefined) {
        return {
            ok: false,
            code: 'wal_archive_unavailable',
            dependency: 'wal_archive',
            manualPath: PLATFORM_PITR_WAL_MANUAL_PATH,
            reason: `No archived WAL follows platform base backup ${candidate.id}`,
        }
    }
    if (latestOnTimeline.archivedAt === null) {
        return {
            ok: false,
            code: 'wal_archive_unavailable',
            dependency: 'wal_archive',
            manualPath: PLATFORM_PITR_WAL_MANUAL_PATH,
            reason: `No archived WAL follows platform base backup ${candidate.id}`,
        }
    }
    if (input.targetTime.getTime() > latestOnTimeline.archivedAt.getTime()) {
        return {
            ok: false,
            code: 'target_out_of_window',
            dependency: null,
            manualPath: PLATFORM_PITR_WINDOW_MANUAL_PATH,
            reason: `The target ${input.targetTime.toISOString()} is after the newest archived WAL on timeline ${String(timeline)} (${latestOnTimeline.archivedAt.toISOString()})`,
        }
    }
    const missing: string[] = []
    const selected: PlatformPitrWalSegment[] = []
    let current: string | null = firstRequired
    let guard = 0
    while (
        current !== null &&
        compareWalSegments(
            { timeline, segment: current },
            {
                timeline,
                segment: latestOnTimeline.segment,
            }
        ) <= 0 &&
        guard < 20_000
    ) {
        guard += 1
        const found = onTimeline.find((segment) => segment.segment === current)
        if (found?.status !== 'archived') {
            missing.push(current)
            if (missing.length >= 5) break
        } else {
            selected.push(found)
        }
        current = nextWalSegment(current)
    }
    if (missing.length > 0) {
        return {
            ok: false,
            code: 'wal_archive_unavailable',
            dependency: 'wal_archive',
            manualPath: PLATFORM_PITR_WAL_MANUAL_PATH,
            reason: `The WAL archive has a gap at ${missing.join(', ')}; a restore would stop before the target`,
        }
    }
    const lastSelected = selected.at(-1)
    if (lastSelected === undefined) {
        return {
            ok: false,
            code: 'wal_archive_unavailable',
            dependency: 'wal_archive',
            manualPath: PLATFORM_PITR_WAL_MANUAL_PATH,
            reason: `No archived WAL follows platform base backup ${candidate.id}`,
        }
    }
    const timelines = [
        timeline,
        ...input.bases.flatMap((base) =>
            base.timeline === null ? [] : [base.timeline]
        ),
        ...input.segments.map((segment) => segment.timeline),
    ]
    const newTimeline = Math.max(...timelines) + 1
    const archiveLagSeconds = Math.max(
        0,
        Math.floor(
            (latestOnTimeline.archivedAt.getTime() -
                input.targetTime.getTime()) /
                1000
        )
    )
    return {
        ok: true,
        baseBackup: candidate,
        plan: {
            targetTime: input.targetTime,
            baseBackupId: candidate.id,
            baseTimeline: timeline,
            baseStartLsn: candidate.startLsn,
            baseStopLsn: candidate.stopLsn,
            firstWalSegment: firstRequired,
            lastWalSegment: lastSelected.segment,
            walSegments: selected.map((segment) => segment.segment),
            walSegmentCount: selected.length,
            walBytes: selected.reduce(
                (total, segment) => total + segment.sizeBytes,
                0
            ),
            recoveryTargetTime: input.targetTime.toISOString(),
            newTimeline,
            restoreCommand: PLATFORM_PITR_RESTORE_COMMAND,
            archiveLagSeconds,
        },
    }
}

// ─── JSON record conversions ─────────────────────────────────────────────────

export function platformPitrPlanAsRecord(
    plan: PlatformPitrRestorePlan
): Record<string, unknown> {
    return {
        ...plan,
        targetTime: plan.targetTime.toISOString(),
    }
}

function dateOrNull(value: unknown): Date | null {
    if (value instanceof Date) {
        return Number.isNaN(value.getTime()) ? null : value
    }
    if (typeof value !== 'string') return null
    const date = new Date(value)
    return Number.isNaN(date.getTime()) ? null : date
}

function stringValue(value: unknown): string | null {
    return typeof value === 'string' && value.length > 0 ? value : null
}

function numberValue(value: unknown): number | null {
    return typeof value === 'number' && Number.isFinite(value) ? value : null
}

export function platformPitrPlanFromRecord(
    record: Readonly<Record<string, unknown>> | null,
    fallbackTargetTime: Date
): PlatformPitrRestorePlan | null {
    if (record === null) return null
    const baseBackupId = stringValue(record.baseBackupId)
    const baseTimeline = numberValue(record.baseTimeline)
    const baseStopLsn = stringValue(record.baseStopLsn)
    const firstWalSegment = stringValue(record.firstWalSegment)
    const lastWalSegment = stringValue(record.lastWalSegment)
    const walSegmentsRaw = record.walSegments
    const walSegments = Array.isArray(walSegmentsRaw)
        ? walSegmentsRaw.filter(
              (value): value is string => typeof value === 'string'
          )
        : []
    const walSegmentCount = numberValue(record.walSegmentCount)
    const walBytes = numberValue(record.walBytes)
    const recoveryTargetTime = stringValue(record.recoveryTargetTime)
    const newTimeline = numberValue(record.newTimeline)
    const restoreCommand = stringValue(record.restoreCommand)
    const archiveLagSeconds = numberValue(record.archiveLagSeconds)
    const targetTime = dateOrNull(record.targetTime) ?? fallbackTargetTime
    if (
        baseBackupId === null ||
        baseTimeline === null ||
        baseStopLsn === null ||
        firstWalSegment === null ||
        lastWalSegment === null ||
        walSegments.length === 0 ||
        walSegmentCount === null ||
        walBytes === null ||
        recoveryTargetTime === null ||
        newTimeline === null ||
        restoreCommand === null ||
        archiveLagSeconds === null
    ) {
        return null
    }
    const baseStartLsn =
        typeof record.baseStartLsn === 'string' ? record.baseStartLsn : null
    return {
        targetTime,
        baseBackupId,
        baseTimeline,
        baseStartLsn,
        baseStopLsn,
        firstWalSegment,
        lastWalSegment,
        walSegments,
        walSegmentCount,
        walBytes,
        recoveryTargetTime,
        newTimeline,
        restoreCommand,
        archiveLagSeconds,
    }
}

export function platformPitrVerificationAsRecord(
    verification: PlatformPitrVerificationOutcome
): Record<string, unknown> {
    return {
        ...verification,
        verifiedAt: verification.verifiedAt.toISOString(),
    }
}

export function platformPitrVerificationFromRecord(
    record: Readonly<Record<string, unknown>> | null
): PlatformPitrVerificationOutcome | null {
    if (record === null) return null
    const systemIdentifier = stringValue(record.systemIdentifier)
    const timeline = numberValue(record.timeline)
    const scratchVolume = stringValue(record.scratchVolume)
    const verifiedAt = dateOrNull(record.verifiedAt)
    if (
        systemIdentifier === null ||
        timeline === null ||
        scratchVolume === null ||
        verifiedAt === null ||
        typeof record.inRecovery !== 'boolean' ||
        typeof record.canary !== 'boolean'
    ) {
        return null
    }
    return {
        systemIdentifier,
        timeline,
        inRecovery: record.inRecovery,
        canary: record.canary,
        scratchVolume,
        verifiedAt,
    }
}
