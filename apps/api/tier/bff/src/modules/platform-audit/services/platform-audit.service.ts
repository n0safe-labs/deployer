import { Context, Effect } from 'effect'

import type {
    PlatformAuditCheckpoint,
    PlatformAuditEvent,
    PlatformAuditExport,
    PlatformAuditExportBoundary,
    PlatformAuditExportQuery,
    PlatformAuditListQuery,
    PlatformAuditPage,
    PlatformAuditPruneBody,
    PlatformAuditPruneResult,
    PlatformAuditRetention,
    PlatformAuditVerification,
    PlatformAuditVerifyQuery,
} from '@deployer/bff-contracts'
import type { PlatformAuditMetadata } from '@deployer/nest-schema/global/platform/platform-audit'
import type {
    DatabasePort,
    StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

import { PlatformAuditPruneUnconfirmedError } from '../platform-audit.prune-unconfirmed.error'
import { PlatformAuditRetentionUnavailableError } from '../platform-audit.retention-unavailable.error'
import {
    PlatformAuditRepository,
    type PlatformAuditBoundary,
    type PlatformAuditCheckpointDraft,
    type PlatformAuditCheckpointRow,
    type PlatformAuditRow,
} from '../repositories/platform-audit.repository'

import {
    hashPlatformAuditCheckpoint,
    hashPlatformAuditEvent,
} from './platform-audit.hash'
import { sanitizePlatformAuditMetadata } from './platform-audit.metadata'
import {
    PLATFORM_AUDIT_PRUNE_ROW_CAP,
    PLATFORM_AUDIT_RETENTION_MAX_DAYS,
    PLATFORM_AUDIT_RETENTION_MIN_DAYS,
    readPlatformAuditRetentionConfig,
} from './platform-audit.retention'
import { verifyPlatformAuditChain } from './platform-audit.verify'

/**
 * What a recorder knows when it appends: who, what and the safe request facts. It deliberately
 * has no field for a request body or an arbitrary detail bag — the only free-form input is
 * `metadata`, and that is sanitized against the allowlist before it is stored or hashed.
 */
export type PlatformAuditEventInput = {
    readonly actorUserId?: string | null
    readonly actorLabel: string
    readonly action: string
    readonly resourceType: string
    readonly resourceId?: string | null
    readonly projectId?: string | null
    readonly serviceId?: string | null
    readonly summary: string
    readonly metadata?: PlatformAuditMetadata | undefined
    readonly ip?: string | null
    readonly userAgent?: string | null
    /** Tests can pin the instant; production appends use "now". */
    readonly occurredAt?: Date
}

export type PlatformAuditServiceShape = {
    /** Append one event and return the stored row. A failure is the caller's to handle. */
    readonly append: (
        input: PlatformAuditEventInput
    ) => Effect.Effect<
        PlatformAuditEvent,
        unknown,
        PlatformAuditRepository | DatabasePort
    >

    /** Append, but never fail the request the event describes: a log line is the fallback. */
    readonly recordQuietly: (
        input: PlatformAuditEventInput
    ) => Effect.Effect<void, never, PlatformAuditRepository | DatabasePort>

    /** One newest-first page with the keyset cursor the screen sends back. */
    readonly list: (
        query: PlatformAuditListQuery
    ) => Effect.Effect<
        PlatformAuditPage,
        unknown,
        PlatformAuditRepository | DatabasePort
    >

    /** Walk a window of the chain and name the first event that does not verify. */
    readonly verify: (
        query: PlatformAuditVerifyQuery
    ) => Effect.Effect<
        PlatformAuditVerification,
        unknown,
        PlatformAuditRepository | DatabasePort
    >

    /** Render a bounded, filtered window as NDJSON or CSV with a chain manifest. */
    readonly export: (
        query: PlatformAuditExportQuery
    ) => Effect.Effect<
        PlatformAuditExport,
        unknown,
        PlatformAuditRepository | DatabasePort
    >

    /** The retention policy, the stored window and the newest checkpoint. */
    readonly retention: () => Effect.Effect<
        PlatformAuditRetention,
        StorageFailure,
        PlatformAuditRepository | DatabasePort
    >

    /**
     * Dry-run or delete the prefix older than the configured cutoff.
     *
     * A dry run is the default and deletes nothing. A real prune requires `confirm: true` and a
     * usable retention window; both refusals are typed domain errors.
     */
    readonly prune: (
        input: PlatformAuditPruneBody
    ) => Effect.Effect<
        PlatformAuditPruneResult,
        | PlatformAuditPruneUnconfirmedError
        | PlatformAuditRetentionUnavailableError
        | StorageFailure,
        PlatformAuditRepository | DatabasePort
    >
}

/** The server-side cap; the contract cannot ask for more. */
export const PLATFORM_AUDIT_EXPORT_MAX = 10_000

const CSV_COLUMNS = [
    'id',
    'occurredAt',
    'actorUserId',
    'actorLabel',
    'action',
    'resourceType',
    'resourceId',
    'projectId',
    'serviceId',
    'summary',
    'metadata',
    'ip',
    'userAgent',
    'prevHash',
    'hash',
] as const

/** RFC 4180: quote when needed, double embedded quotes, keep newlines inside the cell. */
function csvCell(value: unknown): string {
    if (value === null || value === undefined) return ''
    const text = typeof value === 'string' ? value : JSON.stringify(value)
    return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}

function renderCsv(events: readonly PlatformAuditEvent[]): string {
    const lines = [CSV_COLUMNS.join(',')]
    for (const event of events) {
        lines.push(
            [
                event.id,
                event.occurredAt,
                event.actorUserId,
                event.actorLabel,
                event.action,
                event.resourceType,
                event.resourceId,
                event.projectId,
                event.serviceId,
                event.summary,
                event.metadata,
                event.ip,
                event.userAgent,
                event.prevHash,
                event.hash,
            ]
                .map(csvCell)
                .join(',')
        )
    }
    return `${lines.join('\r\n')}\r\n`
}

function renderNdjson(events: readonly PlatformAuditEvent[]): string {
    return events.map((event) => JSON.stringify(event)).join('\n') + '\n'
}

const iso = (value: Date | string): string =>
    value instanceof Date ? value.toISOString() : new Date(value).toISOString()

function text(value: string | null | undefined, max: number): string | null {
    if (value === null || value === undefined) return null
    const trimmed = value.trim()
    return trimmed === '' ? null : trimmed.slice(0, max)
}

function toEvent(row: PlatformAuditRow): PlatformAuditEvent {
    return {
        id: row.id,
        occurredAt: iso(row.occurredAt),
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
        },
        ip: row.ip,
        userAgent: row.userAgent,
        prevHash: row.prevHash,
        hash: row.hash,
    }
}

function toBoundary(row: PlatformAuditBoundary): PlatformAuditExportBoundary {
    return {
        id: row.id,
        occurredAt: iso(row.occurredAt),
        prevHash: row.prevHash,
        hash: row.hash,
    }
}

function toCheckpoint(
    row: PlatformAuditCheckpointRow
): PlatformAuditCheckpoint {
    return {
        id: row.id,
        createdAt: iso(row.createdAt),
        cutoff: iso(row.cutoff),
        lastPrunedId: row.lastPrunedId,
        lastPrunedHash: row.lastPrunedHash,
        prunedCount: row.prunedCount,
        checkpointHash: row.checkpointHash,
        previousCheckpointHash: row.previousCheckpointHash,
    }
}

/** A dry run computes the checkpoint but has no row to give it an id or creation instant. */
function toCheckpointPreview(
    row: PlatformAuditCheckpointDraft
): PlatformAuditCheckpoint {
    return {
        id: null,
        createdAt: null,
        cutoff: iso(row.cutoff),
        lastPrunedId: row.lastPrunedId,
        lastPrunedHash: row.lastPrunedHash,
        prunedCount: row.prunedCount,
        checkpointHash: row.checkpointHash,
        previousCheckpointHash: row.previousCheckpointHash,
    }
}

class PlatformAuditServiceImpl implements PlatformAuditServiceShape {
    /**
     * The row cap is a policy constant, injectable so a unit test can exercise truncation and a
     * multi-call continuation without seeding ten thousand rows. Production wires the default.
     */
    constructor(
        private readonly pruneRowCap: number = PLATFORM_AUDIT_PRUNE_ROW_CAP
    ) {}

    append(
        input: PlatformAuditEventInput
    ): ReturnType<PlatformAuditServiceShape['append']> {
        return Effect.gen(function* () {
            const repository = yield* PlatformAuditRepository
            const occurredAt = input.occurredAt ?? new Date()
            const metadata = sanitizePlatformAuditMetadata(input.metadata)
            const actorLabel = text(input.actorLabel, 200) ?? 'System'
            const action = text(input.action, 200) ?? 'mutation'
            const resourceType = text(input.resourceType, 100) ?? 'platform'
            const summary = text(input.summary, 2000) ?? action
            const actorUserId = text(input.actorUserId, 300)
            const resourceId = text(input.resourceId, 300)
            const projectId = text(input.projectId, 300)
            const serviceId = text(input.serviceId, 300)
            const ip = text(input.ip, 100)
            const userAgent = text(input.userAgent, 1000)

            const row = yield* repository.append((prevHash) => {
                const event = {
                    occurredAt,
                    actorUserId,
                    actorLabel,
                    action,
                    resourceType,
                    resourceId,
                    projectId,
                    serviceId,
                    summary,
                    metadata,
                    ip,
                    userAgent,
                    prevHash,
                }
                return {
                    ...event,
                    hash: hashPlatformAuditEvent(event),
                }
            })
            return toEvent(row)
        })
    }

    recordQuietly(
        input: PlatformAuditEventInput
    ): ReturnType<PlatformAuditServiceShape['recordQuietly']> {
        return this.append(input).pipe(
            Effect.catchCause((cause) =>
                Effect.logWarning(
                    `platform audit append failed for ${input.action}: ${String(cause)}`
                )
            )
        )
    }

    list(
        query: PlatformAuditListQuery
    ): ReturnType<PlatformAuditServiceShape['list']> {
        return Effect.gen(function* () {
            const repository = yield* PlatformAuditRepository
            const page = yield* repository.list(query)
            const last = page.rows[page.rows.length - 1]
            return {
                items: page.rows.map(toEvent),
                nextCursor: page.hasMore && last !== undefined ? last.id : null,
                hasMore: page.hasMore,
            }
        })
    }

    verify(
        query: PlatformAuditVerifyQuery
    ): ReturnType<PlatformAuditServiceShape['verify']> {
        return Effect.gen(function* () {
            const repository = yield* PlatformAuditRepository
            const [window, checkpoints] = yield* Effect.all([
                repository.window({
                    fromId: query.fromId,
                    toId: query.toId,
                    limit: query.limit,
                }),
                repository.checkpoints(query.limit),
            ])
            return verifyPlatformAuditChain(
                window.rows,
                window.predecessorHash,
                checkpoints.rows,
                checkpoints.hasOlder
            )
        })
    }

    export(
        query: PlatformAuditExportQuery
    ): ReturnType<PlatformAuditServiceShape['export']> {
        return Effect.gen(function* () {
            const repository = yield* PlatformAuditRepository
            const { format, limit: requestedLimit, ...filters } = query
            const limit = Math.min(requestedLimit, PLATFORM_AUDIT_EXPORT_MAX)
            const result = yield* repository.exportRows({
                query: filters,
                limit,
            })
            const events = result.rows.map(toEvent)
            const generatedAt = new Date().toISOString()
            const stamp = generatedAt.replaceAll(':', '-').replaceAll('.', '-')
            const filename = `platform-audit-${stamp}.${format}`
            return {
                filename,
                mediaType:
                    format === 'csv'
                        ? 'text/csv; charset=utf-8'
                        : 'application/x-ndjson; charset=utf-8',
                contentDisposition: `attachment; filename="${filename}"`,
                text:
                    format === 'csv' ? renderCsv(events) : renderNdjson(events),
                manifest: {
                    format,
                    generatedAt,
                    filters,
                    count: events.length,
                    truncated: result.truncated,
                    complete: !result.truncated,
                    rowCap: PLATFORM_AUDIT_EXPORT_MAX,
                    first:
                        events.length === 0
                            ? null
                            : {
                                  id: events[0]?.id ?? 0,
                                  occurredAt: events[0]?.occurredAt ?? '',
                                  prevHash: events[0]?.prevHash ?? null,
                                  hash: events[0]?.hash ?? '',
                              },
                    last:
                        events.length === 0
                            ? null
                            : {
                                  id: events[events.length - 1]?.id ?? 0,
                                  occurredAt:
                                      events[events.length - 1]?.occurredAt ??
                                      '',
                                  prevHash:
                                      events[events.length - 1]?.prevHash ??
                                      null,
                                  hash: events[events.length - 1]?.hash ?? '',
                              },
                },
            }
        })
    }

    retention(): ReturnType<PlatformAuditServiceShape['retention']> {
        return Effect.gen({ self: this }, function* () {
            const repository = yield* PlatformAuditRepository
            const now = new Date()
            const config = readPlatformAuditRetentionConfig(process.env, now)
            const stats = yield* repository.stats()
            return {
                enabled: config.enabled,
                usable: config.usable,
                retentionDays: config.retentionDays,
                minimumRetentionDays: PLATFORM_AUDIT_RETENTION_MIN_DAYS,
                maximumRetentionDays: PLATFORM_AUDIT_RETENTION_MAX_DAYS,
                rowCap: this.pruneRowCap,
                cutoff:
                    config.cutoff === null ? null : config.cutoff.toISOString(),
                configurationError: config.configurationError,
                eventCount: stats.eventCount,
                oldest: stats.oldest === null ? null : toBoundary(stats.oldest),
                newest: stats.newest === null ? null : toBoundary(stats.newest),
                checkpointCount: stats.checkpointCount,
                latestCheckpoint:
                    stats.latestCheckpoint === null
                        ? null
                        : toCheckpoint(stats.latestCheckpoint),
            }
        })
    }

    prune(
        input: PlatformAuditPruneBody
    ): ReturnType<PlatformAuditServiceShape['prune']> {
        return Effect.gen({ self: this }, function* () {
            const repository = yield* PlatformAuditRepository
            const now = new Date()
            const config = readPlatformAuditRetentionConfig(process.env, now)
            const cutoff = config.cutoff
            const retentionDays = config.retentionDays
            if (!config.usable || cutoff === null || retentionDays === null) {
                return yield* new PlatformAuditRetentionUnavailableError({
                    configurationError: config.configurationError,
                })
            }

            const dryRun = input.dryRun ?? true
            if (!dryRun && input.confirm !== true) {
                return yield* new PlatformAuditPruneUnconfirmedError({})
            }

            const outcome = yield* repository.prune({
                cutoff,
                rowCap: this.pruneRowCap,
                dryRun,
                buildCheckpoint: (facts) => ({
                    ...facts,
                    checkpointHash: hashPlatformAuditCheckpoint(facts),
                }),
            })
            return {
                dryRun,
                retentionDays,
                cutoff: cutoff.toISOString(),
                deleted: outcome.deleted,
                eligible: outcome.eligible,
                truncated: outcome.truncated,
                checkpoint:
                    outcome.checkpoint !== null
                        ? toCheckpoint(outcome.checkpoint)
                        : outcome.preview !== null
                          ? toCheckpointPreview(outcome.preview)
                          : null,
                generatedAt: now.toISOString(),
            }
        })
    }
}

/**
 * The ONE writer of `platform_audit_events`.
 *
 * The hash is computed here (not in SQL) because the canonical field order is a product rule a
 * verifier must share; keeping both on the same function is what stops "the writer's canonical
 * form" and "the verifier's canonical form" from drifting. The repository's transaction supplies
 * the previous hash, so a concurrent append cannot fork the chain.
 */
export class PlatformAuditService extends Context.Service<
    PlatformAuditService,
    PlatformAuditServiceShape
>()('bff/PlatformAuditService') {
    static readonly live = PlatformAuditServiceImpl
}
