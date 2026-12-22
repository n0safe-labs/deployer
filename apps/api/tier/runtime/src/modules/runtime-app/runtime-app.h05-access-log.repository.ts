import { and, eq, gte, isNull, lte, or, sql } from 'drizzle-orm'
import { Context } from 'effect'

import type { AccessLogSource } from '@deployer/runtime-app-contracts/modules/access-log/index'
import { requestEvents } from '@deployer/schema/global/runtime/request-events'
import {
    runtimeAccessLogSourceRuns,
    runtimeAccessLogSourceState,
    type AccessLogSourceRunStatus,
} from '@deployer/schema/global/runtime/runtime-app-h05-access-log'
import type { GlobalDatabaseServiceShape } from '@deployer/shared/core/modules/database/services/global-database.service'

import type { AccessLogNormalizedEvent } from './runtime-app.h05-access-log.rules'

export type RuntimeAccessLogSourceStateRecord = {
    readonly source: AccessLogSource
    readonly enabled: boolean
    readonly lastRunAt: Date | null
    readonly lastSuccessAt: Date | null
    readonly lastError: string | null
    readonly refusalReason: string | null
    readonly dependency: string | null
    readonly manualPath: string | null
    readonly cursor: Record<string, unknown> | null
    readonly leaseOwner: string | null
    readonly leaseExpiresAt: Date | null
    readonly updatedAt: Date
}

export type RuntimeAccessLogSourceStateSave = {
    readonly source: AccessLogSource
    readonly enabled: boolean
    readonly lastRunAt: Date | null
    readonly lastSuccessAt: Date | null
    readonly lastError: string | null
    readonly refusalReason: string | null
    readonly dependency: string | null
    readonly manualPath: string | null
    readonly cursor: Record<string, unknown> | null
    readonly now: Date
}

export type RuntimeAccessLogSourceRunInsert = {
    readonly source: AccessLogSource
    readonly startedAt: Date
    readonly finishedAt: Date | null
    readonly status: AccessLogSourceRunStatus
    readonly parsed: number
    readonly persisted: number
    readonly skipped: number
    readonly malformed: number
    readonly error: string | null
    readonly refusalReason: string | null
    readonly dependency: string | null
    readonly manualPath: string | null
}

export type RuntimeAccessLogSourceRunRecord =
    RuntimeAccessLogSourceRunInsert & {
        readonly id: string
        readonly createdAt: Date
    }

export type RuntimeAccessLogEventInsert = {
    readonly source: AccessLogSource
    readonly occurredAt: Date
    readonly fingerprint: string
    readonly method: string
    readonly host: string
    readonly path: string
    readonly status: number
    readonly statusClass: string
    readonly durationMs: number | null
    readonly bytes: number | null
    readonly clientAddress: string | null
    readonly userAgent: string | null
    readonly router: string | null
    readonly service: string | null
    readonly entryPoint: string | null
    readonly requestId: string | null
}

export type RuntimeAccessLogRepositoryShape = {
    readonly insertEvents: (
        events: readonly RuntimeAccessLogEventInsert[]
    ) => Promise<number>
    readonly listSourceStates: () => Promise<
        RuntimeAccessLogSourceStateRecord[]
    >
    readonly getSourceState: (
        source: AccessLogSource
    ) => Promise<RuntimeAccessLogSourceStateRecord | null>
    readonly claimSourceLease: (input: {
        readonly source: AccessLogSource
        readonly owner: string
        readonly now: Date
        readonly leaseMs: number
    }) => Promise<boolean>
    readonly releaseSourceLease: (input: {
        readonly source: AccessLogSource
        readonly owner: string
        readonly now: Date
    }) => Promise<void>
    readonly saveSourceState: (
        input: RuntimeAccessLogSourceStateSave
    ) => Promise<void>
    readonly insertSourceRun: (
        input: RuntimeAccessLogSourceRunInsert
    ) => Promise<RuntimeAccessLogSourceRunRecord>
    readonly countEventsBySource: (
        from?: Date,
        to?: Date
    ) => Promise<Partial<Record<AccessLogSource, number>>>
}

function eventRow(
    event: AccessLogNormalizedEvent
): RuntimeAccessLogEventInsert {
    return {
        source: event.source,
        occurredAt: event.occurredAt,
        fingerprint: event.fingerprint,
        method: event.method,
        host: event.hostname,
        path: event.path,
        status: event.status,
        statusClass: event.statusClass,
        durationMs: event.durationMs,
        bytes: event.bytes,
        clientAddress: event.clientAddress,
        userAgent: null,
        router: event.router,
        service: event.service ?? event.upstream,
        entryPoint: event.entryPoint,
        requestId: event.requestId,
    }
}

export function accessLogEventToInsert(
    event: AccessLogNormalizedEvent
): RuntimeAccessLogEventInsert {
    return eventRow(event)
}

function mapStateRow(
    row: typeof runtimeAccessLogSourceState.$inferSelect
): RuntimeAccessLogSourceStateRecord {
    return {
        source: row.source,
        enabled: row.enabled,
        lastRunAt: row.lastRunAt,
        lastSuccessAt: row.lastSuccessAt,
        lastError: row.lastError,
        refusalReason: row.refusalReason,
        dependency: row.dependency,
        manualPath: row.manualPath,
        cursor: row.cursor ?? null,
        leaseOwner: row.leaseOwner,
        leaseExpiresAt: row.leaseExpiresAt,
        updatedAt: row.updatedAt,
    }
}

function mapRunRow(
    row: typeof runtimeAccessLogSourceRuns.$inferSelect
): RuntimeAccessLogSourceRunRecord {
    return {
        id: row.id,
        source: row.source,
        startedAt: row.startedAt,
        finishedAt: row.finishedAt,
        status: row.status,
        parsed: row.parsed,
        persisted: row.persisted,
        skipped: row.skipped,
        malformed: row.malformed,
        error: row.error,
        refusalReason: row.refusalReason,
        dependency: row.dependency,
        manualPath: row.manualPath,
        createdAt: row.createdAt,
    }
}

export class RuntimeAccessLogRepository extends Context.Service<
    RuntimeAccessLogRepository,
    RuntimeAccessLogRepositoryShape
>()('runtime/RuntimeAccessLogRepository') {
    static readonly live = class RuntimeAccessLogRepositoryImpl implements RuntimeAccessLogRepositoryShape {
        constructor(
            private readonly databaseService: GlobalDatabaseServiceShape
        ) {}

        private get db() {
            return this.databaseService.db
        }

        private async ensureState(source: AccessLogSource): Promise<void> {
            await this.db
                .insert(runtimeAccessLogSourceState)
                .values({ source, enabled: true })
                .onConflictDoNothing()
        }

        async insertEvents(
            events: readonly RuntimeAccessLogEventInsert[]
        ): Promise<number> {
            if (events.length === 0) return 0
            const rows = await this.db
                .insert(requestEvents)
                .values(events.map((event) => ({ ...event })))
                .onConflictDoNothing({ target: requestEvents.fingerprint })
                .returning({ id: requestEvents.id })
            return rows.length
        }

        async listSourceStates(): Promise<RuntimeAccessLogSourceStateRecord[]> {
            const rows = await this.db
                .select()
                .from(runtimeAccessLogSourceState)
            return rows.map(mapStateRow)
        }

        async getSourceState(
            source: AccessLogSource
        ): Promise<RuntimeAccessLogSourceStateRecord | null> {
            const rows = await this.db
                .select()
                .from(runtimeAccessLogSourceState)
                .where(eq(runtimeAccessLogSourceState.source, source))
                .limit(1)
            return rows[0] === undefined ? null : mapStateRow(rows[0])
        }

        async claimSourceLease(input: {
            readonly source: AccessLogSource
            readonly owner: string
            readonly now: Date
            readonly leaseMs: number
        }): Promise<boolean> {
            await this.ensureState(input.source)
            const expiresAt = new Date(input.now.getTime() + input.leaseMs)
            const rows = await this.db
                .update(runtimeAccessLogSourceState)
                .set({
                    leaseOwner: input.owner,
                    leaseExpiresAt: expiresAt,
                    updatedAt: input.now,
                })
                .where(
                    and(
                        eq(runtimeAccessLogSourceState.source, input.source),
                        or(
                            isNull(runtimeAccessLogSourceState.leaseOwner),
                            isNull(runtimeAccessLogSourceState.leaseExpiresAt),
                            lte(
                                runtimeAccessLogSourceState.leaseExpiresAt,
                                input.now
                            )
                        )
                    )
                )
                .returning({ source: runtimeAccessLogSourceState.source })
            return rows.length > 0
        }

        async releaseSourceLease(input: {
            readonly source: AccessLogSource
            readonly owner: string
            readonly now: Date
        }): Promise<void> {
            await this.db
                .update(runtimeAccessLogSourceState)
                .set({
                    leaseOwner: null,
                    leaseExpiresAt: null,
                    updatedAt: input.now,
                })
                .where(
                    and(
                        eq(runtimeAccessLogSourceState.source, input.source),
                        eq(runtimeAccessLogSourceState.leaseOwner, input.owner)
                    )
                )
        }

        async saveSourceState(
            input: RuntimeAccessLogSourceStateSave
        ): Promise<void> {
            await this.ensureState(input.source)
            await this.db
                .update(runtimeAccessLogSourceState)
                .set({
                    enabled: input.enabled,
                    lastRunAt: input.lastRunAt,
                    lastSuccessAt: input.lastSuccessAt,
                    lastError: input.lastError,
                    refusalReason: input.refusalReason,
                    dependency: input.dependency,
                    manualPath: input.manualPath,
                    cursor: input.cursor,
                    updatedAt: input.now,
                })
                .where(eq(runtimeAccessLogSourceState.source, input.source))
        }

        async insertSourceRun(
            input: RuntimeAccessLogSourceRunInsert
        ): Promise<RuntimeAccessLogSourceRunRecord> {
            const rows = await this.db
                .insert(runtimeAccessLogSourceRuns)
                .values({ ...input })
                .returning()
            const row = rows[0]
            if (row === undefined) {
                throw new Error('access-log source run insert returned no row')
            }
            return mapRunRow(row)
        }

        async countEventsBySource(
            from?: Date,
            to?: Date
        ): Promise<Partial<Record<AccessLogSource, number>>> {
            const clauses = [
                ...(from === undefined
                    ? []
                    : [gte(requestEvents.occurredAt, from)]),
                ...(to === undefined
                    ? []
                    : [lte(requestEvents.occurredAt, to)]),
            ]
            const rows = await this.db
                .select({
                    source: requestEvents.source,
                    count: sql<number>`count(*)::int`,
                })
                .from(requestEvents)
                .where(clauses.length === 0 ? undefined : and(...clauses))
                .groupBy(requestEvents.source)
            const counts: Partial<Record<AccessLogSource, number>> = {}
            for (const row of rows) {
                if (
                    row.source === 'traefik' ||
                    row.source === 'docker' ||
                    row.source === 'kubernetes' ||
                    row.source === 'nomad'
                ) {
                    counts[row.source] =
                        typeof row.count === 'number'
                            ? row.count
                            : Number(row.count)
                }
            }
            return counts
        }
    }
}
