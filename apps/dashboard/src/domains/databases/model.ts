import type {
    DatabaseBackupDrillResult,
    DatabaseHaMemberStatus,
    DatabaseHaStatus,
    DatabaseHaStatusResponse,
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
    ManagedDatabase,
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
            return { tone: 'live', word: 'Running' }
        case 'stopped':
            return { tone: 'idle', word: 'Stopped' }
        case 'failed':
            return { tone: 'fault', word: 'Failed' }
        case 'removing':
            return { tone: 'motion', word: 'Removing' }
    }
}

/**
 * The host the runtime gives the database on its overlay: `db-<project>-<name>` after
 * the same lowercase and dash normalisation the runtime applies. The connection-string
 * procedure returns this value too; this is what the overview can show without a reveal.
 */
export function databaseHost(projectId: string, name: string): string {
    return `db-${projectId.slice(0, 8)}-${name}`
        .toLowerCase()
        .replace(/[^a-z0-9-]/g, '-')
        .slice(0, 63)
}

/** Whether the database has a published port, and until when. */
export function databaseAccess(
    row: Pick<ManagedDatabase, 'publicPort' | 'publicPortExpiresAt'>,
    now: Date = new Date()
): { tone: Tone; word: string; expiresAt: Date | null } {
    if (row.publicPort === null) {
        return { tone: 'idle', word: 'Internal', expiresAt: null }
    }
    const expiresAt =
        row.publicPortExpiresAt === null
            ? null
            : new Date(row.publicPortExpiresAt)
    // The runtime treats a window that has elapsed as an unpublished port, even when the
    // list read still carries the old column value.
    if (expiresAt !== null && expiresAt.getTime() <= now.getTime()) {
        return { tone: 'idle', word: 'Internal', expiresAt: null }
    }
    return {
        tone: 'live',
        word: `Public :${String(row.publicPort)}`,
        expiresAt,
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
