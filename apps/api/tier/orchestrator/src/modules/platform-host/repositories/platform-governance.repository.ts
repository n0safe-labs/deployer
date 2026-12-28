import {
    and,
    asc,
    count,
    desc,
    eq,
    gte,
    ilike,
    isNotNull,
    isNull,
    like,
    lt,
    lte,
    not,
    or,
    sql,
} from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    hashPlatformAuditCheckpoint,
    hashPlatformAuditEvent,
} from '@deployer/orchestrator-contracts'
import {
    complianceEvidenceBundles,
    dsarRequests,
    type ComplianceEvidenceBundleRow,
    type DsarRequestRow,
    type NewComplianceEvidenceBundleRow,
    type NewDsarRequestRow,
} from '@deployer/schema/global/platform/compliance'
import { platformAuditEvents } from '@deployer/schema/global/platform/platform-audit'
import { platformAuditCheckpoints } from '@deployer/schema/global/platform/platform-audit-checkpoint'
import {
    auditLegalHolds,
    retentionEnforcementRuns,
    retentionPolicies,
    type AuditLegalHoldRow,
    type LegalHoldScope,
    type RetentionEnforcementRunRow,
    type RetentionEnforcementStatus,
    type RetentionPolicyRow,
    type RetentionScope,
} from '@deployer/schema/global/platform/retention'
import {
    PlatformDatabasePort,
    databaseTransaction,
    storage,
    StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

import type { PlatformAuditMetadata } from '@deployer/schema/global/platform/platform-audit'

type PlatformAuditRow = typeof platformAuditEvents.$inferSelect
type PlatformAuditCheckpointRow = typeof platformAuditCheckpoints.$inferSelect

type AuditMetadataOutput = {
    method?: string
    path?: string
    status?: number
    changedKeys?: string[]
    reason?: string
}

type AuditEventOutput = Omit<PlatformAuditRow, 'metadata'> & {
    metadata: AuditMetadataOutput
}

type ComplianceBundleOutput = Omit<
    ComplianceEvidenceBundleRow,
    'caveats'
> & {
    caveats: string[]
}

type DsarSourceOutput = {
    source: string
    status: 'collected' | 'unavailable'
    reason?: string
}

type DsarRequestOutput = Omit<DsarRequestRow, 'sources'> & {
    sources: DsarSourceOutput[]
}

function toAuditEventOutput(row: PlatformAuditRow): AuditEventOutput {
    return {
        ...row,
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
    }
}

function toComplianceBundleOutput(
    row: ComplianceEvidenceBundleRow
): ComplianceBundleOutput {
    return { ...row, caveats: [...row.caveats] }
}

function toDsarRequestOutput(row: DsarRequestRow): DsarRequestOutput {
    return {
        ...row,
        sources: row.sources.map(
            (source): DsarSourceOutput => ({
                source: source.source,
                status: source.status,
                ...(source.reason === undefined
                    ? {}
                    : { reason: source.reason }),
            })
        ),
    }
}

export type PlatformAuditFilter = {
    readonly from?: Date | undefined
    readonly to?: Date | undefined
    readonly actorUserId?: string | undefined
    readonly action?: string | undefined
    readonly resourceType?: string | undefined
    readonly resourceId?: string | undefined
    readonly projectId?: string | undefined
    readonly serviceId?: string | undefined
    readonly text?: string | undefined
}

export type AppendPlatformAuditEventInput = {
    readonly occurredAt?: Date | undefined
    readonly actorUserId?: string | null | undefined
    readonly actorLabel: string
    readonly action: string
    readonly resourceType: string
    readonly resourceId?: string | null | undefined
    readonly projectId?: string | null | undefined
    readonly serviceId?: string | null | undefined
    readonly summary: string
    readonly metadata?: PlatformAuditMetadata | null | undefined
    readonly ip?: string | null | undefined
    readonly userAgent?: string | null | undefined
}

export type ListPlatformAuditEventsInput = PlatformAuditFilter & {
    readonly beforeId?: number | undefined
    readonly limit: number
}

export type WindowPlatformAuditEventsInput = {
    readonly fromId?: number | undefined
    readonly toId?: number | undefined
    readonly limit: number
}

export type ExportPlatformAuditEventsInput = {
    readonly query: PlatformAuditFilter
    readonly limit: number
}

export type PrunePlatformAuditInput = {
    readonly cutoff: Date
    readonly rowCap: number
    readonly dryRun: boolean
    readonly skipIfLocked?: boolean | undefined
}

export type CountPlatformAuditEventsInput = {
    readonly from: Date
    readonly to: Date
    readonly action?: string | undefined
    readonly resourceType?: string | undefined
}

export type UpsertRetentionPolicyInput = {
    readonly scope: RetentionScope
    readonly enabled: boolean
    readonly retentionDays: number
    readonly maxRows: number | null
    readonly updatedBy: string | null
}

export type ListLegalHoldsInput = {
    readonly scope?: LegalHoldScope | undefined
    readonly active?: boolean | undefined
    readonly actorUserId?: string | undefined
    readonly limit: number
}

export type ListRetentionRunsInput = {
    readonly scope?: RetentionScope | undefined
    readonly status?: RetentionEnforcementStatus | undefined
    readonly from?: Date | undefined
    readonly to?: Date | undefined
    readonly limit: number
}

export type ListComplianceEvidenceBundlesInput = {
    readonly limit: number
    readonly beforeId?: string | undefined
}

export type UpdateDsarRequestInput = {
    readonly id: string
    readonly patch: Partial<Omit<NewDsarRequestRow, 'id'>>
}

export type ListDsarRequestsInput = {
    readonly limit: number
    readonly beforeId?: string | undefined
    readonly status?: 'completed' | 'refused' | 'failed' | undefined
    readonly kind?: 'export' | 'erasure' | undefined
}

export type DsarRequestSummaryInput = {
    readonly from: Date
    readonly to: Date
}

export type PlatformGovernanceRepositoryShape = {
    readonly appendPlatformAuditEvent: (
        input: AppendPlatformAuditEventInput
    ) => Effect.Effect<AuditEventOutput, StorageFailure, PlatformDatabasePort>
    readonly listPlatformAuditEvents: (
        input: ListPlatformAuditEventsInput
    ) => Effect.Effect<
        { readonly rows: AuditEventOutput[]; readonly hasMore: boolean },
        StorageFailure,
        PlatformDatabasePort
    >
    readonly windowPlatformAuditEvents: (
        input: WindowPlatformAuditEventsInput
    ) => Effect.Effect<
        {
            readonly rows: AuditEventOutput[]
            readonly predecessorHash: string | null
        },
        StorageFailure,
        PlatformDatabasePort
    >
    readonly exportPlatformAuditEvents: (
        input: ExportPlatformAuditEventsInput
    ) => Effect.Effect<
        { readonly rows: AuditEventOutput[]; readonly truncated: boolean },
        StorageFailure,
        PlatformDatabasePort
    >
    readonly getPlatformAuditStats: () => Effect.Effect<
        {
            readonly eventCount: number
            readonly oldest: {
                readonly id: number
                readonly occurredAt: Date
                readonly prevHash: string | null
                readonly hash: string
            } | null
            readonly newest: {
                readonly id: number
                readonly occurredAt: Date
                readonly prevHash: string | null
                readonly hash: string
            } | null
            readonly checkpointCount: number
            readonly latestCheckpoint: PlatformAuditCheckpointRow | null
        },
        StorageFailure,
        PlatformDatabasePort
    >
    readonly listPlatformAuditCheckpoints: (input: {
        readonly limit: number
    }) => Effect.Effect<
        {
            readonly rows: PlatformAuditCheckpointRow[]
            readonly hasOlder: boolean
        },
        StorageFailure,
        PlatformDatabasePort
    >
    readonly prunePlatformAudit: (
        input: PrunePlatformAuditInput
    ) => Effect.Effect<
        {
            readonly eligible: number
            readonly deleted: number
            readonly blockedByHold: number
            readonly truncated: boolean
            readonly skippedByLock: boolean
            readonly checkpoint: PlatformAuditCheckpointRow | null
            readonly preview: {
                readonly cutoff: Date
                readonly lastPrunedId: number
                readonly lastPrunedHash: string
                readonly prunedCount: number
                readonly checkpointHash: string
                readonly previousCheckpointHash: string | null
            } | null
        },
        StorageFailure,
        PlatformDatabasePort
    >
    readonly countPlatformAuditEvents: (
        input: CountPlatformAuditEventsInput
    ) => Effect.Effect<{ readonly count: number }, StorageFailure, PlatformDatabasePort>
    readonly countPlatformAuditEventsByAction: (
        input: CountPlatformAuditEventsInput
    ) => Effect.Effect<
        { readonly actions: { readonly action: string; readonly count: number }[] },
        StorageFailure,
        PlatformDatabasePort
    >
    readonly listRetentionPolicies: () => Effect.Effect<
        { readonly policies: RetentionPolicyRow[] },
        StorageFailure,
        PlatformDatabasePort
    >
    readonly upsertRetentionPolicy: (
        input: UpsertRetentionPolicyInput
    ) => Effect.Effect<RetentionPolicyRow, StorageFailure, PlatformDatabasePort>
    readonly listLegalHolds: (
        input: ListLegalHoldsInput
    ) => Effect.Effect<
        { readonly holds: AuditLegalHoldRow[] },
        StorageFailure,
        PlatformDatabasePort
    >
    readonly getLegalHold: (input: {
        readonly id: string
    }) => Effect.Effect<AuditLegalHoldRow | null, StorageFailure, PlatformDatabasePort>
    readonly listRetentionRuns: (
        input: ListRetentionRunsInput
    ) => Effect.Effect<
        { readonly runs: RetentionEnforcementRunRow[] },
        StorageFailure,
        PlatformDatabasePort
    >
    readonly insertComplianceEvidenceBundle: (
        row: NewComplianceEvidenceBundleRow
    ) => Effect.Effect<
        ComplianceBundleOutput,
        StorageFailure,
        PlatformDatabasePort
    >
    readonly listComplianceEvidenceBundles: (
        input: ListComplianceEvidenceBundlesInput
    ) => Effect.Effect<
        {
            readonly rows: ComplianceBundleOutput[]
            readonly hasMore: boolean
            readonly nextCursor: string | null
        },
        StorageFailure,
        PlatformDatabasePort
    >
    readonly getComplianceEvidenceBundle: (input: {
        readonly id: string
    }) => Effect.Effect<
        ComplianceBundleOutput | null,
        StorageFailure,
        PlatformDatabasePort
    >
    readonly insertDsarRequest: (
        row: NewDsarRequestRow
    ) => Effect.Effect<DsarRequestOutput, StorageFailure, PlatformDatabasePort>
    readonly updateDsarRequest: (
        input: UpdateDsarRequestInput
    ) => Effect.Effect<DsarRequestOutput | null, StorageFailure, PlatformDatabasePort>
    readonly listDsarRequests: (
        input: ListDsarRequestsInput
    ) => Effect.Effect<
        {
            readonly rows: DsarRequestOutput[]
            readonly hasMore: boolean
            readonly nextCursor: string | null
        },
        StorageFailure,
        PlatformDatabasePort
    >
    readonly getDsarRequest: (input: {
        readonly id: string
    }) => Effect.Effect<DsarRequestOutput | null, StorageFailure, PlatformDatabasePort>
    readonly dsarRequestSummary: (
        input: DsarRequestSummaryInput
    ) => Effect.Effect<
        {
            readonly rows: {
                readonly kind: 'export' | 'erasure'
                readonly status: 'completed' | 'refused' | 'failed'
                readonly refusalCode:
                    | 'legal-hold'
                    | 'sole-organization-owner'
                    | 'self-request'
                    | 'open-access-review'
                    | null
                readonly count: number
            }[]
        },
        StorageFailure,
        PlatformDatabasePort
    >
}

const BOUNDARY_COLUMNS = {
    id: platformAuditEvents.id,
    occurredAt: platformAuditEvents.occurredAt,
    prevHash: platformAuditEvents.prevHash,
    hash: platformAuditEvents.hash,
} as const

/** Transaction advisory lock keys, matching the BFF platform-audit repositories. */
const AUDIT_CHAIN_LOCK = sql`SELECT pg_advisory_xact_lock(hashtext('platform_audit_events'))`
const RETENTION_ENFORCEMENT_LOCK = sql`SELECT pg_try_advisory_xact_lock(hashtext('platform_audit_retention_enforcement')) AS locked`
const RETENTION_ENFORCEMENT_LOCK_WAIT = sql`SELECT pg_advisory_xact_lock(hashtext('platform_audit_retention_enforcement'))`
const AUDIT_LEGAL_HOLD_LOCK_KEY = 'audit_legal_holds'
const LEGAL_HOLD_LOCK = sql`SELECT pg_advisory_xact_lock(hashtext(${AUDIT_LEGAL_HOLD_LOCK_KEY}))`

const ACTIVE_PLATFORM_HOLD = sql`EXISTS (
    SELECT 1
    FROM "audit_legal_holds" AS "hold"
    WHERE "hold"."scope" = 'platform_audit'
      AND "hold"."released_at" IS NULL
      AND (
          "hold"."actor_user_id" IS NULL
          OR "hold"."actor_user_id" = ${platformAuditEvents.actorUserId}
      )
      AND (
          "hold"."resource_type" IS NULL
          OR "hold"."resource_type" = ${platformAuditEvents.resourceType}
      )
      AND (
          "hold"."resource_id" IS NULL
          OR "hold"."resource_id" = ${platformAuditEvents.resourceId}
      )
      AND (
          "hold"."project_id" IS NULL
          OR "hold"."project_id" = ${platformAuditEvents.projectId}
      )
      AND (
          "hold"."window_from" IS NULL
          OR ${platformAuditEvents.occurredAt} >= "hold"."window_from"
      )
      AND (
          "hold"."window_to" IS NULL
          OR ${platformAuditEvents.occurredAt} <= "hold"."window_to"
      )
)`

const MAX_LIST = 200

function capped(limit: number, max: number): number {
    if (!Number.isFinite(limit)) return 1
    return Math.min(max, Math.max(1, Math.trunc(limit)))
}

/** `%` and `_` are ILIKE wildcards; a search term containing one should match it literally. */
function likePattern(text: string): string {
    return `%${text.replaceAll('\\', '\\\\').replaceAll('%', '\\%').replaceAll('_', '\\_')}%`
}

function listWhere(query: PlatformAuditFilter & {
    readonly beforeId?: number | undefined
}) {
    const text =
        query.text === undefined || query.text.trim() === ''
            ? null
            : likePattern(query.text.trim())
    return and(
        query.from === undefined
            ? undefined
            : gte(platformAuditEvents.occurredAt, query.from),
        query.to === undefined
            ? undefined
            : lte(platformAuditEvents.occurredAt, query.to),
        query.actorUserId === undefined || query.actorUserId === ''
            ? undefined
            : eq(platformAuditEvents.actorUserId, query.actorUserId),
        query.action === undefined || query.action === ''
            ? undefined
            : eq(platformAuditEvents.action, query.action),
        query.resourceType === undefined || query.resourceType === ''
            ? undefined
            : eq(platformAuditEvents.resourceType, query.resourceType),
        query.resourceId === undefined || query.resourceId === ''
            ? undefined
            : eq(platformAuditEvents.resourceId, query.resourceId),
        query.projectId === undefined || query.projectId === ''
            ? undefined
            : eq(platformAuditEvents.projectId, query.projectId),
        query.serviceId === undefined || query.serviceId === ''
            ? undefined
            : eq(platformAuditEvents.serviceId, query.serviceId),
        query.beforeId === undefined
            ? undefined
            : lt(platformAuditEvents.id, query.beforeId),
        text === null
            ? undefined
            : or(
                  ilike(platformAuditEvents.action, text),
                  ilike(platformAuditEvents.actorLabel, text),
                  ilike(platformAuditEvents.summary, text),
                  ilike(platformAuditEvents.resourceId, text)
              )
    )
}

function actionWhere(filter: CountPlatformAuditEventsInput) {
    const action = filter.action
    const actionClause =
        action === undefined || action === ''
            ? undefined
            : action.endsWith('*')
              ? like(platformAuditEvents.action, `${action.slice(0, -1)}%`)
              : eq(platformAuditEvents.action, action)
    return and(
        gte(platformAuditEvents.occurredAt, filter.from),
        lte(platformAuditEvents.occurredAt, filter.to),
        actionClause,
        filter.resourceType === undefined || filter.resourceType === ''
            ? undefined
            : eq(platformAuditEvents.resourceType, filter.resourceType)
    )
}

class PlatformGovernanceRepositoryImpl implements PlatformGovernanceRepositoryShape {
    appendPlatformAuditEvent(
        input: AppendPlatformAuditEventInput
    ): ReturnType<PlatformGovernanceRepositoryShape['appendPlatformAuditEvent']> {
        return Effect.gen(function* () {
            const database = yield* PlatformDatabasePort
            return yield* databaseTransaction(database, (tx) =>
                Effect.gen(function* () {
                    yield* tx.execute(AUDIT_CHAIN_LOCK)
                    const head = yield* tx
                        .select({ hash: platformAuditEvents.hash })
                        .from(platformAuditEvents)
                        .orderBy(desc(platformAuditEvents.id))
                        .limit(1)
                    const prevHash = head[0]?.hash ?? null
                    const event = {
                        occurredAt: input.occurredAt ?? new Date(),
                        actorUserId: input.actorUserId ?? null,
                        actorLabel: input.actorLabel,
                        action: input.action,
                        resourceType: input.resourceType,
                        resourceId: input.resourceId ?? null,
                        projectId: input.projectId ?? null,
                        serviceId: input.serviceId ?? null,
                        summary: input.summary,
                        metadata: input.metadata ?? {},
                        ip: input.ip ?? null,
                        userAgent: input.userAgent ?? null,
                        prevHash,
                    }
                    const inserted = yield* tx
                        .insert(platformAuditEvents)
                        .values({
                            ...event,
                            hash: hashPlatformAuditEvent(event),
                        })
                        .returning()
                    const written = inserted[0]
                    if (written === undefined) {
                        return yield* Effect.fail(
                            new StorageFailure({
                                cause: new Error(
                                    'The platform audit insert returned no row'
                                ),
                            })
                        )
                    }
                    return toAuditEventOutput(written)
                })
            )
        })
    }

    listPlatformAuditEvents(
        input: ListPlatformAuditEventsInput
    ): ReturnType<PlatformGovernanceRepositoryShape['listPlatformAuditEvents']> {
        return Effect.gen(function* () {
            const database = yield* PlatformDatabasePort
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .select()
                        .from(platformAuditEvents)
                        .where(listWhere(input))
                        .orderBy(desc(platformAuditEvents.id))
                        .limit(input.limit + 1)
                    const hasMore = rows.length > input.limit
                    const page = hasMore ? rows.slice(0, input.limit) : rows
                    return {
                        rows: page.map(toAuditEventOutput),
                        hasMore,
                    }
                })
            )
        })
    }

    windowPlatformAuditEvents(
        input: WindowPlatformAuditEventsInput
    ): ReturnType<PlatformGovernanceRepositoryShape['windowPlatformAuditEvents']> {
        return Effect.gen(function* () {
            const database = yield* PlatformDatabasePort
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const bounds = and(
                        input.fromId === undefined
                            ? undefined
                            : gte(platformAuditEvents.id, input.fromId),
                        input.toId === undefined
                            ? undefined
                            : lte(platformAuditEvents.id, input.toId)
                    )
                    const rows =
                        input.fromId === undefined
                            ? (
                                  yield* db
                                      .select()
                                      .from(platformAuditEvents)
                                      .where(bounds)
                                      .orderBy(desc(platformAuditEvents.id))
                                      .limit(input.limit)
                              ).reverse()
                            : yield* db
                                  .select()
                                  .from(platformAuditEvents)
                                  .where(bounds)
                                  .orderBy(asc(platformAuditEvents.id))
                                  .limit(input.limit)

                    const first = rows[0]
                    if (first === undefined) {
                        return { rows: [], predecessorHash: null }
                    }
                    const predecessor = yield* db
                        .select({ hash: platformAuditEvents.hash })
                        .from(platformAuditEvents)
                        .where(lt(platformAuditEvents.id, first.id))
                        .orderBy(desc(platformAuditEvents.id))
                        .limit(1)
                    return {
                        rows: rows.map(toAuditEventOutput),
                        predecessorHash: predecessor[0]?.hash ?? null,
                    }
                })
            )
        })
    }

    exportPlatformAuditEvents(
        input: ExportPlatformAuditEventsInput
    ): ReturnType<PlatformGovernanceRepositoryShape['exportPlatformAuditEvents']> {
        return Effect.gen(function* () {
            const database = yield* PlatformDatabasePort
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .select()
                        .from(platformAuditEvents)
                        .where(listWhere(input.query))
                        .orderBy(asc(platformAuditEvents.id))
                        .limit(input.limit + 1)
                    const truncated = rows.length > input.limit
                    const page = truncated ? rows.slice(0, input.limit) : rows
                    return {
                        rows: page.map(toAuditEventOutput),
                        truncated,
                    }
                })
            )
        })
    }

    getPlatformAuditStats(): ReturnType<
        PlatformGovernanceRepositoryShape['getPlatformAuditStats']
    > {
        return Effect.gen(function* () {
            const database = yield* PlatformDatabasePort
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const [
                        eventCount,
                        oldest,
                        newest,
                        checkpointCount,
                        latest,
                    ] = yield* Effect.all(
                        [
                            db
                                .select({ value: count() })
                                .from(platformAuditEvents),
                            db
                                .select(BOUNDARY_COLUMNS)
                                .from(platformAuditEvents)
                                .orderBy(asc(platformAuditEvents.id))
                                .limit(1),
                            db
                                .select(BOUNDARY_COLUMNS)
                                .from(platformAuditEvents)
                                .orderBy(desc(platformAuditEvents.id))
                                .limit(1),
                            db
                                .select({ value: count() })
                                .from(platformAuditCheckpoints),
                            db
                                .select()
                                .from(platformAuditCheckpoints)
                                .orderBy(desc(platformAuditCheckpoints.id))
                                .limit(1),
                        ],
                        { concurrency: 'unbounded' }
                    )
                    return {
                        eventCount: eventCount[0]?.value ?? 0,
                        oldest: oldest[0] ?? null,
                        newest: newest[0] ?? null,
                        checkpointCount: checkpointCount[0]?.value ?? 0,
                        latestCheckpoint: latest[0] ?? null,
                    }
                })
            )
        })
    }

    listPlatformAuditCheckpoints(input: {
        readonly limit: number
    }): ReturnType<
        PlatformGovernanceRepositoryShape['listPlatformAuditCheckpoints']
    > {
        return Effect.gen(function* () {
            const database = yield* PlatformDatabasePort
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const cappedLimit = Math.max(1, Math.trunc(input.limit))
                    const rows = yield* db
                        .select()
                        .from(platformAuditCheckpoints)
                        .orderBy(desc(platformAuditCheckpoints.id))
                        .limit(cappedLimit + 1)
                    const hasOlder = rows.length > cappedLimit
                    return {
                        rows: (
                            hasOlder ? rows.slice(0, cappedLimit) : rows
                        ).reverse(),
                        hasOlder,
                    }
                })
            )
        })
    }

    prunePlatformAudit(
        input: PrunePlatformAuditInput
    ): ReturnType<PlatformGovernanceRepositoryShape['prunePlatformAudit']> {
        return Effect.gen(function* () {
            const database = yield* PlatformDatabasePort
            return yield* databaseTransaction(database, (tx) =>
                Effect.gen(function* () {
                    if (input.skipIfLocked === true) {
                        const lockRows = yield* tx.execute<{
                            locked?: unknown
                        }>(RETENTION_ENFORCEMENT_LOCK, 'objects')
                        const acquired = lockRows[0]?.locked === true
                        if (!acquired) {
                            return {
                                eligible: 0,
                                deleted: 0,
                                blockedByHold: 0,
                                truncated: false,
                                skippedByLock: true,
                                checkpoint: null,
                                preview: null,
                            }
                        }
                    } else {
                        yield* tx.execute(RETENTION_ENFORCEMENT_LOCK_WAIT)
                    }

                    yield* tx.execute(AUDIT_CHAIN_LOCK)
                    yield* tx.execute(LEGAL_HOLD_LOCK)
                    const rowCap = Math.max(1, Math.trunc(input.rowCap))

                    const firstRetained = yield* tx
                        .select({ id: platformAuditEvents.id })
                        .from(platformAuditEvents)
                        .where(
                            gte(platformAuditEvents.occurredAt, input.cutoff)
                        )
                        .orderBy(asc(platformAuditEvents.id))
                        .limit(1)
                    const prefixBound = firstRetained[0]?.id
                    const prefix = and(
                        lt(platformAuditEvents.occurredAt, input.cutoff),
                        prefixBound === undefined
                            ? undefined
                            : lt(platformAuditEvents.id, prefixBound)
                    )

                    const eligibleRows = yield* tx
                        .select({ value: count() })
                        .from(platformAuditEvents)
                        .where(prefix)
                    const eligible = eligibleRows[0]?.value ?? 0

                    const firstHeld = yield* tx
                        .select({ id: platformAuditEvents.id })
                        .from(platformAuditEvents)
                        .where(and(prefix, ACTIVE_PLATFORM_HOLD))
                        .orderBy(asc(platformAuditEvents.id))
                        .limit(1)
                    const firstHeldId = firstHeld[0]?.id

                    let eligibleBeforeHold = eligible
                    if (firstHeldId !== undefined) {
                        const eligibleBeforeHoldRows = yield* tx
                            .select({ value: count() })
                            .from(platformAuditEvents)
                            .where(
                                and(
                                    prefix,
                                    lt(platformAuditEvents.id, firstHeldId)
                                )
                            )
                        eligibleBeforeHold =
                            eligibleBeforeHoldRows[0]?.value ?? 0
                    }

                    const deletable = and(
                        prefix,
                        firstHeldId === undefined
                            ? undefined
                            : lt(platformAuditEvents.id, firstHeldId),
                        not(ACTIVE_PLATFORM_HOLD)
                    )
                    const truncated = eligible > rowCap

                    const batch = yield* tx
                        .select({
                            id: platformAuditEvents.id,
                            hash: platformAuditEvents.hash,
                        })
                        .from(platformAuditEvents)
                        .where(deletable)
                        .orderBy(asc(platformAuditEvents.id))
                        .limit(rowCap)

                    const blockedByHold =
                        firstHeldId !== undefined &&
                        batch.length >= eligibleBeforeHold
                            ? eligible - eligibleBeforeHold
                            : 0

                    const previous = yield* tx
                        .select({
                            hash: platformAuditCheckpoints.checkpointHash,
                        })
                        .from(platformAuditCheckpoints)
                        .orderBy(desc(platformAuditCheckpoints.id))
                        .limit(1)
                    const previousCheckpointHash = previous[0]?.hash ?? null
                    const last = batch[batch.length - 1]
                    const draft =
                        last === undefined
                            ? null
                            : {
                                  cutoff: input.cutoff,
                                  lastPrunedId: last.id,
                                  lastPrunedHash: last.hash,
                                  prunedCount: batch.length,
                                  previousCheckpointHash,
                                  checkpointHash: hashPlatformAuditCheckpoint({
                                      cutoff: input.cutoff,
                                      lastPrunedId: last.id,
                                      lastPrunedHash: last.hash,
                                      prunedCount: batch.length,
                                      previousCheckpointHash,
                                  }),
                              }

                    if (input.dryRun) {
                        return {
                            eligible,
                            deleted: 0,
                            blockedByHold,
                            truncated,
                            skippedByLock: false,
                            checkpoint: null,
                            preview: draft,
                        }
                    }

                    if (draft === null || last === undefined) {
                        return {
                            eligible,
                            deleted: 0,
                            blockedByHold,
                            truncated,
                            skippedByLock: false,
                            checkpoint: null,
                            preview: null,
                        }
                    }

                    yield* tx
                        .delete(platformAuditEvents)
                        .where(
                            and(
                                deletable,
                                lte(platformAuditEvents.id, last.id)
                            )
                        )
                    const inserted = yield* tx
                        .insert(platformAuditCheckpoints)
                        .values(draft)
                        .returning()
                    const written = inserted[0]
                    if (written === undefined) {
                        return yield* Effect.fail(
                            new StorageFailure({
                                cause: new Error(
                                    'The platform audit checkpoint insert returned no row'
                                ),
                            })
                        )
                    }
                    return {
                        eligible,
                        deleted: batch.length,
                        blockedByHold,
                        truncated,
                        skippedByLock: false,
                        checkpoint: written,
                        preview: null,
                    }
                })
            )
        })
    }

    countPlatformAuditEvents(
        input: CountPlatformAuditEventsInput
    ): ReturnType<PlatformGovernanceRepositoryShape['countPlatformAuditEvents']> {
        return Effect.gen(function* () {
            const database = yield* PlatformDatabasePort
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .select({ value: count() })
                        .from(platformAuditEvents)
                        .where(actionWhere(input))
                    return { count: rows[0]?.value ?? 0 }
                })
            )
        })
    }

    countPlatformAuditEventsByAction(
        input: CountPlatformAuditEventsInput
    ): ReturnType<
        PlatformGovernanceRepositoryShape['countPlatformAuditEventsByAction']
    > {
        return Effect.gen(function* () {
            const database = yield* PlatformDatabasePort
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .select({
                            action: platformAuditEvents.action,
                            value: count(),
                        })
                        .from(platformAuditEvents)
                        .where(actionWhere(input))
                        .groupBy(platformAuditEvents.action)
                        .orderBy(desc(count()))
                        .limit(100)
                    return {
                        actions: rows.map((row) => ({
                            action: row.action,
                            count: row.value,
                        })),
                    }
                })
            )
        })
    }

    listRetentionPolicies(): ReturnType<
        PlatformGovernanceRepositoryShape['listRetentionPolicies']
    > {
        return Effect.gen(function* () {
            const database = yield* PlatformDatabasePort
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const policies = yield* db
                        .select()
                        .from(retentionPolicies)
                        .orderBy(asc(retentionPolicies.scope))
                    return { policies }
                })
            )
        })
    }

    upsertRetentionPolicy(
        input: UpsertRetentionPolicyInput
    ): ReturnType<PlatformGovernanceRepositoryShape['upsertRetentionPolicy']> {
        return Effect.gen(function* () {
            const database = yield* PlatformDatabasePort
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .insert(retentionPolicies)
                        .values({
                            scope: input.scope,
                            enabled: input.enabled,
                            retentionDays: input.retentionDays,
                            maxRows: input.maxRows,
                            updatedBy: input.updatedBy,
                        })
                        .onConflictDoUpdate({
                            target: retentionPolicies.scope,
                            set: {
                                enabled: input.enabled,
                                retentionDays: input.retentionDays,
                                maxRows: input.maxRows,
                                updatedBy: input.updatedBy,
                                updatedAt: new Date(),
                            },
                        })
                        .returning()
                    const written = rows[0]
                    if (written === undefined) {
                        return yield* Effect.fail(
                            new StorageFailure({
                                cause: new Error(
                                    'The retention policy upsert returned no row'
                                ),
                            })
                        )
                    }
                    return written
                })
            )
        })
    }

    listLegalHolds(
        input: ListLegalHoldsInput
    ): ReturnType<PlatformGovernanceRepositoryShape['listLegalHolds']> {
        return Effect.gen(function* () {
            const database = yield* PlatformDatabasePort
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const active =
                        input.active === true
                            ? isNull(auditLegalHolds.releasedAt)
                            : input.active === false
                              ? isNotNull(auditLegalHolds.releasedAt)
                              : undefined
                    const holds = yield* db
                        .select()
                        .from(auditLegalHolds)
                        .where(
                            and(
                                input.scope === undefined
                                    ? undefined
                                    : eq(auditLegalHolds.scope, input.scope),
                                active,
                                input.actorUserId === undefined
                                    ? undefined
                                    : eq(
                                          auditLegalHolds.actorUserId,
                                          input.actorUserId
                                      )
                            )
                        )
                        .orderBy(desc(auditLegalHolds.createdAt))
                        .limit(input.limit)
                    return { holds }
                })
            )
        })
    }

    getLegalHold(input: {
        readonly id: string
    }): ReturnType<PlatformGovernanceRepositoryShape['getLegalHold']> {
        return Effect.gen(function* () {
            const database = yield* PlatformDatabasePort
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .select()
                        .from(auditLegalHolds)
                        .where(eq(auditLegalHolds.id, input.id))
                        .limit(1)
                    return rows[0] ?? null
                })
            )
        })
    }

    listRetentionRuns(
        input: ListRetentionRunsInput
    ): ReturnType<PlatformGovernanceRepositoryShape['listRetentionRuns']> {
        return Effect.gen(function* () {
            const database = yield* PlatformDatabasePort
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const runs = yield* db
                        .select()
                        .from(retentionEnforcementRuns)
                        .where(
                            and(
                                input.scope === undefined
                                    ? undefined
                                    : eq(
                                          retentionEnforcementRuns.scope,
                                          input.scope
                                      ),
                                input.status === undefined
                                    ? undefined
                                    : eq(
                                          retentionEnforcementRuns.status,
                                          input.status
                                      ),
                                input.from === undefined
                                    ? undefined
                                    : gte(
                                          retentionEnforcementRuns.startedAt,
                                          input.from
                                      ),
                                input.to === undefined
                                    ? undefined
                                    : lte(
                                          retentionEnforcementRuns.startedAt,
                                          input.to
                                      )
                            )
                        )
                        .orderBy(desc(retentionEnforcementRuns.startedAt))
                        .limit(input.limit)
                    return { runs }
                })
            )
        })
    }

    insertComplianceEvidenceBundle(
        row: NewComplianceEvidenceBundleRow
    ): ReturnType<
        PlatformGovernanceRepositoryShape['insertComplianceEvidenceBundle']
    > {
        return Effect.gen(function* () {
            const database = yield* PlatformDatabasePort
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const inserted = yield* db
                        .insert(complianceEvidenceBundles)
                        .values({
                            ...(row.id === undefined ? {} : { id: row.id }),
                            organizationId: row.organizationId ?? null,
                            generatedBy: row.generatedBy,
                            ...(row.generatedAt === undefined
                                ? {}
                                : { generatedAt: row.generatedAt }),
                            periodFrom: row.periodFrom,
                            periodTo: row.periodTo,
                            schemaVersion: row.schemaVersion,
                            controlMapVersion: row.controlMapVersion,
                            payload: row.payload,
                            payloadHash: row.payloadHash,
                            signature: row.signature,
                            signatureAlgorithm: row.signatureAlgorithm,
                            signingKeyId: row.signingKeyId ?? null,
                            summary: row.summary,
                            caveats: row.caveats ?? [],
                            ...(row.createdAt === undefined
                                ? {}
                                : { createdAt: row.createdAt }),
                        })
                        .returning()
                    const written = inserted[0]
                    if (written === undefined) {
                        return yield* Effect.fail(
                            new StorageFailure({
                                cause: new Error(
                                    'The compliance evidence bundle insert returned no row'
                                ),
                            })
                        )
                    }
                    return toComplianceBundleOutput(written)
                })
            )
        })
    }

    listComplianceEvidenceBundles(
        input: ListComplianceEvidenceBundlesInput
    ): ReturnType<
        PlatformGovernanceRepositoryShape['listComplianceEvidenceBundles']
    > {
        return Effect.gen(function* () {
            const database = yield* PlatformDatabasePort
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const limit = capped(input.limit, MAX_LIST)
                    const cursor =
                        input.beforeId === undefined
                            ? null
                            : ((
                                  yield* db
                                      .select({
                                          generatedAt:
                                              complianceEvidenceBundles.generatedAt,
                                          id: complianceEvidenceBundles.id,
                                      })
                                      .from(complianceEvidenceBundles)
                                      .where(
                                          eq(
                                              complianceEvidenceBundles.id,
                                              input.beforeId
                                          )
                                      )
                                      .limit(1)
                              )[0] ?? null)
                    if (input.beforeId !== undefined && cursor === null) {
                        return { rows: [], hasMore: false, nextCursor: null }
                    }
                    const rows = yield* db
                        .select()
                        .from(complianceEvidenceBundles)
                        .where(
                            cursor === null
                                ? undefined
                                : or(
                                      lt(
                                          complianceEvidenceBundles.generatedAt,
                                          cursor.generatedAt
                                      ),
                                      and(
                                          eq(
                                              complianceEvidenceBundles.generatedAt,
                                              cursor.generatedAt
                                          ),
                                          lt(
                                              complianceEvidenceBundles.id,
                                              cursor.id
                                          )
                                      )
                                  )
                        )
                        .orderBy(
                            desc(complianceEvidenceBundles.generatedAt),
                            desc(complianceEvidenceBundles.id)
                        )
                        .limit(limit + 1)
                    const hasMore = rows.length > limit
                    const page = hasMore ? rows.slice(0, limit) : rows
                    return {
                        rows: page.map(toComplianceBundleOutput),
                        hasMore,
                        nextCursor: hasMore
                            ? (page[page.length - 1]?.id ?? null)
                            : null,
                    }
                })
            )
        })
    }

    getComplianceEvidenceBundle(input: {
        readonly id: string
    }): ReturnType<
        PlatformGovernanceRepositoryShape['getComplianceEvidenceBundle']
    > {
        return Effect.gen(function* () {
            const database = yield* PlatformDatabasePort
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .select()
                        .from(complianceEvidenceBundles)
                        .where(eq(complianceEvidenceBundles.id, input.id))
                        .limit(1)
                    const row = rows[0]
                    return row === undefined
                        ? null
                        : toComplianceBundleOutput(row)
                })
            )
        })
    }

    insertDsarRequest(
        row: NewDsarRequestRow
    ): ReturnType<PlatformGovernanceRepositoryShape['insertDsarRequest']> {
        return Effect.gen(function* () {
            const database = yield* PlatformDatabasePort
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const inserted = yield* db
                        .insert(dsarRequests)
                        .values({
                            ...(row.id === undefined ? {} : { id: row.id }),
                            organizationId: row.organizationId ?? null,
                            subjectUserId: row.subjectUserId ?? null,
                            subjectEmail: row.subjectEmail,
                            kind: row.kind,
                            status: row.status,
                            requestedBy: row.requestedBy,
                            reason: row.reason ?? null,
                            refusalCode: row.refusalCode ?? null,
                            refusalReason: row.refusalReason ?? null,
                            sources: row.sources ?? [],
                            artifact: row.artifact ?? null,
                            artifactHash: row.artifactHash ?? null,
                            completedAt: row.completedAt ?? null,
                            ...(row.createdAt === undefined
                                ? {}
                                : { createdAt: row.createdAt }),
                            ...(row.updatedAt === undefined
                                ? {}
                                : { updatedAt: row.updatedAt }),
                        })
                        .returning()
                    const written = inserted[0]
                    if (written === undefined) {
                        return yield* Effect.fail(
                            new StorageFailure({
                                cause: new Error(
                                    'The DSAR insert returned no row'
                                ),
                            })
                        )
                    }
                    return toDsarRequestOutput(written)
                })
            )
        })
    }

    updateDsarRequest(
        input: UpdateDsarRequestInput
    ): ReturnType<PlatformGovernanceRepositoryShape['updateDsarRequest']> {
        return Effect.gen(function* () {
            const database = yield* PlatformDatabasePort
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const updated = yield* db
                        .update(dsarRequests)
                        .set({ ...input.patch, updatedAt: new Date() })
                        .where(eq(dsarRequests.id, input.id))
                        .returning()
                    const row = updated[0]
                    return row === undefined ? null : toDsarRequestOutput(row)
                })
            )
        })
    }

    listDsarRequests(
        input: ListDsarRequestsInput
    ): ReturnType<PlatformGovernanceRepositoryShape['listDsarRequests']> {
        return Effect.gen(function* () {
            const database = yield* PlatformDatabasePort
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const limit = capped(input.limit, MAX_LIST)
                    const cursor =
                        input.beforeId === undefined
                            ? null
                            : ((
                                  yield* db
                                      .select({
                                          createdAt: dsarRequests.createdAt,
                                          id: dsarRequests.id,
                                      })
                                      .from(dsarRequests)
                                      .where(
                                          eq(dsarRequests.id, input.beforeId)
                                      )
                                      .limit(1)
                              )[0] ?? null)
                    if (input.beforeId !== undefined && cursor === null) {
                        return { rows: [], hasMore: false, nextCursor: null }
                    }
                    const rows = yield* db
                        .select()
                        .from(dsarRequests)
                        .where(
                            and(
                                input.status === undefined
                                    ? undefined
                                    : eq(dsarRequests.status, input.status),
                                input.kind === undefined
                                    ? undefined
                                    : eq(dsarRequests.kind, input.kind),
                                cursor === null
                                    ? undefined
                                    : or(
                                          lt(
                                              dsarRequests.createdAt,
                                              cursor.createdAt
                                          ),
                                          and(
                                              eq(
                                                  dsarRequests.createdAt,
                                                  cursor.createdAt
                                              ),
                                              lt(dsarRequests.id, cursor.id)
                                          )
                                      )
                            )
                        )
                        .orderBy(
                            desc(dsarRequests.createdAt),
                            desc(dsarRequests.id)
                        )
                        .limit(limit + 1)
                    const hasMore = rows.length > limit
                    const page = hasMore ? rows.slice(0, limit) : rows
                    return {
                        rows: page.map(toDsarRequestOutput),
                        hasMore,
                        nextCursor: hasMore
                            ? (page[page.length - 1]?.id ?? null)
                            : null,
                    }
                })
            )
        })
    }

    getDsarRequest(input: {
        readonly id: string
    }): ReturnType<PlatformGovernanceRepositoryShape['getDsarRequest']> {
        return Effect.gen(function* () {
            const database = yield* PlatformDatabasePort
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .select()
                        .from(dsarRequests)
                        .where(eq(dsarRequests.id, input.id))
                        .limit(1)
                    const row = rows[0]
                    return row === undefined
                        ? null
                        : toDsarRequestOutput(row)
                })
            )
        })
    }

    dsarRequestSummary(
        input: DsarRequestSummaryInput
    ): ReturnType<PlatformGovernanceRepositoryShape['dsarRequestSummary']> {
        return Effect.gen(function* () {
            const database = yield* PlatformDatabasePort
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .select({
                            kind: dsarRequests.kind,
                            status: dsarRequests.status,
                            refusalCode: dsarRequests.refusalCode,
                            count: count(),
                        })
                        .from(dsarRequests)
                        .where(
                            and(
                                gte(dsarRequests.createdAt, input.from),
                                lte(dsarRequests.createdAt, input.to)
                            )
                        )
                        .groupBy(
                            dsarRequests.kind,
                            dsarRequests.status,
                            dsarRequests.refusalCode
                        )
                    return { rows }
                })
            )
        })
    }
}

/**
 * Drizzle access for the platform audit, retention governance and compliance
 * tables owned by the orchestrator host.
 */
export class PlatformGovernanceRepository extends Context.Service<
    PlatformGovernanceRepository,
    PlatformGovernanceRepositoryShape
>()('orchestrator/PlatformGovernanceRepository') {
    static readonly live = PlatformGovernanceRepositoryImpl
}
