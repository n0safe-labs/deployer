import {
    and,
    asc,
    desc,
    eq,
    gt,
    gte,
    ilike,
    inArray,
    lt,
    lte,
    or,
    sql,
} from 'drizzle-orm'

import { runtimeLogs } from '@deployer/schema/global/runtime/logs'
import { retentionPolicies } from '@deployer/schema/global/platform/retention'
import {
    parseLogSearchQuery,
    type LogsExplorerQuery,
} from '@deployer/runtime-contracts/modules/logs'
import type { LogsStreamQuery } from '@deployer/runtime-contracts/modules/logs'
import type { RuntimeLogsQuery } from '@deployer/runtime-contracts/modules/observability/index'
import type { GlobalDatabaseServiceShape } from '@deployer/shared/core/modules/database/services/global-database.service'

import {
    runtimeLogRetentionCutoffFor,
    runtimeLogSearchConditions,
    type ParsedRuntimeLog,
    type RuntimeLogRetentionPolicy,
    type StoredRuntimeLogPolicy,
} from '../logs.parse'

import type { RuntimeLogRecord } from '../logs.ports'

function escapeLike(value: string): string {
    return value.replace(/[\\%_]/g, '\\$&')
}

function toRecord(row: typeof runtimeLogs.$inferSelect): RuntimeLogRecord {
    return {
        id: row.id,
        containerId: row.containerId,
        containerName: row.containerName,
        nodeId: row.nodeId ?? null,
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
export class RuntimeLogsRepository {
    constructor(private readonly databaseService: GlobalDatabaseServiceShape) {}

    /** Newest page of one service's lines, newest last so the screen appends naturally. */
    async page(
        query: RuntimeLogsQuery,
        signal?: AbortSignal
    ): Promise<{ lines: RuntimeLogRecord[]; truncated: boolean }> {
        signal?.throwIfAborted()
        const conditions = [eq(runtimeLogs.serviceId, query.serviceId)]
        if (query.nodeId !== undefined) {
            conditions.push(eq(runtimeLogs.nodeId, query.nodeId))
        }
        if (query.deploymentId !== undefined) {
            conditions.push(eq(runtimeLogs.deploymentId, query.deploymentId))
        }
        if (query.environment !== undefined) {
            conditions.push(eq(runtimeLogs.environment, query.environment))
        }
        if (query.containers !== undefined && query.containers.length > 0) {
            const wanted = query.containers.map((value) => value.toLowerCase())
            conditions.push(
                or(
                    inArray(sql`lower(${runtimeLogs.containerId})`, wanted),
                    inArray(sql`lower(${runtimeLogs.containerName})`, wanted)
                ) ?? sql`false`
            )
        }
        if (query.levels !== undefined && query.levels.length > 0) {
            conditions.push(inArray(runtimeLogs.level, [...query.levels]))
        }
        if (query.search !== undefined) {
            conditions.push(
                ilike(runtimeLogs.message, `%${escapeLike(query.search)}%`)
            )
        }
        if (query.since !== undefined) {
            conditions.push(gte(runtimeLogs.occurredAt, query.since))
        }
        if (query.until !== undefined) {
            conditions.push(lte(runtimeLogs.occurredAt, query.until))
        }
        if (query.before !== undefined) {
            conditions.push(lt(runtimeLogs.occurredAt, query.before))
        }

        const rows = await this.databaseService.db
            .select()
            .from(runtimeLogs)
            .where(and(...conditions))
            .orderBy(desc(runtimeLogs.occurredAt), desc(runtimeLogs.id))
            .limit(query.limit + 1)
        signal?.throwIfAborted()
        const truncated = rows.length > query.limit
        const page = truncated ? rows.slice(0, query.limit) : rows
        return {
            lines: page.map(toRecord).reverse(),
            truncated,
        }
    }

    /**
     * One newest-first page across the services the BFF resolved as visible.
     *
     * The service-id list is the authorization boundary the BFF already applied;
     * every other predicate is a screen filter. `projectId` stays an optional
     * narrowing label so a project-scoped screen can ask for one project without
     * trusting the runtime to know membership.
     */
    async explore(
        query: LogsExplorerQuery,
        signal?: AbortSignal
    ): Promise<{ lines: RuntimeLogRecord[]; truncated: boolean }> {
        signal?.throwIfAborted()
        const conditions = [
            inArray(runtimeLogs.serviceId, [...query.serviceIds]),
        ]
        if (query.projectId !== undefined) {
            conditions.push(eq(runtimeLogs.projectId, query.projectId))
        }
        if (query.nodeId !== undefined) {
            conditions.push(eq(runtimeLogs.nodeId, query.nodeId))
        }
        if (query.deploymentId !== undefined) {
            conditions.push(eq(runtimeLogs.deploymentId, query.deploymentId))
        }
        if (query.environment !== undefined) {
            conditions.push(eq(runtimeLogs.environment, query.environment))
        }
        if (query.streams !== undefined && query.streams.length > 0) {
            conditions.push(inArray(runtimeLogs.stream, [...query.streams]))
        }
        if (query.levels !== undefined && query.levels.length > 0) {
            conditions.push(inArray(runtimeLogs.level, [...query.levels]))
        }
        if (query.search !== undefined) {
            conditions.push(
                ...runtimeLogSearchConditions(parseLogSearchQuery(query.search))
            )
        }
        if (query.since !== undefined) {
            conditions.push(gte(runtimeLogs.occurredAt, query.since))
        }
        if (query.until !== undefined) {
            conditions.push(lte(runtimeLogs.occurredAt, query.until))
        }
        if (query.before !== undefined) {
            conditions.push(lt(runtimeLogs.occurredAt, query.before))
        }

        const rows = await this.databaseService.db
            .select()
            .from(runtimeLogs)
            .where(and(...conditions))
            .orderBy(desc(runtimeLogs.occurredAt), desc(runtimeLogs.id))
            .limit(query.limit + 1)
        signal?.throwIfAborted()
        const truncated = rows.length > query.limit
        const page = truncated ? rows.slice(0, query.limit) : rows
        return {
            lines: page.map(toRecord).reverse(),
            truncated,
        }
    }

    /**
     * Ascending keyset batch across the selected services and filters for the durable stream.
     * `after`/`afterId` make reconnects resume strictly after the last emitted line.
     */
    async streamPage(
        query: LogsStreamQuery
    ): Promise<readonly RuntimeLogRecord[]> {
        const conditions = [
            inArray(runtimeLogs.serviceId, [...query.serviceIds]),
        ]
        if (query.deploymentId !== undefined) {
            conditions.push(eq(runtimeLogs.deploymentId, query.deploymentId))
        }
        if (query.environment !== undefined) {
            conditions.push(eq(runtimeLogs.environment, query.environment))
        }
        if (query.nodeId !== undefined) {
            conditions.push(eq(runtimeLogs.nodeId, query.nodeId))
        }
        if (query.containers !== undefined && query.containers.length > 0) {
            const wanted = query.containers.map((value) => value.toLowerCase())
            conditions.push(
                or(
                    inArray(sql`lower(${runtimeLogs.containerId})`, wanted),
                    inArray(sql`lower(${runtimeLogs.containerName})`, wanted)
                ) ?? sql`false`
            )
        }
        if (query.streams !== undefined && query.streams.length > 0) {
            conditions.push(inArray(runtimeLogs.stream, [...query.streams]))
        }
        if (query.levels !== undefined && query.levels.length > 0) {
            conditions.push(inArray(runtimeLogs.level, [...query.levels]))
        }
        if (query.search !== undefined) {
            conditions.push(
                ...runtimeLogSearchConditions(parseLogSearchQuery(query.search))
            )
        }
        if (query.since !== undefined) {
            conditions.push(gte(runtimeLogs.occurredAt, query.since))
        }
        if (query.until !== undefined) {
            conditions.push(lte(runtimeLogs.occurredAt, query.until))
        }
        if (query.after !== undefined) {
            if (query.afterId !== undefined) {
                conditions.push(
                    or(
                        gt(runtimeLogs.occurredAt, query.after),
                        and(
                            eq(runtimeLogs.occurredAt, query.after),
                            gt(runtimeLogs.id, query.afterId)
                        )
                    ) ?? sql`false`
                )
            } else {
                conditions.push(gt(runtimeLogs.occurredAt, query.after))
            }
        }
        const rows = await this.databaseService.db
            .select()
            .from(runtimeLogs)
            .where(and(...conditions))
            .orderBy(asc(runtimeLogs.occurredAt), asc(runtimeLogs.id))
            .limit(query.limit)
        return rows.map(toRecord)
    }

    /** The newest persisted instant per container, so a restart resumes instead of re-reading. */
    async latestByContainer(
        containerIds: readonly string[]
    ): Promise<ReadonlyMap<string, Date>> {
        if (containerIds.length === 0) return new Map()
        const rows = await this.databaseService.db
            .select({
                containerId: runtimeLogs.containerId,
                occurredAt: sql<Date>`max(${runtimeLogs.occurredAt})`,
            })
            .from(runtimeLogs)
            .where(inArray(runtimeLogs.containerId, [...containerIds]))
            .groupBy(runtimeLogs.containerId)
        return new Map(rows.map((row) => [row.containerId, row.occurredAt]))
    }

    async insertLogs(lines: readonly ParsedRuntimeLog[]): Promise<number> {
        if (lines.length === 0) return 0
        const inserted = await this.databaseService.db
            .insert(runtimeLogs)
            .values(
                lines.map((line) => ({
                    fingerprint: line.fingerprint,
                    containerId: line.containerId,
                    containerName: line.containerName,
                    nodeId: line.nodeId ?? null,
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
        return inserted.length
    }

    /**
     * Same conflict-ignoring insert, but returns the input lines that were
     * actually inserted (fingerprint-keyed) so downstream delivery never sends a
     * replayed overlap line twice.
     */
    async insertLogsNew(
        lines: readonly ParsedRuntimeLog[]
    ): Promise<ParsedRuntimeLog[]> {
        if (lines.length === 0) return []
        const inserted = await this.databaseService.db
            .insert(runtimeLogs)
            .values(
                lines.map((line) => ({
                    fingerprint: line.fingerprint,
                    containerId: line.containerId,
                    containerName: line.containerName,
                    nodeId: line.nodeId ?? null,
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
            .returning({ fingerprint: runtimeLogs.fingerprint })
        if (inserted.length === 0) return []
        const persisted = new Set(inserted.map((row) => row.fingerprint))
        const seen = new Set<string>()
        return lines.filter((line) => {
            if (!persisted.has(line.fingerprint) || seen.has(line.fingerprint))
                return false
            seen.add(line.fingerprint)
            return true
        })
    }

    /**
     * The stored `runtime_logs` policy, or null when no row exists.
     *
     * A read failure throws: the retention service catches it, falls back to the
     * last known good/default window and logs once. A silent `null` here would
     * look exactly like "no policy", which is a different fact.
     */
    async readRetentionPolicy(): Promise<StoredRuntimeLogPolicy | null> {
        const rows = await this.databaseService.db
            .select({
                enabled: retentionPolicies.enabled,
                retentionDays: retentionPolicies.retentionDays,
                maxRows: retentionPolicies.maxRows,
            })
            .from(retentionPolicies)
            .where(eq(retentionPolicies.scope, 'runtime_logs'))
            .limit(1)
        return rows[0] ?? null
    }

    async prune(
        now: Date,
        retention: RuntimeLogRetentionPolicy
    ): Promise<void> {
        // A disabled policy parks pruning. The store is not silently emptied.
        if (!retention.enabled) return
        const cutoff = runtimeLogRetentionCutoffFor(now, retention.days)
        await this.databaseService.db
            .delete(runtimeLogs)
            .where(lt(runtimeLogs.occurredAt, cutoff))
        await this.databaseService.db.delete(runtimeLogs).where(sql`${
            runtimeLogs.id
        } IN (
            SELECT "id" FROM "runtime_logs"
            ORDER BY "occurred_at" DESC, "id" DESC
            OFFSET ${retention.maxRows}
        )`)
    }
}
