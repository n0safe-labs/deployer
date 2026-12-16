import { and, desc } from 'drizzle-orm'

import { runtimeLogs } from '@deployer/schema/global/runtime/logs'
import type { RuntimeLogLine } from '@deployer/runtime-contracts/modules/observability/index'
import type { LogSearchQuery } from '@deployer/runtime-contracts/modules/observability/log-search'
import type { GlobalDatabaseServiceShape } from '@deployer/shared/core/modules/database/services/global-database.service'

import type { ParsedLogSearchQuery } from '@deployer/runtime-contracts/modules/logs'

import { escapeLogSearchLike, logSearchWhere } from './log-search.model'

function toLine(row: typeof runtimeLogs.$inferSelect): RuntimeLogLine {
    return {
        id: row.id,
        containerId: row.containerId,
        containerName: row.containerName,
        nodeId: row.nodeId ?? null,
        serviceId: row.serviceId,
        deploymentId: row.deploymentId,
        projectId: row.projectId,
        environment: row.environment,
        occurredAt: row.occurredAt.toISOString(),
        stream: row.stream as RuntimeLogLine['stream'],
        level: row.level as RuntimeLogLine['level'],
        message: row.message,
    }
}

/**
 * Parameterized log-search read using the migration 0312 FTS/trigram index.
 * Returns only real persisted rows; an empty match is an empty page.
 */
export class LogSearchRepository {
    constructor(private readonly databaseService: GlobalDatabaseServiceShape) {}

    async search(input: {
        readonly query: LogSearchQuery
        readonly parsed: ParsedLogSearchQuery
        readonly signal?: AbortSignal | undefined
    }): Promise<{
        readonly lines: RuntimeLogLine[]
        readonly truncated: boolean
        readonly nextCursor: string | null
        readonly nextCursorId: string | null
    }> {
        input.signal?.throwIfAborted()
        const where = logSearchWhere(input.query, input.parsed)
        const rows = await this.databaseService.db
            .select()
            .from(runtimeLogs)
            .where(and(where))
            .orderBy(desc(runtimeLogs.occurredAt), desc(runtimeLogs.id))
            .limit(input.query.limit + 1)
        input.signal?.throwIfAborted()
        const truncated = rows.length > input.query.limit
        const newestFirst = truncated ? rows.slice(0, input.query.limit) : rows
        const oldest = newestFirst[newestFirst.length - 1]
        return {
            lines: newestFirst.map(toLine).reverse(),
            truncated,
            nextCursor:
                truncated && oldest !== undefined
                    ? oldest.occurredAt.toISOString()
                    : null,
            nextCursorId: truncated && oldest !== undefined ? oldest.id : null,
        }
    }
}

/** Re-exported for specs asserting the escaping contract. */
export { escapeLogSearchLike }
