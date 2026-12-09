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

import { runtimeLogs } from '@deployer/nest-schema/global/runtime/logs'
import type { LogsExplorerQuery } from '@deployer/runtime-contracts/modules/logs'
import type { RuntimeLogsQuery } from '@deployer/runtime-contracts/modules/observability/index'
import type { GlobalDatabaseServiceShape } from '@deployer/shared/core/modules/database/services/global-database.service'

import {
    runtimeLogRetentionCutoff,
    RUNTIME_LOG_MAX_ROWS,
    type ParsedRuntimeLog,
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

    async prune(now: Date): Promise<void> {
        await this.databaseService.db
            .delete(runtimeLogs)
            .where(lt(runtimeLogs.occurredAt, runtimeLogRetentionCutoff(now)))
        await this.databaseService.db.delete(runtimeLogs).where(sql`${
            runtimeLogs.id
        } IN (
            SELECT "id" FROM "runtime_logs"
            ORDER BY "occurred_at" DESC, "id" DESC
            OFFSET ${RUNTIME_LOG_MAX_ROWS}
        )`)
    }
}
