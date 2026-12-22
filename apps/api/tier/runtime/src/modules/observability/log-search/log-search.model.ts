import {
    and,
    desc,
    eq,
    gte,
    inArray,
    lt,
    lte,
    or,
    sql,
    type SQL,
} from 'drizzle-orm'

import {
    parseLogSearchQuery,
    type ParsedLogSearchQuery,
} from '@deployer/runtime-contracts/modules/logs'
import type { LogSearchQuery } from '@deployer/runtime-contracts/modules/observability/log-search'
import { runtimeLogs } from '@deployer/schema/global/runtime/logs'

import { LogSearchQueryInvalidError } from './log-search.errors'

/** Escape LIKE wildcards so `%`, `_` and `\` are literal substring characters. */
export function escapeLogSearchLike(value: string): string {
    return value.replace(/[\\%_]/g, '\\$&')
}

export function logSearchLikePattern(value: string): string {
    return `%${escapeLogSearchLike(value)}%`
}

/**
 * Validate the search string before touching SQL. The existing explorer parser
 * is forgiving; the scaled search endpoint refuses malformed input with a typed
 * error instead of silently changing its meaning.
 */
export function parseLogSearchStrict(search: string): ParsedLogSearchQuery {
    const reason = (() => {
        if (search.length > 512)
            return 'search query must be at most 512 characters'
        // eslint-disable-next-line no-control-regex -- reject control characters in search input
        if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(search))
            return 'search query contains control characters'
        let quotes = 0
        for (const char of search) if (char === '"') quotes += 1
        if (quotes % 2 !== 0) return 'search query has an unclosed quote'
        if (search.trim() === '') return 'search query is empty'
        return null
    })()
    if (reason !== null) throw new LogSearchQueryInvalidError({ reason })
    const parsed = parseLogSearchQuery(search)
    if (parsed.terms.length === 0 && parsed.filters.length === 0) {
        throw new LogSearchQueryInvalidError({
            reason: 'search query has no searchable terms or filters',
        })
    }
    return parsed
}

function termCondition(term: {
    readonly value: string
    readonly negated: boolean
}): SQL {
    const pattern = logSearchLikePattern(term.value)
    const fts = sql`"runtime_logs"."message_tsv" @@ websearch_to_tsquery('simple', ${term.value})`
    const trigram = sql`${runtimeLogs.message} ILIKE ${pattern} ESCAPE '\\'`
    const match = sql`(${fts} OR ${trigram})`
    return term.negated ? sql`NOT (${match})` : match
}

/**
 * Build the parameterized WHERE predicate. User search text/filter values are
 * always bound through Drizzle `sql` parameters; only constant SQL fragments
 * and identifiers are written inline.
 */
export function logSearchWhere(
    query: LogSearchQuery,
    parsed: ParsedLogSearchQuery
): SQL {
    const conditions: SQL[] = [
        eq(runtimeLogs.organizationId, query.organizationId),
    ]
    if (query.serviceId !== undefined)
        conditions.push(eq(runtimeLogs.serviceId, query.serviceId))
    if (query.projectId !== undefined)
        conditions.push(eq(runtimeLogs.projectId, query.projectId))
    if (query.environment !== undefined)
        conditions.push(eq(runtimeLogs.environment, query.environment))
    if (query.levels !== undefined && query.levels.length > 0)
        conditions.push(inArray(runtimeLogs.level, [...query.levels]))
    if (query.streams !== undefined && query.streams.length > 0)
        conditions.push(inArray(runtimeLogs.stream, [...query.streams]))
    if (query.since !== undefined)
        conditions.push(gte(runtimeLogs.occurredAt, query.since))
    if (query.until !== undefined)
        conditions.push(lte(runtimeLogs.occurredAt, query.until))
    if (query.before !== undefined) {
        if (query.beforeId !== undefined) {
            conditions.push(
                or(
                    lt(runtimeLogs.occurredAt, query.before),
                    and(
                        eq(runtimeLogs.occurredAt, query.before),
                        lt(runtimeLogs.id, query.beforeId)
                    )
                ) ?? sql`false`
            )
        } else {
            conditions.push(lt(runtimeLogs.occurredAt, query.before))
        }
    }
    for (const term of parsed.terms) conditions.push(termCondition(term))
    for (const filter of parsed.filters) {
        switch (filter.field) {
            case 'level':
                conditions.push(eq(runtimeLogs.level, filter.value))
                break
            case 'stream':
                conditions.push(eq(runtimeLogs.stream, filter.value))
                break
            case 'environment':
                conditions.push(eq(runtimeLogs.environment, filter.value))
                break
            case 'deployment':
                conditions.push(eq(runtimeLogs.deploymentId, filter.value))
                break
            case 'project':
                conditions.push(eq(runtimeLogs.projectId, filter.value))
                break
            case 'container': {
                const wanted = filter.value.toLowerCase()
                conditions.push(
                    or(
                        sql`lower(${runtimeLogs.containerId}) = ${wanted}`,
                        sql`lower(${runtimeLogs.containerName}) = ${wanted}`
                    ) ?? sql`false`
                )
                break
            }
        }
    }
    return and(...conditions) ?? sql`false`
}

/** The exact query the repository runs, exposed for SQL-shape specs. */
export function logSearchQueryOf(
    query: LogSearchQuery,
    parsed: ParsedLogSearchQuery
) {
    return {
        where: logSearchWhere(query, parsed),
        orderBy: [desc(runtimeLogs.occurredAt), desc(runtimeLogs.id)] as const,
        limit: query.limit + 1,
    }
}
