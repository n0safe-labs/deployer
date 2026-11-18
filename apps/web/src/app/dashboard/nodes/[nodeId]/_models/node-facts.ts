import type { NodeEngineState } from '../../_utils/node-engine-state'

/**
 * The node as the header, the capacity tab and the settings tab read it: the
 * fleet registry row joined with the Swarm inventory entry. Every field is a
 * fact one read already returns — the page derives nothing per tab.
 */
export interface NodeDetail {
    nodeId: string
    /** The Docker Swarm node id this platform node registered as; null until its first inventory sweep. */
    swarmNodeId: string | null
    serverUrl: string
    displayName: string | null
    /** The engine's hostname; '' until the inventory sees the node. */
    hostname: string
    /** Registry row status — read by `nodePresence` (a revoked node is offline), never rendered. */
    status: string
    lastSeenAt: string | null
    /** Swarm platform role the label editor writes (`deployer.node.role`). */
    platformRole: 'both' | 'control' | 'worker'
    /** Whether the node carries the ingress label (`deployer.ingress`). */
    isIngress: boolean
    /** Null when the Swarm inventory read failed: unavailable, not "unknown". */
    engineState: NodeEngineState | null
    /** Swarm scheduling state; null when the inventory entry is missing. */
    scheduling: 'schedulable' | 'drained' | 'paused' | null
    /** The engine's own capacity (`nanoCpus`/`memoryBytes`), null when it reported none. */
    engineCapacity: { millicores: number | null; memoryMb: number | null }
    /** Swarm labels, reserved ones included; `{}` when the node carries none. */
    labels: Record<string, string>
    /** The fleet's recorded ceiling; null means none is set, not zero. */
    maxCpuMillicores: number | null
    maxMemoryMb: number | null
    /** Live snapshot the node reports; null when it has never reported. */
    metrics: {
        cpuUsage: number
        memoryUsage: number
        cpuMillicores: number | null
        memoryTotalMb: number | null
        memoryUsedMb: number | null
        runningContainers: number
        reportedAt: string
    } | null
    /** Reserved budget summed from this node's enabled allocations. */
    allocationSummary: {
        services: number
        cpuMillicores: number
        memoryMb: number
    }
}

export interface AllocationRow {
    id: string
    allocationMode: 'dedicated_full' | 'dedicated_slice' | 'shared_slice'
    cpuMillicores: number
    memoryMb: number
    maxServices: number | null
    isEnabled: boolean
}

/** The local mesh configuration a node stores about itself. */
export interface LocalNodeConfigView {
    strategy: string
    region?: string | null
    zone?: string | null
    roles?: readonly string[] | null
    routingMode?: string | null
    consistencyMode?: string | null
}
