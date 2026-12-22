import { Context, Effect } from 'effect'

import type {
    LogSearchPage,
    LogSearchQuery,
} from '@deployer/runtime-contracts/modules/observability/log-search'

import { LogSearchQueryInvalidError } from './log-search.errors'
import { parseLogSearchStrict, type logSearchWhere } from './log-search.model'
import type { ParsedLogSearchQuery } from '@deployer/runtime-contracts/modules/logs'
import { LogSearchRepository } from './log-search.repository'

export type LogSearchServiceOptions = {
    readonly now?: () => Date
    readonly retentionDays?: number
}

export type LogSearchServiceShape = {
    readonly search: (
        query: LogSearchQuery
    ) => Effect.Effect<LogSearchPage, LogSearchQueryInvalidError | Error>
}

function retentionFrom(now: Date, days: number): string {
    return new Date(
        now.getTime() - Math.max(0, days) * 86_400_000
    ).toISOString()
}

export class LogSearchService extends Context.Service<
    LogSearchService,
    LogSearchServiceShape
>()('runtime/LogSearchService') {
    static readonly live = class LogSearchServiceImpl implements LogSearchServiceShape {
        constructor(
            private readonly repository: LogSearchRepository,
            private readonly options: LogSearchServiceOptions = {}
        ) {}

        search(
            query: LogSearchQuery
        ): ReturnType<LogSearchServiceShape['search']> {
            let parsed: ParsedLogSearchQuery
            try {
                parsed = parseLogSearchStrict(query.search)
            } catch (error) {
                if (error instanceof LogSearchQueryInvalidError)
                    return Effect.fail(error)
                return Effect.fail(
                    new LogSearchQueryInvalidError({
                        reason: 'search query could not be parsed',
                    })
                )
            }
            const repository = this.repository
            const options = this.options
            return Effect.tryPromise({
                try: (signal: AbortSignal) =>
                    repository.search({ query, parsed, signal }),
                catch: (cause) =>
                    cause instanceof Error ? cause : new Error(String(cause)),
            }).pipe(
                Effect.map((page) => {
                    const now = options.now?.() ?? new Date()
                    return {
                        lines: page.lines,
                        nextCursor: page.nextCursor,
                        nextCursorId: page.nextCursorId,
                        truncated: page.truncated,
                        retentionFrom: retentionFrom(
                            now,
                            options.retentionDays ?? 7
                        ),
                        generatedAt: now.toISOString(),
                    }
                })
            )
        }
    }
}

export type { logSearchWhere }
