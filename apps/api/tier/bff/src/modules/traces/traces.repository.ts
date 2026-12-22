import { and, asc, desc, eq, gte, inArray, lte, or, sql } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import type { TracesSummary } from '@deployer/bff-contracts/modules/traces/traces'
import { otlpTraceSpans } from '@deployer/schema/global/runtime/otlp-trace'
import {
    DatabasePort,
    storage,
    type StorageFailure,
} from '@deployer/shared/core/modules/database/storage'
import { currentOrganizationId } from '@deployer/shared/core/modules/tenant/tenant-context'

import {
    buildTraceDetail,
    summarizeStoredTrace,
    type StoredTraceSpan,
    type TraceSearchFilters,
} from './traces.rules'

export type TracesRepositoryShape = {
    readonly checkStore: () => Effect.Effect<void, StorageFailure, DatabasePort>
    readonly search: (filters: TraceSearchFilters) => Effect.Effect<
        {
            readonly traces: readonly TracesSummary[]
            readonly truncated: boolean
        },
        StorageFailure,
        DatabasePort
    >
    readonly get: (
        traceId: string
    ) => Effect.Effect<readonly StoredTraceSpan[], StorageFailure, DatabasePort>
}

const SPAN_COLUMNS = {
    traceId: otlpTraceSpans.traceId,
    spanId: otlpTraceSpans.spanId,
    parentSpanId: otlpTraceSpans.parentSpanId,
    name: otlpTraceSpans.name,
    serviceName: otlpTraceSpans.serviceName,
    kind: otlpTraceSpans.kind,
    status: otlpTraceSpans.status,
    startedAt: otlpTraceSpans.startedAt,
    endedAt: otlpTraceSpans.endedAt,
    attributes: otlpTraceSpans.attributes,
    resourceAttributes: otlpTraceSpans.resourceAttributes,
} as const

function toStoredSpan(row: {
    readonly traceId: string
    readonly spanId: string
    readonly parentSpanId: string | null
    readonly name: string
    readonly serviceName: string
    readonly kind: string
    readonly status: string
    readonly startedAt: Date
    readonly endedAt: Date
    readonly attributes: Record<string, string>
    readonly resourceAttributes: Record<string, string>
}): StoredTraceSpan {
    return {
        traceId: row.traceId,
        spanId: row.spanId,
        parentSpanId: row.parentSpanId,
        name: row.name,
        serviceName: row.serviceName,
        kind: row.kind as StoredTraceSpan['kind'],
        status: row.status as StoredTraceSpan['status'],
        startedAt: row.startedAt,
        endedAt: row.endedAt,
        attributes: row.attributes,
        resourceAttributes: row.resourceAttributes,
    }
}

/**
 * Tenant-scoped read repository over `otlp_trace_spans`.
 *
 * `currentOrganizationId()` is read inside every method so the active tenant
 * context (`runWithTenant` in specs/requests) is the sole organization boundary;
 * no caller-supplied organization id exists on the contract.
 */
export class TracesRepository extends Context.Service<
    TracesRepository,
    TracesRepositoryShape
>()('bff/TracesRepository') {
    static readonly live = class TracesRepositoryImpl implements TracesRepositoryShape {
        checkStore(): ReturnType<TracesRepositoryShape['checkStore']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    await db
                        .select({ id: otlpTraceSpans.id })
                        .from(otlpTraceSpans)
                        .limit(1)
                })
            })
        }

        search(
            filters: TraceSearchFilters
        ): ReturnType<TracesRepositoryShape['search']> {
            const organizationId = currentOrganizationId()
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const conditions = [
                        eq(otlpTraceSpans.organizationId, organizationId),
                    ]
                    if (filters.service !== null) {
                        conditions.push(
                            eq(otlpTraceSpans.serviceName, filters.service)
                        )
                    }
                    if (filters.serviceId !== null) {
                        conditions.push(
                            eq(otlpTraceSpans.serviceId, filters.serviceId)
                        )
                    }
                    if (filters.projectId !== null) {
                        conditions.push(
                            eq(otlpTraceSpans.projectId, filters.projectId)
                        )
                    }
                    if (filters.status !== null) {
                        conditions.push(
                            eq(otlpTraceSpans.status, filters.status)
                        )
                    }
                    if (filters.traceId !== null) {
                        conditions.push(
                            eq(otlpTraceSpans.traceId, filters.traceId)
                        )
                    }
                    if (filters.attributeKey !== null) {
                        if (filters.attributeValue !== null) {
                            const containment = JSON.stringify({
                                [filters.attributeKey]: filters.attributeValue,
                            })
                            conditions.push(
                                or(
                                    sql`${otlpTraceSpans.attributes} @> ${containment}::jsonb`,
                                    sql`${otlpTraceSpans.resourceAttributes} @> ${containment}::jsonb`
                                ) ?? sql`false`
                            )
                        } else {
                            conditions.push(
                                sql`(jsonb_exists(${otlpTraceSpans.attributes}, ${filters.attributeKey}) OR jsonb_exists(${otlpTraceSpans.resourceAttributes}, ${filters.attributeKey}))`
                            )
                        }
                    }
                    conditions.push(gte(otlpTraceSpans.startedAt, filters.from))
                    conditions.push(lte(otlpTraceSpans.startedAt, filters.to))

                    const candidateRows = await db
                        .select({ traceId: otlpTraceSpans.traceId })
                        .from(otlpTraceSpans)
                        .where(and(...conditions))
                        .groupBy(otlpTraceSpans.traceId)
                        .orderBy(desc(sql`max(${otlpTraceSpans.startedAt})`))
                        .limit(filters.limit + 1)
                    const truncated = candidateRows.length > filters.limit
                    const traceIds = candidateRows
                        .slice(0, filters.limit)
                        .map((row) => row.traceId)
                    if (traceIds.length === 0) {
                        return { traces: [], truncated: false }
                    }
                    const spanRows = await db
                        .select(SPAN_COLUMNS)
                        .from(otlpTraceSpans)
                        .where(
                            and(
                                eq(
                                    otlpTraceSpans.organizationId,
                                    organizationId
                                ),
                                inArray(otlpTraceSpans.traceId, traceIds)
                            )
                        )
                        .orderBy(
                            asc(otlpTraceSpans.startedAt),
                            asc(otlpTraceSpans.spanId)
                        )
                    const byTrace = new Map<string, StoredTraceSpan[]>()
                    for (const row of spanRows) {
                        const span = toStoredSpan(row)
                        const existing = byTrace.get(span.traceId)
                        if (existing === undefined)
                            byTrace.set(span.traceId, [span])
                        else existing.push(span)
                    }
                    const traces = traceIds.map((traceId) =>
                        summarizeStoredTrace(
                            traceId,
                            byTrace.get(traceId) ?? []
                        )
                    )
                    return { traces, truncated }
                })
            })
        }

        get(traceId: string): ReturnType<TracesRepositoryShape['get']> {
            const organizationId = currentOrganizationId()
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const rows = await db
                        .select(SPAN_COLUMNS)
                        .from(otlpTraceSpans)
                        .where(
                            and(
                                eq(
                                    otlpTraceSpans.organizationId,
                                    organizationId
                                ),
                                eq(otlpTraceSpans.traceId, traceId)
                            )
                        )
                        .orderBy(
                            asc(otlpTraceSpans.startedAt),
                            asc(otlpTraceSpans.spanId)
                        )
                    return rows.map(toStoredSpan)
                })
            })
        }
    }
}

export { buildTraceDetail }
