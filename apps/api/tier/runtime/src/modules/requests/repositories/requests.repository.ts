import { and, desc, eq, gte, ilike, lt, lte, sql } from 'drizzle-orm'

import { requestEvents } from '@deployer/nest-schema/global/runtime/index'
import type { GlobalDatabaseServiceShape } from '@deployer/shared/core/modules/database/services/global-database.service'

import { retentionCutoff } from '../requests.retention'
import {
    REQUEST_EVENT_MAX_ROWS,
    type ParsedRequestEvent,
    type RequestEventFilters,
    type RequestEventRecord,
    type RequestsStatusClass,
} from '../requests.types'

import type { RequestsRepositoryShape } from '../requests.ports'

/** A literal `%`/`_` in a user filter is not a wildcard. */
function escapeLike(value: string): string {
    return value.replace(/[\\%_]/g, '\\$&')
}

function statusClassRange(statusClass: RequestsStatusClass): {
    from: number
    toExclusive: number
} {
    const start = Number(statusClass.slice(0, 1)) * 100
    return { from: start, toExclusive: start + 100 }
}

function toRecord(row: typeof requestEvents.$inferSelect): RequestEventRecord {
    return {
        id: row.id,
        occurredAt: row.occurredAt,
        method: row.method,
        host: row.host,
        path: row.path,
        status: row.status,
        statusClass: row.statusClass as RequestsStatusClass,
        durationMs: row.durationMs,
        bytes: row.bytes,
        clientAddress: row.clientAddress,
        userAgent: row.userAgent,
        router: row.router,
        service: row.service,
        entryPoint: row.entryPoint,
        requestId: row.requestId,
    }
}

function toRow(event: ParsedRequestEvent): typeof requestEvents.$inferInsert {
    return {
        occurredAt: event.occurredAt,
        fingerprint: event.fingerprint,
        method: event.method,
        host: event.host,
        path: event.path,
        status: event.status,
        statusClass: event.statusClass,
        durationMs: event.durationMs,
        bytes: event.bytes,
        clientAddress: event.clientAddress,
        userAgent: event.userAgent,
        router: event.router,
        service: event.service,
        entryPoint: event.entryPoint,
        requestId: event.requestId,
    }
}

/**
 * Drizzle access for the request store. No rule lives here: the parser decides
 * what a line means, the aggregator decides what a figure means, and this class
 * only persists and reads those values.
 */
export class RequestsRepository implements RequestsRepositoryShape {
    constructor(private readonly databaseService: GlobalDatabaseServiceShape) {}

    async listEvents(
        filters: RequestEventFilters,
        limit: number,
        signal?: AbortSignal
    ): Promise<readonly RequestEventRecord[]> {
        // node-postgres cannot abort an in-flight query (Drizzle has no
        // per-query AbortSignal), so the guards only stop a query from
        // starting after interruption and drop a result that resolved after it.
        signal?.throwIfAborted()
        const conditions = [
            gte(requestEvents.occurredAt, filters.from),
            lte(requestEvents.occurredAt, filters.to),
        ]
        if (filters.host !== undefined) {
            conditions.push(
                eq(
                    sql`lower(${requestEvents.host})`,
                    filters.host.toLowerCase()
                )
            )
        }
        if (filters.path !== undefined) {
            conditions.push(
                ilike(requestEvents.path, `%${escapeLike(filters.path)}%`)
            )
        }
        if (filters.method !== undefined) {
            conditions.push(
                eq(requestEvents.method, filters.method.toUpperCase())
            )
        }
        if (filters.status !== undefined) {
            conditions.push(eq(requestEvents.status, filters.status))
        }
        if (filters.statusClass !== undefined) {
            const range = statusClassRange(filters.statusClass)
            conditions.push(gte(requestEvents.status, range.from))
            conditions.push(lt(requestEvents.status, range.toExclusive))
        }
        if (filters.service !== undefined) {
            conditions.push(
                eq(
                    sql`lower(${requestEvents.service})`,
                    filters.service.toLowerCase()
                )
            )
        }
        if (filters.router !== undefined) {
            conditions.push(
                eq(
                    sql`lower(${requestEvents.router})`,
                    filters.router.toLowerCase()
                )
            )
        }

        const rows = await this.databaseService.db
            .select()
            .from(requestEvents)
            .where(and(...conditions))
            .orderBy(desc(requestEvents.occurredAt), desc(requestEvents.id))
            .limit(Math.min(REQUEST_EVENT_MAX_ROWS + 1, Math.max(1, limit)))
        signal?.throwIfAborted()
        return rows.map(toRecord)
    }

    async latestOccurredAt(signal?: AbortSignal): Promise<Date | null> {
        // Same driver limitation as `listEvents`: the guard drops a result
        // that resolved after the caller was interrupted.
        signal?.throwIfAborted()
        const rows = await this.databaseService.db
            .select({ occurredAt: requestEvents.occurredAt })
            .from(requestEvents)
            .orderBy(desc(requestEvents.occurredAt))
            .limit(1)
        signal?.throwIfAborted()
        return rows[0]?.occurredAt ?? null
    }

    async recordEvents(events: readonly ParsedRequestEvent[]): Promise<number> {
        if (events.length === 0) return 0
        const rows = await this.databaseService.db
            .insert(requestEvents)
            .values(events.map(toRow))
            // A replayed log range is the same request, not a second one.
            .onConflictDoNothing({ target: requestEvents.fingerprint })
            .returning({ id: requestEvents.id })
        return rows.length
    }

    async prune(now: Date): Promise<void> {
        await this.databaseService.db
            .delete(requestEvents)
            .where(lt(requestEvents.occurredAt, retentionCutoff(now)))
        // Keep the newest N rows. The subquery is bounded by the table cap, and
        // the unique fingerprint already makes the store a set.
        await this.databaseService.db.delete(requestEvents).where(sql`${
            requestEvents.id
        } IN (
            SELECT "id" FROM "request_events"
            ORDER BY "occurred_at" DESC, "id" DESC
            OFFSET ${REQUEST_EVENT_MAX_ROWS}
        )`)
    }
}
