import { and, count, desc, eq, gte, ilike, or, type SQL } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import type {
    DockerServiceOperationRow,
    DockerTaskHistoryRow,
    NewDockerTaskHistoryRow,
} from '@deployer/schema/global/runtime/docker-runtime-activity'
import {
    dockerServiceOperations,
    dockerTaskHistory,
} from '@deployer/schema/service/fleet/index'
import {
    DatabasePort,
    StorageFailure,
    storage,
} from '@deployer/shared/core/modules/database/storage'

const DEFAULT_LIMIT = 50
const MAX_LIMIT = 200

const normalizeLimit = (limit: number | undefined): number =>
    Math.min(MAX_LIMIT, Math.max(1, Math.floor(limit ?? DEFAULT_LIMIT)))

const normalizeOffset = (offset: number | undefined): number =>
    Math.max(0, Math.floor(offset ?? 0))

export type TaskHistoryQuery = {
    readonly limit?: number
    readonly offset?: number
    readonly nodeId?: string
    readonly serviceId?: string
    readonly taskId?: string
    readonly state?: string
    readonly eventKind?: 'observed' | 'state-change'
    readonly q?: string
    readonly since?: string
}

export type TaskHistoryPageResult = {
    readonly items: DockerTaskHistoryRow[]
    readonly total: number
    readonly limit: number
    readonly offset: number
}

export type ServiceOperationQuery = {
    readonly limit?: number
    readonly offset?: number
    readonly serviceId?: string
    readonly action?: string
    readonly nodeId?: string
}

export type ServiceOperationPageResult = {
    readonly items: DockerServiceOperationRow[]
    readonly total: number
    readonly limit: number
    readonly offset: number
}

export type NewServiceOperation = {
    readonly serviceId: string
    readonly serviceName?: string | null
    readonly nodeId?: string | null
    readonly action: string
    readonly source: string
    readonly actorId?: string | null
    readonly actorName?: string | null
    readonly reason?: string | null
    readonly detail?: Record<string, unknown> | null
}

/** The single data-access layer for persisted fleet task history and service operations. */
export type FleetHistoryRepositoryShape = {
    readonly recordTaskObservations: (
        rows: readonly NewDockerTaskHistoryRow[]
    ) => Effect.Effect<number, StorageFailure, DatabasePort>
    readonly listTaskHistory: (
        query: TaskHistoryQuery
    ) => Effect.Effect<TaskHistoryPageResult, StorageFailure, DatabasePort>
    readonly recordServiceOperation: (
        input: NewServiceOperation
    ) => Effect.Effect<void, StorageFailure, DatabasePort>
    readonly listServiceOperations: (
        query: ServiceOperationQuery
    ) => Effect.Effect<ServiceOperationPageResult, StorageFailure, DatabasePort>
}

export class FleetHistoryRepository extends Context.Service<
    FleetHistoryRepository,
    FleetHistoryRepositoryShape
>()('fleet/FleetHistoryRepository') {
    static readonly live = class FleetHistoryRepositoryImpl implements FleetHistoryRepositoryShape {
        recordTaskObservations(
            rows: readonly NewDockerTaskHistoryRow[]
        ): ReturnType<FleetHistoryRepositoryShape['recordTaskObservations']> {
            return Effect.gen(function* () {
                if (rows.length === 0) return 0
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const inserted = await db
                        .insert(dockerTaskHistory)
                        .values([...rows])
                        .onConflictDoNothing({
                            target: [dockerTaskHistory.fingerprint],
                        })
                        .returning({ id: dockerTaskHistory.id })
                    return inserted.length
                })
            })
        }

        listTaskHistory(
            query: TaskHistoryQuery
        ): ReturnType<FleetHistoryRepositoryShape['listTaskHistory']> {
            const limit = normalizeLimit(query.limit)
            const offset = normalizeOffset(query.offset)
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const conditions: SQL[] = []
                if (query.nodeId !== undefined) {
                    conditions.push(eq(dockerTaskHistory.nodeId, query.nodeId))
                }
                if (query.serviceId !== undefined) {
                    conditions.push(
                        eq(dockerTaskHistory.serviceId, query.serviceId)
                    )
                }
                if (query.taskId !== undefined) {
                    conditions.push(eq(dockerTaskHistory.taskId, query.taskId))
                }
                if (query.state !== undefined) {
                    conditions.push(eq(dockerTaskHistory.state, query.state))
                }
                if (query.eventKind !== undefined) {
                    conditions.push(
                        eq(dockerTaskHistory.eventKind, query.eventKind)
                    )
                }
                if (query.since !== undefined) {
                    const since = new Date(query.since)
                    if (!Number.isNaN(since.getTime())) {
                        conditions.push(
                            gte(dockerTaskHistory.occurredAt, since)
                        )
                    }
                }
                if (query.q !== undefined) {
                    const pattern = `%${query.q}%`
                    const search = or(
                        ilike(dockerTaskHistory.serviceName, pattern),
                        ilike(dockerTaskHistory.taskId, pattern),
                        ilike(dockerTaskHistory.image, pattern),
                        ilike(dockerTaskHistory.error, pattern),
                        ilike(dockerTaskHistory.serviceId, pattern)
                    )
                    if (search !== undefined) conditions.push(search)
                }
                const where =
                    conditions.length === 0 ? undefined : and(...conditions)

                return yield* storage(database, async (db) => {
                    const [items, totals] = await Promise.all([
                        db
                            .select()
                            .from(dockerTaskHistory)
                            .where(where)
                            .orderBy(
                                desc(dockerTaskHistory.occurredAt),
                                desc(dockerTaskHistory.observedAt),
                                desc(dockerTaskHistory.id)
                            )
                            .limit(limit)
                            .offset(offset),
                        db
                            .select({ value: count() })
                            .from(dockerTaskHistory)
                            .where(where),
                    ])
                    return {
                        items,
                        total: totals[0]?.value ?? 0,
                        limit,
                        offset,
                    }
                })
            })
        }

        recordServiceOperation(
            input: NewServiceOperation
        ): ReturnType<FleetHistoryRepositoryShape['recordServiceOperation']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                yield* storage(database, async (db) => {
                    await db.insert(dockerServiceOperations).values({
                        serviceId: input.serviceId,
                        serviceName: input.serviceName ?? null,
                        nodeId: input.nodeId ?? null,
                        action: input.action,
                        source: input.source,
                        actorId: input.actorId ?? null,
                        actorName: input.actorName ?? null,
                        reason: input.reason ?? null,
                        detail: input.detail ?? null,
                    })
                })
            })
        }

        listServiceOperations(
            query: ServiceOperationQuery
        ): ReturnType<FleetHistoryRepositoryShape['listServiceOperations']> {
            const limit = normalizeLimit(query.limit)
            const offset = normalizeOffset(query.offset)
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const conditions: SQL[] = []
                if (query.serviceId !== undefined) {
                    conditions.push(
                        eq(dockerServiceOperations.serviceId, query.serviceId)
                    )
                }
                if (query.action !== undefined) {
                    conditions.push(
                        eq(dockerServiceOperations.action, query.action)
                    )
                }
                if (query.nodeId !== undefined) {
                    conditions.push(
                        eq(dockerServiceOperations.nodeId, query.nodeId)
                    )
                }
                const where =
                    conditions.length === 0 ? undefined : and(...conditions)

                return yield* storage(database, async (db) => {
                    const [items, totals] = await Promise.all([
                        db
                            .select()
                            .from(dockerServiceOperations)
                            .where(where)
                            .orderBy(
                                desc(dockerServiceOperations.occurredAt),
                                desc(dockerServiceOperations.id)
                            )
                            .limit(limit)
                            .offset(offset),
                        db
                            .select({ value: count() })
                            .from(dockerServiceOperations)
                            .where(where),
                    ])
                    return {
                        items,
                        total: totals[0]?.value ?? 0,
                        limit,
                        offset,
                    }
                })
            })
        }
    }
}
