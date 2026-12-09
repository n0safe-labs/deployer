import {
    and,
    asc,
    count,
    desc,
    eq,
    gte,
    inArray,
    isNotNull,
    isNull,
    like,
    lt,
    lte,
    or,
    sql,
    type SQL,
} from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    accessReviewCampaign,
    accessReviewItem,
} from '@deployer/nest-schema/global/identity/access-review'
import { authAuditEvents } from '@deployer/nest-schema/global/identity/audit'
import {
    authzGrants,
    authzRoles,
} from '@deployer/nest-schema/global/identity/authz'
import {
    organization,
    organizationMember,
} from '@deployer/nest-schema/global/identity/organization'
import {
    complianceEvidenceBundles,
    dsarRequests,
    type ComplianceEvidenceBundleRow,
    type DsarRequestRow,
    type NewComplianceEvidenceBundleRow,
    type NewDsarRequestRow,
} from '@deployer/nest-schema/global/platform/compliance'
import { platformAuditEvents } from '@deployer/nest-schema/global/platform/platform-audit'
import { platformAuditCheckpoints } from '@deployer/nest-schema/global/platform/platform-audit-checkpoint'
import {
    auditLegalHolds as auditLegalHoldsTable,
    retentionEnforcementRuns as retentionEnforcementRunsTable,
    retentionPolicies as retentionPoliciesTable,
} from '@deployer/nest-schema/global/platform/retention'
import {
    DatabasePort,
    storage,
    type StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

import { verifyPlatformAuditChain } from '../services/platform-audit.verify'

import type { DsarExportSource } from '../domain/compliance.dsar'

/**
 * PostgreSQL access for compliance evidence and DSAR requests (`B07`).
 *
 * ── WHAT THIS OWNS ──────────────────────────────────────────────────────────
 * Every read and write behind `ComplianceService`: the two tables this feature
 * owns (`compliance_evidence_bundles`, `dsar_requests`), plus READ-ONLY
 * aggregates over tables owned by other domains. It never writes another
 * domain's row and never creates a table it does not own.
 *
 * ── WHY OTHER-DOMAIN READS ARE GUARDED ──────────────────────────────────────
 * Retention policies, legal holds, retention runs and access reviews are owned
 * by the platform-governance work (migrations 0137/0138). The BFF's typed
 * modules for those tables may land after this file. A raw query against a
 * table that does not exist yet would turn the evidence screen into a 500, so
 * every cross-domain read first asks `to_regclass` whether the table exists
 * and returns `{ available: false, reason }` when it does not. The service
 * records that in the bundle's facts — an unavailable source is evidence of a
 * gap, not a reason to fail the whole bundle.
 *
 * ── WHY RAW SQL FOR CROSS-DOMAIN COUNTS ─────────────────────────────────────
 * These are aggregates over another domain's schema. Raw SQL keeps the
 * dependency at "column names and a period", which is reviewable, instead of
 * importing a table module that may change shape under us. The tables this
 * feature OWNS use Drizzle so the insert/update types are checked.
 */

/** The three scopes migration 0137 defines. Kept local so a typo is a compile error. */
export type ComplianceRetentionScope =
    'platform_audit' | 'auth_audit' | 'runtime_logs'

/**
 * A read result that distinguishes "the answer is zero" from "the source is not
 * readable". The caller must not collapse the second into the first.
 */
export type EvidenceSourceResult<T> =
    | { readonly available: true; readonly value: T }
    | { readonly available: false; readonly reason: string }

export type AuditCountFilter = {
    readonly from: Date
    readonly to: Date
    /** Exact action, or a trailing-`*` prefix such as `deployment-*`. */
    readonly action?: string
    readonly resourceType?: string
}

export type AuditActionCount = {
    readonly action: string
    readonly count: number
}

export type AuditChainEvidence = {
    readonly checked: number
    readonly ok: boolean
    readonly latestCheckpointHash: string | null
}

export type RetentionPolicyFact = {
    readonly scope: string
    readonly enabled: boolean
    readonly retentionDays: number
    readonly maxRows: number | null
    readonly updatedAt: string | null
}

export type RetentionRunFact = {
    readonly scope: string
    readonly status: string
    readonly runs: number
    readonly lastFinishedAt: string | null
}

export type LegalHoldFact = {
    readonly id: string
    readonly scope: string
    readonly actorUserId: string | null
    readonly resourceType: string | null
    readonly resourceId: string | null
    readonly projectId: string | null
    readonly windowFrom: string | null
    readonly windowTo: string | null
    readonly reason: string
    readonly createdBy: string
    readonly createdAt: string | null
}

export type AccessReviewSummaryFacts = {
    /** Campaigns created in the period, and how many are active right now. */
    readonly campaignsInPeriod: number
    readonly activeCampaigns: number
    /** Items a reviewer decided inside the period, by decision. */
    readonly itemsDecided: number
    readonly outcomes: Readonly<Record<string, number>>
    /** Items decided `revoke` in the period. */
    readonly revocationsDecided: number
    /** Revocations identity CONFIRMED applied inside the period. */
    readonly revocationsApplied: number
    /** Live grants in `authz_grants`, the role/grant count CC6.1 asks for. */
    readonly activeRoleGrants: number
    readonly activeDenyGrants: number
    readonly limitations: readonly string[]
}

export type DsarSummaryFacts = {
    readonly exports: number
    readonly erasures: number
    readonly completed: number
    readonly refused: number
    readonly failed: number
    readonly refusalsByCode: Readonly<Record<string, number>>
}

export type ExportManifestFacts = {
    readonly format: 'platform-audit/v1'
    readonly rowCount: number
    readonly boundary: {
        readonly id: number
        readonly occurredAt: string
        readonly hash: string
    } | null
    readonly limit: number
}

export type DsarSubjectRowSet = {
    readonly source: DsarExportSource
    readonly rows: readonly Readonly<Record<string, unknown>>[]
}

export type DsarSubjectRead = {
    readonly reads: readonly DsarSubjectRowSet[]
    readonly unavailable: readonly {
        readonly source: DsarExportSource
        readonly reason: string
    }[]
}

export type DsarOwnershipFacts = {
    readonly memberships: readonly {
        readonly organizationId: string
        readonly organizationName: string
        readonly role: string
    }[]
    /** Organizations where this user is the only `owner` member. */
    readonly soleOwnerOf: readonly string[]
}

export type DsarOpenReviewFacts = {
    readonly available: boolean
    readonly open: boolean
    readonly reason: string | null
}

export type EvidenceBundleListInput = {
    readonly limit: number
    readonly beforeId?: string
}

export type EvidenceBundleListPage = {
    readonly rows: readonly ComplianceEvidenceBundleRow[]
    readonly hasMore: boolean
    readonly nextCursor: string | null
}

export type DsarListInput = {
    readonly limit: number
    readonly beforeId?: string
    readonly status?: 'completed' | 'refused' | 'failed'
    readonly kind?: 'export' | 'erasure'
}

export type DsarListPage = {
    readonly rows: readonly DsarRequestRow[]
    readonly hasMore: boolean
    readonly nextCursor: string | null
}

export type ComplianceRepositoryShape = {
    readonly insertBundle: (
        row: NewComplianceEvidenceBundleRow
    ) => Effect.Effect<
        ComplianceEvidenceBundleRow,
        StorageFailure,
        DatabasePort
    >

    readonly listBundles: (
        input: EvidenceBundleListInput
    ) => Effect.Effect<EvidenceBundleListPage, StorageFailure, DatabasePort>

    readonly getBundle: (
        id: string
    ) => Effect.Effect<
        ComplianceEvidenceBundleRow | null,
        StorageFailure,
        DatabasePort
    >

    readonly insertDsar: (
        row: NewDsarRequestRow
    ) => Effect.Effect<DsarRequestRow, StorageFailure, DatabasePort>

    readonly updateDsar: (
        id: string,
        patch: Partial<Omit<NewDsarRequestRow, 'id'>>
    ) => Effect.Effect<DsarRequestRow | null, StorageFailure, DatabasePort>

    readonly listDsar: (
        input: DsarListInput
    ) => Effect.Effect<DsarListPage, StorageFailure, DatabasePort>

    readonly getDsar: (
        id: string
    ) => Effect.Effect<DsarRequestRow | null, StorageFailure, DatabasePort>

    /** COUNT(*) over the platform audit rows in a period, optionally by action/resource. */
    readonly countAuditEvents: (
        filter: AuditCountFilter
    ) => Effect.Effect<
        EvidenceSourceResult<{ readonly count: number }>,
        StorageFailure,
        DatabasePort
    >

    /** Per-action counts in the period, newest vocabulary included without a map update. */
    readonly countAuditEventsByAction: (
        filter: AuditCountFilter
    ) => Effect.Effect<
        EvidenceSourceResult<readonly AuditActionCount[]>,
        StorageFailure,
        DatabasePort
    >

    /**
     * Walk the newest audit window and its checkpoints with the SAME verifier
     * the audit screen uses. Reusing it is what makes "the chain verifies" mean
     * one thing across the product.
     */
    readonly auditChainVerification: (
        limit: number
    ) => Effect.Effect<
        EvidenceSourceResult<AuditChainEvidence>,
        StorageFailure,
        DatabasePort
    >

    /** Retention policies (0137). Unavailable before that table exists. */
    readonly retentionPolicies: () => Effect.Effect<
        EvidenceSourceResult<readonly RetentionPolicyFact[]>,
        StorageFailure,
        DatabasePort
    >

    /** Retention enforcement ledger (0137), grouped by scope and status. */
    readonly retentionRuns: (input: {
        readonly from: Date
        readonly to: Date
    }) => Effect.Effect<
        EvidenceSourceResult<readonly RetentionRunFact[]>,
        StorageFailure,
        DatabasePort
    >

    /** Legal holds (0137). A DSAR erasure reads them for one actor. */
    readonly legalHolds: (input: {
        readonly activeOnly: boolean
        readonly actorUserId?: string
    }) => Effect.Effect<
        EvidenceSourceResult<readonly LegalHoldFact[]>,
        StorageFailure,
        DatabasePort
    >

    /**
     * Access-review outcomes (0138) plus live authz grant counts.
     *
     * The access-review table is owned by another workstream, so the reader
     * discovers its timestamp/outcome columns instead of assuming one shape. A
     * missing table is `available: false`, not an empty summary.
     */
    readonly accessReviewSummary: (input: {
        readonly from: Date
        readonly to: Date
    }) => Effect.Effect<
        EvidenceSourceResult<AccessReviewSummaryFacts>,
        StorageFailure,
        DatabasePort
    >

    /** Counts over this feature's own DSAR log; always available. */
    readonly dsarSummary: (input: {
        readonly from: Date
        readonly to: Date
    }) => Effect.Effect<
        EvidenceSourceResult<DsarSummaryFacts>,
        StorageFailure,
        DatabasePort
    >

    /** The newest audit boundary, for the exporter manifest selector. */
    readonly exportManifest: (
        limit: number
    ) => Effect.Effect<
        EvidenceSourceResult<ExportManifestFacts>,
        StorageFailure,
        DatabasePort
    >

    /** Reads the subject's rows this BFF may read directly; see `DsarSubjectReadPort`. */
    readonly readDsarSubject: (subject: {
        readonly userId: string | null
        readonly email: string
    }) => Effect.Effect<DsarSubjectRead, StorageFailure, DatabasePort>

    /** Membership roles and sole-ownership, for the erasure guard. */
    readonly dsarOwnership: (
        userId: string
    ) => Effect.Effect<DsarOwnershipFacts, StorageFailure, DatabasePort>

    /** Whether an open access review names the subject; unreadable is NOT "closed". */
    readonly dsarOpenReview: (
        userId: string
    ) => Effect.Effect<DsarOpenReviewFacts, StorageFailure, DatabasePort>
}

const MAX_LIST = 200
const MAX_CHAIN = 5_000
const MAX_DSAR_ROWS = 500

function capped(limit: number, max: number): number {
    if (!Number.isFinite(limit)) return 1
    return Math.min(max, Math.max(1, Math.trunc(limit)))
}

function isoOf(value: Date | string | null): string | null {
    if (value === null) return null
    const date = value instanceof Date ? value : new Date(value)
    return Number.isNaN(date.getTime()) ? null : date.toISOString()
}

function actionWhere(filter: AuditCountFilter) {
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

class ComplianceRepositoryImpl implements ComplianceRepositoryShape {
    insertBundle(
        row: NewComplianceEvidenceBundleRow
    ): ReturnType<ComplianceRepositoryShape['insertBundle']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async (db) => {
                const inserted = await db
                    .insert(complianceEvidenceBundles)
                    .values(row)
                    .returning()
                const written = inserted[0]
                if (written === undefined) {
                    throw new Error(
                        'The compliance evidence bundle insert returned no row'
                    )
                }
                return written
            })
        })
    }

    listBundles(
        input: EvidenceBundleListInput
    ): ReturnType<ComplianceRepositoryShape['listBundles']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async (db) => {
                const limit = capped(input.limit, MAX_LIST)
                const cursor =
                    input.beforeId === undefined
                        ? null
                        : ((
                              await db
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
                const rows = await db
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
                    rows: page,
                    hasMore,
                    nextCursor: hasMore
                        ? (page[page.length - 1]?.id ?? null)
                        : null,
                }
            })
        })
    }

    getBundle(id: string): ReturnType<ComplianceRepositoryShape['getBundle']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async (db) => {
                const rows = await db
                    .select()
                    .from(complianceEvidenceBundles)
                    .where(eq(complianceEvidenceBundles.id, id))
                    .limit(1)
                return rows[0] ?? null
            })
        })
    }

    insertDsar(
        row: NewDsarRequestRow
    ): ReturnType<ComplianceRepositoryShape['insertDsar']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async (db) => {
                const inserted = await db
                    .insert(dsarRequests)
                    .values(row)
                    .returning()
                const written = inserted[0]
                if (written === undefined) {
                    throw new Error('The DSAR insert returned no row')
                }
                return written
            })
        })
    }

    updateDsar(
        id: string,
        patch: Partial<Omit<NewDsarRequestRow, 'id'>>
    ): ReturnType<ComplianceRepositoryShape['updateDsar']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async (db) => {
                const updated = await db
                    .update(dsarRequests)
                    .set({ ...patch, updatedAt: new Date() })
                    .where(eq(dsarRequests.id, id))
                    .returning()
                return updated[0] ?? null
            })
        })
    }

    listDsar(
        input: DsarListInput
    ): ReturnType<ComplianceRepositoryShape['listDsar']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async (db) => {
                const limit = capped(input.limit, MAX_LIST)
                const cursor =
                    input.beforeId === undefined
                        ? null
                        : ((
                              await db
                                  .select({
                                      createdAt: dsarRequests.createdAt,
                                      id: dsarRequests.id,
                                  })
                                  .from(dsarRequests)
                                  .where(eq(dsarRequests.id, input.beforeId))
                                  .limit(1)
                          )[0] ?? null)
                if (input.beforeId !== undefined && cursor === null) {
                    return { rows: [], hasMore: false, nextCursor: null }
                }
                const rows = await db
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
                    rows: page,
                    hasMore,
                    nextCursor: hasMore
                        ? (page[page.length - 1]?.id ?? null)
                        : null,
                }
            })
        })
    }

    getDsar(id: string): ReturnType<ComplianceRepositoryShape['getDsar']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async (db) => {
                const rows = await db
                    .select()
                    .from(dsarRequests)
                    .where(eq(dsarRequests.id, id))
                    .limit(1)
                return rows[0] ?? null
            })
        })
    }

    countAuditEvents(
        filter: AuditCountFilter
    ): ReturnType<ComplianceRepositoryShape['countAuditEvents']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async (db) => {
                const rows = await db
                    .select({ value: count() })
                    .from(platformAuditEvents)
                    .where(actionWhere(filter))
                return {
                    available: true as const,
                    value: { count: rows[0]?.value ?? 0 },
                }
            })
        })
    }

    countAuditEventsByAction(
        filter: AuditCountFilter
    ): ReturnType<ComplianceRepositoryShape['countAuditEventsByAction']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async (db) => {
                const rows = await db
                    .select({
                        action: platformAuditEvents.action,
                        value: count(),
                    })
                    .from(platformAuditEvents)
                    .where(actionWhere(filter))
                    .groupBy(platformAuditEvents.action)
                    .orderBy(desc(count()))
                    .limit(100)
                return {
                    available: true as const,
                    value: rows.map((row) => ({
                        action: row.action,
                        count: row.value,
                    })),
                }
            })
        })
    }

    auditChainVerification(
        limit: number
    ): ReturnType<ComplianceRepositoryShape['auditChainVerification']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const cappedLimit = capped(limit, MAX_CHAIN)
            return yield* storage(database, async (db) => {
                const newest = await db
                    .select()
                    .from(platformAuditEvents)
                    .orderBy(desc(platformAuditEvents.id))
                    .limit(cappedLimit)
                const rows = [...newest].reverse()
                const first = rows[0]
                const predecessor =
                    first === undefined
                        ? null
                        : await db
                              .select({ hash: platformAuditEvents.hash })
                              .from(platformAuditEvents)
                              .where(
                                  sql`${platformAuditEvents.id} < ${first.id}`
                              )
                              .orderBy(desc(platformAuditEvents.id))
                              .limit(1)

                const checkpointRows = await db
                    .select()
                    .from(platformAuditCheckpoints)
                    .orderBy(desc(platformAuditCheckpoints.id))
                    .limit(cappedLimit + 1)
                const hasOlderCheckpoints = checkpointRows.length > cappedLimit
                const checkpoints = [
                    ...(hasOlderCheckpoints
                        ? checkpointRows.slice(0, cappedLimit)
                        : checkpointRows),
                ].reverse()

                const verification = verifyPlatformAuditChain(
                    rows,
                    predecessor?.[0]?.hash ?? null,
                    checkpoints,
                    hasOlderCheckpoints
                )
                const latestCheckpoint = checkpointRows[0]
                return {
                    available: true as const,
                    value: {
                        checked: verification.checked,
                        ok: verification.ok,
                        latestCheckpointHash:
                            latestCheckpoint?.checkpointHash ?? null,
                    },
                }
            })
        })
    }

    retentionPolicies(): ReturnType<
        ComplianceRepositoryShape['retentionPolicies']
    > {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async (db) => {
                // 0137 owns this table. A database that has not run it yet must
                // report a gap, not turn the evidence screen into a 500.
                if (!(await tableExists(db, 'retention_policies'))) {
                    return {
                        available: false as const,
                        reason: 'retention_policies is not present in this database yet (migration 0137).',
                    }
                }
                const rows = await db
                    .select({
                        scope: retentionPoliciesTable.scope,
                        enabled: retentionPoliciesTable.enabled,
                        retentionDays: retentionPoliciesTable.retentionDays,
                        maxRows: retentionPoliciesTable.maxRows,
                        updatedAt: retentionPoliciesTable.updatedAt,
                    })
                    .from(retentionPoliciesTable)
                    .orderBy(asc(retentionPoliciesTable.scope))
                return {
                    available: true as const,
                    value: rows.map((row): RetentionPolicyFact => ({
                        scope: row.scope,
                        enabled: row.enabled,
                        retentionDays: row.retentionDays,
                        maxRows: row.maxRows,
                        updatedAt: row.updatedAt.toISOString(),
                    })),
                }
            })
        })
    }

    retentionRuns(input: {
        readonly from: Date
        readonly to: Date
    }): ReturnType<ComplianceRepositoryShape['retentionRuns']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async (db) => {
                if (!(await tableExists(db, 'retention_enforcement_runs'))) {
                    return {
                        available: false as const,
                        reason: 'retention_enforcement_runs is not present in this database yet (migration 0137).',
                    }
                }
                const rows = await db
                    .select({
                        scope: retentionEnforcementRunsTable.scope,
                        status: retentionEnforcementRunsTable.status,
                        finishedAt: retentionEnforcementRunsTable.finishedAt,
                    })
                    .from(retentionEnforcementRunsTable)
                    .where(
                        and(
                            gte(
                                retentionEnforcementRunsTable.startedAt,
                                input.from
                            ),
                            lte(
                                retentionEnforcementRunsTable.startedAt,
                                input.to
                            )
                        )
                    )
                    .orderBy(
                        asc(retentionEnforcementRunsTable.scope),
                        asc(retentionEnforcementRunsTable.status)
                    )
                    .limit(10_000)
                const grouped = new Map<string, RetentionRunFact>()
                for (const row of rows) {
                    const key = `${row.scope}\u0000${row.status}`
                    const previous = grouped.get(key)
                    const lastFinishedAt = row.finishedAt?.toISOString() ?? null
                    grouped.set(key, {
                        scope: row.scope,
                        status: row.status,
                        runs: (previous?.runs ?? 0) + 1,
                        lastFinishedAt:
                            lastFinishedAt !== null &&
                            (previous?.lastFinishedAt === null ||
                                previous?.lastFinishedAt === undefined ||
                                lastFinishedAt > previous.lastFinishedAt)
                                ? lastFinishedAt
                                : (previous?.lastFinishedAt ?? null),
                    })
                }
                return {
                    available: true as const,
                    value: [...grouped.values()],
                }
            })
        })
    }

    legalHolds(input: {
        readonly activeOnly: boolean
        readonly actorUserId?: string
    }): ReturnType<ComplianceRepositoryShape['legalHolds']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async (db) => {
                if (!(await tableExists(db, 'audit_legal_holds'))) {
                    return {
                        available: false as const,
                        reason: 'audit_legal_holds is not present in this database yet (migration 0137).',
                    }
                }
                const rows = await db
                    .select()
                    .from(auditLegalHoldsTable)
                    .where(
                        and(
                            input.activeOnly
                                ? isNull(auditLegalHoldsTable.releasedAt)
                                : undefined,
                            input.actorUserId === undefined
                                ? undefined
                                : eq(
                                      auditLegalHoldsTable.actorUserId,
                                      input.actorUserId
                                  )
                        )
                    )
                    .orderBy(desc(auditLegalHoldsTable.createdAt))
                    // One over the cap: an incomplete hold set must not be
                    // treated as "no hold" by an erasure decision.
                    .limit(501)
                if (rows.length > 500) {
                    return {
                        available: false as const,
                        reason: 'More than 500 legal holds match; refusing to decide on an incomplete set.',
                    }
                }
                return {
                    available: true as const,
                    value: rows.map((row): LegalHoldFact => ({
                        id: row.id,
                        scope: row.scope,
                        actorUserId: row.actorUserId,
                        resourceType: row.resourceType,
                        resourceId: row.resourceId,
                        projectId: row.projectId,
                        windowFrom: row.windowFrom?.toISOString() ?? null,
                        windowTo: row.windowTo?.toISOString() ?? null,
                        reason: row.reason,
                        createdBy: row.createdBy,
                        createdAt: row.createdAt.toISOString(),
                    })),
                }
            })
        })
    }

    accessReviewSummary(input: {
        readonly from: Date
        readonly to: Date
    }): ReturnType<ComplianceRepositoryShape['accessReviewSummary']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async (db) => {
                // The identity-owned review tables are another workstream's
                // schema. Reading them read-only is allowed; writing them is not.
                const present =
                    (await tableExists(db, 'access_review_campaign')) &&
                    (await tableExists(db, 'access_review_item'))
                if (!present) {
                    return {
                        available: false as const,
                        reason: 'access_review_campaign/access_review_item are not present in this database yet (migration 0138); the access-review half of CC6.1/CC6.2 cannot be evidenced.',
                    }
                }

                const grants = await db
                    .select({
                        effect: authzGrants.effect,
                        value: count(),
                    })
                    .from(authzGrants)
                    .where(isNull(authzGrants.revokedAt))
                    .groupBy(authzGrants.effect)
                const activeRoleGrants = grants
                    .filter((row) => row.effect === 'allow')
                    .reduce((sum, row) => sum + row.value, 0)
                const activeDenyGrants = grants
                    .filter((row) => row.effect === 'deny')
                    .reduce((sum, row) => sum + row.value, 0)

                const campaignsInPeriod = await db
                    .select({ value: count() })
                    .from(accessReviewCampaign)
                    .where(
                        and(
                            gte(accessReviewCampaign.createdAt, input.from),
                            lte(accessReviewCampaign.createdAt, input.to)
                        )
                    )
                const activeCampaigns = await db
                    .select({ value: count() })
                    .from(accessReviewCampaign)
                    .where(eq(accessReviewCampaign.status, 'active'))

                const decided = await db
                    .select({
                        decision: accessReviewItem.decision,
                        value: count(),
                    })
                    .from(accessReviewItem)
                    .where(
                        and(
                            isNotNull(accessReviewItem.decision),
                            isNotNull(accessReviewItem.decidedAt),
                            gte(accessReviewItem.decidedAt, input.from),
                            lte(accessReviewItem.decidedAt, input.to)
                        )
                    )
                    .groupBy(accessReviewItem.decision)
                const outcomes: Record<string, number> = {}
                let itemsDecided = 0
                for (const row of decided) {
                    if (row.decision === null) continue
                    outcomes[row.decision] = row.value
                    itemsDecided += row.value
                }
                const applied = await db
                    .select({ value: count() })
                    .from(accessReviewItem)
                    .where(
                        and(
                            eq(accessReviewItem.decision, 'revoke'),
                            isNotNull(accessReviewItem.appliedAt),
                            gte(accessReviewItem.appliedAt, input.from),
                            lte(accessReviewItem.appliedAt, input.to)
                        )
                    )

                return {
                    available: true as const,
                    value: {
                        campaignsInPeriod: campaignsInPeriod[0]?.value ?? 0,
                        activeCampaigns: activeCampaigns[0]?.value ?? 0,
                        itemsDecided,
                        outcomes,
                        revocationsDecided: outcomes.revoke ?? 0,
                        revocationsApplied: applied[0]?.value ?? 0,
                        activeRoleGrants,
                        activeDenyGrants,
                        limitations: [],
                    },
                }
            })
        })
    }

    dsarSummary(input: {
        readonly from: Date
        readonly to: Date
    }): ReturnType<ComplianceRepositoryShape['dsarSummary']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async (db) => {
                const rows = await db
                    .select({
                        kind: dsarRequests.kind,
                        status: dsarRequests.status,
                        refusalCode: dsarRequests.refusalCode,
                        value: count(),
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
                const facts: {
                    exports: number
                    erasures: number
                    completed: number
                    refused: number
                    failed: number
                    refusalsByCode: Record<string, number>
                } = {
                    exports: 0,
                    erasures: 0,
                    completed: 0,
                    refused: 0,
                    failed: 0,
                    refusalsByCode: {},
                }
                for (const row of rows) {
                    if (row.kind === 'export') facts.exports += row.value
                    if (row.kind === 'erasure') facts.erasures += row.value
                    if (row.status === 'completed') facts.completed += row.value
                    if (row.status === 'refused') facts.refused += row.value
                    if (row.status === 'failed') facts.failed += row.value
                    if (row.refusalCode !== null) {
                        facts.refusalsByCode[row.refusalCode] =
                            (facts.refusalsByCode[row.refusalCode] ?? 0) +
                            row.value
                    }
                }
                return { available: true as const, value: facts }
            })
        })
    }

    exportManifest(
        limit: number
    ): ReturnType<ComplianceRepositoryShape['exportManifest']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const cappedLimit = capped(limit, MAX_CHAIN)
            return yield* storage(database, async (db) => {
                const [totalRows, newest] = await Promise.all([
                    db.select({ value: count() }).from(platformAuditEvents),
                    db
                        .select({
                            id: platformAuditEvents.id,
                            occurredAt: platformAuditEvents.occurredAt,
                            hash: platformAuditEvents.hash,
                        })
                        .from(platformAuditEvents)
                        .orderBy(desc(platformAuditEvents.id))
                        .limit(1),
                ])
                const boundary = newest[0]
                return {
                    available: true as const,
                    value: {
                        format: 'platform-audit/v1' as const,
                        rowCount: totalRows[0]?.value ?? 0,
                        boundary:
                            boundary === undefined
                                ? null
                                : {
                                      id: boundary.id,
                                      occurredAt:
                                          boundary.occurredAt.toISOString(),
                                      hash: boundary.hash,
                                  },
                        limit: cappedLimit,
                    },
                }
            })
        })
    }

    readDsarSubject(subject: {
        readonly userId: string | null
        readonly email: string
    }): ReturnType<ComplianceRepositoryShape['readDsarSubject']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async (db) => {
                const reads: DsarSubjectRowSet[] = []
                const unavailable: {
                    source: DsarExportSource
                    reason: string
                }[] = []

                // Identity-owned sources are not read directly by the BFF. The
                // Phase B identity client replaces these entries; until then the
                // export says so instead of returning an empty set.
                for (const source of [
                    'account',
                    'sessions',
                    'api-keys',
                    'notifications',
                ] as const) {
                    unavailable.push({
                        source,
                        reason: 'Identity-owned data; the BFF does not read it directly. Phase B wires the identity DSAR read client.',
                    })
                }

                const userId = subject.userId
                if (userId === null) {
                    for (const source of [
                        'memberships',
                        'role-grants',
                        'access-reviews',
                        'platform-audit',
                        'auth-audit',
                    ] as const) {
                        unavailable.push({
                            source,
                            reason: `No user id was resolved for ${subject.email}, so user-linked rows could not be read.`,
                        })
                    }
                    return { reads, unavailable }
                }

                const memberships = await db
                    .select({
                        organizationId: organizationMember.organizationId,
                        organizationName: organization.name,
                        role: organizationMember.role,
                        joinedAt: organizationMember.joinedAt,
                    })
                    .from(organizationMember)
                    .innerJoin(
                        organization,
                        eq(organization.id, organizationMember.organizationId)
                    )
                    .where(eq(organizationMember.userId, userId))
                reads.push({
                    source: 'memberships',
                    rows: memberships.map((row) => ({
                        organizationId: row.organizationId,
                        organizationName: row.organizationName,
                        role: row.role,
                        joinedAt: isoOf(row.joinedAt),
                    })),
                })

                const grants = await db
                    .select({
                        id: authzGrants.id,
                        effect: authzGrants.effect,
                        roleId: authzGrants.roleId,
                        roleName: authzRoles.name,
                        permissions: authzGrants.permissions,
                        scopeType: authzGrants.scopeType,
                        scopeId: authzGrants.scopeId,
                        source: authzGrants.source,
                        grantedBy: authzGrants.grantedBy,
                        createdAt: authzGrants.createdAt,
                        expiresAt: authzGrants.expiresAt,
                        revokedAt: authzGrants.revokedAt,
                    })
                    .from(authzGrants)
                    .leftJoin(authzRoles, eq(authzRoles.id, authzGrants.roleId))
                    .where(
                        and(
                            eq(authzGrants.subjectType, 'user'),
                            eq(authzGrants.subjectId, userId)
                        )
                    )
                reads.push({
                    source: 'role-grants',
                    rows: grants.map((row) => ({
                        id: row.id,
                        effect: row.effect,
                        roleId: row.roleId,
                        roleName: row.roleName,
                        permissions: row.permissions,
                        scopeType: row.scopeType,
                        scopeId: row.scopeId,
                        source: row.source,
                        grantedBy: row.grantedBy,
                        createdAt: isoOf(row.createdAt),
                        expiresAt: isoOf(row.expiresAt),
                        revokedAt: isoOf(row.revokedAt),
                    })),
                })

                const platformRows = await db
                    .select({
                        id: platformAuditEvents.id,
                        occurredAt: platformAuditEvents.occurredAt,
                        action: platformAuditEvents.action,
                        resourceType: platformAuditEvents.resourceType,
                        resourceId: platformAuditEvents.resourceId,
                        summary: platformAuditEvents.summary,
                        metadata: platformAuditEvents.metadata,
                        ip: platformAuditEvents.ip,
                        userAgent: platformAuditEvents.userAgent,
                    })
                    .from(platformAuditEvents)
                    .where(eq(platformAuditEvents.actorUserId, userId))
                    .orderBy(desc(platformAuditEvents.id))
                    .limit(MAX_DSAR_ROWS)
                if (platformRows.length === MAX_DSAR_ROWS) {
                    unavailable.push({
                        source: 'platform-audit',
                        reason: `The platform audit trail has more than ${String(MAX_DSAR_ROWS)} rows for this subject; only the newest ${String(MAX_DSAR_ROWS)} were collected.`,
                    })
                }
                reads.push({
                    source: 'platform-audit',
                    rows: platformRows.map((row) => ({
                        id: row.id,
                        occurredAt: isoOf(row.occurredAt),
                        action: row.action,
                        resourceType: row.resourceType,
                        resourceId: row.resourceId,
                        summary: row.summary,
                        metadata: row.metadata,
                        ip: row.ip,
                        userAgent: row.userAgent,
                    })),
                })

                const authRows = await db
                    .select({
                        id: authAuditEvents.id,
                        action: authAuditEvents.action,
                        actorId: authAuditEvents.actorId,
                        targetId: authAuditEvents.targetId,
                        ip: authAuditEvents.ip,
                        userAgent: authAuditEvents.userAgent,
                        detail: authAuditEvents.detail,
                        createdAt: authAuditEvents.createdAt,
                    })
                    .from(authAuditEvents)
                    .where(
                        sql`${authAuditEvents.actorId} = ${userId} OR ${authAuditEvents.targetId} = ${userId}`
                    )
                    .orderBy(desc(authAuditEvents.createdAt))
                    .limit(MAX_DSAR_ROWS)
                if (authRows.length === MAX_DSAR_ROWS) {
                    unavailable.push({
                        source: 'auth-audit',
                        reason: `The auth audit trail has more than ${String(MAX_DSAR_ROWS)} rows for this subject; only the newest ${String(MAX_DSAR_ROWS)} were collected.`,
                    })
                }
                reads.push({
                    source: 'auth-audit',
                    rows: authRows.map((row) => ({
                        id: row.id,
                        action: row.action,
                        actorId: row.actorId,
                        targetId: row.targetId,
                        ip: row.ip,
                        userAgent: row.userAgent,
                        detail: row.detail,
                        createdAt: isoOf(row.createdAt),
                    })),
                })

                // Access-review rows are identity-owned. The BFF reads them
                // read-only; the campaign supplies the cycle the item belonged to.
                const reviewTablesPresent =
                    (await tableExists(db, 'access_review_campaign')) &&
                    (await tableExists(db, 'access_review_item'))
                if (!reviewTablesPresent) {
                    unavailable.push({
                        source: 'access-reviews',
                        reason: 'access_review_campaign/access_review_item are not present in this database yet (migration 0138).',
                    })
                } else {
                    const reviewRows = await db
                        .select({
                            id: accessReviewItem.id,
                            campaignId: accessReviewItem.campaignId,
                            campaignName: accessReviewCampaign.name,
                            campaignStatus: accessReviewCampaign.status,
                            subjectLabel: accessReviewItem.subjectLabel,
                            grantKind: accessReviewItem.grantKind,
                            grantRef: accessReviewItem.grantRef,
                            grantSnapshot: accessReviewItem.grantSnapshot,
                            decision: accessReviewItem.decision,
                            decidedBy: accessReviewItem.decidedBy,
                            decidedAt: accessReviewItem.decidedAt,
                            note: accessReviewItem.note,
                            appliedAt: accessReviewItem.appliedAt,
                            applyError: accessReviewItem.applyError,
                            createdAt: accessReviewItem.createdAt,
                        })
                        .from(accessReviewItem)
                        .innerJoin(
                            accessReviewCampaign,
                            eq(
                                accessReviewCampaign.id,
                                accessReviewItem.campaignId
                            )
                        )
                        .where(eq(accessReviewItem.subjectUserId, userId))
                        .orderBy(desc(accessReviewItem.createdAt))
                        .limit(MAX_DSAR_ROWS)
                    if (reviewRows.length === MAX_DSAR_ROWS) {
                        unavailable.push({
                            source: 'access-reviews',
                            reason: `The access-review history has more than ${String(MAX_DSAR_ROWS)} rows for this subject; only the newest ${String(MAX_DSAR_ROWS)} were collected.`,
                        })
                    }
                    reads.push({
                        source: 'access-reviews',
                        rows: reviewRows.map((row) => ({
                            ...row,
                            decidedAt: row.decidedAt?.toISOString() ?? null,
                            appliedAt: row.appliedAt?.toISOString() ?? null,
                            createdAt: row.createdAt.toISOString(),
                        })),
                    })
                }

                return { reads, unavailable }
            })
        })
    }

    dsarOwnership(
        userId: string
    ): ReturnType<ComplianceRepositoryShape['dsarOwnership']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async (db) => {
                const memberships = await db
                    .select({
                        organizationId: organizationMember.organizationId,
                        organizationName: organization.name,
                        role: organizationMember.role,
                    })
                    .from(organizationMember)
                    .innerJoin(
                        organization,
                        eq(organization.id, organizationMember.organizationId)
                    )
                    .where(eq(organizationMember.userId, userId))
                const soleOwnerOf: string[] = []
                for (const membership of memberships) {
                    if (membership.role !== 'owner') continue
                    const owners = await db
                        .select({ value: count() })
                        .from(organizationMember)
                        .where(
                            and(
                                eq(
                                    organizationMember.organizationId,
                                    membership.organizationId
                                ),
                                eq(organizationMember.role, 'owner')
                            )
                        )
                    if ((owners[0]?.value ?? 0) <= 1) {
                        soleOwnerOf.push(membership.organizationId)
                    }
                }
                return { memberships, soleOwnerOf }
            })
        })
    }

    dsarOpenReview(
        userId: string
    ): ReturnType<ComplianceRepositoryShape['dsarOpenReview']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async (db) => {
                const present =
                    (await tableExists(db, 'access_review_campaign')) &&
                    (await tableExists(db, 'access_review_item'))
                if (!present) {
                    return {
                        available: false as const,
                        open: false,
                        reason: 'access_review_campaign/access_review_item are not present in this database yet (migration 0138), so an open review cannot be ruled out.',
                    }
                }
                // A draft is included: its snapshot still holds the subject's
                // grant, and erasing under it would destroy review evidence.
                const rows = await db
                    .select({ id: accessReviewItem.id })
                    .from(accessReviewItem)
                    .innerJoin(
                        accessReviewCampaign,
                        eq(accessReviewCampaign.id, accessReviewItem.campaignId)
                    )
                    .where(
                        and(
                            eq(accessReviewItem.subjectUserId, userId),
                            inArray(accessReviewCampaign.status, [
                                'draft',
                                'active',
                            ])
                        )
                    )
                    .limit(1)
                return {
                    available: true as const,
                    open: rows.length > 0,
                    reason: null,
                }
            })
        })
    }
}

/** Does a table exist in the public schema? The guard every 0137/0138 read uses. */
async function tableExists(
    db: {
        readonly execute: (
            query: SQL
        ) => Promise<{ readonly rows: readonly unknown[] }>
    },
    table: string
): Promise<boolean> {
    const result = await db.execute(
        sql`SELECT to_regclass(${`public.${table}`}) AS present`
    )
    const row = (result.rows as readonly Record<string, unknown>[])[0]
    return typeof row?.present === 'string'
}

/**
 * PostgreSQL access for compliance evidence. The service owns the document
 * format and the signing; this owns the queries and the row shapes.
 */
export class ComplianceRepository extends Context.Service<
    ComplianceRepository,
    ComplianceRepositoryShape
>()('bff/ComplianceRepository') {
    static readonly live = ComplianceRepositoryImpl
}
