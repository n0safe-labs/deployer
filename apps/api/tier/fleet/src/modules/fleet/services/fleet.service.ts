import { Context, Effect } from 'effect'

import {
    clusterNodes,
    clusterServerAllocations,
    clusterAdmissionRequests,
} from '@deployer/nest-schema/global/fleet/cluster'

import { FleetInvalid, FleetNotFound } from '../../../core/fleet.errors'
import { bucketNodeSamples } from './node-metrics-history'

import type { FleetRepositoryShape } from '../repositories/fleet.repository'

type ServerRow = typeof clusterNodes.$inferSelect
type AllocationRow = typeof clusterServerAllocations.$inferSelect
type AdmissionRequestRow = typeof clusterAdmissionRequests.$inferSelect

/**
 * Fleet Service — business logic over the cluster fleet data model
 * (cluster_nodes, cluster_server_allocations, cluster_org_admission_requests).
 *
 * All data access is delegated to the repository; this owns aggregation, capacity feasibility and
 * view mapping. Backs the `nodes.*` ORPC contract. A use case fails with `FleetNotFound` or
 * `FleetInvalid` of its own, or with whatever the database raised.
 */
const toServerSummary = <M>(
    row: ServerRow,
    metrics: M,
    summary: { services: number; cpuMillicores: number; memoryMb: number }
) => {
    return {
        nodeId: row.nodeId,
        serverUrl: row.serverUrl,
        displayName: row.displayName,
        status: row.status,
        healthy: row.healthy,
        lastSeenAt: row.lastSeenAt ? row.lastSeenAt.toISOString() : null,
        maxCpuMillicores: row.maxCpuMillicores,
        maxMemoryMb: row.maxMemoryMb,
        metrics,
        allocationSummary: summary,
    }
}

const toAllocation = (row: AllocationRow, serverUrl: string | null) => {
    return {
        id: row.id,
        serverNodeId: row.serverNodeId,
        serverUrl,
        allocationMode: row.allocationMode,
        cpuMillicores: row.cpuMillicores,
        memoryMb: row.memoryMb,
        maxServices: row.maxServices,
        isEnabled: row.isEnabled,
        updatedAt: row.updatedAt.toISOString(),
    }
}

const toAdmissionRequest = (row: AdmissionRequestRow) => {
    return {
        id: row.id,
        status: row.status,
        requestedServerNodeId: row.requestedServerNodeId,
        decisionServerNodeId: row.decisionServerNodeId,
        requestedCpuMillicores: row.requestedCpuMillicores,
        requestedMemoryMb: row.requestedMemoryMb,
        requestedServices: row.requestedServices,
        requesterUserId: row.requesterUserId,
        requesterNote: row.requesterNote,
        reviewedByUserId: row.reviewedByUserId,
        reviewerNote: row.reviewerNote,
        reviewedAt: row.reviewedAt ? row.reviewedAt.toISOString() : null,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
    }
}

/**
 * The fleet's use cases over the cluster fleet model.
 *
 * The repository is a constructor argument, not something the methods yield: the shape's channel says so, so
 * yielding the tag would widen every channel and ripple into every caller. The module wires it with a factory
 * that only does `new FleetService.live(repository)`.
 */
export class FleetServiceImpl {
    constructor(private readonly repository: FleetRepositoryShape) {}

    listServers() {
        return Effect.gen({ self: this }, function* () {
            const rows = yield* this.repository.listServersWithMetrics()

            const items = rows.map((row) => {
                const sample = row.metrics
                return {
                    nodeId: row.nodeId,
                    serverUrl: row.serverUrl,
                    displayName: row.displayName,
                    status: row.status,
                    healthy: row.healthy,
                    lastSeenAt: row.lastSeenAt
                        ? row.lastSeenAt.toISOString()
                        : null,
                    swarmNodeId: row.swarmNodeId ?? null,
                    maxCpuMillicores: row.maxCpuMillicores,
                    maxMemoryMb: row.maxMemoryMb,
                    // No sample and no timestamp is `null`, never a figure dated "now".
                    metrics:
                        sample !== null && row.reportedAt !== null
                            ? {
                                  cpuUsage: sample.cpuUsage,
                                  memoryUsage: sample.memoryUsage,
                                  cpuMillicores: sample.cpuMillicores,
                                  memoryTotalMb: sample.memoryTotalMb,
                                  memoryUsedMb: sample.memoryUsedMb,
                                  runningContainers: sample.runningContainers,
                                  reportedAt: row.reportedAt.toISOString(),
                              }
                            : null,
                    allocationSummary: {
                        services: 0,
                        cpuMillicores: 0,
                        memoryMb: 0,
                    },
                }
            })

            // Aggregate allocation summary per server.
            const allocations = yield* this.repository.listEnabledAllocations()
            const summaryByServer = new Map<
                string,
                { services: number; cpuMillicores: number; memoryMb: number }
            >()
            for (const allocation of allocations) {
                const current = summaryByServer.get(
                    allocation.serverNodeId
                ) ?? { services: 0, cpuMillicores: 0, memoryMb: 0 }
                current.services += 1
                current.cpuMillicores += allocation.cpuMillicores ?? 0
                current.memoryMb += allocation.memoryMb ?? 0
                summaryByServer.set(allocation.serverNodeId, current)
            }

            for (const item of items) {
                item.allocationSummary = summaryByServer.get(item.nodeId) ?? {
                    services: 0,
                    cpuMillicores: 0,
                    memoryMb: 0,
                }
            }

            return {
                items,
                // ponytail: the fleet read is one authoritative snapshot, not a paged ledger — until it
                // pages in SQL, the meta states exactly that instead of inventing a window.
                meta: {
                    total: items.length,
                    page: 1,
                    pageSize: Math.max(items.length, 1),
                    hasMore: false,
                },
            }
        })
    }

    /**
     * The node's sampled resource history, bucketed for a chart. Reads the one
     * table the sampler writes (`cluster_node_metrics`, version 2) and never
     * synthesises a point: an empty window is an empty list.
     */
    metricsHistory(input: { serverNodeId: string; windowMinutes?: number }) {
        return Effect.gen({ self: this }, function* () {
            const windowMinutes = input.windowMinutes ?? 60
            const end = new Date()
            const start = new Date(end.getTime() - windowMinutes * 60_000)
            const samples = yield* this.repository.listNodeMetricSamples(
                input.serverNodeId,
                start
            )
            return {
                nodeId: input.serverNodeId,
                windowMinutes,
                points: bucketNodeSamples(samples, { end, windowMinutes }),
            }
        })
    }

    setServerCapacity(input: {
        serverNodeId: string
        maxCpuMillicores: number | null
        maxMemoryMb: number | null
    }) {
        return Effect.gen({ self: this }, function* () {
            // Committed is Σ enabled allocations — the same arithmetic the
            // console's capacity ledger prints. A ceiling below it is refused
            // here so the CLI cannot record what the UI would refuse.
            const allocations = yield* this.repository.listEnabledAllocations()
            const allocationSummary = allocations.reduce(
                (summary, allocation) => {
                    if (allocation.serverNodeId !== input.serverNodeId)
                        return summary
                    summary.services += 1
                    summary.cpuMillicores += allocation.cpuMillicores ?? 0
                    summary.memoryMb += allocation.memoryMb ?? 0
                    return summary
                },
                { services: 0, cpuMillicores: 0, memoryMb: 0 }
            )
            const cpuOver =
                input.maxCpuMillicores !== null &&
                allocationSummary.cpuMillicores > input.maxCpuMillicores
            const memoryOver =
                input.maxMemoryMb !== null &&
                allocationSummary.memoryMb > input.maxMemoryMb
            if (cpuOver || memoryOver) {
                return yield* new FleetInvalid({
                    reason: `Ceiling ${input.maxCpuMillicores ?? '—'} mCPU · ${input.maxMemoryMb ?? '—'} MiB on node ${input.serverNodeId} is below the ${allocationSummary.cpuMillicores} mCPU · ${allocationSummary.memoryMb} MiB committed by ${allocationSummary.services} allocation(s)`,
                })
            }
            const row = yield* this.repository.updateServerCapacity(
                input.serverNodeId,
                input.maxCpuMillicores,
                input.maxMemoryMb
            )
            if (!row) {
                return yield* new FleetNotFound({
                    reason: `Cluster node ${input.serverNodeId} not found`,
                })
            }
            return toServerSummary(row, null, allocationSummary)
        })
    }

    listAllocations(query: { serverNodeId?: string }) {
        return Effect.gen({ self: this }, function* () {
            const rows = yield* this.repository.listAllocationsWithNames(query)
            return {
                items: rows.map((row) =>
                    toAllocation(row.allocation, row.serverUrl)
                ),
            }
        })
    }

    listMyAllocations(userId: string) {
        return Effect.gen({ self: this }, function* () {
            // A node allocation has no owner column: ownership is the user's own
            // APPROVED admission request for that node (CLUSTER-008).
            const rows =
                yield* this.repository.listAllocationsForRequester(userId)
            return {
                items: rows.map((row) =>
                    toAllocation(row.allocation, row.serverUrl)
                ),
            }
        })
    }

    checkMyAdmission(input: {
        requestedCpuMillicores: number
        requestedMemoryMb: number
        requestedServices: number
        serverNodeId?: string
    }) {
        return Effect.gen({ self: this }, function* () {
            const rows = yield* this.repository.findEnabledAllocations(
                input.serverNodeId
            )

            const candidates = rows.map((row) => ({
                allocationId: row.allocation.id,
                serverNodeId: row.allocation.serverNodeId,
                serverUrl: row.serverUrl,
                allocationMode: row.allocation.allocationMode,
                availableCpuMillicores: Math.max(
                    0,
                    (row.maxCpuMillicores ?? 0) - row.allocation.cpuMillicores
                ),
                availableMemoryMb: Math.max(
                    0,
                    (row.maxMemoryMb ?? 0) - row.allocation.memoryMb
                ),
                maxServices: row.allocation.maxServices,
            }))

            const feasible = candidates.find(
                (candidate) =>
                    candidate.availableCpuMillicores >=
                        input.requestedCpuMillicores &&
                    candidate.availableMemoryMb >= input.requestedMemoryMb &&
                    (input.requestedServices <= 0 ||
                        candidate.maxServices == null ||
                        candidate.maxServices >= input.requestedServices)
            )

            return {
                allowed: feasible != null,
                reason: feasible
                    ? null
                    : candidates.length === 0
                      ? 'No enabled allocation for the requested node'
                      : 'No allocation has enough remaining capacity for the requested resources',
                evaluatedAt: new Date().toISOString(),
                candidates,
            }
        })
    }

    createMyAdmissionRequest(
        userId: string,
        input: {
            requestedCpuMillicores: number
            requestedMemoryMb: number
            requestedServices: number
            requestedServerNodeId?: string
            requesterNote?: string | null
        }
    ) {
        return Effect.gen({ self: this }, function* () {
            const [row] = yield* this.repository.insertAdmissionRequest({
                requestedServerNodeId: input.requestedServerNodeId ?? null,
                requestedCpuMillicores: input.requestedCpuMillicores,
                requestedMemoryMb: input.requestedMemoryMb,
                requestedServices: input.requestedServices,
                requesterUserId: userId,
                requesterNote: input.requesterNote ?? null,
            })
            if (!row) {
                return yield* new FleetInvalid({
                    reason: 'Failed to create admission request',
                })
            }
            return toAdmissionRequest(row)
        })
    }

    listMyAdmissionRequests(userId: string, query: { status?: string }) {
        return Effect.gen({ self: this }, function* () {
            const rows = yield* this.repository.listAdmissionRequests(
                query.status,
                userId
            )
            return { items: rows.map((row) => toAdmissionRequest(row.request)) }
        })
    }

    upsertAllocation(input: {
        serverNodeId: string
        allocationMode: string
        cpuMillicores: number
        memoryMb: number
        maxServices?: number | null
        isEnabled?: boolean
    }) {
        return Effect.gen({ self: this }, function* () {
            // An allocation above the node's own ceiling can never be met; the
            // console refuses it too. No ceiling recorded means no check.
            // ponytail: this reads the whole registry; add `findServer(nodeId)`
            // when the fleet outgrows a single page.
            const servers = yield* this.repository.listServersWithMetrics()
            const server = servers.find(
                (entry) => entry.nodeId === input.serverNodeId
            )
            if (server) {
                const cpuOver =
                    server.maxCpuMillicores !== null &&
                    input.cpuMillicores > server.maxCpuMillicores
                const memoryOver =
                    server.maxMemoryMb !== null &&
                    input.memoryMb > server.maxMemoryMb
                if (cpuOver || memoryOver) {
                    return yield* new FleetInvalid({
                        reason: `Allocation ${input.cpuMillicores} mCPU · ${input.memoryMb} MiB exceeds the ceiling ${server.maxCpuMillicores ?? '—'} mCPU · ${server.maxMemoryMb ?? '—'} MiB on node ${input.serverNodeId}`,
                    })
                }
            }

            const [existing] = yield* this.repository.findAllocation(
                input.serverNodeId
            )

            const rows = existing
                ? yield* this.repository.updateAllocation(existing.id, {
                      allocationMode: input.allocationMode,
                      cpuMillicores: input.cpuMillicores,
                      memoryMb: input.memoryMb,
                      maxServices: input.maxServices ?? null,
                      isEnabled: input.isEnabled ?? true,
                  })
                : yield* this.repository.insertAllocation({
                      serverNodeId: input.serverNodeId,
                      allocationMode: input.allocationMode,
                      cpuMillicores: input.cpuMillicores,
                      memoryMb: input.memoryMb,
                      maxServices: input.maxServices ?? null,
                      isEnabled: input.isEnabled ?? true,
                  })

            const [row] = rows
            if (!row) {
                return yield* new FleetInvalid({
                    reason: 'Failed to upsert allocation',
                })
            }
            return toAllocation(row, null)
        })
    }

    deleteAllocation(input: { serverNodeId: string }) {
        return Effect.gen({ self: this }, function* () {
            const deleted = yield* this.repository.deleteAllocation(
                input.serverNodeId
            )
            return { deleted: (deleted.rowCount ?? 0) > 0 }
        })
    }

    listAdmissionRequests(query: { status?: string }) {
        return Effect.gen({ self: this }, function* () {
            const rows = yield* this.repository.listAdmissionRequests(
                query.status
            )
            return {
                items: rows.map((row) => toAdmissionRequest(row.request)),
            }
        })
    }

    resolveAdmissionRequest(input: {
        requestId: string
        decision: string
        reviewerNote?: string | null
        decisionServerNodeId?: string | null
        reviewerUserId: string
    }) {
        return Effect.gen({ self: this }, function* () {
            const request = yield* this.repository.findAdmissionRequest(
                input.requestId
            )
            if (!request) {
                return yield* new FleetNotFound({
                    reason: `Admission request ${input.requestId} not found`,
                })
            }
            // A requester may not approve their own capacity ask (CLUSTER-008).
            if (request.requesterUserId === input.reviewerUserId) {
                return yield* new FleetInvalid({
                    reason: 'A user cannot review their own admission request',
                })
            }
            const row = yield* this.repository.updateAdmissionRequestDecision(
                input.requestId,
                input.decision,
                input.reviewerNote ?? null,
                input.decisionServerNodeId ?? null,
                input.reviewerUserId
            )
            if (!row) {
                return yield* new FleetNotFound({
                    reason: `Admission request ${input.requestId} not found`,
                })
            }
            return toAdmissionRequest(row)
        })
    }
}

/** The shape IS the implementation's public surface, derived rather than restated. */
export type FleetServiceShape = Pick<
    FleetServiceImpl,
    | 'listServers'
    | 'metricsHistory'
    | 'setServerCapacity'
    | 'listAllocations'
    | 'listMyAllocations'
    | 'checkMyAdmission'
    | 'createMyAdmissionRequest'
    | 'listMyAdmissionRequests'
    | 'upsertAllocation'
    | 'deleteAllocation'
    | 'listAdmissionRequests'
    | 'resolveAdmissionRequest'
>

/**
 * The fleet's use cases over the cluster fleet model.
 *
 * The repository is a constructor argument, not something the methods yield: the factory form this replaces
 * settled it and the shape's channel says so, so yielding the tag would widen every channel and ripple into
 * every caller. The module wires it with a factory that only does `new FleetService.live(repository)`.
 */
export class FleetService extends Context.Service<
    FleetService,
    FleetServiceShape
>()('fleet/FleetService') {
    static readonly live = FleetServiceImpl
}
