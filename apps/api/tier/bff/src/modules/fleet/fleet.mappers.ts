import type {
    FleetActivityItem,
    FleetClusterSummary,
    FleetContainer,
    FleetContainerAction,
    FleetEngineEvent,
    FleetImageScanEvent,
    FleetImageScanFinding,
    FleetImageScanHistoryEntry,
    FleetImageScanScannerResult,
    FleetImageScanSummary,
    FleetNetwork,
    FleetNode,
    FleetNodeAction,
    FleetPresence,
    FleetScheduling,
    FleetServiceOperation,
    FleetSwarmService,
    FleetSwarmTask,
    FleetTaskHistoryItem,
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
    /** The registry copy of the node's labels (engine inventory is preferred at the call site). */
    labels?: Record<string, string>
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
    if (input.registryId !== null && input.liveIds?.has(input.registryId))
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

/** The quorum facts a node action depends on, taken from the one computed summary. */
export type NodeActionCluster = Pick<
    FleetClusterSummary,
    'managers' | 'reachableManagers' | 'state'
>

const READ_ONLY_REASON =
    'The cluster cannot accept changes: no manager quorum is reachable.'

/**
 * Which lifecycle actions make sense for one node, and why not when they do not.
 * `movingTasks` is null when the tasks were not read: then no claim is made about them
 * and the fleet service's own guard decides.
 *
 * `cluster` is the summary `readCore` already computed. Quorum is never re-derived here,
 * so the rows and the detail page agree on when the last reachable manager would be lost.
 */
export function nodeActions(
    node: {
        role: 'manager' | 'worker' | 'none'
        scheduling: FleetScheduling
    },
    cluster: NodeActionCluster,
    movingTasks: number | null
): FleetNode['actions'] {
    const lastReachableManager =
        node.role === 'manager' && cluster.reachableManagers <= 1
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
                if (cluster.state === 'read-only')
                    return refuse(READ_ONLY_REASON)
                if (node.role !== 'manager')
                    return refuse('Only a manager can be demoted.')
                return lastReachableManager
                    ? refuse(
                          'This is the last reachable manager. Demoting it would leave the cluster unable to accept changes.'
                      )
                    : allow
            case 'remove':
                if (cluster.state === 'read-only')
                    return refuse(READ_ONLY_REASON)
                if (lastReachableManager)
                    return refuse(
                        'This is the last reachable manager. Deleting it would leave the cluster unable to accept changes.'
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
    /** The summary `readCore` computed; passed through, never re-derived here. */
    cluster: FleetClusterSummary | null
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
    const localId =
        input.members?.find((member) => member.local)?.nodeId ?? null
    const memberById = new Map(
        (input.members ?? []).map((member) => [member.nodeId, member])
    )
    const cluster = input.cluster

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
            labels: node?.labels ?? server?.labels ?? {},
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
                node === null ||
                scheduling === null ||
                role === null ||
                cluster === null
                    ? []
                    : nodeActions({ role, scheduling }, cluster, moving),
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

export type NodeAttribution = {
    readonly nodeId: string | null
    readonly nodeName: string | null
}

export function attributedNode(
    nodeId: string | null,
    nodes: readonly NodeMeta[] | null
): NodeAttribution {
    if (nodeId === null) return { nodeId: null, nodeName: null }
    return {
        nodeId,
        nodeName: resolveNodeFields(nodeId, nodes).nodeName,
    }
}

export function toFleetContainer(
    source: SourceContainer,
    attribution: NodeAttribution = { nodeId: null, nodeName: null }
): FleetContainer {
    return {
        id: source.id,
        name: source.name,
        nodeId: attribution.nodeId,
        nodeName: attribution.nodeName,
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

// ─── Swarm services and tasks ───────────────────────────────────────────────

export type SwarmServiceSource = {
    id: string
    name: string
    image: string
    mode: 'global' | 'replicated'
    replicas: number | null
    desiredTasks: number
    runningTasks: number
    networks: readonly string[]
    updateStatus: {
        state: string
        startedAt: string | null
        message: string | null
    } | null
    createdAt: string
    updatedAt: string
}

export type SwarmTaskSource = {
    id: string
    serviceId: string
    nodeId: string | null
    slot: number | null
    state: string
    desiredState: string
    error: string | null
    updatedAt: string
    image: string
    /** Only the detail read uses it, to reach the task's container logs. */
    containerId?: string | null
}

export type EngineNodeName = {
    nodeId: string
    hostname?: string
}

const FAILED_TASK_STATES = new Set(['failed', 'rejected'])

function nodeNamesOf(
    nodes: readonly EngineNodeName[] | null
): ReadonlyMap<string, string> {
    return new Map(
        (nodes ?? []).map((node) => [
            node.nodeId,
            node.hostname != null && node.hostname !== ''
                ? node.hostname
                : node.nodeId.slice(0, 8),
        ])
    )
}

/**
 * The engine's update status, flattened. Docker reports `rollback_started` and
 * `rollback_completed` separately; a paused rollback is still a paused update to an operator.
 */
export function swarmUpdateState(status: SwarmServiceSource['updateStatus']): {
    state: FleetSwarmService['updateState']
    message: string | null
} {
    const state = status?.state ?? ''
    const message =
        status?.message == null || status.message === '' ? null : status.message
    switch (state) {
        case 'updating':
            return { state: 'updating', message }
        case 'paused':
        case 'rollback_paused':
            return { state: 'paused', message }
        case 'rollback_started':
            return { state: 'rolling_back', message }
        case 'completed':
        case 'rollback_completed':
            return { state: 'completed', message }
        default:
            return { state: 'none', message }
    }
}

export function toFleetSwarmTask(
    task: SwarmTaskSource,
    nodeNames: ReadonlyMap<string, string>
): FleetSwarmTask {
    return {
        id: task.id,
        slot: task.slot,
        nodeId: task.nodeId,
        nodeName:
            task.nodeId === null
                ? null
                : (nodeNames.get(task.nodeId) ?? task.nodeId.slice(0, 12)),
        image: task.image,
        state: task.state,
        desiredState: task.desiredState,
        error: task.error === '' ? null : task.error,
        updatedAt: task.updatedAt === '' ? null : task.updatedAt,
    }
}

/** Every task of one service, with the node name its id resolves to. */
export function buildFleetSwarmTasks(
    tasks: readonly SwarmTaskSource[],
    nodes: readonly EngineNodeName[] | null
): FleetSwarmTask[] {
    const nodeNames = nodeNamesOf(nodes)
    return tasks.map((task) => toFleetSwarmTask(task, nodeNames))
}

/** One service row, joined with its tasks (null when the tasks were not read). */
export function toFleetSwarmService(
    service: SwarmServiceSource,
    tasks: readonly SwarmTaskSource[] | null,
    nodeNames: ReadonlyMap<string, string>
): FleetSwarmService {
    const update = swarmUpdateState(service.updateStatus)
    const runningNodes = new Set<string>()
    let failedTasks = 0
    for (const task of tasks ?? []) {
        const live =
            task.desiredState === 'running' &&
            !FAILED_TASK_STATES.has(task.state) &&
            task.state !== 'shutdown' &&
            task.state !== 'complete'
        if (live && task.nodeId !== null) {
            runningNodes.add(
                nodeNames.get(task.nodeId) ?? task.nodeId.slice(0, 12)
            )
        }
        // A failed task the engine still wants is the failure worth counting; the kept
        // failures of a replaced slot are history, not the service's current state.
        if (
            FAILED_TASK_STATES.has(task.state) &&
            task.desiredState === 'running'
        )
            failedTasks += 1
    }
    return {
        id: service.id,
        name: service.name,
        image: service.image,
        mode: service.mode,
        desiredTasks: service.desiredTasks,
        runningTasks: service.runningTasks,
        failedTasks: tasks === null ? null : failedTasks,
        networks: [...service.networks],
        nodes: [...runningNodes].sort(),
        updateState: update.state,
        updateMessage: update.message,
        updateStartedAt: service.updateStatus?.startedAt ?? null,
        createdAt: service.createdAt,
        updatedAt: service.updatedAt,
    }
}

/** The service list, grouped by service id, risk-free order (the name clients sort). */
export function buildFleetSwarmServices(input: {
    services: readonly SwarmServiceSource[]
    /** Null when the tasks were not read. */
    tasks: readonly SwarmTaskSource[] | null
    /** Null when the node inventory was not read; node ids stand in for names. */
    nodes: readonly EngineNodeName[] | null
}): FleetSwarmService[] {
    const nodeNames = nodeNamesOf(input.nodes)
    const byService = new Map<string, SwarmTaskSource[]>()
    for (const task of input.tasks ?? []) {
        const bucket = byService.get(task.serviceId)
        if (bucket) bucket.push(task)
        else byService.set(task.serviceId, [task])
    }
    return input.services.map((service) =>
        toFleetSwarmService(
            service,
            input.tasks === null ? null : (byService.get(service.id) ?? []),
            nodeNames
        )
    )
}

// ─── Docker networks of this node ───────────────────────────────────────────

export type DockerNetworkSource = {
    id: string
    name: string
    driver: string
    scope: string
    attachable: boolean
    internal: boolean
    subnet: string | null
    gateway: string | null
    containerIds: readonly string[]
    createdAt: string
}

/** The networks the engine creates for itself; they are not removable either. */
const BUILTIN_NETWORKS = new Set(['bridge', 'host', 'none', 'ingress'])

/**
 * One network with its attachments. A container the engine no longer describes is still
 * listed by id: `network inspect` said it is attached, so dropping it would under-count.
 */
export function toFleetNetwork(
    network: DockerNetworkSource,
    containerNames: ReadonlyMap<string, string>,
    attribution: NodeAttribution = { nodeId: null, nodeName: null }
): FleetNetwork {
    return {
        id: network.id,
        name: network.name,
        nodeId: attribution.nodeId,
        nodeName: attribution.nodeName,
        driver: network.driver,
        scope: network.scope,
        attachable: network.attachable,
        internal: network.internal,
        subnet: network.subnet,
        gateway: network.gateway,
        builtin: BUILTIN_NETWORKS.has(network.name),
        createdAt: network.createdAt,
        attachmentCount: network.containerIds.length,
        attachments: network.containerIds
            .map((containerId) => ({
                id: containerId,
                name:
                    containerNames.get(containerId) ?? containerId.slice(0, 12),
                containerId,
            }))
            .sort((a, b) => a.name.localeCompare(b.name)),
    }
}

// ─── Engine activity, as the Events screen renders it ───────────────────────

const ENGINE_EVENT_SOURCES: ReadonlySet<FleetEngineEvent['source']> = new Set([
    'container',
    'image',
    'network',
    'volume',
    'daemon',
    'service',
    'node',
    'task',
    'secret',
    'config',
    'builder',
    'unknown',
])

function engineEventSourceOf(value: string): FleetEngineEvent['source'] {
    return ENGINE_EVENT_SOURCES.has(value as FleetEngineEvent['source'])
        ? (value as FleetEngineEvent['source'])
        : 'unknown'
}

/**
 * The node record a history/event row's node id resolves to. A minimal structural shape so the
 * cluster inventory rows pass without a cast.
 */
export type NodeMeta = {
    nodeId: string
    hostname?: string | null
    state: 'active' | 'down'
}

type NodeFields = {
    nodeName: string | null
    nodeStatus: 'active' | 'down' | 'unknown' | null
}

function nodeMetaById(
    nodes: readonly NodeMeta[] | null | undefined
): ReadonlyMap<string, NodeMeta> {
    return new Map((nodes ?? []).map((node) => [node.nodeId, node]))
}

/**
 * Resolve a stored node id against the engine inventory.
 *
 * - no node id (older rows): both fields null — the node was not recorded.
 * - id present but no record: `nodeName` null and `nodeStatus` `unknown` — never fabricated.
 * - record present: the node's hostname (or short id when it has no hostname) and its state.
 */
function isNodeMetaMap(
    value: readonly NodeMeta[] | ReadonlyMap<string, NodeMeta>
): value is ReadonlyMap<string, NodeMeta> {
    return !Array.isArray(value)
}

export function resolveNodeFields(
    nodeId: string | null | undefined,
    nodeMeta:
        ReadonlyMap<string, NodeMeta> | readonly NodeMeta[] | null | undefined
): NodeFields {
    if (nodeId == null || nodeId === '') {
        return { nodeName: null, nodeStatus: null }
    }
    const lookup: ReadonlyMap<string, NodeMeta> =
        nodeMeta == null
            ? new Map()
            : isNodeMetaMap(nodeMeta)
              ? nodeMeta
              : nodeMetaById(nodeMeta)
    const node = lookup.get(nodeId)
    if (node === undefined) {
        return { nodeName: null, nodeStatus: 'unknown' }
    }
    const name =
        node.hostname != null && node.hostname !== ''
            ? node.hostname
            : node.nodeId.slice(0, 8)
    return { nodeName: name, nodeStatus: node.state }
}

export type ActivitySource = {
    id: string
    source: string
    action: string
    actorId: string | null
    status: string
    severity: FleetEngineEvent['severity']
    message: string | null
    actorAttributes: Readonly<Record<string, string>>
    occurredAt: string | Date
    nodeId?: string | null
}

export function toFleetEngineEvent(
    entry: ActivitySource,
    nodes: readonly NodeMeta[] | null = null
): FleetEngineEvent {
    const nodeId = entry.nodeId ?? null
    const resolved = resolveNodeFields(nodeId, nodes)
    return {
        id: entry.id,
        at: new Date(entry.occurredAt).toISOString(),
        source: engineEventSourceOf(entry.source),
        action: entry.action,
        actorId: entry.actorId,
        actorName: entry.actorAttributes.name ?? null,
        status: entry.status,
        severity: entry.severity,
        message: entry.message,
        attributes: { ...entry.actorAttributes },
        nodeId,
        nodeName: resolved.nodeName,
        nodeStatus: resolved.nodeStatus,
    }
}

// ─── Persisted task history and service provenance ──────────────────────────

export type TaskHistorySource = {
    id: string
    taskId: string
    serviceId: string | null
    serviceName: string | null
    nodeId: string | null
    slot: number | null
    state: string
    desiredState: string | null
    previousState: string | null
    eventKind: 'observed' | 'state-change'
    source: 'poll' | 'docker-event' | null
    error: string | null
    image: string | null
    containerId: string | null
    occurredAt: string
    observedAt: string
}

export function toFleetTaskHistoryItem(
    source: TaskHistorySource,
    nodes: readonly NodeMeta[] | null = null
): FleetTaskHistoryItem {
    const resolved = resolveNodeFields(source.nodeId, nodes)
    return {
        id: source.id,
        taskId: source.taskId,
        serviceId: source.serviceId,
        serviceName: source.serviceName,
        nodeId: source.nodeId,
        nodeName: resolved.nodeName,
        nodeStatus: resolved.nodeStatus,
        slot: source.slot,
        state: source.state,
        desiredState: source.desiredState,
        previousState: source.previousState,
        eventKind: source.eventKind,
        source: source.source,
        error: source.error,
        image: source.image,
        containerId: source.containerId,
        occurredAt: source.occurredAt,
        observedAt: source.observedAt,
    }
}

export type ServiceOperationSource = {
    id: string
    serviceId: string
    serviceName: string | null
    nodeId: string | null
    action: string
    source: string
    actorId: string | null
    actorName: string | null
    reason: string | null
    detail: Record<string, unknown> | null
    occurredAt: string
}

export function toFleetServiceOperation(
    source: ServiceOperationSource,
    nodes: readonly NodeMeta[] | null = null
): FleetServiceOperation {
    const resolved = resolveNodeFields(source.nodeId, nodes)
    return {
        id: source.id,
        serviceId: source.serviceId,
        serviceName: source.serviceName,
        nodeId: source.nodeId,
        nodeName: resolved.nodeName,
        nodeStatus: resolved.nodeStatus,
        action: source.action,
        source: source.source,
        actorId: source.actorId,
        actorName: source.actorName,
        reason: source.reason,
        detail: source.detail,
        occurredAt: source.occurredAt,
    }
}

/** One runtime activity row, in the shape the Fleet activity page and its stream share. */
export type ActivityItemSource = {
    id: string
    source: string
    action: string
    status: FleetActivityItem['status']
    severity: FleetActivityItem['severity']
    category: FleetActivityItem['category']
    actorId: string | null
    actorAttributes: Readonly<Record<string, string>>
    message: string | null
    progress: number | null
    occurredAt: string | Date
}

export function toFleetActivityItem(
    entry: ActivityItemSource
): FleetActivityItem {
    return {
        id: entry.id,
        source: entry.source,
        action: entry.action,
        status: entry.status,
        severity: entry.severity,
        category: entry.category,
        subject: entry.actorAttributes.name ?? entry.actorId ?? null,
        message: entry.message,
        progress: entry.progress,
        occurredAt: new Date(entry.occurredAt).toISOString(),
    }
}

// ─── Image security scan, as the image-scan panel renders it ────────────────

export type ScanScannerSource = {
    scanner: FleetImageScanScannerResult['scanner']
    status: FleetImageScanScannerResult['status']
    findingsCount: number
    durationMs: number | null
    executedAt: string
    error: string | null
}

export type ScanFindingSource = {
    id: string
    severity: FleetImageScanFinding['severity']
    packageName: string
    currentVersion: string
    fixedVersion: string | null
    description: string
}

export type ScanSummarySource = {
    cached: boolean
    scannedAt: string
    totalFindings: number
    scanners: readonly ScanScannerSource[]
    layerEfficiency: {
        estimatedWastedBytes: number | null
        estimatedWastedPercent: number | null
        efficiencyScore: number | null
        notes: readonly string[]
    } | null
}

export type ScanEventSource = {
    imageId: string
    timestamp: string
    type: FleetImageScanEvent['type']
    stage: FleetImageScanEvent['stage']
    scanner: FleetImageScanEvent['scanner']
    message: string
    progress: number | null
    logLine: string | null
    scannerResult?: ScanScannerSource | null
    scanSummary?: ScanSummarySource | null
    vulnerabilities?: readonly ScanFindingSource[]
}

/** An oRPC typed error is a denial when the service refused the caller, not when it failed. */
export function isScanDenied(error: unknown): boolean {
    if (typeof error !== 'object' || error === null) {
        return false
    }
    const code = (error as { readonly code?: unknown }).code
    return code === 'FORBIDDEN' || code === 'UNAUTHORIZED'
}

export function toFleetImageScanFinding(
    finding: ScanFindingSource
): FleetImageScanFinding {
    return {
        id: finding.id,
        severity: finding.severity,
        packageName: finding.packageName,
        installed: finding.currentVersion,
        fixedIn: finding.fixedVersion,
        title: finding.description,
    }
}

export function toFleetImageScanScannerResult(
    result: ScanScannerSource
): FleetImageScanScannerResult {
    return {
        scanner: result.scanner,
        status: result.status,
        findings: result.findingsCount,
        durationMs: result.durationMs,
        executedAt: result.executedAt,
        error: result.error,
    }
}

export function toFleetImageScanSummary(
    summary: ScanSummarySource
): FleetImageScanSummary {
    return {
        cached: summary.cached,
        scannedAt: summary.scannedAt,
        totalFindings: summary.totalFindings,
        scanners: summary.scanners.map(toFleetImageScanScannerResult),
        layerEfficiency:
            summary.layerEfficiency === null
                ? null
                : {
                      wastedBytes: summary.layerEfficiency.estimatedWastedBytes,
                      wastedPercent:
                          summary.layerEfficiency.estimatedWastedPercent,
                      score: summary.layerEfficiency.efficiencyScore,
                      notes: [...summary.layerEfficiency.notes],
                  },
    }
}

/**
 * One runtime scan event in the panel's vocabulary. The runtime keeps a summary and
 * the findings on the `complete` event, so nothing is fabricated for the events in between.
 */
export function toFleetImageScanEvent(
    event: ScanEventSource
): FleetImageScanEvent {
    return {
        imageId: event.imageId,
        type: event.type,
        stage: event.stage,
        progress: event.progress,
        message: event.message,
        scanner: event.scanner,
        logLine: event.logLine,
        at: event.timestamp,
        scannerResult:
            event.scannerResult === undefined || event.scannerResult === null
                ? null
                : toFleetImageScanScannerResult(event.scannerResult),
        summary:
            event.scanSummary === undefined || event.scanSummary === null
                ? null
                : toFleetImageScanSummary(event.scanSummary),
        findings: (event.vulnerabilities ?? []).map(toFleetImageScanFinding),
        notChecked: [],
        denied: [],
    }
}

/**
 * A scan that could not be read or run. It is emitted as a normal event so the panel
 * can tell "denied" and "not checked" apart from a scan that finished with no findings.
 */
export function toFleetImageScanUnavailableEvent(input: {
    imageId: string
    at: string
    message: string
    logLine: string | null
    denied: boolean
}): FleetImageScanEvent {
    return {
        imageId: input.imageId,
        type: 'error',
        stage: 'error',
        progress: null,
        message: input.message,
        scanner: null,
        logLine: input.logLine,
        at: input.at,
        scannerResult: null,
        summary: null,
        findings: [],
        notChecked: input.denied ? [] : ['scan'],
        denied: input.denied ? ['scan'] : [],
    }
}

export type ScanHistorySource = {
    id: string
    imageId: string
    scanHash: string
    scanStatus: 'completed' | 'error'
    scannedAt: string
    /** The stored summary has no cache flag: a history row is the scan that ran. */
    summary: Omit<ScanSummarySource, 'cached'> | null
    findings: readonly ScanFindingSource[]
}

/**
 * One stored scan in the history table's vocabulary. The row is never marked `cached`:
 * that flag describes a stream replaying its current scan, not a stored historical scan.
 */
export function toFleetImageScanHistoryEntry(
    source: ScanHistorySource
): FleetImageScanHistoryEntry {
    return {
        id: source.id,
        imageId: source.imageId,
        scanHash: source.scanHash,
        status: source.scanStatus,
        scannedAt: source.scannedAt,
        summary:
            source.summary === null
                ? null
                : toFleetImageScanSummary({
                      ...source.summary,
                      cached: false,
                  }),
        findings: source.findings.map(toFleetImageScanFinding),
    }
}
