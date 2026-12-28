import { and, desc, gte, inArray, lt, sql } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    statusCheckConfigs,
    statusCheckSamples,
    type StatusCheckConfigRow,
    type StatusCheckSampleInsert,
    type StatusCheckSampleRow,
} from '@deployer/schema/global/fleet/status-checks'
import {
    DatabasePort,
    StorageFailure,
    storage,
} from '@deployer/shared/core/modules/database/storage'
import {
    PeerReads,
    projectInternalReadsContract,
    requirePeerReads,
} from '@deployer/shared/core/modules/peer-reads/index'

/** Counts for one window, as the store produced them. */
export type StatusCheckWindowCounts = {
    readonly up: number
    readonly total: number
}

export type StatusCheckUptimeCounts = {
    readonly day: StatusCheckWindowCounts
    readonly week: StatusCheckWindowCounts
    readonly month: StatusCheckWindowCounts
}

export type StatusCheckRepositoryShape = {
    /** Every config when no ids are given; an empty array when the caller named none. */
    readonly listConfigs: (
        serviceIds?: readonly string[]
    ) => Effect.Effect<StatusCheckConfigRow[], StorageFailure, DatabasePort>
    readonly listServices: (serviceIds: readonly string[]) => Effect.Effect<
        {
            readonly id: string
            readonly name: string
            readonly isActive: boolean
        }[],
        StorageFailure
    >
    readonly findService: (
        serviceId: string
    ) => Effect.Effect<
        { readonly id: string; readonly name: string } | null,
        StorageFailure
    >
    readonly setEnabled: (
        serviceId: string,
        enabled: boolean,
        now: Date
    ) => Effect.Effect<StatusCheckConfigRow, StorageFailure, DatabasePort>
    readonly insertSample: (
        sample: StatusCheckSampleInsert
    ) => Effect.Effect<StatusCheckSampleRow, StorageFailure, DatabasePort>
    readonly latestSamples: (
        serviceIds: readonly string[]
    ) => Effect.Effect<
        Map<string, StatusCheckSampleRow>,
        StorageFailure,
        DatabasePort
    >
    readonly uptimeCounts: (
        serviceIds: readonly string[],
        windows: {
            readonly day: Date
            readonly week: Date
            readonly month: Date
        }
    ) => Effect.Effect<
        Map<string, StatusCheckUptimeCounts>,
        StorageFailure,
        DatabasePort
    >
    readonly prune: (
        before: Date
    ) => Effect.Effect<number, StorageFailure, DatabasePort>
}

const EMPTY_WINDOW = { up: 0, total: 0 }

export class StatusCheckRepository extends Context.Service<
    StatusCheckRepository,
    StatusCheckRepositoryShape
>()('fleet/StatusCheckRepository') {
    static readonly live = class StatusCheckRepositoryImpl implements StatusCheckRepositoryShape {
        constructor(private readonly peer?: PeerReads) {}

        listConfigs(
            serviceIds?: readonly string[]
        ): ReturnType<StatusCheckRepositoryShape['listConfigs']> {
            return Effect.gen(function* () {
                if (serviceIds?.length === 0) {
                    return []
                }
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    serviceIds === undefined
                        ? db.select().from(statusCheckConfigs)
                        : db
                              .select()
                              .from(statusCheckConfigs)
                              .where(
                                  inArray(statusCheckConfigs.serviceId, [
                                      ...serviceIds,
                                  ])
                              )
                )
            })
        }

        listServices(
            serviceIds: readonly string[]
        ): ReturnType<StatusCheckRepositoryShape['listServices']> {
            const peerReads = this.peer
            return Effect.gen(function* () {
                if (serviceIds.length === 0) return []
                const peer = yield* requirePeerReads(peerReads)
                const { services } = yield* peer.call(
                    'project',
                    projectInternalReadsContract,
                    (client) =>
                        client.serviceRefs({ ids: [...serviceIds] })
                )
                return services.map((service) => ({
                    id: service.id,
                    name: service.name,
                    isActive: service.isActive,
                }))
            })
        }

        findService(
            serviceId: string
        ): ReturnType<StatusCheckRepositoryShape['findService']> {
            const peerReads = this.peer
            return Effect.gen(function* () {
                const peer = yield* requirePeerReads(peerReads)
                const { services } = yield* peer.call(
                    'project',
                    projectInternalReadsContract,
                    (client) => client.serviceRefs({ ids: [serviceId] })
                )
                const service = services[0]
                return service === undefined
                    ? null
                    : { id: service.id, name: service.name }
            })
        }

        setEnabled(
            serviceId: string,
            enabled: boolean,
            now: Date
        ): ReturnType<StatusCheckRepositoryShape['setEnabled']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const rows = yield* storage(database, (db) =>
                    db
                        .insert(statusCheckConfigs)
                        .values({
                            serviceId,
                            enabled,
                            createdAt: now,
                            updatedAt: now,
                        })
                        .onConflictDoUpdate({
                            target: statusCheckConfigs.serviceId,
                            set: { enabled, updatedAt: now },
                        })
                        .returning()
                )
                const row = rows[0]
                if (row === undefined) {
                    return yield* Effect.fail(
                        new StorageFailure({
                            cause: new Error('upsert returned no row'),
                        })
                    )
                }
                return row
            })
        }

        insertSample(
            sample: StatusCheckSampleInsert
        ): ReturnType<StatusCheckRepositoryShape['insertSample']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const rows = yield* storage(database, (db) =>
                    db.insert(statusCheckSamples).values(sample).returning()
                )
                const row = rows[0]
                if (row === undefined) {
                    return yield* Effect.fail(
                        new StorageFailure({
                            cause: new Error('insert returned no row'),
                        })
                    )
                }
                return row
            })
        }

        latestSamples(
            serviceIds: readonly string[]
        ): ReturnType<StatusCheckRepositoryShape['latestSamples']> {
            return Effect.gen(function* () {
                if (serviceIds.length === 0) {
                    return new Map<string, StatusCheckSampleRow>()
                }
                const database = yield* DatabasePort
                const rows = yield* storage(database, (db) =>
                    db
                        .selectDistinctOn([statusCheckSamples.serviceId], {
                            id: statusCheckSamples.id,
                            serviceId: statusCheckSamples.serviceId,
                            observedAt: statusCheckSamples.observedAt,
                            outcome: statusCheckSamples.outcome,
                            latencyMs: statusCheckSamples.latencyMs,
                            statusCode: statusCheckSamples.statusCode,
                            error: statusCheckSamples.error,
                            certIssuer: statusCheckSamples.certIssuer,
                            certExpiresAt: statusCheckSamples.certExpiresAt,
                            createdAt: statusCheckSamples.createdAt,
                        })
                        .from(statusCheckSamples)
                        .where(
                            inArray(statusCheckSamples.serviceId, [
                                ...serviceIds,
                            ])
                        )
                        .orderBy(
                            statusCheckSamples.serviceId,
                            desc(statusCheckSamples.observedAt)
                        )
                )
                return new Map(rows.map((row) => [row.serviceId, row]))
            })
        }

        uptimeCounts(
            serviceIds: readonly string[],
            windows: {
                readonly day: Date
                readonly week: Date
                readonly month: Date
            }
        ): ReturnType<StatusCheckRepositoryShape['uptimeCounts']> {
            return Effect.gen(function* () {
                if (serviceIds.length === 0) {
                    return new Map<string, StatusCheckUptimeCounts>()
                }
                const database = yield* DatabasePort
                const rows = yield* storage(database, (db) =>
                    db
                        .select({
                            serviceId: statusCheckSamples.serviceId,
                            dayUp: sql<number>`(count(*) filter (where ${statusCheckSamples.observedAt} >= ${windows.day} and ${statusCheckSamples.outcome} = 'up'))::int`,
                            dayTotal: sql<number>`(count(*) filter (where ${statusCheckSamples.observedAt} >= ${windows.day}))::int`,
                            weekUp: sql<number>`(count(*) filter (where ${statusCheckSamples.observedAt} >= ${windows.week} and ${statusCheckSamples.outcome} = 'up'))::int`,
                            weekTotal: sql<number>`(count(*) filter (where ${statusCheckSamples.observedAt} >= ${windows.week}))::int`,
                            monthUp: sql<number>`(count(*) filter (where ${statusCheckSamples.observedAt} >= ${windows.month} and ${statusCheckSamples.outcome} = 'up'))::int`,
                            monthTotal: sql<number>`(count(*) filter (where ${statusCheckSamples.observedAt} >= ${windows.month}))::int`,
                        })
                        .from(statusCheckSamples)
                        .where(
                            and(
                                inArray(statusCheckSamples.serviceId, [
                                    ...serviceIds,
                                ]),
                                gte(
                                    statusCheckSamples.observedAt,
                                    windows.month
                                )
                            )
                        )
                        .groupBy(statusCheckSamples.serviceId)
                )
                return new Map(
                    rows.map((row) => [
                        row.serviceId,
                        {
                            day: { up: row.dayUp, total: row.dayTotal },
                            week: { up: row.weekUp, total: row.weekTotal },
                            month: { up: row.monthUp, total: row.monthTotal },
                        },
                    ])
                )
            })
        }

        prune(before: Date): ReturnType<StatusCheckRepositoryShape['prune']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const deleted = yield* storage(database, (db) =>
                    db
                        .delete(statusCheckSamples)
                        .where(lt(statusCheckSamples.observedAt, before))
                        .returning({ id: statusCheckSamples.id })
                )
                return deleted.length
            })
        }
    }
}

/** The zero counts a service with no samples gets. */
export const EMPTY_UPTIME_COUNTS: StatusCheckUptimeCounts = {
    day: EMPTY_WINDOW,
    week: EMPTY_WINDOW,
    month: EMPTY_WINDOW,
}
