import { Context, Effect } from 'effect'

import { fromAbortable } from '@n0safe-labs/effect-core'

import type {
    LogsExplorerPage,
    LogsExplorerQuery,
} from '@deployer/runtime-contracts/modules/logs'
import type {
    RuntimeLogsPage,
    RuntimeLogsQuery,
} from '@deployer/runtime-contracts/modules/observability/index'

import { runtimeLogRetentionCutoff } from '../logs.parse'
import { RuntimeLogsRepositoryPort, type RuntimeLogRecord } from '../logs.ports'

export type RuntimeLogsReadOptions = {
    readonly now?: () => Date
}

export type RuntimeLogsReadShape = {
    readonly read: (
        query: RuntimeLogsQuery
    ) => Effect.Effect<RuntimeLogsPage, unknown, RuntimeLogsRepositoryPort>
    readonly explore: (
        query: LogsExplorerQuery
    ) => Effect.Effect<LogsExplorerPage, unknown, RuntimeLogsRepositoryPort>
}

/**
 * The persisted log read side.
 *
 * It answers with the page the store actually held. `nextCursor` is the oldest
 * emitted timestamp only when the store returned a full page, so a caller pages
 * backwards without inventing an end. `retentionFrom` states the window the
 * collector keeps instead of implying the store is an archive.
 */
export class RuntimeLogsReadService extends Context.Service<
    RuntimeLogsReadService,
    RuntimeLogsReadShape
>()('runtime/RuntimeLogsReadService') {
    static readonly live = class RuntimeLogsReadServiceImpl implements RuntimeLogsReadShape {
        constructor(private readonly options: RuntimeLogsReadOptions = {}) {}

        private toLine(line: RuntimeLogRecord) {
            return {
                id: line.id,
                containerId: line.containerId,
                containerName: line.containerName,
                serviceId: line.serviceId,
                deploymentId: line.deploymentId,
                projectId: line.projectId,
                environment: line.environment,
                occurredAt: line.occurredAt.toISOString(),
                stream: line.stream,
                level: line.level,
                message: line.message,
            }
        }

        private pageOf(
            page: {
                readonly lines: readonly RuntimeLogRecord[]
                readonly truncated: boolean
            },
            now: Date
        ) {
            const oldest = page.lines[0]
            return {
                lines: page.lines.map((line) => this.toLine(line)),
                nextCursor:
                    page.truncated && oldest !== undefined
                        ? oldest.occurredAt.toISOString()
                        : null,
                truncated: page.truncated,
                retentionFrom: runtimeLogRetentionCutoff(now).toISOString(),
                generatedAt: now.toISOString(),
            }
        }

        read(
            query: RuntimeLogsQuery
        ): ReturnType<RuntimeLogsReadShape['read']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeLogsRepositoryPort
                const now = this.options.now?.() ?? new Date()
                const page = yield* fromAbortable(
                    (signal) => repository.page(query, signal),
                    (cause) => cause
                )
                return this.pageOf(page, now) satisfies RuntimeLogsPage
            })
        }

        explore(
            query: LogsExplorerQuery
        ): ReturnType<RuntimeLogsReadShape['explore']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeLogsRepositoryPort
                const now = this.options.now?.() ?? new Date()
                const page = yield* fromAbortable(
                    (signal) => repository.explore(query, signal),
                    (cause) => cause
                )
                return this.pageOf(page, now) satisfies LogsExplorerPage
            })
        }
    }
}
