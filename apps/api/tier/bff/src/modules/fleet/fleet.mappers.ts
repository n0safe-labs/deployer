import type {
    FleetClusterSummary,
    FleetContainer,
    FleetContainerAction,
    FleetNode,
    FleetNodeAction,
    FleetPresence,
    FleetScheduling,
} from '@deployer/bff-contracts'

/**
 * Pure mappers for the Fleet screens: joins, classifiers and projections, no clients and no
 * clocks (`now` is an argument), so each rule has a spec.
 *
 * The source types below are MINIMAL structural types (only the fields read), compatible with
 * what the typed clients return, so the call site passes the real payloads without a cast.
 */

export type RegistryServer = {
    nodeId: string
    swarmNodeId?: string | null
    serverUrl: string
    displayName: string | null
    status: 'active' | 'suspect' | 'draining' | 'revoked'
    lastSeenAt: string | null
    maxCpuMillicores: number | null
    maxMemoryMb: number | null
    metrics: {
        cpuUsage: number
        memoryUsage: number
        runningContainers: number
    } | null
    allocationSummary: {
        services: number
        cpuMillicores: number
        memoryMb: number
    }
}

export type EngineNode = {
    nodeId: string
    hostname: string
    swarmRole: 'manager' | 'worker' | 'none'
    platformRole: 'both' | 'control' | 'worker'
    isMaster: boolean
    isIngress: boolean
    availability: 'active' | 'pause' | 'drain'
    labels: Record<string, string>
    state: 'active' | 'down'
    lastSeenAt: string | null
}

export type MeshMember = {
    nodeId: string
    address: string
    local: boolean
    version?: string | undefined
}

/** A node that reported this recently counts as connected. */
export const ONLINE_WINDOW_MS = 2 * 60 * 1000
/** Beyond this silence a node is gone rather than late. */
export const STALE_WINDOW_MS = 30 * 60 * 1000

/** Swarm (Raft) needs a majority of managers reachable to accept any change. */
export function quorumMajority(managers: number): number {
    return managers <= 0 ? 0 : Math.floor(managers / 2) + 1
}

export function summarizeCluster(
    engine: readonly EngineNode[],
    masterNodeId: string | null
): FleetClusterSummary {
    const managers = engine.filter((node) => node.swarmRole === 'manager')
    const reachable = managers.filter((node) => node.state !== 'down').length
    const majority = quorumMajority(managers.length)
    const tolerated = Math.max(0, reachable - majority)
    const writable = managers.length > 0 && reachable >= majority
    const state: FleetClusterSummary['state'] = !writable
        ? 'read-only'
        : tolerated === 0
          ? 'at-risk'
          : 'writable'
    const sentence =
        managers.length === 0
            ? 'No manager is registered, so the cluster cannot accept changes.'
            : `${String(reachable)} of ${String(managers.length)} managers reachable, majority ${String(majority)}, ${
                  tolerated === 0
                      ? 'losing one more blocks changes'
                      : `${String(tolerated)} more may fail`
              }.`
    return {
        managers: managers.length,
        reachableManagers: reachable,
        majority,
        tolerated,
        state,
        sentence,
        masterNodeId,
    }
}

function shortId(id: string): string {
    return id.slice(0, 8)
}

function presenceOf(input: {
    registryId: string | null
    revoked: boolean
    engineState: 'active' | 'down' | null
    lastSeenAt: string | null
    liveIds: ReadonlySet<string> | null
    localId: string | null
    now: number
}): FleetPresence {
    if (input.revoked) return 'offline'
    if (input.engineState === 'down') return 'offline'
    if (
        input.localId !== null &&
        input.registryId !== null &&
        input.registryId === input.localId
    )
        return 'this-node'
    if (
        input.registryId !== null &&
        input.liveIds !== null &&
        input.liveIds.has(input.registryId)
    )
        return 'online'
    const seen =
        input.lastSeenAt === null ? Number.NaN : Date.parse(input.lastSeenAt)
    if (Number.isNaN(seen)) return 'offline'
    const age = input.now - seen
    if (age <= ONLINE_WINDOW_MS) return 'online'
    if (age <= STALE_WINDOW_MS) return 'stale'
    return 'offline'
}

function schedulingOf(engine: EngineNode | null): FleetScheduling | null {
    if (engine === null) return null
    if (engine.availability === 'drain') return 'drained'
    if (engine.availability === 'pause') return 'paused'
    return 'schedulable'
}

const ALL_ACTIONS: readonly FleetNodeAction[] = [
    'drain',
    'pause',
    'activate',
    'promote',
    'demote',
    'remove',
]

/**
 * Which lifecycle actions make sense for one node, and why not when they do not.
 * `movingTasks` is null when the tasks were not read: then no claim is made about them
 * and the fleet service's own guard decides.
 */
export function nodeActions(
    node: {
        role: 'manager' | 'worker' | 'none'
        scheduling: FleetScheduling
    },
    managers: number,
    movingTasks: number | null
): FleetNode['actions'] {
    const lastManager = node.role === 'manager' && managers <= 1
    return ALL_ACTIONS.map((action) => {
        const refuse = (reason: string) => ({
            action,
            allowed: false,
            reason,
        })
        const allow = { action, allowed: true, reason: null }
        switch (action) {
            case 'drain':
                return node.scheduling === 'drained'
                    ? refuse('This node is already drained.')
                    : allow
            case 'pause':
                return node.scheduling !== 'schedulable'
                    ? refuse('Only a node that accepts tasks can be paused.')
                    : allow
            case 'activate':
                return node.scheduling === 'schedulable'
                    ? refuse('This node already accepts tasks.')
                    : allow
            case 'promote':
                return node.role === 'worker'
                    ? allow
                    : refuse(
                          node.role === 'manager'
                              ? 'This node is already a manager.'
                              : 'This node is not part of the swarm.'
                      )
            case 'demote':
                if (node.role !== 'manager')
                    return refuse('Only a manager can be demoted.')
                return lastManager
                    ? refuse(
                          'This is the last manager. Demoting it would leave the cluster unable to accept changes.'
                      )
                    : allow
            case 'remove':
                if (lastManager)
                    return refuse(
                        'This is the last manager. Deleting it would leave the cluster unable to accept changes.'
                    )
                if (movingTasks !== null && movingTasks > 0)
                    return refuse(
                        `This node still runs ${String(movingTasks)} ${movingTasks === 1 ? 'task' : 'tasks'}. Drain it and wait for them to move first.`
                    )
                return allow
        }
    })
}

const TERMINAL_TASK_STATES = new Set([
    'complete',
    'failed',
    'shutdown',
    'rejected',
    'remove',
    'orphaned',
])

/** Tasks the engine would have to move off a node; finished ones do not count. */
export function countMovingTasks(
    tasks: readonly { state: string; desiredState: string }[]
): number {
    return tasks.filter(
        (task) =>
            !TERMINAL_TASK_STATES.has(task.state) &&
            (task.desiredState === '' || task.desiredState === 'running')
    ).length
}

const PRESENCE_RANK: Record<FleetPresence, number> = {
    offline: 0,
    stale: 1,
    online: 3,
    'this-node': 4,
}

/** Risk order, the fleet's default: down first, stale, a node that takes no work, healthy, this node. */
export function riskRank(node: FleetNode): number {
    if (node.presence === 'offline' || node.presence === 'stale')
        return PRESENCE_RANK[node.presence]
    if (node.scheduling === 'drained' || node.scheduling === 'paused') return 2
    return PRESENCE_RANK[node.presence]
}

export function compareByRisk(a: FleetNode, b: FleetNode): number {
    const byRank = riskRank(a) - riskRank(b)
    if (byRank !== 0) return byRank
    const seenA = a.lastSeenAt === null ? 0 : Date.parse(a.lastSeenAt)
    const seenB = b.lastSeenAt === null ? 0 : Date.parse(b.lastSeenAt)
    return (Number.isNaN(seenB) ? 0 : seenB) - (Number.isNaN(seenA) ? 0 : seenA)
}

export type BuildNodesInput = {
    /** Null when the registry could not be read. */
    servers: readonly RegistryServer[] | null
    /** Null when the engine inventory could not be read. */
    engine: readonly EngineNode[] | null
    /** Null when the mesh could not be read. */
    members: readonly MeshMember[] | null
    masterNodeId: string | null
    now: number
    /** Running tasks per engine node id, when the tasks were read. */
    movingByEngineId?: ReadonlyMap<string, number>
}

/**
 * Join the registry (who is enrolled), the engine inventory (who the swarm schedules on) and the
 * mesh (who is connected right now) into one row per machine, riskiest first.
 */
export function buildFleetNodes(input: BuildNodesInput): FleetNode[] {
    const engine = input.engine ?? []
    const engineById = new Map(engine.map((node) => [node.nodeId, node]))
    const claimed = new Set<string>()
    const liveIds =
        input.members === null
            ? null
            : new Set(input.members.map((member) => member.nodeId))
    const localId = input.members?.find((member) => member.local)?.nodeId ?? null
    const memberById = new Map(
        (input.members ?? []).map((member) => [member.nodeId, member])
    )
    const managers = engine.filter((node) => node.swarmRole === 'manager').length

    const make = (
        server: RegistryServer | null,
        node: EngineNode | null
    ): FleetNode => {
        const registryId = server?.nodeId ?? null
        const id = registryId ?? node?.nodeId ?? ''
        const revoked = server?.status === 'revoked'
        const lastSeenAt = server?.lastSeenAt ?? node?.lastSeenAt ?? null
        const scheduling = schedulingOf(node)
        const role = node?.swarmRole ?? null
        const moving =
            node === null
                ? null
                : (input.movingByEngineId?.get(node.nodeId) ?? null)
        const hostname =
            node !== null && node.hostname !== '' ? node.hostname : null
        const name =
            server?.displayName != null && server.displayName !== ''
                ? server.displayName
                : (hostname ?? shortId(id))
        const metrics = server?.metrics ?? null
        const summary = server?.allocationSummary ?? null
        return {
            id,
            swarmNodeId: node?.nodeId ?? null,
            name,
            hostname,
            serverUrl: server?.serverUrl ?? null,
            presence: presenceOf({
                registryId,
                revoked,
                engineState: node?.state ?? null,
                lastSeenAt,
                liveIds,
                localId,
                now: input.now,
            }),
            scheduling,
            role,
            isMaster:
                node !== null &&
                (node.isMaster || node.nodeId === input.masterNodeId),
            isIngress: node?.isIngress ?? false,
            platformRole: node?.platformRole ?? null,
            labels: node?.labels ?? {},
            revoked,
            engineState: node?.state ?? null,
            lastSeenAt,
            agentVersion:
                registryId === null
                    ? null
                    : nonEmpty(memberById.get(registryId)?.version),
            cpuUsage: metrics?.cpuUsage ?? null,
            memoryUsage: metrics?.memoryUsage ?? null,
            runningContainers: metrics?.runningContainers ?? null,
            ceilingCpuMillicores: server?.maxCpuMillicores ?? null,
            ceilingMemoryMb: server?.maxMemoryMb ?? null,
            committedCpuMillicores: summary?.cpuMillicores ?? null,
            committedMemoryMb: summary?.memoryMb ?? null,
            committedServices: summary?.services ?? null,
            actions:
                node === null || scheduling === null || role === null
                    ? []
                    : nodeActions(
                          { role, scheduling },
                          managers,
                          moving
                      ),
        }
    }

    const rows: FleetNode[] = []
    for (const server of input.servers ?? []) {
        const node =
            server.swarmNodeId != null
                ? (engineById.get(server.swarmNodeId) ?? null)
                : null
        if (node !== null) claimed.add(node.nodeId)
        rows.push(make(server, node))
    }
    for (const node of engine) {
        if (!claimed.has(node.nodeId)) rows.push(make(null, node))
    }
    return rows.sort(compareByRisk)
}

function nonEmpty(value: string | undefined | null): string | null {
    return value === undefined || value === null || value === '' ? null : value
}

// ─── Docker projections ─────────────────────────────────────────────────────

export function containerActionsFor(
    status: FleetContainer['status']
): FleetContainerAction[] {
    switch (status) {
        case 'running':
            return ['restart', 'stop', 'pause', 'kill']
        case 'restarting':
            return ['stop', 'kill']
        case 'paused':
            return ['unpause', 'stop', 'kill']
        case 'created':
        case 'exited':
            return ['start', 'remove']
        case 'dead':
            return ['remove']
        case 'unknown':
            return []
    }
}

export type SourceContainer = {
    id: string
    name: string
    status: FleetContainer['status']
    health: FleetContainer['health']
    imageId: string | null
    environment: string | null
    cpuPercent: number | null
    memoryPercent: number | null
    restartCount: number
    ports: readonly {
        containerPort: number
        hostPort: number | null
        protocol: 'tcp' | 'udp'
    }[]
    managedBy: 'deployment_service' | 'orphan'
    managedProjectId: string | null
    managedServiceId: string | null
    managedImageRef: string | null
    startedAt: string | null
    createdAt: string
}

export function toFleetContainer(source: SourceContainer): FleetContainer {
    return {
        id: source.id,
        name: source.name,
        status: source.status,
        health: source.health,
        image: source.managedImageRef ?? source.imageId,
        managed: source.managedBy === 'deployment_service',
        managedProjectId: source.managedProjectId,
        managedServiceId: source.managedServiceId,
        environment: source.environment,
        cpuPercent: source.cpuPercent,
        memoryPercent: source.memoryPercent,
        restartCount: source.restartCount,
        ports: source.ports.map((port) =>
            port.hostPort === null
                ? `${String(port.containerPort)}/${port.protocol}`
                : `${String(port.hostPort)}:${String(port.containerPort)}/${port.protocol}`
        ),
        startedAt: source.startedAt,
        createdAt: source.createdAt,
        actions: containerActionsFor(source.status),
    }
}

export function epochToIso(ms: number): string {
    return new Date(ms).toISOString()
}
