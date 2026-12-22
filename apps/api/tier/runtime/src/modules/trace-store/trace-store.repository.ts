import { and, eq, inArray, lt } from 'drizzle-orm'

import {
    otlpTraceIngestAudits,
    otlpTraceSpans,
} from '@deployer/schema/global/runtime/otlp-trace'
import type { GlobalDatabaseServiceShape } from '@deployer/shared/core/modules/database/services/global-database.service'

import type {
    ParsedTraceSpan,
    TraceIngestAuditInput,
    TraceStoreRepositoryShape,
} from './trace-store.rules'

/**
 * Drizzle implementation over the global Postgres runtime database service
 * (the same shape RuntimeLogsRepository uses). All writes are tenant-tagged by
 * the service from verified claims; this class never invents tenant values.
 */
export class TraceStoreDrizzleRepository implements TraceStoreRepositoryShape {
    constructor(private readonly databaseService: GlobalDatabaseServiceShape) {}

    async insertSpans(spans: readonly ParsedTraceSpan[]): Promise<number> {
        if (spans.length === 0) return 0
        const inserted = await this.databaseService.db
            .insert(otlpTraceSpans)
            .values(
                spans.map((span) => ({
                    organizationId: span.organizationId,
                    projectId: span.projectId,
                    serviceId: span.serviceId,
                    deploymentId: span.deploymentId,
                    environment: span.environment,
                    serviceName: span.serviceName,
                    resourceAttributes: span.resourceAttributes,
                    scopeName: span.scopeName,
                    scopeVersion: span.scopeVersion,
                    traceId: span.traceId,
                    spanId: span.spanId,
                    parentSpanId: span.parentSpanId,
                    name: span.name,
                    kind: span.kind,
                    startedAt: span.startedAt,
                    endedAt: span.endedAt,
                    status: span.status,
                    attributes: span.attributes,
                    events: span.events,
                    links: span.links,
                }))
            )
            .onConflictDoNothing({
                target: [
                    otlpTraceSpans.organizationId,
                    otlpTraceSpans.traceId,
                    otlpTraceSpans.spanId,
                ],
            })
            .returning({ id: otlpTraceSpans.id })
        return inserted.length
    }

    async insertAudit(audit: TraceIngestAuditInput): Promise<void> {
        await this.databaseService.db.insert(otlpTraceIngestAudits).values({
            organizationId: audit.organizationId,
            projectId: audit.projectId,
            serviceId: audit.serviceId,
            deploymentId: audit.deploymentId,
            outcome: audit.outcome,
            reason: audit.reason,
            spanCount: audit.spanCount,
            rejectedSpanCount: audit.rejectedSpanCount,
            receivedAt: audit.receivedAt,
        })
    }

    async pruneOlderThan(
        cutoff: Date,
        limit: number
    ): Promise<{ readonly spans: number; readonly audits: number }> {
        const boundedLimit = Math.min(
            10_000,
            Math.max(1, Number.isFinite(limit) ? Math.trunc(limit) : 1)
        )
        return this.databaseService.db.transaction(async (tx) => {
            const spanRows = await tx
                .delete(otlpTraceSpans)
                .where(
                    inArray(
                        otlpTraceSpans.id,
                        tx
                            .select({ id: otlpTraceSpans.id })
                            .from(otlpTraceSpans)
                            .where(lt(otlpTraceSpans.startedAt, cutoff))
                            .limit(boundedLimit)
                    )
                )
                .returning({ id: otlpTraceSpans.id })
            const auditRows = await tx
                .delete(otlpTraceIngestAudits)
                .where(
                    inArray(
                        otlpTraceIngestAudits.id,
                        tx
                            .select({ id: otlpTraceIngestAudits.id })
                            .from(otlpTraceIngestAudits)
                            .where(
                                and(
                                    lt(otlpTraceIngestAudits.receivedAt, cutoff)
                                )
                            )
                            .limit(boundedLimit)
                    )
                )
                .returning({ id: otlpTraceIngestAudits.id })
            return { spans: spanRows.length, audits: auditRows.length }
        })
    }
}
