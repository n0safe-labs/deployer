import { Context, Effect } from 'effect'
import z from 'zod/v4'

import { DockerEngine } from '@deployer/docker'
import type { FleetNodeCapacityResult } from '@deployer/fleet-contracts'

import { FleetUpstreamFailed } from '../../../../core/fleet.errors'
import { SwarmClusterPort } from '../../../cluster/cluster.ports'

import {
    forecastCapacity,
    type CapacityCandidate,
    type CapacityNode,
} from './capacity-forecast'

import type {
    FleetDatabasePort,
    FleetRepositoryShape,
} from '../../repositories/fleet.repository'

/**
 * NodeCapacityService — the static capacity forecast for one fleet node,
 * backing `nodes.nodeCapacity`: the node's stored ceiling minus its enabled
 * allocation reservations, plus the largest reserving service the engine
 * says could be placed there.
 *
 * The ceiling and the reservations are the stored ledger; a missing ceiling
 * refuses the forecast rather than substituting engine totals. The largest
 * candidate comes from the engine's service specs (reservations and
 * placement constraints), excluding services that already run a task on
 * this node, and is matched against the node's engine labels.
 */

/**
 * The service spec fields this forecast reads. A local projection, not a
 * validator of the whole engine response: the generated dockerode summary
 * type does not type `Resources`, so reservations are read here.
 */
const serviceSpecProjectionSchema = z
    .object({
        Name: z.string().default(''),
        TaskTemplate: z
            .object({
                Resources: z
                    .object({
                        Reservations: z
                            .object({
                                NanoCPUs: z
                                    .number()
                                    .nonnegative()
                                    .nullable()
                                    .optional(),
                                MemoryBytes: z
                                    .number()
                                    .nonnegative()
                                    .nullable()
                                    .optional(),
                            })
                            .loose()
                            .optional(),
                    })
                    .loose()
                    .optional(),
                Placement: z
                    .object({
                        Constraints: z.array(z.string()).nullable().optional(),
                    })
                    .loose()
                    .optional(),
            })
            .loose()
            .optional(),
    })
    .loose()

const errorMessage = (error: unknown): string => {
    if (
        error !== null &&
        typeof error === 'object' &&
        'publicMessage' in error &&
        typeof error.publicMessage === 'function'
    ) {
        try {
            const message = (
                error as { publicMessage: () => unknown }
            ).publicMessage()
            if (typeof message === 'string' && message.length > 0) {
                return message
            }
        } catch {
            // Fall through to the plain message below.
        }
    }
    if (error instanceof Error && error.message.length > 0) {
        return error.message
    }
    if (
        error !== null &&
        typeof error === 'object' &&
        'reason' in error &&
        typeof error.reason === 'string' &&
        error.reason.length > 0
    ) {
        return error.reason
    }
    return String(error)
}

/** The platform role label, defaulting to `both` when it is absent or unrecognised. */
const roleFromLabels = (labels: Readonly<Record<string, string>>): string => {
    const role = labels['deployer.node.role']
    return role === 'both' || role === 'control' || role === 'worker'
        ? role
        : 'both'
}

const NOT_A_MANAGER_REASON =
    'This engine is not an active swarm manager, so it cannot list the services that could be placed here.'
const NO_SWARM_RECORD_REASON =
    'This node has no swarm engine record, so the engine cannot list the services that could be placed here.'

export type NodeCapacityServiceShape = {
    readonly forecast: (
        nodeId: string
    ) => Effect.Effect<
        FleetNodeCapacityResult,
        FleetUpstreamFailed,
        FleetDatabasePort | DockerEngine | SwarmClusterPort
    >
}

export class NodeCapacityServiceImpl implements NodeCapacityServiceShape {
    constructor(
        private readonly repository: Pick<
            FleetRepositoryShape,
            'findServerByAnyId' | 'findEnabledAllocations'
        >
    ) {}

    forecast(nodeId: string) {
        return Effect.gen({ self: this }, function* () {
            const row = yield* this.repository.findServerByAnyId(nodeId).pipe(
                Effect.catch((error: unknown) =>
                    Effect.fail(
                        new FleetUpstreamFailed({
                            reason: `Reading the fleet node ${nodeId} failed: ${errorMessage(error)}`,
                        })
                    )
                )
            )
            if (row === null) {
                return {
                    status: 'refused' as const,
                    code: 'node-unknown' as const,
                    reason: `No fleet node matches '${nodeId}'.`,
                }
            }
            if (row.maxCpuMillicores === null || row.maxMemoryMb === null) {
                const missing: string[] = []
                if (row.maxCpuMillicores === null) {
                    missing.push('no CPU ceiling (maxCpuMillicores)')
                }
                if (row.maxMemoryMb === null) {
                    missing.push('no memory ceiling (maxMemoryMb)')
                }
                return {
                    status: 'refused' as const,
                    code: 'ceiling-unknown' as const,
                    reason: `This node has ${missing.join(' and ')}, so a static capacity forecast cannot be computed; a missing ceiling is never substituted with engine totals.`,
                }
            }
            const ceiling = {
                cpuMillicores: row.maxCpuMillicores,
                memoryMb: row.maxMemoryMb,
            }

            const allocations = yield* this.repository
                .findEnabledAllocations(row.nodeId)
                .pipe(
                    Effect.catch((error: unknown) =>
                        Effect.fail(
                            new FleetUpstreamFailed({
                                reason: `Reading the enabled allocations for node ${row.nodeId} failed: ${errorMessage(error)}`,
                            })
                        )
                    )
                )
            const reserved = {
                cpuMillicores: allocations.reduce(
                    (sum, entry) => sum + entry.allocation.cpuMillicores,
                    0
                ),
                memoryMb: allocations.reduce(
                    (sum, entry) => sum + entry.allocation.memoryMb,
                    0
                ),
                services: allocations.length,
            }

            const fallbackLabels = row.labels ?? {}
            const fallbackNode: CapacityNode = {
                nodeId: row.swarmNodeId ?? row.nodeId,
                hostname: row.displayName ?? row.nodeId,
                role: roleFromLabels(fallbackLabels),
                labels: fallbackLabels,
            }
            const base = {
                nodeId: row.nodeId,
                swarmNodeId: row.swarmNodeId,
                ceiling,
                reserved,
            }

            const engine = yield* DockerEngine
            const info = yield* engine.swarmCluster.info().pipe(
                Effect.catch((error: unknown) =>
                    Effect.fail(
                        new FleetUpstreamFailed({
                            reason: `Reading the swarm info from the engine failed: ${errorMessage(error)}`,
                        })
                    )
                )
            )
            if (info.LocalNodeState !== 'active' || !info.ControlAvailable) {
                return forecastCapacity({
                    ...base,
                    node: fallbackNode,
                    candidates: [],
                    largestUnknownReason: NOT_A_MANAGER_REASON,
                })
            }
            if (row.swarmNodeId === null) {
                return forecastCapacity({
                    ...base,
                    node: fallbackNode,
                    candidates: [],
                    largestUnknownReason: NO_SWARM_RECORD_REASON,
                })
            }

            // The engine holds the scheduling truth for labels; the stored
            // row is only the fallback when the engine cannot be asked.
            const cluster = yield* SwarmClusterPort
            const inspected = yield* cluster
                .inspectSwarmNode(row.swarmNodeId)
                .pipe(
                    Effect.provideService(DockerEngine, engine),
                    Effect.catch(() => Effect.succeed(null))
                )
            const node: CapacityNode =
                inspected !== null
                    ? {
                          nodeId: row.swarmNodeId,
                          hostname:
                              inspected.Description.Hostname.length > 0
                                  ? inspected.Description.Hostname
                                  : inspected.Spec.Name.length > 0
                                    ? inspected.Spec.Name
                                    : (row.displayName ?? row.nodeId),
                          role: roleFromLabels(inspected.Spec.Labels),
                          labels: inspected.Spec.Labels,
                      }
                    : fallbackNode

            const services = yield* engine.swarmServices.list().pipe(
                Effect.catch((error: unknown) =>
                    Effect.fail(
                        new FleetUpstreamFailed({
                            reason: `Listing the swarm services from the engine failed: ${errorMessage(error)}`,
                        })
                    )
                )
            )
            const tasks = yield* engine.swarmServices
                .listAllTasks({ nodeId: row.swarmNodeId })
                .pipe(
                    Effect.catch((error: unknown) =>
                        Effect.fail(
                            new FleetUpstreamFailed({
                                reason: `Listing the swarm tasks from the engine failed: ${errorMessage(error)}`,
                            })
                        )
                    )
                )
            const runningHere = new Set(
                tasks
                    .filter(
                        (task) =>
                            task.NodeID === row.swarmNodeId &&
                            task.Status.State === 'running'
                    )
                    .map((task) => task.ServiceID)
            )

            const candidates: CapacityCandidate[] = []
            for (const service of services) {
                if (service.ID !== undefined && runningHere.has(service.ID)) {
                    continue
                }
                const spec = serviceSpecProjectionSchema.parse(service.Spec)
                const reservations = spec.TaskTemplate?.Resources?.Reservations
                const nanoCpus = reservations?.NanoCPUs
                const memoryBytes = reservations?.MemoryBytes
                if (
                    (nanoCpus === undefined || nanoCpus === null) &&
                    (memoryBytes === undefined || memoryBytes === null)
                ) {
                    continue
                }
                const serviceName =
                    spec.Name.length > 0 ? spec.Name : (service.ID ?? '')
                if (serviceName.length === 0) continue
                candidates.push({
                    serviceName,
                    constraints:
                        spec.TaskTemplate?.Placement?.Constraints ?? [],
                    cpuMillicores:
                        nanoCpus !== undefined && nanoCpus !== null
                            ? Math.ceil(nanoCpus / 1_000_000)
                            : 0,
                    memoryMb:
                        memoryBytes !== undefined && memoryBytes !== null
                            ? Math.ceil(memoryBytes / 1_048_576)
                            : 0,
                })
            }

            return forecastCapacity({
                ...base,
                node,
                candidates,
            })
        })
    }
}

/** The static capacity forecast use case over the fleet registry and the engine. */
export class NodeCapacityService extends Context.Service<
    NodeCapacityService,
    NodeCapacityServiceShape
>()('fleet/NodeCapacityService') {
    static readonly live = NodeCapacityServiceImpl
}
