import z from 'zod/v4'

import type {
    DatabasePitrBaseBackup,
    DatabasePitrConfig,
    DatabasePitrRestorePlan,
    DatabasePitrStatusResponse,
    DatabasePitrWalSegment,
    DatabasePitrWalSummary,
} from '@deployer/runtime-contracts'

/**
 * Point-in-time recovery rules for a platform-managed Postgres database
 * (docs/architecture/44-postgres-pitr-ha.md, phases 1–2).
 *
 * Everything here is a PURE decision: the archive argv, the service spec
 * fragment, LSN/segment arithmetic, retention and the restore planner. The
 * service and its specs share these exact values, so the bytes that reach
 * Postgres (and the target that reaches recovery) are testable without Docker.
 *
 * ── THE ONE INVARIANT ──────────────────────────────────────────────────────
 * The WAL archive is a SEPARATE volume from the data directory. A layout that
 * cannot mount a separate volume must not enable PITR, because an archive on the
 * data volume is lost with the data it is supposed to recover.
 */

/** Where the archive volume is mounted inside the database container. */
export const PITR_WAL_ARCHIVE_PATH = '/wal-archive'

/** PostgreSQL's default WAL segment size; the image does not change it. */
export const PITR_WAL_SEGMENT_SIZE_BYTES = 16 * 1024 * 1024

/** The design's archive cadence; the segment is archived at most this late. */
export const PITR_ARCHIVE_TIMEOUT_SECONDS = 60

export const PITR_DEFAULT_BASE_INTERVAL_SECONDS = 24 * 60 * 60
export const PITR_DEFAULT_BASE_RETENTION_DAYS = 7
export const PITR_DEFAULT_WAL_RETENTION_DAYS = 7

/**
 * The archive command Postgres runs. It is a constant: no caller value is
 * interpolated, there is no `|| true`, and a copy that fails returns non-zero so
 * Postgres retries instead of silently leaving a hole in the timeline.
 */
export const PITR_ARCHIVE_COMMAND =
    'umask 077; test ! -f /wal-archive/%f && cp %p /wal-archive/%f'

/** The archive command recovery runs. A missing file is a non-zero retry. */
export const PITR_RESTORE_COMMAND = 'cp /wal-archive/%f %p'

export const PITR_SCRATCH_VOLUME_PREFIX = 'deployer-pitr-restore-'
export const PITR_BASE_BACKUP_KEY_PREFIX = 'base'

const TOKEN_PATTERN = /^[a-z0-9]{8,24}$/
const BASE_BACKUP_ID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const WAL_SEGMENT_PATTERN = /^[0-9A-F]{24}$/
const SHA256_PATTERN = /^[0-9a-f]{64}$/
const LSN_PATTERN = /^[0-9A-Fa-f]{1,8}\/[0-9A-Fa-f]{1,8}$/
const DOCKER_VOLUME_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,254}$/

// ─── Config / volume names ──────────────────────────────────────────────────

export type PitrEngine = 'postgres' | 'mysql' | 'mariadb' | 'mongodb' | 'redis'

/** Only Postgres has WAL archiving; every other engine is refused, not ignored. */
export function assertPitrEngine(engine: PitrEngine): void {
    if (engine !== 'postgres') {
        throw new Error(
            `engine_unsupported: point-in-time recovery is only available for Postgres databases, not '${engine}'`
        )
    }
}

/** The archive volume is derived from the database id and never equals data. */
export function pitrArchiveVolumeName(databaseId: string): string {
    const compact = databaseId.replace(/-/g, '').slice(0, 16)
    if (compact.length < 8) {
        throw new Error(`'${databaseId}' is not a valid database id`)
    }
    return `deployer-pitr-wal-${compact}`
}

export function assertPitrArchiveVolume(
    dataVolume: string,
    archiveVolume: string
): void {
    if (!DOCKER_VOLUME_PATTERN.test(dataVolume)) {
        throw new Error(
            `The database data volume '${dataVolume}' is not a valid Docker volume name`
        )
    }
    if (!DOCKER_VOLUME_PATTERN.test(archiveVolume)) {
        throw new Error(
            `The PITR archive volume '${archiveVolume}' is not a valid Docker volume name`
        )
    }
    if (archiveVolume === dataVolume) {
        throw new Error(
            'The WAL archive must be a separate volume from the database data volume'
        )
    }
}

/**
 * The archive destination is a LABEL for the operator (`local-volume` today).
 * A URI with userinfo would put a credential in a plain-text column, so it is
 * refused rather than stored or redacted later.
 */
export function assertPitrArchiveDestination(destination: string): void {
    const value = destination.trim()
    if (value === '' || /[\0\r\n]/.test(value)) {
        throw new Error(
            'The PITR archive destination must be a non-empty label'
        )
    }
    if (/^[a-z][a-z0-9+.-]*:\/\/[^/\s@]*@/i.test(value)) {
        throw new Error(
            'The PITR archive destination must not contain credentials; store a label, not a credential URI'
        )
    }
}

export function assertPitrStorageKey(storageKey: string): void {
    const suffix = storageKey.startsWith(`${PITR_BASE_BACKUP_KEY_PREFIX}/`)
        ? storageKey.slice(PITR_BASE_BACKUP_KEY_PREFIX.length + 1)
        : storageKey
    if (!BASE_BACKUP_ID_PATTERN.test(suffix)) {
        throw new Error(
            `'${storageKey}' is not a valid PITR base-backup storage key`
        )
    }
}

export function pitrBaseBackupStorageKey(baseBackupId: string): string {
    if (!BASE_BACKUP_ID_PATTERN.test(baseBackupId)) {
        throw new Error(`'${baseBackupId}' is not a valid base-backup id`)
    }
    return `${PITR_BASE_BACKUP_KEY_PREFIX}/${baseBackupId}`
}

export function pitrScratchVolumeName(token: string): string {
    if (!TOKEN_PATTERN.test(token)) {
        throw new Error(`'${token}' is not a valid PITR scratch-volume token`)
    }
    return `${PITR_SCRATCH_VOLUME_PREFIX}${token}`
}

/** The Postgres arguments that turn on WAL archiving. */
export function pitrPostgresArgs(): string[] {
    return [
        '-c',
        'wal_level=replica',
        '-c',
        'archive_mode=on',
        '-c',
        `archive_timeout=${String(PITR_ARCHIVE_TIMEOUT_SECONDS)}`,
        '-c',
        `archive_command=${PITR_ARCHIVE_COMMAND}`,
    ]
}

/** The exact command an operator can inspect in the status response. */
export function pitrArchiveCommand(): string {
    return PITR_ARCHIVE_COMMAND
}

// ─── Service layout ─────────────────────────────────────────────────────────

export type PitrServiceMount = {
    readonly type: string
    readonly source: string
    readonly target: string
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null
}

function readString(value: unknown): string {
    return typeof value === 'string' ? value : ''
}

/**
 * Read the mounts out of a Swarm service inspect result.
 *
 * The inspect payload is shaped `Spec.TaskTemplate.ContainerSpec.Mounts`; this
 * walks it defensively because a service created by an older release, or by an
 * operator, may not match today's type exactly. A missing shape is an empty
 * list, which the layout assertion then refuses.
 */
export function readServiceMounts(inspected: unknown): PitrServiceMount[] {
    if (!isRecord(inspected)) return []
    const spec = isRecord(inspected.Spec) ? inspected.Spec : null
    const task =
        spec !== null && isRecord(spec.TaskTemplate) ? spec.TaskTemplate : null
    const container =
        task !== null && isRecord(task.ContainerSpec)
            ? task.ContainerSpec
            : null
    const mounts =
        container !== null && Array.isArray(container.Mounts)
            ? container.Mounts
            : []
    return mounts.filter(isRecord).map((mount) => ({
        type: readString(mount.Type),
        source: readString(mount.Source),
        target: readString(mount.Target),
    }))
}

/**
 * Refuse a service layout PITR cannot use. It needs exactly one named volume at
 * the database data path, and the archive volume must not already be mounted
 * somewhere else.
 */
export function assertPitrServiceLayout(input: {
    readonly mounts: readonly PitrServiceMount[]
    readonly dataVolume: string
    readonly archiveVolume: string
    readonly dataPath: string
}): void {
    const atDataPath = input.mounts.filter(
        (mount) => mount.target === input.dataPath
    )
    if (atDataPath.length !== 1) {
        throw new Error(
            `The database service must mount exactly one volume at ${input.dataPath}; found ${String(atDataPath.length)}`
        )
    }
    const data = atDataPath[0]
    if (data?.type !== 'volume' || data.source !== input.dataVolume) {
        throw new Error(
            `The database data path ${input.dataPath} is not the named volume '${input.dataVolume}'`
        )
    }
    const archiveTargets = input.mounts.filter(
        (mount) => mount.target === PITR_WAL_ARCHIVE_PATH
    )
    if (
        archiveTargets.length > 1 ||
        archiveTargets.some((mount) => mount.source !== input.archiveVolume)
    ) {
        throw new Error(
            `${PITR_WAL_ARCHIVE_PATH} must be the PITR archive volume '${input.archiveVolume}'`
        )
    }
    const archiveUsedElsewhere = input.mounts.filter(
        (mount) =>
            mount.source === input.archiveVolume &&
            mount.target !== PITR_WAL_ARCHIVE_PATH
    )
    if (archiveUsedElsewhere.length > 0) {
        throw new Error(
            `The PITR archive volume '${input.archiveVolume}' is already mounted for another purpose`
        )
    }
}

// ─── LSNs and WAL segment names ─────────────────────────────────────────────

export function parseLsn(value: string): bigint | null {
    if (!LSN_PATTERN.test(value)) return null
    const [highPart, lowPart] = value.split('/')
    if (highPart === undefined || lowPart === undefined) return null
    const high = Number.parseInt(highPart, 16)
    const low = Number.parseInt(lowPart, 16)
    if (!Number.isSafeInteger(high) || !Number.isSafeInteger(low)) return null
    return (BigInt(high) << 32n) | BigInt(low)
}

export function formatLsn(value: bigint): string {
    const high = value >> 32n
    const low = value & 0xffff_ffffn
    return `${high.toString(16).toUpperCase()}/${low.toString(16).toUpperCase()}`
}

function hex8(value: bigint): string {
    return value.toString(16).toUpperCase().padStart(8, '0')
}

/** The 24-hex WAL file that contains `lsn` on `timeline`. */
export function walSegmentName(timeline: number, lsn: string): string | null {
    const parsed = parseLsn(lsn)
    if (parsed === null || !Number.isInteger(timeline) || timeline < 0) {
        return null
    }
    const log = parsed >> 32n
    const offset = parsed & 0xffff_ffffn
    const segment = offset / BigInt(PITR_WAL_SEGMENT_SIZE_BYTES)
    return `${hex8(BigInt(timeline))}${hex8(log)}${hex8(segment)}`
}

export type WalSegmentParts = {
    readonly timeline: number
    readonly log: bigint
    readonly segment: bigint
}

export function parseWalSegmentName(name: string): WalSegmentParts | null {
    if (!WAL_SEGMENT_PATTERN.test(name)) return null
    return {
        timeline: Number.parseInt(name.slice(0, 8), 16),
        log: BigInt(`0x${name.slice(8, 16)}`),
        segment: BigInt(`0x${name.slice(16, 24)}`),
    }
}

export function walSegmentRange(name: string): {
    readonly timeline: number
    readonly startLsn: string
    readonly endLsn: string
} | null {
    const parts = parseWalSegmentName(name)
    if (parts === null) return null
    const start =
        (parts.log << 32n) |
        (parts.segment * BigInt(PITR_WAL_SEGMENT_SIZE_BYTES))
    const end = start + BigInt(PITR_WAL_SEGMENT_SIZE_BYTES)
    return {
        timeline: parts.timeline,
        startLsn: formatLsn(start),
        endLsn: formatLsn(end),
    }
}

export function compareWalSegments(
    left: { readonly timeline: number; readonly segment: string },
    right: { readonly timeline: number; readonly segment: string }
): number {
    if (left.timeline !== right.timeline) return left.timeline - right.timeline
    const leftParts = parseWalSegmentName(left.segment)
    const rightParts = parseWalSegmentName(right.segment)
    if (leftParts === null || rightParts === null) {
        return left.segment.localeCompare(right.segment)
    }
    if (leftParts.log !== rightParts.log) {
        return leftParts.log < rightParts.log ? -1 : 1
    }
    if (leftParts.segment !== rightParts.segment) {
        return leftParts.segment < rightParts.segment ? -1 : 1
    }
    return 0
}

export function nextWalSegment(name: string): string | null {
    const parts = parseWalSegmentName(name)
    if (parts === null) return null
    let log = parts.log
    let segment = parts.segment + 1n
    const segmentsPerLog = BigInt(
        Math.floor(0x1_0000_0000 / PITR_WAL_SEGMENT_SIZE_BYTES)
    )
    if (segment >= segmentsPerLog) {
        segment = 0n
        log += 1n
    }
    // A 32-bit WAL log id is the format limit; there is no next segment.
    if (log > 0xffff_ffffn) return null
    return `${hex8(BigInt(parts.timeline))}${hex8(log)}${hex8(segment)}`
}

// ─── Manifest / archive parsing ─────────────────────────────────────────────

const baseBackupManifestSchema = z.object({
    'WAL-Ranges': z
        .array(
            z.object({
                Timeline: z.number().int().nonnegative(),
                'Start-LSN': z.string(),
                'End-LSN': z.string(),
            })
        )
        .default([]),
    'Start-Time': z.string().optional(),
})

export type PitrBaseBackupManifest = {
    readonly timeline: number
    readonly startLsn: string
    readonly stopLsn: string
    readonly startTime: Date | null
}

/**
 * `backup_manifest` is the authoritative record of a base backup's WAL range.
 * A manifest with no ranges, or with ranges on different timelines, is not a
 * usable base backup and parses as null.
 */
export function parsePitrBaseBackupManifest(
    output: string
): PitrBaseBackupManifest | null {
    const trimmed = output.trim()
    if (trimmed === '') return null
    let parsed: unknown
    try {
        parsed = JSON.parse(trimmed) as unknown
    } catch {
        return null
    }
    const manifest = baseBackupManifestSchema.safeParse(parsed)
    if (!manifest.success || manifest.data['WAL-Ranges'].length === 0) {
        return null
    }
    const ranges = manifest.data['WAL-Ranges']
    const timeline = ranges[0]?.Timeline
    if (timeline === undefined) return null
    if (ranges.some((range) => range.Timeline !== timeline)) return null
    let start: bigint | null = null
    let stop: bigint | null = null
    for (const range of ranges) {
        const startLsn = parseLsn(range['Start-LSN'])
        const stopLsn = parseLsn(range['End-LSN'])
        if (startLsn === null || stopLsn === null) return null
        start = start === null || startLsn < start ? startLsn : start
        stop = stop === null || stopLsn > stop ? stopLsn : stop
    }
    if (start === null || stop === null) return null
    const startTimeRaw = manifest.data['Start-Time']
    const startTime = startTimeRaw === undefined ? null : new Date(startTimeRaw)
    return {
        timeline,
        startLsn: formatLsn(start),
        stopLsn: formatLsn(stop),
        startTime:
            startTime !== null && !Number.isNaN(startTime.getTime())
                ? startTime
                : null,
    }
}

export type PitrArchiveListing = {
    readonly timeline: number
    readonly segment: string
    readonly startLsn: string
    readonly endLsn: string
    readonly sizeBytes: number
    readonly archivedAt: Date
}

/**
 * Parse `find … -exec stat -c '%n|%s|%Y'` output. Only a 24-hex WAL file is a
 * segment; timeline history files and partial copies are ignored.
 */
export function parsePitrArchiveListing(output: string): PitrArchiveListing[] {
    const rows: PitrArchiveListing[] = []
    for (const line of output.split('\n')) {
        const trimmed = line.trim()
        if (trimmed === '') continue
        const parts = trimmed.split('|')
        if (parts.length < 3) continue
        const path = parts[0] ?? ''
        const name = path.split('/').at(-1) ?? ''
        const range = walSegmentRange(name)
        if (range === null) continue
        const size = Number(parts[1])
        const mtime = Number(parts[2])
        if (!Number.isSafeInteger(size) || size < 0) continue
        if (!Number.isFinite(mtime)) continue
        rows.push({
            timeline: range.timeline,
            segment: name,
            startLsn: range.startLsn,
            endLsn: range.endLsn,
            sizeBytes: size,
            archivedAt: new Date(mtime * 1000),
        })
    }
    return rows.sort(compareWalSegments)
}

export function parsePitrSha256(output: string): string | null {
    const token = output.trim().split(/\s+/)[0] ?? ''
    return SHA256_PATTERN.test(token) ? token : null
}

export function parsePitrSizeBytes(output: string): number | null {
    const token = output.trim().split(/\s+/)[0] ?? ''
    if (!/^\d+$/.test(token)) return null
    const value = Number(token)
    return Number.isSafeInteger(value) ? value : null
}

/**
 * `psql -tA -F '|'` output for `pg_stat_archiver`. A row with no archived WAL
 * yields empty strings, not nulls; the parser keeps that distinction out of the
 * service.
 */
export type PitrArchiverState = {
    readonly lastArchivedWal: string | null
    readonly lastArchivedAt: Date | null
    readonly failedCount: number
    readonly lastFailedWal: string | null
    readonly lastFailedAt: Date | null
}

export function parsePitrArchiverState(
    output: string
): PitrArchiverState | null {
    const line = output
        .split('\n')
        .map((value) => value.trim())
        .filter((value) => value !== '')
        .at(-1)
    if (line === undefined) return null
    const parts = line.split('|')
    if (parts.length < 5) return null
    const failedCount = Number(parts[2])
    const parseDate = (value: string): Date | null => {
        if (value === '') return null
        const date = new Date(value)
        return Number.isNaN(date.getTime()) ? null : date
    }
    return {
        lastArchivedWal: (parts[0] ?? '') === '' ? null : (parts[0] ?? null),
        lastArchivedAt: parseDate(parts[1] ?? ''),
        failedCount: Number.isSafeInteger(failedCount) ? failedCount : 0,
        lastFailedWal: (parts[3] ?? '') === '' ? null : (parts[3] ?? null),
        lastFailedAt: parseDate(parts[4] ?? ''),
    }
}

/** A failure sentence that never contains the database password. */
export function safePitrFailureSentence(
    state: PitrArchiverState
): string | null {
    if (state.lastFailedAt === null) return null
    const wal = state.lastFailedWal ?? 'a WAL segment'
    return `archiving ${wal} failed at ${state.lastFailedAt.toISOString()} (${String(state.failedCount)} failures)`
}

/**
 * Bound and redact a container's failure output. The database password and any
 * URL credentials are removed before the sentence reaches a row or a client.
 */
export function safePitrError(output: string, password: string): string {
    let safe = output
    if (password !== '') safe = safe.split(password).join('[redacted]')
    safe = safe
        .replace(/(postgres(?:ql)?:\/\/)[^\s/@]*@/gi, '$1[redacted]@')
        .replace(/PGPASSWORD=\S+/g, 'PGPASSWORD=[redacted]')
        .replace(/replication_password=\S+/g, 'replication_password=[redacted]')
    const trimmed = safe.trim()
    if (trimmed === '') return 'the command exited without output'
    return trimmed.length > 800 ? `…${trimmed.slice(-800)}` : trimmed
}

// ─── Metadata → DTO ─────────────────────────────────────────────────────────

export type PitrConfigRecord = {
    readonly databaseId: string
    readonly enabled: boolean
    readonly status: 'disabled' | 'active' | 'degraded' | 'failed'
    readonly archiveVolume: string
    readonly archiveDestination: string
    readonly baseIntervalSeconds: number
    readonly baseRetentionDays: number
    readonly walRetentionDays: number
    readonly lastArchiveAt: Date | null
    readonly lastArchiveFailure: string | null
    readonly lastBaseBackupAt: Date | null
    readonly lastRestoreAt: Date | null
    readonly oldestRecoverableAt: Date | null
    readonly createdAt: Date
    readonly updatedAt: Date
}

export function walSummary(
    segments: readonly DatabasePitrWalSegment[]
): DatabasePitrWalSummary {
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

export function recoverableWindow(
    bases: readonly DatabasePitrBaseBackup[],
    segments: readonly DatabasePitrWalSegment[]
): { readonly from: Date | null; readonly to: Date | null } {
    const completed = bases
        .filter((base) => base.status === 'completed')
        .sort(
            (left, right) =>
                left.startedAt.getTime() - right.startedAt.getTime()
        )
    const summary = walSummary(segments)
    return {
        from: completed[0]?.startedAt ?? null,
        to: summary.lastArchivedAt,
    }
}

export function toPitrConfigDto(
    record: PitrConfigRecord,
    bases: readonly DatabasePitrBaseBackup[],
    segments: readonly DatabasePitrWalSegment[]
): DatabasePitrConfig {
    const window = recoverableWindow(bases, segments)
    const nextBaseBackupAt =
        record.lastBaseBackupAt === null
            ? null
            : new Date(
                  record.lastBaseBackupAt.getTime() +
                      record.baseIntervalSeconds * 1000
              )
    return {
        ...record,
        recoverableFrom: window.from,
        recoverableTo: window.to,
        nextBaseBackupAt,
    }
}

export function buildPitrStatus(input: {
    readonly databaseId: string
    readonly engine: DatabasePitrStatusResponse['engine']
    readonly config: PitrConfigRecord | null
    readonly bases: readonly DatabasePitrBaseBackup[]
    readonly segments: readonly DatabasePitrWalSegment[]
}): DatabasePitrStatusResponse {
    const visibleBases = input.bases.filter((base) => base.status !== 'pruned')
    if (input.config === null) {
        return {
            databaseId: input.databaseId,
            engine: input.engine,
            config: null,
            enabled: false,
            recoverableFrom: null,
            recoverableTo: null,
            baseBackups: [],
            wal: walSummary(input.segments),
            archive: null,
            lastArchiveFailure: null,
        }
    }
    const config = toPitrConfigDto(input.config, input.bases, input.segments)
    const window = recoverableWindow(input.bases, input.segments)
    return {
        databaseId: input.databaseId,
        engine: input.engine,
        config,
        enabled: input.config.enabled,
        recoverableFrom: window.from,
        recoverableTo: window.to,
        baseBackups: visibleBases,
        wal: walSummary(input.segments),
        archive: {
            volume: input.config.archiveVolume,
            path: PITR_WAL_ARCHIVE_PATH,
            command: PITR_ARCHIVE_COMMAND,
        },
        lastArchiveFailure: input.config.lastArchiveFailure,
    }
}

// ─── Retention ──────────────────────────────────────────────────────────────

const DAY_MS = 24 * 60 * 60 * 1000

/**
 * Base backups older than the policy are pruned, but the newest completed base
 * is NEVER returned: it is the anchor for the retained WAL range, and deleting
 * it would leave segments that no base can use. A running or failed base is not
 * part of this plan.
 */
export function planBaseBackupRetention(
    bases: readonly DatabasePitrBaseBackup[],
    retentionDays: number,
    now: Date
): string[] {
    const completed = bases
        .filter((base) => base.status === 'completed')
        .sort(
            (left, right) =>
                right.startedAt.getTime() - left.startedAt.getTime()
        )
    if (completed.length <= 1) return []
    const cutoff = now.getTime() - Math.max(1, retentionDays) * DAY_MS
    const keep = new Set(
        completed
            .filter((base) => base.startedAt.getTime() >= cutoff)
            .map((base) => base.id)
    )
    const newest = completed[0]
    if (newest !== undefined) keep.add(newest.id)
    return completed.filter((base) => !keep.has(base.id)).map((base) => base.id)
}

export type PitrRetentionPlan = {
    readonly deleteBaseBackupIds: string[]
    readonly deleteWalSegments: {
        readonly timeline: number
        readonly segment: string
    }[]
    readonly oldestRecoverableAt: Date | null
}

/**
 * The combined plan. WAL is removed only when it predates the OLDEST RETAINED
 * base: a segment at or after that base's start can be required by it, so it is
 * kept even when the WAL retention window has elapsed. This is the "never delete
 * a segment still required by a retained base" rule.
 */
export function planPitrRetention(input: {
    readonly bases: readonly DatabasePitrBaseBackup[]
    readonly segments: readonly DatabasePitrWalSegment[]
    readonly baseRetentionDays: number
    readonly walRetentionDays: number
    readonly now: Date
}): PitrRetentionPlan {
    const deleteBaseBackupIds = planBaseBackupRetention(
        input.bases,
        input.baseRetentionDays,
        input.now
    )
    const deleted = new Set(deleteBaseBackupIds)
    const retained = input.bases
        .filter((base) => base.status === 'completed' && !deleted.has(base.id))
        .sort(
            (left, right) =>
                left.startedAt.getTime() - right.startedAt.getTime()
        )
    const oldest = retained[0]
    if (oldest === undefined) {
        return {
            deleteBaseBackupIds,
            deleteWalSegments: [],
            oldestRecoverableAt: null,
        }
    }
    const deleteWalSegments = input.segments
        .filter(
            (segment) =>
                segment.status === 'archived' &&
                segment.archivedAt !== null &&
                segment.archivedAt.getTime() < oldest.startedAt.getTime() &&
                // WAL retention is a MINIMUM: never delete a segment younger
                // than the operator's window, even when a newer base makes it
                // technically unneeded.
                segment.archivedAt.getTime() <
                    input.now.getTime() -
                        Math.max(1, input.walRetentionDays) * DAY_MS
        )
        .sort(compareWalSegments)
        .map((segment) => ({
            timeline: segment.timeline,
            segment: segment.segment,
        }))
    return {
        deleteBaseBackupIds,
        deleteWalSegments,
        oldestRecoverableAt: oldest.startedAt,
    }
}

// ─── Restore planner ────────────────────────────────────────────────────────

export type PitrRestorePlanFailure = {
    readonly ok: false
    readonly code:
        | 'invalid_target'
        | 'before_oldest'
        | 'after_last_wal'
        | 'no_base'
        | 'no_wal'
        | 'no_wal_for_base'
        | 'gap'
    readonly reason: string
}

export type PitrRestorePlanResult =
    | { readonly ok: true; readonly plan: DatabasePitrRestorePlan }
    | PitrRestorePlanFailure

function sortedArchivedSegments(
    segments: readonly DatabasePitrWalSegment[]
): DatabasePitrWalSegment[] {
    return segments
        .filter(
            (segment) =>
                segment.status === 'archived' && segment.archivedAt !== null
        )
        .sort(compareWalSegments)
}

/**
 * Resolve a wall-clock target to a base backup plus a contiguous WAL range.
 *
 * The caller's clock is NOT the authority: the target is compared with the
 * archive's recorded base start and WAL archive times. A target before the
 * oldest retained base, after the newest archived WAL, lacking a base that had
 * FINISHED before it, or crossing a gap is refused with a named reason.
 */
export function planPitrRestore(input: {
    readonly databaseId: string
    readonly targetTime: Date
    readonly bases: readonly DatabasePitrBaseBackup[]
    readonly segments: readonly DatabasePitrWalSegment[]
}): PitrRestorePlanResult {
    if (Number.isNaN(input.targetTime.getTime())) {
        return {
            ok: false,
            code: 'invalid_target',
            reason: 'The restore target is not a valid timestamp',
        }
    }
    const completed = input.bases
        .filter(
            (base) =>
                base.status === 'completed' &&
                base.stoppedAt !== null &&
                base.stopLsn !== null
        )
        .sort(
            (left, right) =>
                left.startedAt.getTime() - right.startedAt.getTime()
        )
    const oldest = completed[0]
    if (oldest === undefined) {
        return {
            ok: false,
            code: 'no_base',
            reason: 'No completed base backup exists, so there is no point in time to recover',
        }
    }
    if (input.targetTime.getTime() < oldest.startedAt.getTime()) {
        return {
            ok: false,
            code: 'before_oldest',
            reason: `The target ${input.targetTime.toISOString()} is before the oldest base backup (${oldest.startedAt.toISOString()})`,
        }
    }
    const archived = sortedArchivedSegments(input.segments)
    const latest = archived.at(-1)
    if (latest === undefined) {
        return {
            ok: false,
            code: 'no_wal',
            reason: 'No WAL segment has been archived, so there is no recovery range',
        }
    }
    if (latest.archivedAt === null) {
        return {
            ok: false,
            code: 'no_wal',
            reason: 'The newest WAL segment has no archive time, so it is not a recovery point',
        }
    }
    if (input.targetTime.getTime() > latest.archivedAt.getTime()) {
        return {
            ok: false,
            code: 'after_last_wal',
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
            code: 'no_base',
            reason: 'No base backup finished before the requested target',
        }
    }
    if (candidate.stopLsn === null) {
        return {
            ok: false,
            code: 'no_base',
            reason: 'The chosen base backup has no stop LSN',
        }
    }
    const firstRequired = walSegmentName(
        candidate.timeline ?? 0,
        candidate.stopLsn
    )
    if (firstRequired === null) {
        return {
            ok: false,
            code: 'no_wal_for_base',
            reason: `The base backup's stop LSN '${candidate.stopLsn}' is not a valid LSN`,
        }
    }
    const onTimeline = input.segments
        .filter((segment) => segment.timeline === candidate.timeline)
        .sort(compareWalSegments)
    const latestOnTimeline = onTimeline
        .filter(
            (segment) =>
                segment.status === 'archived' &&
                segment.archivedAt !== null &&
                compareWalSegments(segment, {
                    timeline: candidate.timeline ?? 0,
                    segment: firstRequired,
                }) >= 0
        )
        .at(-1)
    if (latestOnTimeline === undefined) {
        return {
            ok: false,
            code: 'no_wal_for_base',
            reason: `No archived WAL follows base backup ${candidate.id}`,
        }
    }
    if (
        latestOnTimeline.archivedAt !== null &&
        input.targetTime.getTime() > latestOnTimeline.archivedAt.getTime()
    ) {
        // The database may have been promoted after this base's timeline. A
        // base on timeline N can only use WAL N without a timeline-history
        // switch, so a target beyond the last archived N segment is refused
        // until a base on the newer timeline exists.
        return {
            ok: false,
            code: 'after_last_wal',
            reason: `The target ${input.targetTime.toISOString()} is after the newest archived WAL on timeline ${String(candidate.timeline)} (${latestOnTimeline.archivedAt.toISOString()})`,
        }
    }
    const missing: string[] = []
    const selected: DatabasePitrWalSegment[] = []
    let current: string | null = firstRequired
    let guard = 0
    while (
        current !== null &&
        compareWalSegments(
            { timeline: candidate.timeline ?? 0, segment: current },
            {
                timeline: candidate.timeline ?? 0,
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
            code: 'gap',
            reason: `The WAL archive has a gap at ${missing.join(', ')}; a restore would stop before the target`,
        }
    }
    const lastSelected = selected.at(-1)
    if (lastSelected === undefined) {
        return {
            ok: false,
            code: 'no_wal_for_base',
            reason: `No archived WAL follows base backup ${candidate.id}`,
        }
    }
    const timelines = [
        candidate.timeline ?? 0,
        ...input.bases.map((base) => base.timeline ?? 0),
        ...input.segments.map((segment) => segment.timeline),
    ]
    const newTimeline = Math.max(...timelines) + 1
    const latestArchivedAt = latestOnTimeline.archivedAt
    const archiveLagSeconds =
        latestArchivedAt === null
            ? 0
            : Math.max(
                  0,
                  Math.floor(
                      (latestArchivedAt.getTime() -
                          input.targetTime.getTime()) /
                          1000
                  )
              )
    return {
        ok: true,
        plan: {
            databaseId: input.databaseId,
            targetTime: input.targetTime,
            baseBackupId: candidate.id,
            baseTimeline: candidate.timeline ?? 0,
            baseStartLsn: candidate.startLsn,
            baseStopLsn: candidate.stopLsn,
            firstWalSegment: firstRequired,
            lastWalSegment: lastSelected.segment,
            walSegmentCount: selected.length,
            walBytes: selected.reduce(
                (total, segment) => total + segment.sizeBytes,
                0
            ),
            recoveryTargetTime: input.targetTime.toISOString(),
            newTimeline,
            restoreCommand: PITR_RESTORE_COMMAND,
            archiveLagSeconds,
        },
    }
}

/** The exact shell body that unpacks a base backup and arms recovery. */
export const PITR_EXTRACT_SCRIPT = [
    'set -e',
    'if [ -n "$3" ]; then printf "%s  %s\\n" "$3" "/wal-archive/$1/base.tar.gz" | sha256sum -c -; fi',
    'mkdir -p "$PGDATA"',
    'rm -rf "$PGDATA"/*',
    'tar -xzf "/wal-archive/$1/base.tar.gz" -C "$PGDATA"',
    'if [ -f "/wal-archive/$1/pg_wal.tar.gz" ]; then',
    '  rm -rf "$PGDATA/pg_wal"',
    '  mkdir -p "$PGDATA/pg_wal"',
    '  tar -xzf "/wal-archive/$1/pg_wal.tar.gz" -C "$PGDATA/pg_wal"',
    'fi',
    '{',
    '  printf "%s\\n" "restore_command = \'cp /wal-archive/%f %p\'"',
    '  printf "%s\\n" "recovery_target_time = \'$2\'"',
    '  printf "%s\\n" "recovery_target_action = \'promote\'"',
    '} >> "$PGDATA/postgresql.auto.conf"',
    'touch "$PGDATA/recovery.signal"',
].join('\n')
