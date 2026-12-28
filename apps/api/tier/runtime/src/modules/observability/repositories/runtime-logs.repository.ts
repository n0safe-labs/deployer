import {
    and,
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
import { Effect } from 'effect'

import { runtimeLogs } from '@deployer/schema/global/runtime/logs'
import { retentionPolicies } from '@deployer/schema/global/platform/retention'
import type { LogsExplorerQuery } from '@deployer/runtime-contracts/modules/logs'
import type { RuntimeLogsQuery } from '@deployer/runtime-contracts/modules/observability/index'
import {
    storage,
    type DatabaseShape,
} from '@deployer/shared/core/modules/database/storage'
import type { PlatformControlStoreShape } from '@deployer/shared/core/modules/platform-control/platform-control.store'

import {
    runtimeLogRetentionCutoffFor,
    type ParsedRuntimeLog,
    type RuntimeLogRetentionPolicy,
    type StoredRuntimeLogPolicy,
} from '../logs.parse'
import type { RuntimeLogsRepositoryShape } from '../logs.ports'

import type { RuntimeLogRecord } from '../logs.ports'

function escapeLike(value: string): string {
    return value.replace(/[\\%_]/g, '\\$&')
}

function toRecord(row: typeof runtimeLogs.$inferSelect): RuntimeLogRecord {
    return {
        id: row.id,
        containerId: row.containerId,
        containerName: row.containerName,
        serviceId: row.serviceId,
        projectId: row.projectId,
        deploymentId: row.deploymentId,
        environment: row.environment,
        stream: row.stream as RuntimeLogRecord['stream'],
        level: row.level as RuntimeLogRecord['level'],
        message: row.message,
        occurredAt: row.occurredAt,
    }
}

/**
 * Drizzle access for the persisted log store.
 *
 * No inference lives here: the parser classifies a line, the collector decides the
 * retention window, and this class only applies the SQL predicate and the bounded
 * page shape.
 */
export class RuntimeLogsRepository implements RuntimeLogsRepositoryShape {
    constructor(
        private readonly databaseService: DatabaseShape,
        private readonly platform: PlatformControlStoreShape | undefined,
        private readonly platformDatabase: DatabaseShape
    ) {}

    /** Newest page of one service's lines, newest last so the screen appends naturally. */
    page(
        query: RuntimeLogsQuery
    ): ReturnType<RuntimeLogsRepositoryShape['page']> {
        return storage(this.databaseService, (db) => {
            const conditions = [eq(runtimeLogs.serviceId, query.serviceId)]
            if (query.deploymentId !== undefined) {
                conditions.push(
                    eq(runtimeLogs.deploymentId, query.deploymentId)
                )
            }
            if (query.environment !== undefined) {
                conditions.push(
                    eq(runtimeLogs.environment, query.environment)
                )
            }
            if (query.containers !== undefined && query.containers.length > 0) {
                const wanted = query.containers.map((value) =>
                    value.toLowerCase()
                )
                conditions.push(
                    or(
                        inArray(sql`lower(${runtimeLogs.containerId})`, wanted),
                        inArray(
                            sql`lower(${runtimeLogs.containerName})`,
                            wanted
                        )
                    ) ?? sql`false`
                )
            }
            if (query.levels !== undefined && query.levels.length > 0) {
                conditions.push(
                    inArray(runtimeLogs.level, [...query.levels])
                )
            }
            if (query.search !== undefined) {
                conditions.push(
                    ilike(runtimeLogs.message, `%${escapeLike(query.search)}%`)
                )
            }
            if (query.since !== undefined) {
                conditions.push(
                    gte(runtimeLogs.occurredAt, query.since)
                )
            }
            if (query.until !== undefined) {
                conditions.push(
                    lte(runtimeLogs.occurredAt, query.until)
                )
            }
            if (query.before !== undefined) {
                conditions.push(
                    lt(runtimeLogs.occurredAt, query.before)
                )
            }

            return db
                .select()
                .from(runtimeLogs)
                .where(and(...conditions))
                .orderBy(desc(runtimeLogs.occurredAt), desc(runtimeLogs.id))
                .limit(query.limit + 1)
        }).pipe(
            Effect.map((rows) => {
                const truncated = rows.length > query.limit
                const page = truncated ? rows.slice(0, query.limit) : rows
                return {
                    lines: page.map(toRecord).reverse(),
                    truncated,
                }
            })
        )
    }

    /**
     * One newest-first page across the services the BFF resolved as visible.
     *
     * The service-id list is the authorization boundary the BFF already applied;
     * every other predicate is a screen filter. `projectId` stays an optional
     * narrowing label so a project-scoped screen can ask for one project without
     * trusting the runtime to know membership.
     */
    explore(
        query: LogsExplorerQuery
    ): ReturnType<RuntimeLogsRepositoryShape['explore']> {
        return storage(this.databaseService, (db) => {
            const conditions = [
                inArray(runtimeLogs.serviceId, [...query.serviceIds]),
            ]
            if (query.projectId !== undefined) {
                conditions.push(
                    eq(runtimeLogs.projectId, query.projectId)
                )
            }
            if (query.deploymentId !== undefined) {
                conditions.push(
                    eq(runtimeLogs.deploymentId, query.deploymentId)
                )
            }
            if (query.environment !== undefined) {
                conditions.push(
                    eq(runtimeLogs.environment, query.environment)
                )
            }
            if (query.streams !== undefined && query.streams.length > 0) {
                conditions.push(
                    inArray(runtimeLogs.stream, [...query.streams])
                )
            }
            if (query.levels !== undefined && query.levels.length > 0) {
                conditions.push(
                    inArray(runtimeLogs.level, [...query.levels])
                )
            }
            if (query.search !== undefined) {
                conditions.push(
                    ilike(runtimeLogs.message, `%${escapeLike(query.search)}%`)
                )
            }
            if (query.since !== undefined) {
                conditions.push(
                    gte(runtimeLogs.occurredAt, query.since)
                )
            }
            if (query.until !== undefined) {
                conditions.push(
                    lte(runtimeLogs.occurredAt, query.until)
                )
            }
            if (query.before !== undefined) {
                conditions.push(
                    lt(runtimeLogs.occurredAt, query.before)
                )
            }

            return db
                .select()
                .from(runtimeLogs)
                .where(and(...conditions))
                .orderBy(desc(runtimeLogs.occurredAt), desc(runtimeLogs.id))
                .limit(query.limit + 1)
        }).pipe(
            Effect.map((rows) => {
                const truncated = rows.length > query.limit
                const page = truncated ? rows.slice(0, query.limit) : rows
                return {
                    lines: page.map(toRecord).reverse(),
                    truncated,
                }
            })
        )
    }

    /** The newest persisted instant per container, so a restart resumes instead of re-reading. */
    latestByContainer(
        containerIds: readonly string[]
    ): ReturnType<RuntimeLogsRepositoryShape['latestByContainer']> {
        if (containerIds.length === 0) {
            return Effect.succeed(new Map<string, Date>())
        }
        return storage(this.databaseService, (db) =>
            db
                .select({
                    containerId: runtimeLogs.containerId,
                    occurredAt: sql<Date>`max(${runtimeLogs.occurredAt})`,
                })
                .from(runtimeLogs)
                .where(inArray(runtimeLogs.containerId, [...containerIds]))
                .groupBy(runtimeLogs.containerId)
        ).pipe(
            Effect.map((rows) => {
                const latest = new Map<string, Date>()
                for (const row of rows) {
                    latest.set(row.containerId, row.occurredAt)
                }
                return latest
            })
        )
    }

    insertLogs(
        lines: readonly ParsedRuntimeLog[]
    ): ReturnType<RuntimeLogsRepositoryShape['insertLogs']> {
        if (lines.length === 0) return Effect.succeed(0)
        return storage(this.databaseService, (db) =>
            db
                .insert(runtimeLogs)
                .values(
                    lines.map((line) => ({
                        fingerprint: line.fingerprint,
                        containerId: line.containerId,
                        containerName: line.containerName,
                        serviceId: line.serviceId,
                        projectId: line.projectId,
                        deploymentId: line.deploymentId,
                        environment: line.environment,
                        stream: line.stream,
                        level: line.level,
                        message: line.message,
                        occurredAt: line.occurredAt,
                    }))
                )
                .onConflictDoNothing({ target: runtimeLogs.fingerprint })
                .returning({ id: runtimeLogs.id })
        ).pipe(Effect.map((inserted) => inserted.length))
    }

    /**
     * The stored `runtime_logs` policy, or null when no row exists.
     *
     * A read failure throws: the retention service catches it, falls back to the
     * last known good/default window and logs once. A silent `null` here would
     * look exactly like "no policy", which is a different fact.
     */
    readRetentionPolicy(): ReturnType<
        RuntimeLogsRepositoryShape['readRetentionPolicy']
    > {
        return Effect.gen({ self: this }, function* () {
            if (this.platform) {
                const policy = yield* this.platform.getRetentionPolicy(
                    'runtime_logs'
                )
                if (!policy) return null
                return {
                    enabled: policy.enabled,
                    retentionDays: policy.retentionDays,
                    maxRows: policy.maxRows,
                }
            }
            const rows = yield* storage(this.platformDatabase, (db) =>
                db
                    .select({
                        enabled: retentionPolicies.enabled,
                        retentionDays: retentionPolicies.retentionDays,
                        maxRows: retentionPolicies.maxRows,
                    })
                    .from(retentionPolicies)
                    .where(eq(retentionPolicies.scope, 'runtime_logs'))
                    .limit(1)
            )
            return rows[0] ?? null
        })
    }

    prune(
        now: Date,
        retention: RuntimeLogRetentionPolicy
    ): ReturnType<RuntimeLogsRepositoryShape['prune']> {
        // A disabled policy parks pruning. The store is not silently emptied.
        if (!retention.enabled) return Effect.void
        const cutoff = runtimeLogRetentionCutoffFor(now, retention.days)
        return storage(this.databaseService, (db) =>
            Effect.gen(function* () {
                yield* db
                    .delete(runtimeLogs)
                    .where(lt(runtimeLogs.occurredAt, cutoff))
                yield* db.delete(runtimeLogs).where(sql`${
                    runtimeLogs.id
                } IN (
                    SELECT "id" FROM "runtime_logs"
                    ORDER BY "occurred_at" DESC, "id" DESC
                    OFFSET ${retention.maxRows}
                )`)
            })
        )
    }
}
