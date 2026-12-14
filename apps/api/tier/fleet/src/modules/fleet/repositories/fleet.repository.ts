import { and, asc, desc, eq, gte, inArray, isNull, or } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    CLUSTER_NODE_RESOURCE_METRIC_VERSION,
    clusterNodes,
    clusterServerAllocations,
    clusterAdmissionRequests,
    clusterNodeMetrics,
    type ClusterNodeResourceSample,
} from '@deployer/schema/global/fleet/cluster'
import {
    nodeDrainStates,
    type NodeDrainStateRow,
} from '@deployer/schema/global/fleet/node-drain-state'
import type { GlobalDatabaseServiceShape } from '@deployer/shared/core/modules/database/services/global-database.service'

import { attempt } from '@deployer/shared/core/utils/effects'

/**
 * FleetRepository — the data-access layer for the cluster fleet model
 * (cluster_nodes, cluster_server_allocations,
 * cluster_org_admission_requests, cluster_node_metrics).
 *
 * Extracted from FleetService, which mixed ~16 raw Drizzle queries with
 * business logic. All query construction lives here; FleetService owns
 * aggregation, feasibility checks and view mapping.
 *
 * Each method is lifted into an Effect that fails with whatever the driver raised (an
 * infrastructure failure the boundary answers as internal). The query builders return rows when awaited.
 *
 * Every method yields `FleetDatabasePort` when it runs, so no constructor and no port record: this is a
 * class the module provides with `useClass`.
 */

/** The database the fleet module reads and writes: the shared global one (a Nest provider). */
export class FleetDatabasePort extends Context.Service<
    FleetDatabasePort,
    GlobalDatabaseServiceShape
>()('fleet/FleetDatabasePort') {}

/** Tag and implementation together: the tag is the contract, `live` the Drizzle implementation. */
export class FleetRepository extends Context.Service<
    FleetRepository,
    FleetRepositoryShape
>()('fleet/FleetRepository') {
    static readonly live = class FleetRepositoryImpl implements FleetRepositoryShape {
        listServersWithMetrics(): ReturnType<
            FleetRepositoryShape['listServersWithMetrics']
        > {
            return Effect.gen(function* () {
                const database = yield* FleetDatabasePort
                return yield* attempt(async () => {
                    const servers = await database.db
                        .select({
                            nodeId: clusterNodes.nodeId,
                            serverUrl: clusterNodes.serverUrl,
                            displayName: clusterNodes.displayName,
                            status: clusterNodes.status,
                            healthy: clusterNodes.healthy,
                            lastSeenAt: clusterNodes.lastSeenAt,
                            swarmNodeId: clusterNodes.swarmNodeId,
                            maxCpuMillicores: clusterNodes.maxCpuMillicores,
                            maxMemoryMb: clusterNodes.maxMemoryMb,
                            labels: clusterNodes.labels,
                        })
                        .from(clusterNodes)
                        .orderBy(asc(clusterNodes.displayName))

                    // One row per node: the NEWEST resource sample, not every
                    // sample ever written (the table is append-only). A node with
                    // no version-2 sample stays absent and the console prints
                    // "no samples" instead of a legacy mesh number labelled CPU.
                    const latest = await database.db
                        .selectDistinctOn([clusterNodeMetrics.nodeId], {
                            nodeId: clusterNodeMetrics.nodeId,
                            metrics: clusterNodeMetrics.metrics,
                            reportedAt: clusterNodeMetrics.reportedAt,
                        })
                        .from(clusterNodeMetrics)
                        .where(
                            gte(
                                clusterNodeMetrics.metricVersion,
                                CLUSTER_NODE_RESOURCE_METRIC_VERSION
                            )
                        )
                        .orderBy(
                            clusterNodeMetrics.nodeId,
                            desc(clusterNodeMetrics.reportedAt)
                        )

                    const byNode = new Map<
                        string,
                        {
                            metrics: ClusterNodeResourceSample
                            reportedAt: Date
                        }
                    >()
                    for (const row of latest) {
                        byNode.set(row.nodeId, {
                            metrics: row.metrics,
                            reportedAt: row.reportedAt,
                        })
                    }

                    return servers.map((server) => {
                        const sample = byNode.get(server.nodeId)
                        return {
                            ...server,
                            labels: server.labels ?? {},
                            cpuUsage: sample?.metrics ?? null,
                            reportedAt: sample?.reportedAt ?? null,
                        }
                    })
                })
            })
        }

        listNodeMetricSamples(
            nodeId: string,
            since: Date
        ): ReturnType<FleetRepositoryShape['listNodeMetricSamples']> {
            return Effect.gen(function* () {
                const database = yield* FleetDatabasePort
                return yield* attempt(async () => {
                    return (
                        database.db
                            .select({
                                reportedAt: clusterNodeMetrics.reportedAt,
                                metrics: clusterNodeMetrics.metrics,
                            })
                            .from(clusterNodeMetrics)
                            .where(
                                and(
                                    eq(clusterNodeMetrics.nodeId, nodeId),
                                    gte(clusterNodeMetrics.reportedAt, since),
                                    gte(
                                        clusterNodeMetrics.metricVersion,
                                        CLUSTER_NODE_RESOURCE_METRIC_VERSION
                                    )
                                )
                            )
                            .orderBy(asc(clusterNodeMetrics.reportedAt))
                            // ponytail: a day of 30 s samples is 2 880 rows; cap the
                            // read until the sampler cadence or window grows.
                            .limit(2_000)
                    )
                })
            })
        }

        listEnabledAllocations(): ReturnType<
            FleetRepositoryShape['listEnabledAllocations']
        > {
            return Effect.gen(function* () {
                const database = yield* FleetDatabasePort
                return yield* attempt(async () => {
                    return database.db
                        .select({
                            serverNodeId: clusterServerAllocations.serverNodeId,
                            cpuMillicores:
                                clusterServerAllocations.cpuMillicores,
                            memoryMb: clusterServerAllocations.memoryMb,
                        })
                        .from(clusterServerAllocations)
                        .where(eq(clusterServerAllocations.isEnabled, true))
                })
            })
        }

        updateServerCapacity(
            nodeId: string,
            maxCpuMillicores: number | null,
            maxMemoryMb: number | null
        ): ReturnType<FleetRepositoryShape['updateServerCapacity']> {
            return Effect.gen(function* () {
                const database = yield* FleetDatabasePort
                return yield* attempt(async () => {
                    const [row] = await database.db
                        .update(clusterNodes)
                        .set({
                            maxCpuMillicores,
                            maxMemoryMb,
                            updatedAt: new Date(),
                        })
                        .where(eq(clusterNodes.nodeId, nodeId))
                        .returning()
                    return row ?? null
                })
            })
        }

        listAllocationsWithNames(filters: {
            serverNodeId?: string
        }): ReturnType<FleetRepositoryShape['listAllocationsWithNames']> {
            return Effect.gen(function* () {
                const database = yield* FleetDatabasePort
                return yield* attempt(async () => {
                    const conditions = [
                        filters.serverNodeId
                            ? eq(
                                  clusterServerAllocations.serverNodeId,
                                  filters.serverNodeId
                              )
                            : undefined,
                    ].filter(Boolean)

                    return database.db
                        .select({
                            allocation: clusterServerAllocations,
                            serverUrl: clusterNodes.serverUrl,
                        })
                        .from(clusterServerAllocations)
                        .leftJoin(
                            clusterNodes,
                            eq(
                                clusterNodes.nodeId,
                                clusterServerAllocations.serverNodeId
                            )
                        )
                        .where(
                            conditions.length > 0
                                ? and(...conditions)
                                : undefined
                        )
                        .orderBy(desc(clusterServerAllocations.updatedAt))
                })
            })
        }

        listAllocations(): ReturnType<FleetRepositoryShape['listAllocations']> {
            return Effect.gen(function* () {
                const database = yield* FleetDatabasePort
                return yield* attempt(async () => {
                    return database.db
                        .select({
                            allocation: clusterServerAllocations,
                            serverUrl: clusterNodes.serverUrl,
                        })
                        .from(clusterServerAllocations)
                        .leftJoin(
                            clusterNodes,
                            eq(
                                clusterNodes.nodeId,
                                clusterServerAllocations.serverNodeId
                            )
                        )
                        .orderBy(desc(clusterServerAllocations.updatedAt))
                })
            })
        }

        /**
         * The allocations a user may use: only the nodes their OWN approved
         * admission request was decided on (CLUSTER-008). The allocation table has
         * no owner — a node budget is shared — so ownership is the approval.
         */
        listAllocationsForRequester(
            requesterUserId: string
        ): ReturnType<FleetRepositoryShape['listAllocationsForRequester']> {
            return Effect.gen(function* () {
                const database = yield* FleetDatabasePort
                return yield* attempt(async () => {
                    const approved = await database.db
                        .select({
                            nodeId: clusterAdmissionRequests.decisionServerNodeId,
                        })
                        .from(clusterAdmissionRequests)
                        .where(
                            and(
                                eq(
                                    clusterAdmissionRequests.requesterUserId,
                                    requesterUserId
                                ),
                                eq(clusterAdmissionRequests.status, 'approved')
                            )
                        )
                    const nodeIds = approved
                        .map((row) => row.nodeId)
                        .filter((nodeId): nodeId is string => nodeId !== null)
                    if (nodeIds.length === 0) return []
                    return database.db
                        .select({
                            allocation: clusterServerAllocations,
                            serverUrl: clusterNodes.serverUrl,
                        })
                        .from(clusterServerAllocations)
                        .leftJoin(
                            clusterNodes,
                            eq(
                                clusterNodes.nodeId,
                                clusterServerAllocations.serverNodeId
                            )
                        )
                        .where(
                            inArray(
                                clusterServerAllocations.serverNodeId,
                                nodeIds
                            )
                        )
                        .orderBy(desc(clusterServerAllocations.updatedAt))
                })
            })
        }

        findEnabledAllocations(
            serverNodeId?: string
        ): ReturnType<FleetRepositoryShape['findEnabledAllocations']> {
            return Effect.gen(function* () {
                const database = yield* FleetDatabasePort
                return yield* attempt(async () => {
                    const conditions = [
                        eq(clusterServerAllocations.isEnabled, true),
                        serverNodeId
                            ? eq(
                                  clusterServerAllocations.serverNodeId,
                                  serverNodeId
                              )
                            : undefined,
                    ].filter(Boolean)

                    return database.db
                        .select({
                            allocation: clusterServerAllocations,
                            serverUrl: clusterNodes.serverUrl,
                            maxCpuMillicores: clusterNodes.maxCpuMillicores,
                            maxMemoryMb: clusterNodes.maxMemoryMb,
                        })
                        .from(clusterServerAllocations)
                        .leftJoin(
                            clusterNodes,
                            eq(
                                clusterNodes.nodeId,
                                clusterServerAllocations.serverNodeId
                            )
                        )
                        .where(
                            conditions.length > 0
                                ? and(...conditions)
                                : undefined
                        )
                })
            })
        }

        /**
         * The write half of an allocation upsert, as ONE statement.
         *
         * `cluster_server_allocations` has a unique index on `server_node_id`, so the insert is
         * the lock: two concurrent upserts of the same node serialise in the database and both
         * end with the last submitted values, instead of one reading "absent" while the other
         * inserts and the loser failing on the constraint.
         */
        upsertAllocation(values: {
            serverNodeId: string
            allocationMode: string
            cpuMillicores: number
            memoryMb: number
            maxServices: number | null
            isEnabled: boolean
        }): ReturnType<FleetRepositoryShape['upsertAllocation']> {
            return Effect.gen(function* () {
                const database = yield* FleetDatabasePort
                return yield* attempt(async () => {
                    return database.db
                        .insert(clusterServerAllocations)
                        .values({
                            serverNodeId: values.serverNodeId,
                            allocationMode: values.allocationMode as never,
                            cpuMillicores: values.cpuMillicores,
                            memoryMb: values.memoryMb,
                            maxServices: values.maxServices,
                            isEnabled: values.isEnabled,
                        })
                        .onConflictDoUpdate({
                            target: clusterServerAllocations.serverNodeId,
                            set: {
                                allocationMode: values.allocationMode as never,
                                cpuMillicores: values.cpuMillicores,
                                memoryMb: values.memoryMb,
                                maxServices: values.maxServices,
                                isEnabled: values.isEnabled,
                                updatedAt: new Date(),
                            },
                        })
                        .returning()
                })
            })
        }

        deleteAllocation(
            serverNodeId: string
        ): ReturnType<FleetRepositoryShape['deleteAllocation']> {
            return Effect.gen(function* () {
                const database = yield* FleetDatabasePort
                return yield* attempt(async () => {
                    return database.db
                        .delete(clusterServerAllocations)
                        .where(
                            eq(
                                clusterServerAllocations.serverNodeId,
                                serverNodeId
                            )
                        )
                })
            })
        }

        insertAdmissionRequest(values: {
            requestedServerNodeId: string | null
            requestedCpuMillicores: number
            requestedMemoryMb: number
            requestedServices: number
            requesterUserId: string
            requesterNote: string | null
        }): ReturnType<FleetRepositoryShape['insertAdmissionRequest']> {
            return Effect.gen(function* () {
                const database = yield* FleetDatabasePort
                return yield* attempt(async () => {
                    return database.db
                        .insert(clusterAdmissionRequests)
                        .values({
                            status: 'pending',
                            requestedServerNodeId: values.requestedServerNodeId,
                            requestedCpuMillicores:
                                values.requestedCpuMillicores,
                            requestedMemoryMb: values.requestedMemoryMb,
                            requestedServices: values.requestedServices,
                            requesterUserId: values.requesterUserId,
                            requesterNote: values.requesterNote,
                        })
                        .returning()
                })
            })
        }

        listAdmissionRequests(
            status?: string,
            requesterUserId?: string
        ): ReturnType<FleetRepositoryShape['listAdmissionRequests']> {
            return Effect.gen(function* () {
                const database = yield* FleetDatabasePort
                return yield* attempt(async () => {
                    const conditions = [
                        status
                            ? eq(
                                  clusterAdmissionRequests.status,
                                  status as never
                              )
                            : undefined,
                        requesterUserId
                            ? eq(
                                  clusterAdmissionRequests.requesterUserId,
                                  requesterUserId
                              )
                            : undefined,
                    ].filter(Boolean)

                    return database.db
                        .select({
                            request: clusterAdmissionRequests,
                        })
                        .from(clusterAdmissionRequests)
                        .where(
                            conditions.length > 0
                                ? and(...conditions)
                                : undefined
                        )
                        .orderBy(desc(clusterAdmissionRequests.createdAt))
                })
            })
        }

        findAdmissionRequest(
            requestId: string
        ): ReturnType<FleetRepositoryShape['findAdmissionRequest']> {
            return Effect.gen(function* () {
                const database = yield* FleetDatabasePort
                return yield* attempt(async () => {
                    const [row] = await database.db
                        .select()
                        .from(clusterAdmissionRequests)
                        .where(eq(clusterAdmissionRequests.id, requestId))
                        .limit(1)
                    return row ?? null
                })
            })
        }

        /**
         * Decide a PENDING request, as one conditional statement.
         *
         * `status = 'pending'` is in the WHERE, so the database (not a prior read) picks the
         * winner: two reviewers deciding the same request concurrently produce exactly one row,
         * and the loser gets `[]` and reports a conflict instead of overwriting the decision.
         */
        /**
         * The registry row a lifecycle call names, by EITHER id: the registry
         * `nodeId` dashboard routes carry, or the swarm id the engine carries.
         */
        findServerByAnyId(
            id: string
        ): ReturnType<FleetRepositoryShape['findServerByAnyId']> {
            return Effect.gen(function* () {
                const database = yield* FleetDatabasePort
                return yield* attempt(async () => {
                    const [row] = await database.db
                        .select()
                        .from(clusterNodes)
                        .where(
                            or(
                                eq(clusterNodes.nodeId, id),
                                eq(clusterNodes.swarmNodeId, id)
                            )
                        )
                        .limit(1)
                    return row ?? null
                })
            })
        }

        getNodeDrainState(
            nodeId: string
        ): ReturnType<FleetRepositoryShape['getNodeDrainState']> {
            return Effect.gen(function* () {
                const database = yield* FleetDatabasePort
                return yield* attempt(async () => {
                    const [row] = await database.db
                        .select()
                        .from(nodeDrainStates)
                        .where(eq(nodeDrainStates.nodeId, nodeId))
                        .limit(1)
                    return row ?? null
                })
            })
        }

        /**
         * Store the pending preview: its action, token hash/expiry and the exact
         * snapshot the operator saw. One statement on the node primary key, so a
         * newer preview replaces an older pending one atomically — the older
         * token stops matching the stored hash and is refused at apply.
         */
        upsertNodeDrainPreview(values: {
            nodeId: string
            swarmNodeId: string | null
            pendingAction: string | null
            pendingTokenHash: string | null
            pendingTokenExpiresAt: Date | null
            previewSnapshot: Record<string, unknown>
        }): ReturnType<FleetRepositoryShape['upsertNodeDrainPreview']> {
            return Effect.gen(function* () {
                const database = yield* FleetDatabasePort
                return yield* attempt(async () => {
                    const [row] = await database.db
                        .insert(nodeDrainStates)
                        .values({
                            nodeId: values.nodeId,
                            swarmNodeId: values.swarmNodeId,
                            pendingAction: values.pendingAction,
                            pendingTokenHash: values.pendingTokenHash,
                            pendingTokenExpiresAt: values.pendingTokenExpiresAt,
                            pendingTokenConsumedAt: null,
                            previewSnapshot: values.previewSnapshot,
                        })
                        .onConflictDoUpdate({
                            target: nodeDrainStates.nodeId,
                            set: {
                                swarmNodeId: values.swarmNodeId,
                                pendingAction: values.pendingAction,
                                pendingTokenHash: values.pendingTokenHash,
                                pendingTokenExpiresAt:
                                    values.pendingTokenExpiresAt,
                                pendingTokenConsumedAt: null,
                                previewSnapshot: values.previewSnapshot,
                                updatedAt: new Date(),
                            },
                        })
                        .returning()
                    return row ?? null
                })
            })
        }

        /**
         * Consume the pending token and record the applied state, as ONE
         * conditional statement: the token hash matches and is unconsumed, so
         * two concurrent applies of the same preview produce exactly one row;
         * the loser gets `null` and reports the token already consumed instead
         * of overwriting the winner's decision.
         */
        applyNodeDrainState(values: {
            nodeId: string
            tokenHash: string
            state: 'active' | 'paused' | 'draining'
            previousState: 'active' | 'paused' | 'draining'
            action: string
            actorUserId: string
            appliedAt: Date
        }): ReturnType<FleetRepositoryShape['applyNodeDrainState']> {
            return Effect.gen(function* () {
                const database = yield* FleetDatabasePort
                return yield* attempt(async () => {
                    const [row] = await database.db
                        .update(nodeDrainStates)
                        .set({
                            state: values.state,
                            previousState: values.previousState,
                            lastAction: values.action,
                            lastActorUserId: values.actorUserId,
                            lastAppliedAt: values.appliedAt,
                            pendingTokenConsumedAt: values.appliedAt,
                            updatedAt: new Date(),
                        })
                        .where(
                            and(
                                eq(nodeDrainStates.nodeId, values.nodeId),
                                eq(
                                    nodeDrainStates.pendingTokenHash,
                                    values.tokenHash
                                ),
                                isNull(nodeDrainStates.pendingTokenConsumedAt)
                            )
                        )
                        .returning()
                    return row ?? null
                })
            })
        }

        decideAdmissionRequestIfPending(
            requestId: string,
            decision: string,
            reviewerNote: string | null,
            decisionServerNodeId: string | null,
            reviewedByUserId: string
        ): ReturnType<FleetRepositoryShape['decideAdmissionRequestIfPending']> {
            return Effect.gen(function* () {
                const database = yield* FleetDatabasePort
                return yield* attempt(async () => {
                    const [row] = await database.db
                        .update(clusterAdmissionRequests)
                        .set({
                            status: decision as never,
                            reviewerNote,
                            decisionServerNodeId,
                            reviewedByUserId,
                            reviewedAt: new Date(),
                            updatedAt: new Date(),
                        })
                        .where(
                            and(
                                eq(clusterAdmissionRequests.id, requestId),
                                eq(clusterAdmissionRequests.status, 'pending')
                            )
                        )
                        .returning()
                    return row ?? null
                })
            })
        }

        updateNodeLabels(
            nodeId: string,
            labels: Record<string, string>
        ): ReturnType<FleetRepositoryShape['updateNodeLabels']> {
            return Effect.gen(function* () {
                const database = yield* FleetDatabasePort
                return yield* attempt(async () => {
                    const [row] = await database.db
                        .update(clusterNodes)
                        .set({
                            labels,
                            labelsUpdatedAt: new Date(),
                            updatedAt: new Date(),
                        })
                        .where(eq(clusterNodes.nodeId, nodeId))
                        .returning()
                    return row ?? null
                })
            })
        }
    }
}

/**
 * The fleet table access, one method per query. Every method yields `FleetDatabasePort` when it runs,
 * so the requirement is in its `R` and a caller provides the database rather than the repository
 * being built around it.
 */
export type FleetRepositoryShape = {
    readonly listServersWithMetrics: () => Effect.Effect<
        {
            nodeId: string
            serverUrl: string
            displayName: string | null
            status: typeof clusterNodes.$inferSelect.status
            healthy: boolean
            lastSeenAt: Date | null
            swarmNodeId: string | null
            maxCpuMillicores: number | null
            maxMemoryMb: number | null
            labels: Record<string, string>
            /** The newest resource sample; null when the node never reported one. */
            cpuUsage: ClusterNodeResourceSample | null
            reportedAt: Date | null
        }[],
        unknown,
        FleetDatabasePort
    >
    readonly listNodeMetricSamples: (
        nodeId: string,
        since: Date
    ) => Effect.Effect<
        { reportedAt: Date; metrics: ClusterNodeResourceSample }[],
        unknown,
        FleetDatabasePort
    >
    readonly listEnabledAllocations: () => Effect.Effect<
        {
            serverNodeId: string
            cpuMillicores: number | null
            memoryMb: number | null
        }[],
        unknown,
        FleetDatabasePort
    >
    readonly updateServerCapacity: (
        nodeId: string,
        maxCpuMillicores: number | null,
        maxMemoryMb: number | null
    ) => Effect.Effect<
        typeof clusterNodes.$inferSelect | null,
        unknown,
        FleetDatabasePort
    >
    readonly listAllocationsWithNames: (filters: {
        serverNodeId?: string
    }) => Effect.Effect<
        {
            allocation: typeof clusterServerAllocations.$inferSelect
            serverUrl: string | null
        }[],
        unknown,
        FleetDatabasePort
    >
    readonly listAllocations: () => Effect.Effect<
        {
            allocation: typeof clusterServerAllocations.$inferSelect
            serverUrl: string | null
        }[],
        unknown,
        FleetDatabasePort
    >
    readonly listAllocationsForRequester: (
        requesterUserId: string
    ) => Effect.Effect<
        {
            allocation: typeof clusterServerAllocations.$inferSelect
            serverUrl: string | null
        }[],
        unknown,
        FleetDatabasePort
    >
    readonly findEnabledAllocations: (serverNodeId?: string) => Effect.Effect<
        {
            allocation: typeof clusterServerAllocations.$inferSelect
            serverUrl: string | null
            maxCpuMillicores: number | null
            maxMemoryMb: number | null
        }[],
        unknown,
        FleetDatabasePort
    >
    readonly upsertAllocation: (values: {
        serverNodeId: string
        allocationMode: string
        cpuMillicores: number
        memoryMb: number
        maxServices: number | null
        isEnabled: boolean
    }) => Effect.Effect<
        (typeof clusterServerAllocations.$inferSelect)[],
        unknown,
        FleetDatabasePort
    >
    readonly deleteAllocation: (
        serverNodeId: string
    ) => Effect.Effect<{ rowCount: number | null }, unknown, FleetDatabasePort>
    readonly insertAdmissionRequest: (values: {
        requestedServerNodeId: string | null
        requestedCpuMillicores: number
        requestedMemoryMb: number
        requestedServices: number
        requesterUserId: string
        requesterNote: string | null
    }) => Effect.Effect<
        (typeof clusterAdmissionRequests.$inferSelect)[],
        unknown,
        FleetDatabasePort
    >
    readonly listAdmissionRequests: (
        status?: string,
        requesterUserId?: string
    ) => Effect.Effect<
        { request: typeof clusterAdmissionRequests.$inferSelect }[],
        unknown,
        FleetDatabasePort
    >
    readonly findAdmissionRequest: (
        requestId: string
    ) => Effect.Effect<
        typeof clusterAdmissionRequests.$inferSelect | null,
        unknown,
        FleetDatabasePort
    >
    readonly decideAdmissionRequestIfPending: (
        requestId: string,
        decision: string,
        reviewerNote: string | null,
        decisionServerNodeId: string | null,
        reviewedByUserId: string
    ) => Effect.Effect<
        typeof clusterAdmissionRequests.$inferSelect | null,
        unknown,
        FleetDatabasePort
    >
    readonly findServerByAnyId: (
        id: string
    ) => Effect.Effect<
        typeof clusterNodes.$inferSelect | null,
        unknown,
        FleetDatabasePort
    >
    readonly getNodeDrainState: (
        nodeId: string
    ) => Effect.Effect<NodeDrainStateRow | null, unknown, FleetDatabasePort>
    readonly upsertNodeDrainPreview: (values: {
        nodeId: string
        swarmNodeId: string | null
        pendingAction: string | null
        pendingTokenHash: string | null
        pendingTokenExpiresAt: Date | null
        previewSnapshot: Record<string, unknown>
    }) => Effect.Effect<NodeDrainStateRow | null, unknown, FleetDatabasePort>
    readonly applyNodeDrainState: (values: {
        nodeId: string
        tokenHash: string
        state: 'active' | 'paused' | 'draining'
        previousState: 'active' | 'paused' | 'draining'
        action: string
        actorUserId: string
        appliedAt: Date
    }) => Effect.Effect<NodeDrainStateRow | null, unknown, FleetDatabasePort>
    readonly updateNodeLabels: (
        nodeId: string,
        labels: Record<string, string>
    ) => Effect.Effect<
        typeof clusterNodes.$inferSelect | null,
        unknown,
        FleetDatabasePort
    >
}
