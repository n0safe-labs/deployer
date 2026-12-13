import { Context, Effect } from 'effect'

import type { DockerodeNodeSummary } from '@deployer/contracts-entities'
import { DockerEngine } from '@deployer/docker'
import type { FleetNodeHardware } from '@deployer/fleet-contracts'

import {
    FleetNotFound,
    FleetUpstreamFailed,
} from '../../../../core/fleet.errors'
import { SwarmClusterPort } from '../../../cluster/cluster.ports'
import type {
    FleetDatabasePort,
    FleetRepositoryShape,
} from '../../repositories/fleet.repository'
import { probeHostFacts, type HostFacts } from './host-facts'

/**
 * NodeHardwareService — measured hardware facts for one fleet node, backing
 * `nodes.nodeInventory`.
 *
 * Every field is measured, never invented: `os`, `architecture`, `cpuCount`
 * and `memoryBytes` come from the swarm node record (`source: 'swarm-node'`),
 * and — only when this API's own engine IS that node (`info().NodeID` equals
 * the swarm id) — `kernel`, `engineVersion`, `cpuModel` and `diskTotalBytes`
 * come from the local engine/host probe (`source: 'local-engine'`), which
 * then also prefers the engine's own operating-system/architecture/CPU/
 * memory figures. A field nobody measured is null with its own reason.
 */

type HardwareText = FleetNodeHardware['os']
type HardwareNumber = FleetNodeHardware['cpuCount']

const unknownText = (unknownReason: string): HardwareText => ({
    value: null,
    source: null,
    unknownReason,
})

const unknownNumber = (unknownReason: string): HardwareNumber => ({
    value: null,
    source: null,
    unknownReason,
})

const knownText = (
    value: string,
    source: NonNullable<HardwareText['source']>
): HardwareText => ({ value, source, unknownReason: null })

const knownNumber = (
    value: number,
    source: NonNullable<HardwareNumber['source']>
): HardwareNumber => ({ value, source, unknownReason: null })

const nonEmptyString = (value: unknown): string | null =>
    typeof value === 'string' && value.length > 0 ? value : null

const positiveNumber = (value: unknown): number | null =>
    typeof value === 'number' && Number.isFinite(value) && value > 0
        ? value
        : null

/** The client-safe message an engine/domain error carries, without inventing one. */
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

const NO_SWARM_RECORD_REASON =
    'This node has no swarm engine record; its hardware is only visible once it joins the swarm.'

const REMOTE_KERNEL_REASON =
    "Only the node's own engine reports its kernel version; the swarm node record does not carry it."
const REMOTE_ENGINE_VERSION_REASON =
    "Only the node's own engine reports its engine version; the swarm node record does not carry it."
const REMOTE_CPU_MODEL_REASON =
    "Only the node's own host reports its CPU model; the swarm node record does not carry it."
const REMOTE_DISK_REASON =
    "Only the node's own host can report its total disk capacity; the swarm node record does not carry it."

export type NodeHardwareServiceShape = {
    readonly read: (
        nodeId: string
    ) => Effect.Effect<
        FleetNodeHardware,
        FleetNotFound | FleetUpstreamFailed | unknown,
        FleetDatabasePort | SwarmClusterPort | DockerEngine
    >
}

export class NodeHardwareServiceImpl implements NodeHardwareServiceShape {
    constructor(
        private readonly repository: Pick<
            FleetRepositoryShape,
            'findServerByAnyId'
        >,
        private readonly probe: () => Promise<HostFacts> = probeHostFacts
    ) {}

    read(nodeId: string) {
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
                return yield* new FleetNotFound({
                    reason: `No fleet node matches '${nodeId}'.`,
                })
            }
            if (row.swarmNodeId === null) {
                return {
                    nodeId: row.nodeId,
                    swarmNodeId: null,
                    os: unknownText(NO_SWARM_RECORD_REASON),
                    kernel: unknownText(NO_SWARM_RECORD_REASON),
                    engineVersion: unknownText(NO_SWARM_RECORD_REASON),
                    architecture: unknownText(NO_SWARM_RECORD_REASON),
                    cpuModel: unknownText(NO_SWARM_RECORD_REASON),
                    cpuCount: unknownNumber(NO_SWARM_RECORD_REASON),
                    memoryBytes: unknownNumber(NO_SWARM_RECORD_REASON),
                    diskTotalBytes: unknownNumber(NO_SWARM_RECORD_REASON),
                    probedAt: null,
                }
            }

            const cluster = yield* SwarmClusterPort
            const engine = yield* DockerEngine
            const inspected = yield* cluster
                .inspectSwarmNode(row.swarmNodeId)
                .pipe(
                    Effect.provideService(DockerEngine, engine),
                    Effect.map((node): { found: DockerodeNodeSummary } => ({
                        found: node,
                    })),
                    Effect.catchTag('DockerNotFound', (error) =>
                        Effect.succeed({ missing: errorMessage(error) })
                    ),
                    Effect.catch((error: unknown) =>
                        Effect.fail(
                            new FleetUpstreamFailed({
                                reason: `The engine could not inspect swarm node ${row.swarmNodeId}: ${errorMessage(error)}`,
                            })
                        )
                    )
                )
            if ('missing' in inspected) {
                return {
                    nodeId: row.nodeId,
                    swarmNodeId: row.swarmNodeId,
                    os: unknownText(inspected.missing),
                    kernel: unknownText(inspected.missing),
                    engineVersion: unknownText(inspected.missing),
                    architecture: unknownText(inspected.missing),
                    cpuModel: unknownText(inspected.missing),
                    cpuCount: unknownNumber(inspected.missing),
                    memoryBytes: unknownNumber(inspected.missing),
                    diskTotalBytes: unknownNumber(inspected.missing),
                    probedAt: null,
                }
            }
            const node = inspected.found

            const swarmOs = nonEmptyString(node.Description?.Platform?.OS)
            const swarmArchitecture = nonEmptyString(
                node.Description?.Platform?.Architecture
            )
            const nanoCpus = node.Description?.Resources?.NanoCPUs
            const swarmMemoryBytes = node.Description?.Resources?.MemoryBytes

            let os: HardwareText =
                swarmOs !== null
                    ? knownText(swarmOs, 'swarm-node')
                    : unknownText(
                          'The swarm node record does not carry an operating system for this node.'
                      )
            let architecture: HardwareText =
                swarmArchitecture !== null
                    ? knownText(swarmArchitecture, 'swarm-node')
                    : unknownText(
                          'The swarm node record does not carry a CPU architecture for this node.'
                      )
            let cpuCount: HardwareNumber =
                nanoCpus !== undefined && nanoCpus !== null && nanoCpus !== 0
                    ? knownNumber(nanoCpus / 1_000_000_000, 'swarm-node')
                    : unknownNumber(
                          'The swarm node record does not carry a CPU count for this node.'
                      )
            let memoryBytes: HardwareNumber =
                swarmMemoryBytes !== undefined && swarmMemoryBytes !== null
                    ? knownNumber(swarmMemoryBytes, 'swarm-node')
                    : unknownNumber(
                          'The swarm node record does not carry a memory total for this node.'
                      )

            const infoOutcome = yield* engine.info().pipe(
                Effect.map((info) => ({ ok: info })),
                Effect.catch((error: unknown) =>
                    Effect.succeed({ failed: errorMessage(error) })
                )
            )

            if ('failed' in infoOutcome) {
                const detail = `The engine info probe failed (${infoOutcome.failed}), so no local facts could be read for this node.`
                return {
                    nodeId: row.nodeId,
                    swarmNodeId: row.swarmNodeId,
                    os,
                    kernel: unknownText(
                        `${detail} Only the node's own engine reports its kernel version.`
                    ),
                    engineVersion: unknownText(
                        `${detail} Only the node's own engine reports its engine version.`
                    ),
                    architecture,
                    cpuModel: unknownText(
                        `${detail} Only the node's own host reports its CPU model.`
                    ),
                    cpuCount,
                    memoryBytes,
                    diskTotalBytes: unknownNumber(
                        `${detail} Only the node's own host can report its total disk capacity.`
                    ),
                    probedAt: null,
                }
            }

            const info = infoOutcome.ok
            const isLocalNode = info.NodeID === row.swarmNodeId
            if (!isLocalNode) {
                return {
                    nodeId: row.nodeId,
                    swarmNodeId: row.swarmNodeId,
                    os,
                    kernel: unknownText(REMOTE_KERNEL_REASON),
                    engineVersion: unknownText(REMOTE_ENGINE_VERSION_REASON),
                    architecture,
                    cpuModel: unknownText(REMOTE_CPU_MODEL_REASON),
                    cpuCount,
                    memoryBytes,
                    diskTotalBytes: unknownNumber(REMOTE_DISK_REASON),
                    probedAt: null,
                }
            }

            const facts = yield* Effect.tryPromise(() => this.probe()).pipe(
                Effect.catch(() =>
                    Effect.succeed({
                        kernel: null,
                        cpuModel: null,
                        diskTotalBytes: null,
                    } satisfies HostFacts)
                )
            )

            const localOs = nonEmptyString(info.OperatingSystem)
            if (localOs !== null) os = knownText(localOs, 'local-engine')
            const localArchitecture = nonEmptyString(info.Architecture)
            if (localArchitecture !== null) {
                architecture = knownText(localArchitecture, 'local-engine')
            }
            const localCpuCount = positiveNumber(info.NCPU)
            if (localCpuCount !== null) {
                cpuCount = knownNumber(localCpuCount, 'local-engine')
            }
            const localMemoryBytes = positiveNumber(info.MemTotal)
            if (localMemoryBytes !== null) {
                memoryBytes = knownNumber(localMemoryBytes, 'local-engine')
            }

            const kernel =
                facts.kernel !== null && facts.kernel.length > 0
                    ? knownText(facts.kernel, 'local-engine')
                    : unknownText(
                          'The local host probe could not read the kernel release for this node.'
                      )
            const serverVersion = nonEmptyString(info.ServerVersion)
            const engineVersion =
                serverVersion !== null
                    ? knownText(serverVersion, 'local-engine')
                    : unknownText(
                          'The local engine did not report its server version for this node.'
                      )
            const cpuModel =
                facts.cpuModel !== null && facts.cpuModel.length > 0
                    ? knownText(facts.cpuModel, 'local-engine')
                    : unknownText(
                          'The local host probe could not read the CPU model for this node.'
                      )
            const diskTotalBytes =
                facts.diskTotalBytes !== null &&
                Number.isFinite(facts.diskTotalBytes)
                    ? knownNumber(facts.diskTotalBytes, 'local-engine')
                    : unknownNumber(
                          'The local host probe could not read the total disk capacity for this node.'
                      )

            return {
                nodeId: row.nodeId,
                swarmNodeId: row.swarmNodeId,
                os,
                kernel,
                engineVersion,
                architecture,
                cpuModel,
                cpuCount,
                memoryBytes,
                diskTotalBytes,
                probedAt: new Date().toISOString(),
            }
        })
    }
}

/** The hardware inventory use case over the fleet registry, the swarm port and the engine. */
export class NodeHardwareService extends Context.Service<
    NodeHardwareService,
    NodeHardwareServiceShape
>()('fleet/NodeHardwareService') {
    static readonly live = NodeHardwareServiceImpl
}
