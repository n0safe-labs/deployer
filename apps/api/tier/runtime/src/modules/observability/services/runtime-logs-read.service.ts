import { Context, Effect, Stream } from 'effect'

import { fromAbortable } from '@n0safe-labs/effect-core'

import type {
    LogsExplorerPage,
    LogsExplorerQuery,
    LogsStreamEvent,
    LogsStreamQuery,
} from '@deployer/runtime-contracts/modules/logs'
import type {
    RuntimeLogsPage,
    RuntimeLogsQuery,
} from '@deployer/runtime-contracts/modules/observability/index'

import { runtimeLogRetentionCutoffFor } from '../logs.parse'
import { RuntimeLogsRepositoryPort, type RuntimeLogRecord } from '../logs.ports'

import { RuntimeLogRetention } from './runtime-log-retention.service'

/** How long the durable stream waits before querying for newly persisted lines. */
export const RUNTIME_LOG_STREAM_POLL_MS = 1_000

export type RuntimeLogsReadOptions = {
    readonly now?: () => Date
    /** Test seam for the durable stream's wait between empty store queries. */
    readonly streamPollMs?: number
}

export type RuntimeLogsReadShape = {
    readonly read: (
        query: RuntimeLogsQuery
    ) => Effect.Effect<
        RuntimeLogsPage,
        unknown,
        RuntimeLogsRepositoryPort | RuntimeLogRetention
    >
    readonly explore: (
        query: LogsExplorerQuery
    ) => Effect.Effect<
        LogsExplorerPage,
        unknown,
        RuntimeLogsRepositoryPort | RuntimeLogRetention
    >
    readonly stream: (
        query: LogsStreamQuery
    ) => Effect.Effect<
        Stream.Stream<LogsStreamEvent, unknown>,
        unknown,
        RuntimeLogsRepositoryPort
    >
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
                nodeId: line.nodeId ?? null,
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
            now: Date,
            retention: { readonly enabled: boolean; readonly days: number }
        ) {
            const oldest = page.lines[0]
            return {
                lines: page.lines.map((line) => this.toLine(line)),
                nextCursor:
                    page.truncated && oldest !== undefined
                        ? oldest.occurredAt.toISOString()
                        : null,
                truncated: page.truncated,
                // Epoch means "retention is off": nothing is being pruned, so the
                // store is not claiming a window it does not enforce.
                retentionFrom: retention.enabled
                    ? runtimeLogRetentionCutoffFor(
                          now,
                          retention.days
                      ).toISOString()
                    : new Date(0).toISOString(),
                generatedAt: now.toISOString(),
            }
        }

        read(
            query: RuntimeLogsQuery
        ): ReturnType<RuntimeLogsReadShape['read']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeLogsRepositoryPort
                const retentionService = yield* RuntimeLogRetention
                const retention = yield* retentionService.effective()
                const now = this.options.now?.() ?? new Date()
                const page = yield* fromAbortable(
                    (signal) => repository.page(query, signal),
                    (cause) => cause
                )
                return this.pageOf(
                    page,
                    now,
                    retention
                ) satisfies RuntimeLogsPage
            })
        }

        explore(
            query: LogsExplorerQuery
        ): ReturnType<RuntimeLogsReadShape['explore']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeLogsRepositoryPort
                const retentionService = yield* RuntimeLogRetention
                const retention = yield* retentionService.effective()
                const now = this.options.now?.() ?? new Date()
                const page = yield* fromAbortable(
                    (signal) => repository.explore(query, signal),
                    (cause) => cause
                )
                return this.pageOf(
                    page,
                    now,
                    retention
                ) satisfies LogsExplorerPage
            })
        }

        stream(
            query: LogsStreamQuery
        ): ReturnType<RuntimeLogsReadShape['stream']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeLogsRepositoryPort
                const pollMs =
                    this.options.streamPollMs ?? RUNTIME_LOG_STREAM_POLL_MS

                const batch = (
                    after: Date | undefined,
                    afterId: string | undefined,
                    emitted: number
                ): Stream.Stream<LogsStreamEvent, unknown> =>
                    Stream.unwrap(
                        fromAbortable(
                            async (signal) => {
                                signal.throwIfAborted()
                                const lines = await repository.streamPage({
                                    ...query,
                                    ...(after === undefined ? {} : { after }),
                                    ...(afterId === undefined
                                        ? {}
                                        : { afterId }),
                                })
                                signal.throwIfAborted()
                                return lines
                            },
                            (cause) => cause
                        ).pipe(
                            Effect.map((lines) => {
                                if (lines.length > 0) {
                                    const last = lines[lines.length - 1]
                                    if (last === undefined) return Stream.empty
                                    return Stream.concat(
                                        Stream.fromIterable(
                                            lines.map((line) => ({
                                                type: 'line' as const,
                                                line: this.toLine(line),
                                            }))
                                        ),
                                        batch(
                                            last.occurredAt,
                                            last.id,
                                            emitted + lines.length
                                        )
                                    )
                                }
                                if (!query.follow) {
                                    return Stream.make({
                                        type: 'end' as const,
                                        emitted,
                                        reason: 'caught-up' as const,
                                    })
                                }
                                return Stream.fromEffect(
                                    Effect.sleep(pollMs)
                                ).pipe(
                                    Stream.flatMap(() =>
                                        batch(after, afterId, emitted)
                                    )
                                )
                            })
                        )
                    )

                return batch(query.after, query.afterId, 0)
            })
        }
    }
}
