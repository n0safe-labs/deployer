import type {
    DatabaseBackupDrillResult,
    DatabaseHaMemberStatus,
    DatabaseHaStatus,
    DatabaseHaStatusResponse,
    DatabaseHealthStatus,
    DatabaseOperation,
    DatabaseOperationErrorCode,
    DatabaseOperationKind,
    DatabaseOperationStatus,
    DatabasePitrBaseBackup,
    DatabasePitrBaseBackupStatus,
    DatabasePitrStatus,
    DatabasePitrWalSegment,
    DatabasePitrWalSegmentStatus,
} from '@deployer/bff-contracts'
import type { DatabaseListInput } from '@deployer/bff-contracts'
import {
    MANAGED_DATABASE_DEFAULTS,
    MANAGED_DATABASE_ENGINES,
} from '@deployer/contracts-entities'
import type {
    BackupExecutionStatus,
    ManagedDatabaseEngine,
    ManagedDatabaseStatus,
} from '@deployer/contracts-entities'
import type { Tone } from '@deployer/ui/dashboard'

/**
 * The managed-database screen's vocabulary.
 *
 * The runtime owns the rules: the rows, the swarm service and volume behind them, the
 * one-shot reveal, the backup scheduler, the PITR archive and the HA reconciler. These
 * helpers only turn those facts into the design system's words and shapes; they never
 * infer a state the contract did not report.
 */

export interface StateMark {
    tone: Tone
    word: string
}

export interface DatabaseSortState {
    id: string
    direction: 'asc' | 'desc'
}

export const DATABASE_SORT_FIELDS = [
    'createdAt',
    'updatedAt',
    'name',
    'engine',
] as const
export type DatabaseSortField = (typeof DATABASE_SORT_FIELDS)[number]

export const DATABASE_STATUS_FILTERS = [
    'all',
    'provisioning',
    'running',
    'stopped',
    'failed',
    'removing',
] as const
export type DatabaseStatusFilter = (typeof DATABASE_STATUS_FILTERS)[number]

export const DATABASE_ENGINE_FILTERS = [
    'all',
    ...MANAGED_DATABASE_ENGINES,
] as const
export type DatabaseEngineFilter = (typeof DATABASE_ENGINE_FILTERS)[number]

export const DATABASE_ENGINE_OPTIONS = MANAGED_DATABASE_ENGINES.map(
    (engine) => ({
        value: engine,
        label: engineLabel(engine),
        image: MANAGED_DATABASE_DEFAULTS[engine].image,
        port: MANAGED_DATABASE_DEFAULTS[engine].port,
        databaseName: MANAGED_DATABASE_DEFAULTS[engine].databaseName,
        username: MANAGED_DATABASE_DEFAULTS[engine].username,
    })
)

/** PostgreSQL keeps its brand capitalisation; the others are product names. */
export function engineLabel(engine: ManagedDatabaseEngine): string {
    switch (engine) {
        case 'postgres':
            return 'PostgreSQL'
        case 'mysql':
            return 'MySQL'
        case 'mariadb':
            return 'MariaDB'
        case 'mongodb':
            return 'MongoDB'
        case 'redis':
            return 'Redis'
    }
}

export function databaseStatus(status: ManagedDatabaseStatus): StateMark {
    switch (status) {
        case 'provisioning':
            return { tone: 'motion', word: 'Provisioning' }
        case 'running':
            // The runtime records this once at provision time; it is not a task probe.
            return { tone: 'live', word: 'Provisioned' }
        case 'stopped':
            return { tone: 'idle', word: 'Stopped' }
        case 'failed':
            return { tone: 'fault', word: 'Failed' }
        case 'removing':
            return { tone: 'motion', word: 'Removing' }
    }
}

export function backupExecutionStatus(
    status: BackupExecutionStatus
): StateMark {
    switch (status) {
        case 'running':
            return { tone: 'motion', word: 'Running' }
        case 'succeeded':
            return { tone: 'live', word: 'Succeeded' }
        case 'failed':
            return { tone: 'fault', word: 'Failed' }
    }
}

/** The lifecycle ledger's kind, as a screen label (never a raw enum value). */
export function databaseOperationKindLabel(
    kind: DatabaseOperationKind
): string {
    switch (kind) {
        case 'create':
            return 'Create'
        case 'resize':
            return 'Resize'
        case 'upgrade_engine':
            return 'Engine update'
        case 'backup':
            return 'Backup'
        case 'restore':
            return 'Restore'
        case 'rotate_credentials':
            return 'Credential rotation'
        case 'delete':
            return 'Delete'
    }
}

export function databaseOperationStatus(
    status: DatabaseOperationStatus
): StateMark {
    switch (status) {
        case 'pending':
            return { tone: 'motion', word: 'Pending' }
        case 'running':
            return { tone: 'motion', word: 'Running' }
        case 'succeeded':
            return { tone: 'live', word: 'Succeeded' }
        case 'failed':
            return { tone: 'fault', word: 'Failed' }
        case 'refused':
            return { tone: 'idle', word: 'Refused' }
    }
}

/** A health read's own status; `ready` means the engine probe answered. */
export function databaseHealthStatus(status: DatabaseHealthStatus): StateMark {
    switch (status) {
        case 'ready':
            return { tone: 'live', word: 'Ready' }
        case 'starting':
            return { tone: 'motion', word: 'Starting' }
        case 'unreachable':
            return { tone: 'fault', word: 'Unreachable' }
        case 'stopped':
            return { tone: 'idle', word: 'Stopped' }
        case 'failed':
            return { tone: 'fault', word: 'Failed' }
    }
}

/**
 * A refusal/failure code as the sentence a person can act on. The code alone is
 * never shown; `null` means the runtime recorded no code, so there is nothing
 * truthful to say beyond the safe sentence the row already carries.
 */
export function databaseOperationErrorSentence(
    code: DatabaseOperationErrorCode | null
): string | null {
    switch (code) {
        case null:
            return null
        case 'provider_unavailable':
            return 'The container provider did not answer, so the action did not run.'
        case 'engine_unsupported':
            return 'This engine does not support that action on this platform.'
        case 'engine_upgrade_requires_restore':
            return 'A major engine change needs a backup, a new database on the target version, and a restore into it.'
        case 'dependent_branches':
            return 'Branches still use this database; delete them before deleting it.'
        case 'confirmation_required':
            return 'Request a delete plan and confirm with its one-time token first.'
        case 'confirmation_invalid':
            return 'The confirmation token does not match the newest delete plan.'
        case 'confirmation_expired':
            return 'The delete plan expired; request a new one.'
        case 'resize_out_of_bounds':
            return 'Choose a CPU and memory value inside the allowed range.'
        case 'backup_missing':
            return 'The chosen backup does not exist for this database.'
        case 'backup_not_restorable':
            return 'That artifact cannot be verified or restored.'
        case 'backup_failed':
            return 'The backup ran and failed; read the execution row for its reason.'
        case 'restore_unsupported':
            return 'This engine has no logical restore path on this platform.'
        case 'database_not_ready':
            return 'The database is not running or did not answer its probe.'
        case 'credential_rotation_failed':
            return 'The engine did not accept the new password, or it could not be stored.'
        case 'operation_in_progress':
            return 'Another operation is still running; wait for it to finish.'
    }
}

/** `desired 1 · running 1`, the replica line under the health mark. */
export function databaseReplicaSummary(input: {
    readonly desired: number
    readonly running: number
}): string {
    return `Desired ${String(input.desired)} · running ${String(input.running)}`
}

/**
 * The major version an image tag names, for the upgrade form's warning. The
 * runtime is the authority; this only keeps the tab from offering an in-place
 * update the runtime will refuse.
 */
export function databaseImageMajor(image: string): number | null {
    if (image.includes('@')) return null
    // The tag rides on the last path segment; a registry port
    // (`localhost:5000/postgres:16`) must not be read as the major.
    const segments = image.split('/')
    const last = segments[segments.length - 1] ?? image
    const tag = last.split(':')[1]
    if (tag === undefined || tag.length === 0) return null
    const match = /^(\d+)/.exec(tag)
    if (match === null) return null
    const major = Number(match[1])
    return Number.isSafeInteger(major) ? major : null
}

/** One sentence for the operation history's message column. */
export function databaseOperationSummary(
    operation: Pick<DatabaseOperation, 'error' | 'result'>
): string {
    if (operation.error !== null) return operation.error
    const result = operation.result
    if (result === null) return 'No result was recorded'
    if (typeof result.image === 'string') return `Applied ${result.image}`
    if (result.rotated === true) return 'Credentials rotated'
    if (typeof result.tableCount === 'number') {
        return `Restored; probe found ${String(result.tableCount)} objects`
    }
    if (typeof result.volumeKept === 'boolean') {
        return result.volumeKept
            ? 'Service removed; data volume kept'
            : 'Service and data volume removed'
    }
    if (typeof result.readiness === 'string') return 'Database became ready'
    if (typeof result.executionId === 'string')
        return 'Backup artifact recorded'
    return 'No readable result'
}

const DEFAULT_OPERATION_PAYLOAD_LIMIT = 4_000

const SENSITIVE_PAYLOAD_KEY =
    /pass(?:word|phrase)?|secret|token|private[_-]?key|credential|api[_-]?key|connection[_-]?string/i

export interface OperationPayloadView {
    readonly text: string
    readonly truncated: boolean
}

function redactPayload(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(redactPayload)
    if (value !== null && typeof value === 'object') {
        const out: Record<string, unknown> = {}
        for (const [key, nested] of Object.entries(value)) {
            out[key] = SENSITIVE_PAYLOAD_KEY.test(key)
                ? '[redacted]'
                : redactPayload(nested)
        }
        return out
    }
    return value
}

/**
 * Pretty JSON for one operation's params or result, bounded so a huge payload
 * cannot flood the detail sheet. Password/token-shaped keys are redacted
 * defensively even though operation rows never carry a credential.
 */
export function formatOperationPayload(
    payload: Record<string, unknown> | null,
    maxLength = DEFAULT_OPERATION_PAYLOAD_LIMIT
): OperationPayloadView | null {
    if (payload === null) return null
    let text: string
    try {
        text = JSON.stringify(redactPayload(payload), null, 2) ?? ''
    } catch {
        return { text: '—', truncated: false }
    }
    if (text.length <= maxLength) return { text, truncated: false }
    return { text: text.slice(0, Math.max(0, maxLength)), truncated: true }
}

/** A restore drill's word; "never drilled" is motion, not a pass. */
export function backupDrillStatus(
    result: DatabaseBackupDrillResult | null
): StateMark {
    if (result === null) return { tone: 'motion', word: 'Never drilled' }
    return result.status === 'passed'
        ? { tone: 'live', word: 'Drill passed' }
        : { tone: 'fault', word: 'Drill failed' }
}

/** `12 tables · 340 rows`, shown under the drill status. */
export function backupDrillDetail(
    result: DatabaseBackupDrillResult | null
): string | null {
    if (result === null) return null
    const tables =
        result.tableCount === null
            ? null
            : `${String(result.tableCount)} ${result.tableCount === 1 ? 'table' : 'tables'}`
    const rows =
        result.rowCount === null
            ? null
            : `${String(result.rowCount)} ${result.rowCount === 1 ? 'row' : 'rows'}`
    return [tables, rows].filter((part) => part !== null).join(' · ') || null
}

export function backupScheduleEnabled(enabled: boolean): StateMark {
    return enabled
        ? { tone: 'live', word: 'Enabled' }
        : { tone: 'idle', word: 'Disabled' }
}

export function pitrStatus(status: DatabasePitrStatus): StateMark {
    switch (status) {
        case 'disabled':
            return { tone: 'idle', word: 'Disabled' }
        case 'active':
            return { tone: 'live', word: 'Active' }
        case 'degraded':
            return { tone: 'fault', word: 'Degraded' }
        case 'failed':
            return { tone: 'fault', word: 'Failed' }
    }
}

export function pitrBaseBackupStatus(
    status: DatabasePitrBaseBackupStatus
): StateMark {
    switch (status) {
        case 'running':
            return { tone: 'motion', word: 'Running' }
        case 'completed':
            return { tone: 'live', word: 'Completed' }
        case 'failed':
            return { tone: 'fault', word: 'Failed' }
        case 'pruned':
            return { tone: 'idle', word: 'Pruned' }
    }
}

export function walSegmentStatus(
    status: DatabasePitrWalSegmentStatus
): StateMark {
    switch (status) {
        case 'archived':
            return { tone: 'live', word: 'Archived' }
        case 'missing':
            return { tone: 'fault', word: 'Missing' }
        case 'pruned':
            return { tone: 'idle', word: 'Pruned' }
    }
}

export function haStatus(status: DatabaseHaStatus): StateMark {
    switch (status) {
        case 'disabled':
            return { tone: 'idle', word: 'Disabled' }
        case 'single-node':
            return { tone: 'idle', word: 'Single node' }
        case 'enabling':
            return { tone: 'motion', word: 'Enabling' }
        case 'active':
            return { tone: 'live', word: 'Active' }
        case 'degraded':
            return { tone: 'fault', word: 'Degraded' }
        case 'failed':
            return { tone: 'fault', word: 'Failed' }
    }
}

export function haMemberStatus(status: DatabaseHaMemberStatus): StateMark {
    switch (status) {
        case 'provisioning':
            return { tone: 'motion', word: 'Provisioning' }
        case 'cloning':
            return { tone: 'motion', word: 'Cloning' }
        case 'streaming':
            return { tone: 'live', word: 'Streaming' }
        case 'lagging':
            return { tone: 'fault', word: 'Lagging' }
        case 'degraded':
            return { tone: 'fault', word: 'Degraded' }
        case 'stopped':
            return { tone: 'idle', word: 'Stopped' }
        case 'promoting':
            return { tone: 'motion', word: 'Promoting' }
        case 'fenced':
            return { tone: 'idle', word: 'Fenced' }
        case 'failed':
            return { tone: 'fault', word: 'Failed' }
    }
}

export function haTopologyLabel(
    topology: 'single-node' | 'replica-set'
): string {
    return topology === 'replica-set' ? 'Replica set' : 'Single node'
}

/** The one sentence a client may show for a non-Postgres engine; it matches the runtime rule. */
export function pitrUnsupportedReason(
    engine: ManagedDatabaseEngine
): string | null {
    return engine === 'postgres'
        ? null
        : `Point-in-time recovery is only available for Postgres databases, not '${engine}'`
}

/** The first standby the runtime calls healthy, or null. Failover is never guessed. */
export function healthyStandby(
    ha: Pick<DatabaseHaStatusResponse, 'standbys'>
): DatabaseHaStatusResponse['standbys'][number] | null {
    return ha.standbys.find((standby) => standby.healthy) ?? null
}

/**
 * Why the manual-failover control must stay closed, or null when it may open.
 * The runtime decides the actual candidate and may still refuse; this mirrors only the
 * facts the status already reports, so the UI never offers a promotion with no standby.
 */
export function haFailoverUnavailableReason(
    ha: Pick<
        DatabaseHaStatusResponse,
        | 'engine'
        | 'status'
        | 'topology'
        | 'message'
        | 'lastError'
        | 'primary'
        | 'standbys'
    >
): string | null {
    if (ha.engine !== 'postgres') {
        return `Streaming replication is only available for Postgres databases, not '${ha.engine}'`
    }
    if (ha.status === 'single-node' || ha.topology === 'single-node') {
        return ha.lastError ?? ha.message
    }
    if (ha.status === 'disabled') {
        return ha.message
    }
    if (ha.primary === null) {
        return 'The runtime reports no primary member to replace'
    }
    if (healthyStandby(ha) === null) {
        return 'No healthy standby is streaming; a failover needs a caught-up standby'
    }
    return null
}

/** The base-backup WAL range, as one line for a table cell. */
export function baseBackupWalRange(
    base: Pick<DatabasePitrBaseBackup, 'startLsn' | 'stopLsn'>
): string {
    return `${base.startLsn ?? '—'} → ${base.stopLsn ?? '—'}`
}

/** The WAL segment's own LSN range, as one line for a table cell. */
export function walSegmentLsnRange(
    segment: Pick<DatabasePitrWalSegment, 'startLsn' | 'endLsn'>
): string {
    return `${segment.startLsn} → ${segment.endLsn}`
}

/** A short checksum for a table; null is "not recorded", never zero. */
export function shortHash(value: string | null): string {
    return value === null ? '—' : value.slice(0, 12)
}

function defaultDatabaseSort(): {
    id: DatabaseSortField
    direction: 'asc' | 'desc'
} {
    return { id: 'updatedAt', direction: 'desc' }
}

/** Keep a crafted URL from asking the API to sort by a field it does not accept. */
export function normalizeDatabaseSort(
    sort: DatabaseSortState | null | undefined
): { id: DatabaseSortField; direction: 'asc' | 'desc' } {
    if (sort === null || sort === undefined) return defaultDatabaseSort()
    const id = DATABASE_SORT_FIELDS.find((field) => field === sort.id)
    if (id === undefined) return defaultDatabaseSort()
    return { id, direction: sort.direction === 'asc' ? 'asc' : 'desc' }
}

/**
 * The URL state → the runtime list query. Filters use the contract's operator/value
 * pair; an empty filter is omitted rather than sent as `{}`.
 */
export function databaseListInput(input: {
    q: string
    engine: DatabaseEngineFilter
    status: DatabaseStatusFilter
    projectId: string
    sort: DatabaseSortState | null | undefined
    offset: number
    limit: number
}): DatabaseListInput {
    const filter: NonNullable<DatabaseListInput['filter']> = {}
    const q = input.q.trim()
    if (q !== '') {
        filter.name = { operator: 'ilike', value: q }
    }
    if (input.engine !== 'all') {
        filter.engine = { operator: 'eq', value: input.engine }
    }
    if (input.status !== 'all') {
        filter.status = { operator: 'eq', value: input.status }
    }
    if (input.projectId !== '') {
        filter.projectId = { operator: 'eq', value: input.projectId }
    }
    const sort = normalizeDatabaseSort(input.sort)
    return {
        limit: input.limit,
        offset: input.offset,
        sortBy: sort.id,
        sortDirection: sort.direction,
        ...(Object.keys(filter).length === 0 ? {} : { filter }),
    }
}
