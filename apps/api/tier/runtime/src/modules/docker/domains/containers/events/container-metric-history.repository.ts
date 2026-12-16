import { and, desc, eq, gte, lt, lte } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    containerMetricSamples,
    type ContainerMetricSampleRow,
} from '@deployer/schema/global/runtime/container-metrics'
import type { GlobalDatabaseServiceShape } from '@deployer/shared/core/modules/database/services/global-database.service'

export type ContainerMetricHistorySample = {
    readonly containerId: string
    readonly containerName: string | null
    readonly nodeId: string | null
    readonly cpu: number
    readonly memory: number
    readonly networkRxKb: number
    readonly networkTxKb: number
    readonly ioReadKb: number
    readonly ioWriteKb: number
    readonly sampledAt: Date
}

export type ContainerMetricHistoryRepositoryShape = {
    readonly recordSamples: (
        samples: readonly ContainerMetricHistorySample[]
    ) => Effect.Effect<number, unknown>
    readonly listSamples: (input: {
        readonly containerId: string
        readonly since?: Date
        readonly until?: Date
        readonly limit: number
    }) => Effect.Effect<readonly ContainerMetricHistorySample[], unknown>
    readonly pruneOlderThan: (cutoff: Date) => Effect.Effect<number, unknown>
}

const toSample = (
    row: ContainerMetricSampleRow
): ContainerMetricHistorySample => ({
    containerId: row.containerId,
    containerName: row.containerName,
    nodeId: row.nodeId,
    cpu: row.cpu,
    memory: row.memory,
    networkRxKb: row.networkRxKb,
    networkTxKb: row.networkTxKb,
    ioReadKb: row.ioReadKb,
    ioWriteKb: row.ioWriteKb,
    sampledAt: row.sampledAt,
})

/** Drizzle-backed container metric history store (G10). */
export class DrizzleContainerMetricHistoryRepository implements ContainerMetricHistoryRepositoryShape {
    constructor(private readonly databaseService: GlobalDatabaseServiceShape) {}

    private get db() {
        return this.databaseService.db
    }

    private run<A>(
        query: (signal: AbortSignal) => Promise<A>
    ): Effect.Effect<A, unknown> {
        return Effect.tryPromise({
            try: async (signal) => {
                signal.throwIfAborted()
                const result = await query(signal)
                signal.throwIfAborted()
                return result
            },
            catch: (cause) => cause,
        })
    }

    recordSamples(
        samples: readonly ContainerMetricHistorySample[]
    ): ReturnType<ContainerMetricHistoryRepositoryShape['recordSamples']> {
        if (samples.length === 0) return Effect.succeed(0)
        return this.run(async () => {
            await this.db.insert(containerMetricSamples).values(
                samples.map((sample) => ({
                    containerId: sample.containerId,
                    containerName: sample.containerName,
                    nodeId: sample.nodeId,
                    cpu: sample.cpu,
                    memory: sample.memory,
                    networkRxKb: sample.networkRxKb,
                    networkTxKb: sample.networkTxKb,
                    ioReadKb: sample.ioReadKb,
                    ioWriteKb: sample.ioWriteKb,
                    sampledAt: sample.sampledAt,
                }))
            )
            return samples.length
        })
    }

    listSamples(input: {
        readonly containerId: string
        readonly since?: Date
        readonly until?: Date
        readonly limit: number
    }): ReturnType<ContainerMetricHistoryRepositoryShape['listSamples']> {
        const limit = Math.max(1, Math.min(2_000, Math.trunc(input.limit)))
        return this.run(async () => {
            const conditions = [
                eq(containerMetricSamples.containerId, input.containerId),
            ]
            if (input.since !== undefined) {
                conditions.push(
                    gte(containerMetricSamples.sampledAt, input.since)
                )
            }
            if (input.until !== undefined) {
                conditions.push(
                    lte(containerMetricSamples.sampledAt, input.until)
                )
            }
            const rows = await this.db
                .select()
                .from(containerMetricSamples)
                .where(and(...conditions))
                .orderBy(desc(containerMetricSamples.sampledAt))
                .limit(limit)
            // Newest-first limit picks the recent window; the screen draws oldest-first.
            return rows.reverse().map(toSample)
        })
    }

    pruneOlderThan(
        cutoff: Date
    ): ReturnType<ContainerMetricHistoryRepositoryShape['pruneOlderThan']> {
        return this.run(async () => {
            const result = await this.db
                .delete(containerMetricSamples)
                .where(lt(containerMetricSamples.sampledAt, cutoff))
            return result.rowCount ?? 0
        })
    }
}

export class ContainerMetricHistoryRepository extends Context.Service<
    ContainerMetricHistoryRepository,
    ContainerMetricHistoryRepositoryShape
>()('runtime/ContainerMetricHistoryRepository') {}
