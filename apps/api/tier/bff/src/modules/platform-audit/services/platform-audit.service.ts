import { Context, Effect } from 'effect'

import type {
    PlatformAuditCheckpoint,
    PlatformAuditEvent,
    PlatformAuditExport,
    PlatformAuditExportBoundary,
    PlatformAuditExportQuery,
    PlatformAuditLegalHold,
    PlatformAuditLegalHoldApprove,
    PlatformAuditLegalHoldCreate,
    PlatformAuditLegalHoldReject,
    PlatformAuditLegalHoldRelease,
    PlatformAuditLegalHoldsPage,
    PlatformAuditLegalHoldsQuery,
    PlatformAuditListQuery,
    PlatformAuditPage,
    PlatformAuditPruneBody,
    PlatformAuditPruneResult,
    PlatformAuditRetention,
    PlatformAuditRetentionPolicy,
    PlatformAuditRetentionUpdate,
    PlatformAuditVerification,
    PlatformAuditVerifyQuery,
    RetentionEnforcementRun,
} from '@deployer/bff-contracts'
import type { PlatformAuditMetadata } from '@deployer/schema/global/platform/platform-audit'
import type {
    AuditLegalHoldRow,
    RetentionEnforcementRunRow,
    RetentionPolicyRow,
} from '@deployer/schema/global/platform/retention'
import type {
    DatabasePort,
    StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

import { PlatformAuditLegalHoldForbiddenError } from '../platform-audit.legal-hold-forbidden.error'
import { PlatformAuditLegalHoldInvalidError } from '../platform-audit.legal-hold-invalid.error'
import { PlatformAuditLegalHoldNotFoundError } from '../platform-audit.legal-hold-not-found.error'
import { PlatformAuditLegalHoldReleasedError } from '../platform-audit.legal-hold-released.error'
import { PlatformAuditPruneUnconfirmedError } from '../platform-audit.prune-unconfirmed.error'
import { PlatformAuditRetentionPolicyInvalidError } from '../platform-audit.retention-policy-invalid.error'
import { PlatformAuditRetentionUnavailableError } from '../platform-audit.retention-unavailable.error'
import {
    PlatformAuditRetentionRepository,
    type LegalHoldCreate,
} from '../repositories/platform-audit-retention.repository'
import {
    PlatformAuditRepository,
    type PlatformAuditBoundary,
    type PlatformAuditCheckpointDraft,
    type PlatformAuditCheckpointRow,
    type PlatformAuditRow,
} from '../repositories/platform-audit.repository'

import {
    AUDIT_CORRELATION_MAX,
    normalizeAuditCorrelationValue,
    normalizeAuditTraceparent,
} from './platform-audit.correlation'
import {
    hashPlatformAuditCheckpoint,
    hashPlatformAuditEvent,
} from './platform-audit.hash'
import {
    hasLegalHoldSubject,
    legalHoldWindowIsOrdered,
} from './platform-audit.holds'
import { sanitizePlatformAuditMetadata } from './platform-audit.metadata'
import {
    PLATFORM_AUDIT_PRUNE_ROW_CAP,
    PLATFORM_AUDIT_RETENTION_MAX_DAYS,
    PLATFORM_AUDIT_RETENTION_MIN_DAYS,
    PLATFORM_AUDIT_RETENTION_SCOPE,
    resolvePlatformAuditRetention,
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
    readonly organizationId?: string | null
    readonly projectId?: string | null
    readonly serviceId?: string | null
    readonly summary: string
    readonly metadata?: PlatformAuditMetadata | undefined
    readonly ip?: string | null
    readonly userAgent?: string | null
    readonly correlationId?: string | null
    readonly requestId?: string | null
    readonly traceparent?: string | null
    /** Tests can pin the instant; production appends use "now". */
    readonly occurredAt?: Date
}

/** Who asked for an admin action: the session user, or a named system actor. */
export type PlatformAuditActor = {
    readonly userId: string | null
    readonly label: string
    /** Platform role from the session; legal-hold writes require superAdmin/admin. */
    readonly role?: string | null
    /** Organizations the actor belongs to; org-scoped holds stay inside them. */
    readonly organizationIds?: readonly string[]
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
        | PlatformAuditRepository
        | PlatformAuditRetentionRepository
        | DatabasePort
    >

    /**
     * Write one scope's policy. The row wins over the environment from the next read.
     *
     * The platform-audit scope is this module's; the other two are written here because the
     * table is platform-wide configuration, but their services read the row they own.
     */
    readonly updateRetention: (
        input: PlatformAuditRetentionUpdate,
        actor: PlatformAuditActor
    ) => Effect.Effect<
        PlatformAuditRetentionPolicy,
        PlatformAuditRetentionPolicyInvalidError | StorageFailure,
        | PlatformAuditRepository
        | PlatformAuditRetentionRepository
        | DatabasePort
    >

    /** Every stored retention policy, one row per scope (the panel's table). */
    readonly retentionPolicies: () => Effect.Effect<
        { readonly items: readonly PlatformAuditRetentionPolicy[] },
        StorageFailure,
        PlatformAuditRetentionRepository | DatabasePort
    >

    /** Legal holds visible to the actor, newest first, optionally narrowed by filter. */
    readonly holds: (
        query: PlatformAuditLegalHoldsQuery,
        actor: PlatformAuditActor
    ) => Effect.Effect<
        PlatformAuditLegalHoldsPage,
        StorageFailure,
        PlatformAuditRetentionRepository | DatabasePort
    >

    /** Request a pending hold; a second admin must approve it before it protects events. */
    readonly createHold: (
        input: PlatformAuditLegalHoldCreate,
        actor: PlatformAuditActor
    ) => Effect.Effect<
        PlatformAuditLegalHold,
        | PlatformAuditLegalHoldInvalidError
        | PlatformAuditLegalHoldForbiddenError
        | StorageFailure,
        | PlatformAuditRepository
        | PlatformAuditRetentionRepository
        | DatabasePort
    >

    /** Approve a pending hold; the requester cannot approve their own request. */
    readonly approveHold: (
        input: { readonly id: string } & PlatformAuditLegalHoldApprove,
        actor: PlatformAuditActor
    ) => Effect.Effect<
        PlatformAuditLegalHold,
        | PlatformAuditLegalHoldInvalidError
        | PlatformAuditLegalHoldForbiddenError
        | PlatformAuditLegalHoldNotFoundError
        | PlatformAuditLegalHoldReleasedError
        | StorageFailure,
        | PlatformAuditRepository
        | PlatformAuditRetentionRepository
        | DatabasePort
    >

    /** Reject a pending hold with a reason; the requester cannot decide their own request. */
    readonly rejectHold: (
        input: { readonly id: string } & PlatformAuditLegalHoldReject,
        actor: PlatformAuditActor
    ) => Effect.Effect<
        PlatformAuditLegalHold,
        | PlatformAuditLegalHoldInvalidError
        | PlatformAuditLegalHoldForbiddenError
        | PlatformAuditLegalHoldNotFoundError
        | PlatformAuditLegalHoldReleasedError
        | StorageFailure,
        | PlatformAuditRepository
        | PlatformAuditRetentionRepository
        | DatabasePort
    >

    /** Release an active hold; a released row is kept as evidence of who ended it and why. */
    readonly releaseHold: (
        input: { readonly id: string } & PlatformAuditLegalHoldRelease,
        actor: PlatformAuditActor
    ) => Effect.Effect<
        PlatformAuditLegalHold,
        | PlatformAuditLegalHoldInvalidError
        | PlatformAuditLegalHoldForbiddenError
        | PlatformAuditLegalHoldNotFoundError
        | PlatformAuditLegalHoldReleasedError
        | StorageFailure,
        | PlatformAuditRepository
        | PlatformAuditRetentionRepository
        | DatabasePort
    >

    /**
     * Dry-run or delete the prefix older than the configured cutoff.
     *
     * A dry run is the default and deletes nothing. A real prune requires `confirm: true` and a
     * usable retention window; both refusals are typed domain errors. The delete stops at the
     * first held row, so the chain keeps a contiguous prefix.
     */
    readonly prune: (
        input: PlatformAuditPruneBody,
        options?: { readonly skipIfLocked?: boolean }
    ) => Effect.Effect<
        PlatformAuditPruneResult,
        | PlatformAuditPruneUnconfirmedError
        | PlatformAuditRetentionUnavailableError
        | StorageFailure,
        | PlatformAuditRepository
        | PlatformAuditRetentionRepository
        | DatabasePort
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
    'correlationId',
    'requestId',
    'traceparent',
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
                event.correlationId,
                event.requestId,
                event.traceparent,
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
            ...(row.metadata.reason === undefined
                ? {}
                : { reason: row.metadata.reason }),
        },
        ip: row.ip,
        userAgent: row.userAgent,
        correlationId: row.correlationId,
        requestId: row.requestId,
        traceparent: row.traceparent,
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

const isoOrNull = (value: Date | null): string | null =>
    value === null ? null : value.toISOString()

function toLegalHold(row: AuditLegalHoldRow): PlatformAuditLegalHold {
    return {
        id: row.id,
        organizationId: row.organizationId,
        scope: row.scope,
        actorUserId: row.actorUserId,
        resourceType: row.resourceType,
        resourceId: row.resourceId,
        projectId: row.projectId,
        windowFrom: isoOrNull(row.windowFrom),
        windowTo: isoOrNull(row.windowTo),
        reason: row.reason,
        createdBy: row.createdBy,
        requestedBy: row.requestedBy,
        approvedBy: row.approvedBy,
        approvedAt: isoOrNull(row.approvedAt),
        rejectedBy: row.rejectedBy,
        rejectedAt: isoOrNull(row.rejectedAt),
        rejectionReason: row.rejectionReason,
        status: row.status,
        releasedBy: row.releasedBy,
        releasedAt: isoOrNull(row.releasedAt),
        createdAt: row.createdAt.toISOString(),
        active: row.status === 'active' && row.releasedAt === null,
    }
}

function toRetentionPolicy(
    row: RetentionPolicyRow
): PlatformAuditRetentionPolicy {
    return {
        id: row.id,
        scope: row.scope,
        enabled: row.enabled,
        retentionDays: row.retentionDays,
        retentionHours: row.retentionHours,
        maxRows: row.maxRows,
        updatedBy: row.updatedBy,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
    }
}

function toEnforcementRun(
    row: RetentionEnforcementRunRow
): RetentionEnforcementRun {
    return {
        id: row.id,
        scope: row.scope,
        trigger: row.trigger,
        status: row.status,
        cutoff: isoOrNull(row.cutoff),
        eligible: row.eligible,
        deleted: row.deleted,
        blockedByHold: row.blockedByHold,
        checkpointId: row.checkpointId,
        error: row.error,
        notChecked: [...row.notChecked],
        startedAt: row.startedAt.toISOString(),
        finishedAt: isoOrNull(row.finishedAt),
    }
}

function isPlatformAdminActor(actor: PlatformAuditActor): boolean {
    return actor.role === 'superAdmin' || actor.role === 'admin'
}

/** Writes require a platform admin; an admin may only touch orgs they belong to. */
function canManageHold(
    actor: PlatformAuditActor,
    organizationId: string | null
): boolean {
    if (!isPlatformAdminActor(actor)) return false
    if (actor.role === 'superAdmin') return true
    if (organizationId === null) return true
    return actor.organizationIds?.includes(organizationId) === true
}

function requesterOf(actor: PlatformAuditActor): string {
    return actor.userId ?? actor.label
}

function isHoldRequester(
    actor: PlatformAuditActor,
    row: Pick<AuditLegalHoldRow, 'requestedBy'>
): boolean {
    return row.requestedBy === requesterOf(actor)
}

/** The hold's subject as one safe sentence for the list and the audit summary. */
function holdSubjectSummary(input: {
    readonly actorUserId: string | null
    readonly resourceType: string | null
    readonly resourceId: string | null
    readonly projectId: string | null
}): string {
    const parts: string[] = []
    if (input.actorUserId !== null) parts.push(`actor ${input.actorUserId}`)
    if (input.resourceId !== null) {
        parts.push(
            input.resourceType === null
                ? `resource ${input.resourceId}`
                : `${input.resourceType} ${input.resourceId}`
        )
    }
    if (input.projectId !== null) parts.push(`project ${input.projectId}`)
    return parts.length === 0 ? 'the scope' : parts.join(', ')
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
            const organizationId = text(input.organizationId, 300)
            const projectId = text(input.projectId, 300)
            const serviceId = text(input.serviceId, 300)
            const ip = text(input.ip, 100)
            const userAgent = text(input.userAgent, 1000)
            const correlationId = normalizeAuditCorrelationValue(
                input.correlationId,
                AUDIT_CORRELATION_MAX
            )
            const requestId = normalizeAuditCorrelationValue(
                input.requestId,
                AUDIT_CORRELATION_MAX
            )
            const traceparent = normalizeAuditTraceparent(input.traceparent)

            const row = yield* repository.append((prevHash) => {
                const event = {
                    occurredAt,
                    actorUserId,
                    actorLabel,
                    action,
                    resourceType,
                    resourceId,
                    organizationId,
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
                    correlationId,
                    requestId,
                    traceparent,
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
            const retentionRepository = yield* PlatformAuditRetentionRepository
            const now = new Date()
            const policy = yield* retentionRepository.policy(
                PLATFORM_AUDIT_RETENTION_SCOPE
            )
            const config = resolvePlatformAuditRetention({
                policy,
                env: process.env,
                now,
            })
            const [stats, holds, lastRun, lastFailure] = yield* Effect.all([
                repository.stats(),
                retentionRepository.activeHolds(PLATFORM_AUDIT_RETENTION_SCOPE),
                retentionRepository.latestRun(PLATFORM_AUDIT_RETENTION_SCOPE),
                retentionRepository.latestFailedRun(
                    PLATFORM_AUDIT_RETENTION_SCOPE
                ),
            ])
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
                source: config.source,
                maxRows: config.maxRows,
                holds: holds.map(toLegalHold),
                lastRun: lastRun === null ? null : toEnforcementRun(lastRun),
                lastFailure:
                    lastFailure === null ? null : toEnforcementRun(lastFailure),
            }
        })
    }

    updateRetention(
        input: PlatformAuditRetentionUpdate,
        actor: PlatformAuditActor
    ): ReturnType<PlatformAuditServiceShape['updateRetention']> {
        return Effect.gen({ self: this }, function* () {
            const retentionRepository = yield* PlatformAuditRetentionRepository
            const longWindow =
                input.scope === 'platform_audit' ||
                input.scope === 'auth_audit' ||
                input.scope === 'runtime_logs'
            const minimumDays = longWindow ? 7 : 1
            if (
                !Number.isSafeInteger(input.retentionDays) ||
                input.retentionDays < minimumDays ||
                input.retentionDays > 3_650
            ) {
                return yield* new PlatformAuditRetentionPolicyInvalidError({
                    reason: `retentionDays must be an integer in [${String(minimumDays)}, 3650].`,
                })
            }
            const retentionHours = input.retentionHours ?? null
            if (input.scope === 'metric_samples') {
                if (
                    retentionHours !== null &&
                    (!Number.isSafeInteger(retentionHours) ||
                        retentionHours < 1 ||
                        retentionHours > 720)
                ) {
                    return yield* new PlatformAuditRetentionPolicyInvalidError({
                        reason: 'retentionHours must be an integer in [1, 720].',
                    })
                }
            } else if (retentionHours !== null) {
                return yield* new PlatformAuditRetentionPolicyInvalidError({
                    reason: 'retentionHours is only configurable for metric_samples.',
                })
            }
            if (input.scope !== 'runtime_logs' && input.maxRows != null) {
                return yield* new PlatformAuditRetentionPolicyInvalidError({
                    reason: 'maxRows bounds the runtime log store; the other scopes have no row cap.',
                })
            }
            const maxRows =
                input.scope === 'runtime_logs' ? (input.maxRows ?? null) : null
            if (
                maxRows !== null &&
                (!Number.isSafeInteger(maxRows) ||
                    maxRows < 10_000 ||
                    maxRows > 5_000_000)
            ) {
                return yield* new PlatformAuditRetentionPolicyInvalidError({
                    reason: 'maxRows must be an integer in [10000, 5000000].',
                })
            }
            const row = yield* retentionRepository.upsertPolicy({
                scope: input.scope,
                enabled: input.enabled,
                retentionDays: input.retentionDays,
                retentionHours,
                maxRows,
                updatedBy: actor.userId ?? actor.label,
            })
            yield* this.recordQuietly({
                actorUserId: actor.userId,
                actorLabel: actor.label,
                action: 'retention.policy.updated',
                resourceType: 'retention_policy',
                resourceId: row.id,
                summary: `Set ${input.scope} retention to ${
                    input.scope === 'metric_samples' && retentionHours !== null
                        ? `${String(retentionHours)} hours`
                        : `${String(input.retentionDays)} days`
                } (${input.enabled ? 'enabled' : 'disabled'})`,
                metadata: {
                    method: 'PUT',
                    path: '/audit/retention',
                    status: 200,
                    changedKeys: [
                        'scope',
                        'enabled',
                        'retentionDays',
                        'retentionHours',
                        'maxRows',
                    ],
                },
            })
            return toRetentionPolicy(row)
        })
    }

    retentionPolicies(): ReturnType<
        PlatformAuditServiceShape['retentionPolicies']
    > {
        return Effect.gen(function* () {
            const retentionRepository = yield* PlatformAuditRetentionRepository
            const rows = yield* retentionRepository.listPolicies()
            return { items: rows.map(toRetentionPolicy) }
        })
    }

    holds(
        query: PlatformAuditLegalHoldsQuery,
        actor: PlatformAuditActor
    ): ReturnType<PlatformAuditServiceShape['holds']> {
        return Effect.gen(function* () {
            const retentionRepository = yield* PlatformAuditRetentionRepository
            const platformAdmin = actor.role === 'superAdmin'
            const rows = yield* retentionRepository.listHolds(query, {
                platformAdmin,
                organizationIds: platformAdmin
                    ? []
                    : (actor.organizationIds ?? []),
            })
            return { items: rows.map(toLegalHold) }
        })
    }

    createHold(
        input: PlatformAuditLegalHoldCreate,
        actor: PlatformAuditActor
    ): ReturnType<PlatformAuditServiceShape['createHold']> {
        return Effect.gen({ self: this }, function* () {
            const retentionRepository = yield* PlatformAuditRetentionRepository
            if (!hasLegalHoldSubject(input)) {
                return yield* new PlatformAuditLegalHoldInvalidError({
                    reason: 'A legal hold must name an actor, a resource id or a project.',
                })
            }
            if (!legalHoldWindowIsOrdered(input)) {
                return yield* new PlatformAuditLegalHoldInvalidError({
                    reason: 'windowTo must be at or after windowFrom.',
                })
            }
            const reason = input.reason.trim()
            if (reason === '') {
                return yield* new PlatformAuditLegalHoldInvalidError({
                    reason: 'A legal hold needs a non-empty reason.',
                })
            }
            const organizationId = input.organizationId ?? null
            if (!canManageHold(actor, organizationId)) {
                return yield* new PlatformAuditLegalHoldForbiddenError({
                    reason:
                        organizationId === null
                            ? 'Only a platform administrator may request a platform-wide legal hold.'
                            : 'You do not have access to that organization scope.',
                })
            }

            const requestedBy = requesterOf(actor)
            const create: LegalHoldCreate = {
                ...input,
                ...(organizationId === null ? {} : { organizationId }),
                reason,
                createdBy: requestedBy,
            }
            const row = yield* retentionRepository.createHold(create)
            yield* this.recordQuietly({
                actorUserId: actor.userId,
                actorLabel: actor.label,
                action: 'legal-hold.requested',
                resourceType: 'legal_hold',
                resourceId: row.id,
                summary: `Requested a ${row.scope} legal hold on ${holdSubjectSummary(row)}: ${reason}`,
                metadata: {
                    method: 'POST',
                    path: '/audit/holds',
                    status: 200,
                    reason,
                },
            })
            return toLegalHold(row)
        })
    }

    approveHold(
        input: { readonly id: string } & PlatformAuditLegalHoldApprove,
        actor: PlatformAuditActor
    ): ReturnType<PlatformAuditServiceShape['approveHold']> {
        return Effect.gen({ self: this }, function* () {
            const retentionRepository = yield* PlatformAuditRetentionRepository
            const existing = yield* retentionRepository.holdById(input.id)
            if (existing === null) {
                return yield* new PlatformAuditLegalHoldNotFoundError({})
            }
            if (!canManageHold(actor, existing.organizationId)) {
                return yield* new PlatformAuditLegalHoldForbiddenError({
                    reason: 'You do not have access to that legal hold.',
                })
            }
            if (isHoldRequester(actor, existing)) {
                return yield* new PlatformAuditLegalHoldForbiddenError({
                    reason: 'The requester cannot approve their own legal hold request.',
                })
            }
            if (existing.status !== 'pending') {
                if (existing.status === 'released') {
                    return yield* new PlatformAuditLegalHoldReleasedError({})
                }
                return yield* new PlatformAuditLegalHoldInvalidError({
                    reason: `Only a pending legal hold can be approved; this hold is ${existing.status}.`,
                })
            }
            const note = input.reason?.trim() ?? ''
            const row = yield* retentionRepository.approveHold({
                id: input.id,
                approvedBy: requesterOf(actor),
                approvedAt: new Date(),
            })
            if (row === null) {
                return yield* new PlatformAuditLegalHoldInvalidError({
                    reason: 'The legal hold is no longer pending.',
                })
            }
            yield* this.recordQuietly({
                actorUserId: actor.userId,
                actorLabel: actor.label,
                action: 'legal-hold.approved',
                resourceType: 'legal_hold',
                resourceId: row.id,
                summary: `Approved a ${row.scope} legal hold on ${holdSubjectSummary(row)}${
                    note === '' ? '' : `: ${note}`
                }`,
                metadata: {
                    method: 'POST',
                    path: `/audit/holds/${row.id}/approve`,
                    status: 200,
                    ...(note === '' ? {} : { reason: note }),
                },
            })
            return toLegalHold(row)
        })
    }

    rejectHold(
        input: { readonly id: string } & PlatformAuditLegalHoldReject,
        actor: PlatformAuditActor
    ): ReturnType<PlatformAuditServiceShape['rejectHold']> {
        return Effect.gen({ self: this }, function* () {
            const retentionRepository = yield* PlatformAuditRetentionRepository
            const reason = input.reason.trim()
            if (reason === '') {
                return yield* new PlatformAuditLegalHoldInvalidError({
                    reason: 'Rejecting a legal hold needs a non-empty reason.',
                })
            }
            const existing = yield* retentionRepository.holdById(input.id)
            if (existing === null) {
                return yield* new PlatformAuditLegalHoldNotFoundError({})
            }
            if (!canManageHold(actor, existing.organizationId)) {
                return yield* new PlatformAuditLegalHoldForbiddenError({
                    reason: 'You do not have access to that legal hold.',
                })
            }
            if (isHoldRequester(actor, existing)) {
                return yield* new PlatformAuditLegalHoldForbiddenError({
                    reason: 'The requester cannot reject their own legal hold request.',
                })
            }
            if (existing.status !== 'pending') {
                if (existing.status === 'released') {
                    return yield* new PlatformAuditLegalHoldReleasedError({})
                }
                return yield* new PlatformAuditLegalHoldInvalidError({
                    reason: `Only a pending legal hold can be rejected; this hold is ${existing.status}.`,
                })
            }
            const row = yield* retentionRepository.rejectHold({
                id: input.id,
                rejectedBy: requesterOf(actor),
                rejectedAt: new Date(),
                reason,
            })
            if (row === null) {
                return yield* new PlatformAuditLegalHoldInvalidError({
                    reason: 'The legal hold is no longer pending.',
                })
            }
            yield* this.recordQuietly({
                actorUserId: actor.userId,
                actorLabel: actor.label,
                action: 'legal-hold.rejected',
                resourceType: 'legal_hold',
                resourceId: row.id,
                summary: `Rejected a ${row.scope} legal hold on ${holdSubjectSummary(row)}: ${reason}`,
                metadata: {
                    method: 'POST',
                    path: `/audit/holds/${row.id}/reject`,
                    status: 200,
                    reason,
                },
            })
            return toLegalHold(row)
        })
    }

    releaseHold(
        input: { readonly id: string } & PlatformAuditLegalHoldRelease,
        actor: PlatformAuditActor
    ): ReturnType<PlatformAuditServiceShape['releaseHold']> {
        return Effect.gen({ self: this }, function* () {
            const retentionRepository = yield* PlatformAuditRetentionRepository
            const reason = input.reason.trim()
            if (reason === '') {
                return yield* new PlatformAuditLegalHoldInvalidError({
                    reason: 'Releasing a legal hold needs a non-empty reason.',
                })
            }

            const existing = yield* retentionRepository.holdById(input.id)
            if (existing === null) {
                return yield* new PlatformAuditLegalHoldNotFoundError({})
            }
            if (!canManageHold(actor, existing.organizationId)) {
                return yield* new PlatformAuditLegalHoldForbiddenError({
                    reason: 'You do not have access to that legal hold.',
                })
            }
            if (
                existing.status === 'released' ||
                existing.releasedAt !== null
            ) {
                return yield* new PlatformAuditLegalHoldReleasedError({})
            }
            if (existing.status !== 'active') {
                return yield* new PlatformAuditLegalHoldInvalidError({
                    reason: `Only an active legal hold can be released; this hold is ${existing.status}. A pending hold must be approved or rejected instead.`,
                })
            }

            const row = yield* retentionRepository.releaseHold({
                id: input.id,
                releasedBy: requesterOf(actor),
                releasedAt: new Date(),
            })
            // Another writer released it between the read and the update.
            if (row === null) {
                return yield* new PlatformAuditLegalHoldReleasedError({})
            }
            yield* this.recordQuietly({
                actorUserId: actor.userId,
                actorLabel: actor.label,
                action: 'legal-hold.released',
                resourceType: 'legal_hold',
                resourceId: row.id,
                summary: `Released a ${row.scope} legal hold on ${holdSubjectSummary(row)}: ${reason}`,
                metadata: {
                    method: 'POST',
                    path: `/audit/holds/${row.id}/release`,
                    status: 200,
                    reason,
                },
            })
            return toLegalHold(row)
        })
    }

    prune(
        input: PlatformAuditPruneBody,
        options?: { readonly skipIfLocked?: boolean }
    ): ReturnType<PlatformAuditServiceShape['prune']> {
        return Effect.gen({ self: this }, function* () {
            const repository = yield* PlatformAuditRepository
            const retentionRepository = yield* PlatformAuditRetentionRepository
            const now = new Date()
            const policy = yield* retentionRepository.policy(
                PLATFORM_AUDIT_RETENTION_SCOPE
            )
            const config = resolvePlatformAuditRetention({
                policy,
                env: process.env,
                now,
            })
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
                skipIfLocked: options?.skipIfLocked === true,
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
                blockedByHold: outcome.blockedByHold,
                truncated: outcome.truncated,
                skippedByLock: outcome.skippedByLock,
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
