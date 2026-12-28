import { Context, Effect } from 'effect'

import type { PlatformAuditListQuery } from '@deployer/bff-contracts'
import type { StorageFailure } from '@deployer/shared/core/modules/database/storage-failure'

import { callOrchestratorPlatform } from './platform-internal.client'

/** The allowlisted metadata an audit event may carry. */
export type PlatformAuditMetadata = {
    readonly method?: string
    readonly path?: string
    readonly status?: number
    readonly changedKeys?: readonly string[]
    readonly reason?: string
}

/** One stored event, exactly as the host returns it, with Date fields normalised. */
export type PlatformAuditRow = {
    readonly id: number
    readonly occurredAt: Date
    readonly actorUserId: string | null
    readonly actorLabel: string
    readonly action: string
    readonly resourceType: string
    readonly resourceId: string | null
    readonly projectId: string | null
    readonly serviceId: string | null
    readonly summary: string
    readonly metadata: PlatformAuditMetadata
    readonly ip: string | null
    readonly userAgent: string | null
    readonly prevHash: string | null
    readonly hash: string
}

/** The sanitized fields the service hands the host to append. */
export type PlatformAuditAppendInput = {
    readonly occurredAt: Date
    readonly actorUserId: string | null
    readonly actorLabel: string
    readonly action: string
    readonly resourceType: string
    readonly resourceId: string | null
    readonly projectId: string | null
    readonly serviceId: string | null
    readonly summary: string
    readonly metadata: PlatformAuditMetadata
    readonly ip: string | null
    readonly userAgent: string | null
}

/** One stored retention checkpoint, with Date fields normalised. */
export type PlatformAuditCheckpointRow = {
    readonly id: number
    readonly createdAt: Date
    readonly cutoff: Date
    readonly lastPrunedId: number
    readonly lastPrunedHash: string
    readonly prunedCount: number
    readonly checkpointHash: string
    readonly previousCheckpointHash: string | null
}

/**
 * The checkpoint fields the host hashes and inserts.
 *
 * Deliberately not a row: a dry run returns this object with no row id or createdAt.
 */
export type PlatformAuditCheckpointDraft = {
    readonly cutoff: Date
    readonly lastPrunedId: number
    readonly lastPrunedHash: string
    readonly prunedCount: number
    readonly checkpointHash: string
    readonly previousCheckpointHash: string | null
}

/** The boundary the retention panel shows for the oldest/newest stored event. */
export type PlatformAuditBoundary = {
    readonly id: number
    readonly occurredAt: Date
    readonly prevHash: string | null
    readonly hash: string
}

/** The counts and checkpoints the retention status is composed from. */
export type PlatformAuditStats = {
    readonly eventCount: number
    readonly oldest: PlatformAuditBoundary | null
    readonly newest: PlatformAuditBoundary | null
    readonly checkpointCount: number
    readonly latestCheckpoint: PlatformAuditCheckpointRow | null
}

/** The newest checkpoints, oldest first, plus whether an older one was left out. */
export type PlatformAuditCheckpointWindow = {
    readonly rows: readonly PlatformAuditCheckpointRow[]
    readonly hasOlder: boolean
}

/** What one prune call actually did (or, on a dry run, what it would do). */
export type PlatformAuditPruneOutcome = {
    /** Rows older than the cutoff in the deletable prefix (may exceed the cap). */
    readonly eligible: number
    /** Rows deleted by this call; always 0 on a dry run. */
    readonly deleted: number
    /**
     * Eligible rows the walk skipped because it stopped at the first held row.
     *
     * A prune may only delete a CONTIGUOUS prefix: deleting a held row's neighbours while
     * keeping the held row would leave that row (and every later row) pointing at a hash that
     * is gone. The walk therefore stops at the held row, and this count is the evidence that
     * the remaining rows were skipped on purpose rather than missed.
     */
    readonly blockedByHold: number
    /** True when eligible > rowCap; another call can continue the prefix. */
    readonly truncated: boolean
    /** True when another replica held the enforcement lock and this call did nothing. */
    readonly skippedByLock: boolean
    /** The written checkpoint on a real prune; null otherwise. */
    readonly checkpoint: PlatformAuditCheckpointRow | null
    /** The computed checkpoint on a dry run; null otherwise. */
    readonly preview: PlatformAuditCheckpointDraft | null
}

export type PruneInput = {
    readonly cutoff: Date
    readonly rowCap: number
    readonly dryRun: boolean
    /**
     * Scheduler ticks pass `true`: a replica that does not hold the enforcement lock
     * skips instead of queueing behind the replica that does. A manual prune leaves
     * this false and waits for its turn.
     */
    readonly skipIfLocked?: boolean
}

type ListResult = {
    readonly rows: readonly PlatformAuditRow[]
    readonly hasMore: boolean
}

type WindowInput = {
    readonly fromId?: number | undefined
    readonly toId?: number | undefined
    readonly limit: number
}

type WindowResult = {
    readonly rows: readonly PlatformAuditRow[]
    /** The hash of the row immediately before the window, when one exists. */
    readonly predecessorHash: string | null
}

type ExportInput = {
    readonly query: Omit<PlatformAuditListQuery, 'beforeId' | 'limit'>
    readonly limit: number
}

type ExportResult = {
    /** Oldest first, so the file can be read as a history. */
    readonly rows: readonly PlatformAuditRow[]
    /** True when the cap stopped the walk. */
    readonly truncated: boolean
}

export type PlatformAuditRepositoryShape = {
    /** Append exactly one row; the orchestrator host serializes and hashes the chain. */
    readonly append: (
        input: PlatformAuditAppendInput
    ) => Effect.Effect<PlatformAuditRow, StorageFailure>

    /** One newest-first page, filterable by every column the screen exposes. */
    readonly list: (
        query: PlatformAuditListQuery
    ) => Effect.Effect<ListResult, StorageFailure>

    /** A chronological window plus the hash just before it, for the verifier. */
    readonly window: (
        input: WindowInput
    ) => Effect.Effect<WindowResult, StorageFailure>

    /** The oldest rows matching the filters, capped and flagged when the cap stops the walk. */
    readonly exportRows: (
        input: ExportInput
    ) => Effect.Effect<ExportResult, StorageFailure>

    /** Counts, the two chain boundaries and the newest checkpoint, in one read. */
    readonly stats: () => Effect.Effect<PlatformAuditStats, StorageFailure>

    /** The newest `limit` checkpoints, oldest first, and whether an older one exists. */
    readonly checkpoints: (
        limit: number
    ) => Effect.Effect<PlatformAuditCheckpointWindow, StorageFailure>

    /**
     * Delete the oldest prefix older than `cutoff`, capped at `rowCap`, and append its checkpoint.
     *
     * The orchestrator host owns the lock, the delete and the checkpoint transaction.
     */
    readonly prune: (
        input: PruneInput
    ) => Effect.Effect<PlatformAuditPruneOutcome, StorageFailure>
}

type QueryFilter = {
    readonly from?: string | undefined
    readonly to?: string | undefined
    readonly actorUserId?: string | undefined
    readonly action?: string | undefined
    readonly resourceType?: string | undefined
    readonly resourceId?: string | undefined
    readonly projectId?: string | undefined
    readonly serviceId?: string | undefined
    readonly text?: string | undefined
}

type DateLike = Date | string

type AuditEventLike = {
    readonly id: number
    readonly occurredAt: DateLike
    readonly actorUserId: string | null
    readonly actorLabel: string
    readonly action: string
    readonly resourceType: string
    readonly resourceId: string | null
    readonly projectId: string | null
    readonly serviceId: string | null
    readonly summary: string
    readonly metadata: PlatformAuditMetadata
    readonly ip: string | null
    readonly userAgent: string | null
    readonly prevHash: string | null
    readonly hash: string
}

type BoundaryLike = {
    readonly id: number
    readonly occurredAt: DateLike
    readonly prevHash: string | null
    readonly hash: string
}

type CheckpointLike = {
    readonly id: number
    readonly createdAt: DateLike
    readonly cutoff: DateLike
    readonly lastPrunedId: number
    readonly lastPrunedHash: string
    readonly prunedCount: number
    readonly checkpointHash: string
    readonly previousCheckpointHash: string | null
}

type CheckpointDraftLike = {
    readonly cutoff: DateLike
    readonly lastPrunedId: number
    readonly lastPrunedHash: string
    readonly prunedCount: number
    readonly checkpointHash: string
    readonly previousCheckpointHash: string | null
}

const asDate = (value: DateLike): Date =>
    value instanceof Date ? value : new Date(value)

export function toPlatformAuditRow(row: AuditEventLike): PlatformAuditRow {
    return {
        id: row.id,
        occurredAt: asDate(row.occurredAt),
        actorUserId: row.actorUserId,
        actorLabel: row.actorLabel,
        action: row.action,
        resourceType: row.resourceType,
        resourceId: row.resourceId,
        projectId: row.projectId,
        serviceId: row.serviceId,
        summary: row.summary,
        metadata: {
            ...(row.metadata.method === undefined
                ? {}
                : { method: row.metadata.method }),
            ...(row.metadata.path === undefined
                ? {}
                : { path: row.metadata.path }),
            ...(row.metadata.status === undefined
                ? {}
                : { status: row.metadata.status }),
            ...(row.metadata.changedKeys === undefined
                ? {}
                : { changedKeys: [...row.metadata.changedKeys] }),
            ...(row.metadata.reason === undefined
                ? {}
                : { reason: row.metadata.reason }),
        },
        ip: row.ip,
        userAgent: row.userAgent,
        prevHash: row.prevHash,
        hash: row.hash,
    }
}

export function toPlatformAuditCheckpointRow(
    row: CheckpointLike
): PlatformAuditCheckpointRow {
    return {
        id: row.id,
        createdAt: asDate(row.createdAt),
        cutoff: asDate(row.cutoff),
        lastPrunedId: row.lastPrunedId,
        lastPrunedHash: row.lastPrunedHash,
        prunedCount: row.prunedCount,
        checkpointHash: row.checkpointHash,
        previousCheckpointHash: row.previousCheckpointHash,
    }
}

function toBoundary(row: BoundaryLike): PlatformAuditBoundary {
    return {
        id: row.id,
        occurredAt: asDate(row.occurredAt),
        prevHash: row.prevHash,
        hash: row.hash,
    }
}

function toCheckpointDraft(
    row: CheckpointDraftLike
): PlatformAuditCheckpointDraft {
    return {
        cutoff: asDate(row.cutoff),
        lastPrunedId: row.lastPrunedId,
        lastPrunedHash: row.lastPrunedHash,
        prunedCount: row.prunedCount,
        checkpointHash: row.checkpointHash,
        previousCheckpointHash: row.previousCheckpointHash,
    }
}

function filterOf(query: QueryFilter) {
    return {
        ...(query.from === undefined
            ? {}
            : { from: new Date(query.from) }),
        ...(query.to === undefined ? {} : { to: new Date(query.to) }),
        ...(query.actorUserId === undefined
            ? {}
            : { actorUserId: query.actorUserId }),
        ...(query.action === undefined ? {} : { action: query.action }),
        ...(query.resourceType === undefined
            ? {}
            : { resourceType: query.resourceType }),
        ...(query.resourceId === undefined
            ? {}
            : { resourceId: query.resourceId }),
        ...(query.projectId === undefined
            ? {}
            : { projectId: query.projectId }),
        ...(query.serviceId === undefined
            ? {}
            : { serviceId: query.serviceId }),
        ...(query.text === undefined ? {} : { text: query.text }),
    }
}

class PlatformAuditRepositoryImpl implements PlatformAuditRepositoryShape {
    append(
        input: PlatformAuditAppendInput
    ): ReturnType<PlatformAuditRepositoryShape['append']> {
        return callOrchestratorPlatform((client) =>
            Effect.gen(function* () {
                const row = yield* client.appendPlatformAuditEvent({
                    occurredAt: input.occurredAt,
                    actorUserId: input.actorUserId,
                    actorLabel: input.actorLabel,
                    action: input.action,
                    resourceType: input.resourceType,
                    resourceId: input.resourceId,
                    projectId: input.projectId,
                    serviceId: input.serviceId,
                    summary: input.summary,
                    metadata: {
                        ...(input.metadata.method === undefined
                            ? {}
                            : { method: input.metadata.method }),
                        ...(input.metadata.path === undefined
                            ? {}
                            : { path: input.metadata.path }),
                        ...(input.metadata.status === undefined
                            ? {}
                            : { status: input.metadata.status }),
                        ...(input.metadata.changedKeys === undefined
                            ? {}
                            : { changedKeys: [...input.metadata.changedKeys] }),
                        ...(input.metadata.reason === undefined
                            ? {}
                            : { reason: input.metadata.reason }),
                    },
                    ip: input.ip,
                    userAgent: input.userAgent,
                })
                return toPlatformAuditRow(row)
            })
        )
    }

    list(
        query: PlatformAuditListQuery
    ): ReturnType<PlatformAuditRepositoryShape['list']> {
        return callOrchestratorPlatform((client) =>
            Effect.gen(function* () {
                const page = yield* client.listPlatformAuditEvents({
                    ...filterOf(query),
                    ...(query.beforeId === undefined
                        ? {}
                        : { beforeId: query.beforeId }),
                    limit: query.limit,
                })
                return {
                    rows: page.rows.map(toPlatformAuditRow),
                    hasMore: page.hasMore,
                }
            })
        )
    }

    window(
        input: WindowInput
    ): ReturnType<PlatformAuditRepositoryShape['window']> {
        return callOrchestratorPlatform((client) =>
            Effect.gen(function* () {
                const result = yield* client.windowPlatformAuditEvents({
                    ...(input.fromId === undefined
                        ? {}
                        : { fromId: input.fromId }),
                    ...(input.toId === undefined ? {} : { toId: input.toId }),
                    limit: input.limit,
                })
                return {
                    rows: result.rows.map(toPlatformAuditRow),
                    predecessorHash: result.predecessorHash,
                }
            })
        )
    }

    exportRows(
        input: ExportInput
    ): ReturnType<PlatformAuditRepositoryShape['exportRows']> {
        return callOrchestratorPlatform((client) =>
            Effect.gen(function* () {
                const result = yield* client.exportPlatformAuditEvents({
                    query: filterOf(input.query),
                    limit: input.limit,
                })
                return {
                    rows: result.rows.map(toPlatformAuditRow),
                    truncated: result.truncated,
                }
            })
        )
    }

    stats(): ReturnType<PlatformAuditRepositoryShape['stats']> {
        return callOrchestratorPlatform((client) =>
            Effect.gen(function* () {
                const row = yield* client.getPlatformAuditStats({})
                return {
                    eventCount: row.eventCount,
                    oldest:
                        row.oldest === null ? null : toBoundary(row.oldest),
                    newest:
                        row.newest === null ? null : toBoundary(row.newest),
                    checkpointCount: row.checkpointCount,
                    latestCheckpoint:
                        row.latestCheckpoint === null
                            ? null
                            : toPlatformAuditCheckpointRow(
                                  row.latestCheckpoint
                              ),
                }
            })
        )
    }

    checkpoints(
        limit: number
    ): ReturnType<PlatformAuditRepositoryShape['checkpoints']> {
        return callOrchestratorPlatform((client) =>
            Effect.gen(function* () {
                const capped = Math.min(5_000, Math.max(1, Math.trunc(limit)))
                const page = yield* client.listPlatformAuditCheckpoints({
                    limit: capped,
                })
                return {
                    rows: page.rows.map(toPlatformAuditCheckpointRow),
                    hasOlder: page.hasOlder,
                }
            })
        )
    }

    prune(
        input: PruneInput
    ): ReturnType<PlatformAuditRepositoryShape['prune']> {
        return callOrchestratorPlatform((client) =>
            Effect.gen(function* () {
                const result = yield* client.prunePlatformAudit({
                    cutoff: input.cutoff,
                    rowCap: Math.max(1, Math.trunc(input.rowCap)),
                    dryRun: input.dryRun,
                    ...(input.skipIfLocked === undefined
                        ? {}
                        : { skipIfLocked: input.skipIfLocked }),
                })
                return {
                    eligible: result.eligible,
                    deleted: result.deleted,
                    blockedByHold: result.blockedByHold,
                    truncated: result.truncated,
                    skippedByLock: result.skippedByLock,
                    checkpoint:
                        result.checkpoint === null
                            ? null
                            : toPlatformAuditCheckpointRow(result.checkpoint),
                    preview:
                        result.preview === null
                            ? null
                            : toCheckpointDraft(result.preview),
                }
            })
        )
    }
}

/**
 * Repository for the platform audit trail. The orchestrator host owns the
 * transaction, locks and canonical hash; this maps the contract rows and dates.
 */
export class PlatformAuditRepository extends Context.Service<
    PlatformAuditRepository,
    PlatformAuditRepositoryShape
>()('bff/PlatformAuditRepository') {
    static readonly live = PlatformAuditRepositoryImpl
}
