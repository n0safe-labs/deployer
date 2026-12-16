import {
    and,
    asc,
    desc,
    eq,
    gte,
    ilike,
    inArray,
    lt,
    lte,
    or,
    sql,
} from 'drizzle-orm'

import { retentionPolicies } from '@deployer/schema/global/platform/retention'
import { requestEvents } from '@deployer/schema/global/runtime/index'
import { requestCaptures } from '@deployer/schema/global/runtime/logs'
import type { GlobalDatabaseServiceShape } from '@deployer/shared/core/modules/database/services/global-database.service'

import {
    requestPrunePlan,
    resolveRequestRetention,
    type RequestRetentionResolution,
    type StoredRequestRetentionPolicy,
} from '../requests.retention'
import {
    REQUEST_EVENT_MAX_ROWS,
    type ParsedRequestEvent,
    type RequestCaptureRecord,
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
        capture: null,
        // Callers that need the flag fill it from `captureIds` for the page they return.
        captured: false,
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
        if (filters.before !== undefined) {
            // Keyset paging, not OFFSET: new rows at the head must not shift the
            // page an operator is reading. The id tie-break keeps several events
            // sharing one instant from being skipped between pages.
            const older =
                filters.beforeId === undefined
                    ? lt(requestEvents.occurredAt, filters.before)
                    : or(
                          lt(requestEvents.occurredAt, filters.before),
                          and(
                              eq(requestEvents.occurredAt, filters.before),
                              lt(requestEvents.id, filters.beforeId)
                          )
                      )
            if (older !== undefined) conditions.push(older)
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

    /**
     * The live tail's read: matching events at or after `since`, oldest first.
     *
     * The stream advances its cursor to the newest row it emitted; a reconnect
     * passes that timestamp back so the only lines replayed are the ones written
     * in the same instant. The read is bounded; a denser burst is picked up by the
     * next tick rather than replayed as an unbounded batch.
     */
    async listEventsSince(
        filters: RequestEventFilters,
        since: Date,
        limit: number,
        signal?: AbortSignal
    ): Promise<readonly RequestEventRecord[]> {
        signal?.throwIfAborted()
        const conditions = [
            gte(requestEvents.occurredAt, since),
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
            .orderBy(asc(requestEvents.occurredAt), asc(requestEvents.id))
            .limit(Math.min(REQUEST_EVENT_MAX_ROWS, Math.max(1, limit)))
        signal?.throwIfAborted()
        return rows.map(toRecord)
    }

    /** The ids among `ids` that have a capture row; the list marks `captured` from this. */
    async captureIds(
        ids: readonly string[],
        signal?: AbortSignal
    ): Promise<ReadonlySet<string>> {
        if (ids.length === 0) return new Set()
        signal?.throwIfAborted()
        const rows = await this.databaseService.db
            .select({ eventId: requestCaptures.eventId })
            .from(requestCaptures)
            .where(inArray(requestCaptures.eventId, [...ids]))
        signal?.throwIfAborted()
        return new Set(rows.map((row) => row.eventId))
    }

    /**
     * Persist the optional captures attached to freshly parsed events.
     *
     * Events are written first, so their ids exist. The fingerprints are resolved
     * in one query and each capture is inserted with `onConflictDoNothing`: a
     * replayed access-log range updates nothing and never duplicates a capture.
     */
    async recordCaptures(
        events: readonly ParsedRequestEvent[]
    ): Promise<number> {
        const withCapture = events.filter(
            (
                event
            ): event is ParsedRequestEvent & {
                capture: NonNullable<ParsedRequestEvent['capture']>
            } => event.capture !== null
        )
        if (withCapture.length === 0) return 0
        const rows = await this.databaseService.db
            .select({
                id: requestEvents.id,
                fingerprint: requestEvents.fingerprint,
            })
            .from(requestEvents)
            .where(
                inArray(
                    requestEvents.fingerprint,
                    withCapture.map((event) => event.fingerprint)
                )
            )
        const idByFingerprint = new Map(
            rows.map((row) => [row.fingerprint, row.id])
        )
        const values = withCapture.flatMap((event) => {
            const eventId = idByFingerprint.get(event.fingerprint)
            if (eventId === undefined) return []
            return [
                {
                    eventId,
                    requestHeaders: event.capture.requestHeaders,
                    responseHeaders: event.capture.responseHeaders,
                    requestBody: event.capture.requestBody,
                    responseBody: event.capture.responseBody,
                    truncated: event.capture.truncated,
                },
            ]
        })
        if (values.length === 0) return 0
        const inserted = await this.databaseService.db
            .insert(requestCaptures)
            .values(values)
            .onConflictDoNothing({ target: requestCaptures.eventId })
            .returning({ eventId: requestCaptures.eventId })
        return inserted.length
    }

    /** One event by id, for the detail drawer. */
    async findEvent(
        id: string,
        signal?: AbortSignal
    ): Promise<RequestEventRecord | null> {
        signal?.throwIfAborted()
        const rows = await this.databaseService.db
            .select()
            .from(requestEvents)
            .where(eq(requestEvents.id, id))
            .limit(1)
        signal?.throwIfAborted()
        const row = rows[0]
        return row === undefined ? null : toRecord(row)
    }

    /** One event's stored capture, or null when the log carried none. */
    async findCapture(
        eventId: string,
        signal?: AbortSignal
    ): Promise<RequestCaptureRecord | null> {
        signal?.throwIfAborted()
        const rows = await this.databaseService.db
            .select()
            .from(requestCaptures)
            .where(eq(requestCaptures.eventId, eventId))
            .limit(1)
        signal?.throwIfAborted()
        const row = rows[0]
        if (row === undefined) return null
        return {
            eventId: row.eventId,
            requestHeaders: row.requestHeaders ?? null,
            responseHeaders: row.responseHeaders ?? null,
            requestBody: row.requestBody ?? null,
            responseBody: row.responseBody ?? null,
            truncated: row.truncated,
            capturedAt: row.capturedAt,
        }
    }

    async recordEvents(events: readonly ParsedRequestEvent[]): Promise<number> {
        if (events.length === 0) return 0
        const rows = await this.databaseService.db
            .insert(requestEvents)
            .values(events.map(toRow))
            // A replayed log range is the same request, not a second one.
            .onConflictDoNothing({ target: requestEvents.fingerprint })
            .returning({ id: requestEvents.id })
        // The capture is optional and lives in its own table; writing it here keeps
        // the collector free of a second ordering rule.
        await this.recordCaptures(events)
        return rows.length
    }

    /**
     * The stored `request_events` policy row, or null when no row exists.
     *
     * A read failure throws: the caller catches it, logs a warning and skips
     * deletion instead of guessing a window. A silent null would look like
     * "no policy", which is a different fact.
     */
    async readRetentionPolicy(): Promise<StoredRequestRetentionPolicy | null> {
        const rows = await this.databaseService.db
            .select({
                enabled: retentionPolicies.enabled,
                retentionDays: retentionPolicies.retentionDays,
                retentionHours: retentionPolicies.retentionHours,
                maxRows: retentionPolicies.maxRows,
            })
            .from(retentionPolicies)
            .where(eq(retentionPolicies.scope, 'request_events'))
            .limit(1)
        return rows[0] ?? null
    }

    async prune(
        now: Date,
        resolution?: RequestRetentionResolution
    ): Promise<void> {
        const effective =
            resolution ??
            resolveRequestRetention(await this.readRetentionPolicy())
        const plan = requestPrunePlan(now, effective)
        // Disabled/unusable policies park every delete, including the row cap.
        if (!plan.enabled || plan.cutoff === null) return
        await this.databaseService.db
            .delete(requestEvents)
            .where(lt(requestEvents.occurredAt, plan.cutoff))
        // Keep the newest N rows. The subquery is bounded by the table cap, and
        // the unique fingerprint already makes the store a set.
        await this.databaseService.db.delete(requestEvents).where(sql`${
            requestEvents.id
        } IN (
            SELECT "id" FROM "request_events"
            ORDER BY "occurred_at" DESC, "id" DESC
            OFFSET ${plan.maxRows}
        )`)
    }
}
