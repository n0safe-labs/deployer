import z from 'zod/v4'

import type {
    DockerodeNodeSummary,
    DockerodeServiceSummary,
} from '@deployer/contracts-entities'

/**
 * FEAT-036: which nodes are bad, and which of their services may be moved.
 *
 * Pure decisions only — no engine call, no clock, no state. The reconciler gathers the observations and
 * applies the outcome; a spec can therefore exercise every rule with plain values.
 */

export type EvacuationNodeHealth =
    'healthy' | 'unhealthy' | 'draining' | 'paused'

/** The node facts the policy needs, from the engine or the inventory cache. */
export type EvacuationNode = {
    readonly nodeId: string
    readonly hostname: string
    readonly health: EvacuationNodeHealth
    readonly state: string
    readonly availability: 'active' | 'pause' | 'drain'
    readonly labels: Record<string, string>
    readonly role: 'manager' | 'worker'
    readonly platformOs: string
    readonly platformArch: string
    /** True when only the inventory knows it (the engine no longer lists it). */
    readonly missing: boolean
    readonly lastSeenAt: string | null
}

/** The part of an inventory row a missing node contributes. */
export type EvacuationInventoryNode = {
    readonly nodeId: string
    readonly hostname: string
    readonly availability: 'active' | 'pause' | 'drain'
    readonly labels: Record<string, string>
    readonly swarmRole?: 'manager' | 'worker'
    readonly lastSeenAt: string | null
}

export type EvacuationSkipReason =
    | 'global-service'
    | 'managed-database'
    | 'stateful-volume'
    | 'platform-service'
    | 'pinned-to-node'
    | 'not-platform-managed'

export type EvacuationDecision =
    | { readonly safe: true }
    | {
          readonly safe: false
          readonly reason: EvacuationSkipReason
          readonly detail: string
      }

/** A mount is durable state the scheduler cannot recreate on another node. */
export type ServiceMount = {
    readonly type: string
    readonly source: string | null
    readonly target: string | null
}

export type ServicePlacementView = {
    readonly serviceId: string
    readonly serviceName: string
    readonly labels: Record<string, string>
    readonly mode: 'global' | 'replicated'
    readonly replicas: number | null
    readonly forceUpdate: number
    readonly constraints: readonly string[]
    readonly mounts: readonly ServiceMount[]
}

/**
 * The service spec fields this feature reads. It is a projection, not a validator of the engine's
 * whole response: unknown fields pass through (`.loose()`) and are preserved by the updater.
 */
const serviceSpecViewSchema = z
    .object({
        Name: z.string().default(''),
        Labels: z.record(z.string(), z.string()).default({}),
        Mode: z
            .object({
                Global: z.object({}).loose().optional(),
                Replicated: z
                    .object({
                        Replicas: z
                            .number()
                            .int()
                            .nonnegative()
                            .nullable()
                            .optional(),
                    })
                    .loose()
                    .optional(),
            })
            .loose()
            .optional(),
        TaskTemplate: z
            .object({
                ForceUpdate: z
                    .number()
                    .int()
                    .nonnegative()
                    .nullable()
                    .optional(),
                ContainerSpec: z
                    .object({
                        Mounts: z
                            .array(
                                z
                                    .object({
                                        Type: z.string().optional(),
                                        Source: z.string().optional(),
                                        Target: z.string().optional(),
                                    })
                                    .loose()
                            )
                            .nullable()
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

/** The engine's state for a node: `ready` is the only healthy state. */
export function classifyNodeHealth(
    node: DockerodeNodeSummary
): EvacuationNodeHealth {
    const availability = node.Spec.Availability
    // `drain` and `pause` are operator intent, not an outage: moving tasks off them would fight the
    // operator (and `drain` already evicts tasks).
    if (availability === 'drain') return 'draining'
    if (availability === 'pause') return 'paused'

    const state = node.Status.State.toLowerCase()
    // A manager can be `ready` on its own daemon while the rest of the cluster cannot reach it.
    // `ManagerStatus.Reachability` is the engine's own answer to that, so it wins over `State`.
    const reachability = (node.ManagerStatus?.Reachability ?? '').toLowerCase()
    // `unknown` is not a reassurance: a manager the rest of the cluster cannot classify is
    // treated like one it cannot reach. A transient promotion is covered by the grace period.
    const unreachable = reachability !== '' && reachability !== 'reachable'
    return state === 'ready' && !unreachable ? 'healthy' : 'unhealthy'
}

export function toEvacuationNode(node: DockerodeNodeSummary): EvacuationNode {
    const availability = node.Spec.Availability
    return {
        nodeId: node.ID,
        hostname: node.Description.Hostname || node.Spec.Name,
        health: classifyNodeHealth(node),
        state: node.Status.State || 'unknown',
        availability:
            availability === 'drain' || availability === 'pause'
                ? availability
                : 'active',
        labels: node.Spec.Labels,
        role:
            node.ManagerStatus !== null || node.Spec.Role === 'manager'
                ? 'manager'
                : 'worker',
        platformOs: (node.Description.Platform?.OS ?? '').toLowerCase(),
        platformArch: (
            node.Description.Platform?.Architecture ?? ''
        ).toLowerCase(),
        missing: false,
        lastSeenAt: null,
    }
}

/** A node the engine no longer lists but the inventory still reports as `down`. */
export function toMissingEvacuationNode(
    row: EvacuationInventoryNode
): EvacuationNode {
    return {
        nodeId: row.nodeId,
        hostname: row.hostname,
        health: 'unhealthy',
        state: 'down',
        availability: row.availability,
        labels: row.labels,
        role: row.swarmRole ?? 'worker',
        platformOs: '',
        platformArch: '',
        missing: true,
        lastSeenAt: row.lastSeenAt,
    }
}

/** True when another node can actually receive a replacement task. */
export function hasSchedulableTarget(
    node: EvacuationNode,
    nodes: readonly EvacuationNode[]
): boolean {
    return nodes.some(
        (candidate) =>
            candidate.nodeId !== node.nodeId && candidate.health === 'healthy'
    )
}

export function toServicePlacementView(
    service: DockerodeServiceSummary
): ServicePlacementView {
    const spec = serviceSpecViewSchema.parse(service.Spec)
    const mounts = (spec.TaskTemplate?.ContainerSpec?.Mounts ?? []).map(
        (mount): ServiceMount => ({
            type: mount.Type ?? '',
            source: mount.Source ?? null,
            target: mount.Target ?? null,
        })
    )
    return {
        serviceId: service.ID ?? spec.Name,
        serviceName: spec.Name,
        labels: spec.Labels,
        mode: spec.Mode?.Global === undefined ? 'replicated' : 'global',
        replicas:
            spec.Mode?.Global === undefined
                ? (spec.Mode?.Replicated?.Replicas ?? null)
                : null,
        forceUpdate: spec.TaskTemplate?.ForceUpdate ?? 0,
        constraints: spec.TaskTemplate?.Placement?.Constraints ?? [],
        mounts,
    }
}

/** Values that mark a platform-owned service (never a user deployment). */
const isPlatformService = (labels: Record<string, string>): boolean =>
    labels['deployer.platform'] === 'true' ||
    labels['deployer.platform.role'] !== undefined ||
    labels['deployer.database.instance'] !== undefined ||
    Object.keys(labels).some((key) => key.startsWith('deployer.platform.'))

/** A managed database is stateful even if its volume marker is spelled differently. */
const isManagedDatabase = (
    serviceName: string,
    labels: Record<string, string>
): boolean => {
    const kind = labels['deployer.managed_kind']
    const reason = labels['deployer.managed_reason']
    return (
        kind === 'database' ||
        kind === 'db' ||
        reason === 'global_db' ||
        reason === 'database' ||
        labels['deployer.database.instance'] !== undefined ||
        serviceName.startsWith('deployer-postgres') ||
        serviceName.startsWith('deployer-database')
    )
}

const hasStatefulMarker = (view: ServicePlacementView): boolean =>
    // `tmpfs` is memory that dies with the task, so it is not durable state. Every other mount
    // (volume, bind, npipe, an unknown type) can carry data a replacement node does not have.
    view.mounts.some((mount) => mount.type.toLowerCase() !== 'tmpfs') ||
    view.labels['deployer.stateful'] === 'true' ||
    view.labels['deployer.managed_stateful'] === 'true'

const isPlatformManagedDeployment = (labels: Record<string, string>): boolean =>
    labels['deployer.managed'] === 'true' &&
    labels['deployer.managed_reason'] === 'deployment_execution' &&
    (labels['deployer.deployment_id'] ?? '') !== ''

type ParsedConstraint = {
    readonly key:
        'id' | 'hostname' | 'role' | 'platform.os' | 'platform.arch' | 'labels'
    readonly label: string | null
    readonly operator: '==' | '!='
    readonly value: string
}

const CONSTRAINT =
    /^\s*node\.(id|hostname|role|platform\.os|platform\.arch|labels\.[^\s!=]+)\s*(==|!=)\s*(.+?)\s*$/

function parseConstraint(raw: string): ParsedConstraint | null {
    const match = CONSTRAINT.exec(raw)
    if (match === null) return null
    const operator = match[2]
    if (operator !== '==' && operator !== '!=') return null
    const rawValue = match[3]
    if (rawValue === undefined) return null
    const value = rawValue.replace(/^["']|["']$/g, '')
    if (value.length === 0) return null
    const key = match[1]
    if (key === undefined) return null
    if (key.startsWith('labels.')) {
        return {
            key: 'labels',
            label: key.slice('labels.'.length),
            operator,
            value,
        }
    }
    if (
        key === 'id' ||
        key === 'hostname' ||
        key === 'role' ||
        key === 'platform.os' ||
        key === 'platform.arch'
    ) {
        return { key, label: null, operator, value }
    }
    return null
}

/**
 * A constraint pins the service to this node when it names the node itself, or when it names a label
 * value no OTHER schedulable node carries. `node.role == worker` is not a pin when another worker
 * exists, but it is when the bad node is the only one that can satisfy it.
 */
export function isPinnedToNode(
    view: ServicePlacementView,
    node: EvacuationNode,
    nodes: readonly EvacuationNode[]
): boolean {
    const others = nodes.filter(
        (candidate) =>
            candidate.nodeId !== node.nodeId && candidate.health === 'healthy'
    )
    for (const raw of view.constraints) {
        const constraint = parseConstraint(raw)
        if (constraint === null || constraint.operator === '!=') continue
        if (constraint.key === 'id' && constraint.value === node.nodeId) {
            return true
        }
        if (
            constraint.key === 'hostname' &&
            constraint.value.toLowerCase() === node.hostname.toLowerCase()
        ) {
            return true
        }
        if (constraint.key === 'labels' && constraint.label !== null) {
            const label = constraint.label
            if (node.labels[label] !== constraint.value) continue
            const anotherMatches = others.some(
                (candidate) => candidate.labels[label] === constraint.value
            )
            if (!anotherMatches) return true
        }
        if (constraint.key === 'role' && constraint.value === node.role) {
            if (!others.some((candidate) => candidate.role === node.role)) {
                return true
            }
        }
        if (
            constraint.key === 'platform.os' &&
            constraint.value.toLowerCase() === node.platformOs &&
            node.platformOs !== ''
        ) {
            if (
                !others.some(
                    (candidate) =>
                        candidate.platformOs === constraint.value.toLowerCase()
                )
            ) {
                return true
            }
        }
        if (
            constraint.key === 'platform.arch' &&
            constraint.value.toLowerCase() === node.platformArch &&
            node.platformArch !== ''
        ) {
            if (
                !others.some(
                    (candidate) =>
                        candidate.platformArch ===
                        constraint.value.toLowerCase()
                )
            ) {
                return true
            }
        }
    }
    return false
}

/**
 * Whether this service may be force-updated off the bad node.
 *
 * Order matters: the most specific reason wins, so an operator reading the audit sees
 * `managed-database` rather than the generic `stateful-volume` it also happens to satisfy.
 */
export function decideServiceEvacuation(
    view: ServicePlacementView,
    node: EvacuationNode,
    nodes: readonly EvacuationNode[]
): EvacuationDecision {
    if (view.mode === 'global') {
        return {
            safe: false,
            reason: 'global-service',
            detail: 'A global service runs one task per node by design; it cannot be moved off one node.',
        }
    }
    if (isManagedDatabase(view.serviceName, view.labels)) {
        return {
            safe: false,
            reason: 'managed-database',
            detail: 'Managed databases are stateful and stay on their node.',
        }
    }
    if (hasStatefulMarker(view)) {
        return {
            safe: false,
            reason: 'stateful-volume',
            detail:
                view.mounts.length > 0
                    ? 'The service mounts durable data; a replacement node would not have it.'
                    : 'The service is marked stateful; it is never force-moved automatically.',
        }
    }
    if (isPlatformService(view.labels)) {
        return {
            safe: false,
            reason: 'platform-service',
            detail: 'Platform/system services are supervised by the platform and are not moved by this reconciler.',
        }
    }
    if (isPinnedToNode(view, node, nodes)) {
        return {
            safe: false,
            reason: 'pinned-to-node',
            detail: 'The service placement constrains it to this node, so moving it would silently rewrite operator intent.',
        }
    }
    if (!isPlatformManagedDeployment(view.labels)) {
        return {
            safe: false,
            reason: 'not-platform-managed',
            detail: 'Only platform-deployed workloads (deployer.managed_reason=deployment_execution) are auto-evacuated.',
        }
    }
    return { safe: true }
}
