import {
    randomUUID,
    createHash,
    randomBytes,
    timingSafeEqual,
} from 'node:crypto'

import { Context, Effect } from 'effect'

import type { DockerEngine } from '@deployer/docker'
import type {
    FleetNodeLifecycleAction,
    FleetNodeLifecycleAffectedService,
    FleetNodeLifecycleApplyResult,
    FleetNodeLifecyclePreview,
    FleetNodeLifecycleReplacementCapacity,
    FleetNodeLifecycleState,
} from '@deployer/fleet-contracts'
import { checkNodeOperationQuorum } from '@deployer/swarm'

import {
    FleetConflict,
    FleetInvalid,
    FleetUpstreamFailed,
} from '../../../../core/fleet.errors'
import {
    NodeEventPort,
    SwarmClusterPort,
    SwarmFleetPort,
} from '../../../cluster/cluster.ports'
import type {
    FleetDatabasePort,
    FleetRepositoryShape,
} from '../../repositories/fleet.repository'

/**
 * NodeLifecycleService — drain / pause / activate for one cluster node, the
 * operating act behind `nodes.previewNodeLifecycle` / `nodes.applyNodeLifecycle`.
 *
 * ── WHY THIS SERVICE MIRRORS `ClusterService.setNodeAvailability` ─────────
 * The cluster module owns the bare engine availability change and does not
 * export `ClusterService`, so this service cannot inject it without editing
 * the cluster module (forbidden here). It therefore reuses the same swarm
 * ports the cluster service uses (`SwarmClusterPort` /
 * `SwarmFleetPort`, bound in `FleetModule` over `SwarmCoreModule`), applies
 * the same manager-quorum guard (`checkNodeOperationQuorum`), and performs
 * the same engine call (`updateSwarmNodeAvailability`). What it adds is the
 * part the bare call lacks: a consequence preview computed from the registry,
 * the allocations ledger and the engine's own task placement, a single-use
 * confirm token persisted with that preview, and the applied-state record.
 *
 * ── HONEST DATA ───────────────────────────────────────────────────────────
 * Every figure comes from a source that exists in this tier: `cluster_nodes`
 * ceilings and enabled allocations for replacement headroom, and the engine's
 * task/service lists for placement. The engine task list answers `[]` on a
 * non-manager engine, indistinguishable from "no tasks", so placement is only
 * claimed when the local engine reports swarm control; otherwise the preview
 * says placement is unknown (null plus its reason) instead of an empty list.
 * An unknown ceiling is null with its reason, never zero headroom.
 *
 * ── APPLY ORDER ───────────────────────────────────────────────────────────
 * Verify the token hash, action, expiry and consumption; recompute the
 * guardrails; confirm swarm control and quorum; call the engine; only then
 * persist the applied state (one conditional update that consumes the token).
 * An engine failure is a typed `FleetUpstreamFailed` and nothing is marked
 * applied. A successful apply emits the same outbox audit event the
 * evacuation sweep emits (`NodeEventPort.enqueue`); a failed emission is
 * logged and never un-applies the engine change — the persisted row
 * (actor, action, previous/applied state, timestamps) is the audit trail.
 */

/** How long a preview's confirm token stays usable. */
export const NODE_LIFECYCLE_TOKEN_TTL_MS = 10 * 60 * 1000

type LifecycleAction = FleetNodeLifecycleAction
type LifecycleState = FleetNodeLifecycleState

/** The repository surface this service needs; the module binds the full fleet repository. */
export type NodeLifecycleRepositoryShape = Pick<
    FleetRepositoryShape,
    | 'listServersWithMetrics'
    | 'listEnabledAllocations'
    | 'findServerByAnyId'
    | 'getNodeDrainState'
    | 'upsertNodeDrainPreview'
    | 'applyNodeDrainState'
>

/** Task states the engine has finished with; they never count as placement. */
const TERMINAL_TASK_STATES = new Set([
    'complete',
    'failed',
    'shutdown',
    'rejected',
    'remove',
    'orphaned',
])

const stateOfAction = (action: LifecycleAction): LifecycleState =>
    action === 'drain' ? 'draining' : action === 'pause' ? 'paused' : 'active'

const availabilityOfAction = (
    action: LifecycleAction
): 'drain' | 'pause' | 'active' =>
    action === 'drain' ? 'drain' : action === 'pause' ? 'pause' : 'active'

const hashToken = (token: string): string =>
    createHash('sha256').update(token).digest('hex')

const tokenMatches = (token: string, storedHash: string): boolean => {
    const candidate = Buffer.from(hashToken(token), 'utf8')
    const stored = Buffer.from(storedHash, 'utf8')
    return (
        candidate.length === stored.length && timingSafeEqual(candidate, stored)
    )
}

/** What one preview computation found, before a token is issued or stored. */
type ComputedPreview = {
    readonly nodeId: string
    readonly ledgerKey: string
    readonly swarmNodeId: string | null
    readonly displayName: string
    readonly currentState: LifecycleState
    readonly currentStateSource: FleetNodeLifecyclePreview['currentStateSource']
    readonly allowed: boolean
    readonly refusalReason: string | null
    readonly summary: string
    readonly willEvict: boolean
    readonly affectedServices: FleetNodeLifecycleAffectedService[] | null
    readonly affectedServicesUnavailableReason: string | null
    readonly strandedServices: FleetNodeLifecycleAffectedService[]
    readonly replacementCapacity: FleetNodeLifecycleReplacementCapacity[] | null
    readonly fleetNodeCount: number | null
    readonly controlAvailable: boolean
}

export class NodeLifecycleServiceImpl {
    constructor(
        private readonly repository: NodeLifecycleRepositoryShape,
        private readonly now: () => Date = () => new Date()
    ) {}

    /**
     * Compute the consequences of an action without writing anything: the one
     * computation both `preview` (which persists it with a token) and `apply`
     * (which re-checks it before touching the engine) share.
     */
    private computePreview(input: { nodeId: string; action: LifecycleAction }) {
        return Effect.gen({ self: this }, function* () {
            const cluster = yield* SwarmClusterPort
            const swarmFleet = yield* SwarmFleetPort

            const row = yield* this.repository.findServerByAnyId(input.nodeId)
            const ledgerKey = row?.nodeId ?? input.nodeId
            const swarmNodeId =
                row?.swarmNodeId ?? (row === null ? input.nodeId : null)
            const ledger = yield* this.repository.getNodeDrainState(ledgerKey)

            const snapshot = yield* cluster
                .getLocalClusterSnapshot()
                .pipe(Effect.catch(() => Effect.succeed(null)))
            const controlAvailable = snapshot?.controlAvailable ?? false

            const inspected =
                controlAvailable && swarmNodeId !== null
                    ? yield* cluster
                          .inspectSwarmNode(swarmNodeId)
                          .pipe(Effect.catch(() => Effect.succeed(null)))
                    : null
            const nodeKnown = row !== null || inspected !== null

            let currentState: LifecycleState = 'active'
            let currentStateSource: ComputedPreview['currentStateSource'] =
                'default'
            if (inspected !== null) {
                const availability = inspected.Spec.Availability
                currentState =
                    availability === 'drain'
                        ? 'draining'
                        : availability === 'pause'
                          ? 'paused'
                          : 'active'
                currentStateSource = 'engine'
            } else if (ledger !== null) {
                currentState = ledger.state
                currentStateSource = 'ledger'
            }

            const servers = yield* this.repository.listServersWithMetrics()
            const allocations = yield* this.repository.listEnabledAllocations()
            const committedByNode = new Map<
                string,
                { cpuMillicores: number; memoryMb: number }
            >()
            for (const allocation of allocations) {
                const committed = committedByNode.get(
                    allocation.serverNodeId
                ) ?? { cpuMillicores: 0, memoryMb: 0 }
                committed.cpuMillicores += allocation.cpuMillicores ?? 0
                committed.memoryMb += allocation.memoryMb ?? 0
                committedByNode.set(allocation.serverNodeId, committed)
            }

            const engineNodes =
                controlAvailable && nodeKnown
                    ? yield* cluster
                          .listSwarmNodes()
                          .pipe(Effect.catch(() => Effect.succeed(null)))
                    : null
            const fleetNodeCount =
                engineNodes !== null
                    ? engineNodes.length
                    : servers.length > 0
                      ? servers.length
                      : null
            const otherSchedulableExists =
                engineNodes !== null
                    ? engineNodes.some(
                          (node) =>
                              node.ID !== swarmNodeId &&
                              (node.Spec?.Availability ?? 'active') ===
                                  'active' &&
                              node.Status.State === 'ready'
                      )
                    : servers.some(
                          (server) =>
                              server.nodeId !== ledgerKey &&
                              server.swarmNodeId !== swarmNodeId &&
                              server.status === 'active'
                      )
            const replacementCapacity: FleetNodeLifecycleReplacementCapacity[] =
                servers
                    .filter(
                        (server) =>
                            server.nodeId !== ledgerKey &&
                            server.swarmNodeId !== swarmNodeId
                    )
                    .map((server) => {
                        const committed = committedByNode.get(
                            server.nodeId
                        ) ?? {
                            cpuMillicores: 0,
                            memoryMb: 0,
                        }
                        const cpuHeadroomMillicores =
                            server.maxCpuMillicores === null
                                ? null
                                : Math.max(
                                      0,
                                      server.maxCpuMillicores -
                                          committed.cpuMillicores
                                  )
                        const memoryHeadroomMb =
                            server.maxMemoryMb === null
                                ? null
                                : Math.max(
                                      0,
                                      server.maxMemoryMb - committed.memoryMb
                                  )
                        const unknown: string[] = []
                        if (cpuHeadroomMillicores === null)
                            unknown.push('no CPU ceiling is set')
                        if (memoryHeadroomMb === null)
                            unknown.push('no memory ceiling is set')
                        return {
                            nodeId: server.nodeId,
                            swarmNodeId: server.swarmNodeId,
                            cpuHeadroomMillicores,
                            memoryHeadroomMb,
                            reason:
                                unknown.length === 0
                                    ? null
                                    : `Headroom unknown: ${unknown.join(' and ')}.`,
                        }
                    })

            let affectedServices: FleetNodeLifecycleAffectedService[] | null =
                null
            let affectedServicesUnavailableReason: string | null = null
            if (!controlAvailable || swarmNodeId === null) {
                affectedServicesUnavailableReason =
                    swarmNodeId === null
                        ? 'This node has no swarm id, so the engine cannot be asked where its tasks run.'
                        : 'The engine this service runs on is not a swarm manager, so task placement cannot be read; an empty list would be a guess.'
            } else {
                const tasks = yield* swarmFleet
                    .listTasks({ nodeId: swarmNodeId })
                    .pipe(Effect.catch(() => Effect.succeed(null)))
                if (tasks === null) {
                    affectedServicesUnavailableReason =
                        'The engine tasks could not be read, so what would move cannot be verified.'
                } else {
                    const services = yield* swarmFleet
                        .listServices()
                        .pipe(Effect.catch(() => Effect.succeed(null)))
                    const totalByService = new Map<string, number>()
                    for (const service of services ?? []) {
                        totalByService.set(service.id, service.runningTasks)
                    }
                    const byService = new Map<
                        string,
                        FleetNodeLifecycleAffectedService
                    >()
                    for (const task of tasks) {
                        if (task.nodeId !== swarmNodeId) continue
                        if (
                            task.desiredState !== '' &&
                            task.desiredState !== 'running'
                        )
                            continue
                        if (TERMINAL_TASK_STATES.has(task.state)) continue
                        const current = byService.get(task.serviceId) ?? {
                            serviceId: task.serviceId,
                            serviceName: task.serviceName,
                            replicasOnNode: 0,
                            totalRunningTasks:
                                totalByService.get(task.serviceId) ?? null,
                        }
                        current.replicasOnNode += 1
                        byService.set(task.serviceId, current)
                    }
                    affectedServices = [...byService.values()].sort((a, b) =>
                        a.serviceName.localeCompare(b.serviceName)
                    )
                }
            }

            const strandedServices =
                input.action === 'drain' && affectedServices !== null
                    ? affectedServices.filter(
                          (service) =>
                              service.totalRunningTasks !== null &&
                              service.totalRunningTasks > 0 &&
                              service.replicasOnNode >=
                                  service.totalRunningTasks &&
                              !otherSchedulableExists
                      )
                    : []

            const displayName = row?.displayName ?? swarmNodeId ?? ledgerKey
            const willEvict = input.action === 'drain'
            let allowed = true
            let refusalReason: string | null = null
            let summary = ''

            const refuse = (reason: string): void => {
                allowed = false
                refusalReason = reason
                summary = reason
            }
            const replicaCount = (affectedServices ?? []).reduce(
                (sum, service) => sum + service.replicasOnNode,
                0
            )
            const serviceCount = (affectedServices ?? []).length

            if (!nodeKnown) {
                refuse(
                    `Node ${input.nodeId} is not in the fleet registry or the swarm, so no lifecycle action can be previewed for it.`
                )
            } else if (input.action === 'drain') {
                if (currentState === 'draining') {
                    refuse('This node is already draining.')
                } else if (fleetNodeCount === 1) {
                    refuse(
                        'This is the only node in the fleet: draining it would leave no node to run workloads.'
                    )
                } else if (fleetNodeCount === null) {
                    refuse(
                        'The fleet could not be read from the registry or the engine, so replacement capacity cannot be verified.'
                    )
                } else if (swarmNodeId === null) {
                    refuse(
                        'This node has no swarm id, so the engine cannot drain it.'
                    )
                } else if (affectedServices === null) {
                    refuse(
                        'Task placement could not be read from the engine, so what would move cannot be verified. Read the engine on a swarm manager, then preview again.'
                    )
                } else if (strandedServices.length > 0) {
                    refuse(
                        `Draining would strand ${strandedServices
                            .map((service) => service.serviceName)
                            .join(
                                ', '
                            )}: every running replica is on this node and no other node can accept new work.`
                    )
                } else {
                    summary =
                        affectedServices.length === 0
                            ? `Draining ${displayName}: no running tasks are placed here, so nothing has to move.`
                            : `Draining ${displayName}: ${String(serviceCount)} ${serviceCount === 1 ? 'service' : 'services'} (${String(replicaCount)} ${replicaCount === 1 ? 'replica' : 'replicas'} here) will move to other nodes.`
                }
            } else if (input.action === 'pause') {
                if (currentState === 'paused') {
                    refuse('This node is already paused.')
                } else if (currentState === 'draining') {
                    refuse(
                        'This node is draining. Activate it before pausing scheduling.'
                    )
                } else if (fleetNodeCount === 1) {
                    summary = `Pausing ${displayName}: running workloads stay, but this is the only node in the fleet, so no node can accept new workloads until it is activated.`
                } else {
                    summary = `Pausing ${displayName}: running workloads stay here; new workloads go to other nodes. Nothing is evicted.`
                }
            } else {
                if (currentState === 'active') {
                    refuse('This node already accepts new work.')
                } else {
                    summary = `Activating ${displayName}: the node accepts new workloads again.`
                }
            }
            if (
                allowed &&
                input.action === 'drain' &&
                affectedServices !== null &&
                affectedServicesUnavailableReason === null &&
                strandedServices.length === 0 &&
                replacementCapacity.some(
                    (entry) => entry.cpuHeadroomMillicores === null
                )
            ) {
                summary +=
                    ' Replacement headroom is partly unknown: at least one other node has no CPU ceiling set.'
            }

            const computed: ComputedPreview = {
                nodeId: input.nodeId,
                ledgerKey,
                swarmNodeId,
                displayName,
                currentState,
                currentStateSource,
                allowed,
                refusalReason,
                summary,
                willEvict,
                affectedServices,
                affectedServicesUnavailableReason,
                strandedServices,
                replacementCapacity:
                    servers.length === 0 ? null : replacementCapacity,
                fleetNodeCount,
                controlAvailable,
            }
            return computed
        })
    }

    /** The preview with a fresh confirm token persisted beside its snapshot. */
    previewNodeLifecycle(input: { nodeId: string; action: LifecycleAction }) {
        return Effect.gen({ self: this }, function* () {
            const computed = yield* this.computePreview(input)
            const now = this.now()
            const token = computed.allowed
                ? randomBytes(32).toString('hex')
                : null
            const expiresAt =
                token === null
                    ? null
                    : new Date(now.getTime() + NODE_LIFECYCLE_TOKEN_TTL_MS)
            const preview: FleetNodeLifecyclePreview = {
                nodeId: computed.nodeId,
                swarmNodeId: computed.swarmNodeId,
                action: input.action,
                currentState: computed.currentState,
                currentStateSource: computed.currentStateSource,
                allowed: computed.allowed,
                refusalReason: computed.refusalReason,
                summary: computed.summary,
                willEvict: computed.willEvict,
                affectedServices: computed.affectedServices,
                affectedServicesUnavailableReason:
                    computed.affectedServicesUnavailableReason,
                strandedServices: computed.strandedServices,
                replacementCapacity: computed.replacementCapacity,
                fleetNodeCount: computed.fleetNodeCount,
                confirmToken: token,
                confirmTokenExpiresAt: expiresAt?.toISOString() ?? null,
                evaluatedAt: now.toISOString(),
            }
            // The raw token is never persisted: only its hash, expiry and the
            // snapshot WITHOUT the token (a stored snapshot must not re-issue it).
            const snapshot: Record<string, unknown> = {
                ...preview,
                confirmToken: null,
            }
            yield* this.repository.upsertNodeDrainPreview({
                nodeId: computed.ledgerKey,
                swarmNodeId: computed.swarmNodeId,
                pendingAction: computed.allowed ? input.action : null,
                pendingTokenHash: token === null ? null : hashToken(token),
                pendingTokenExpiresAt: expiresAt,
                previewSnapshot: snapshot,
            })
            return preview
        })
    }

    /**
     * Apply a previewed action. Order is the contract: token and guardrails
     * verified, engine updated, applied state persisted, audit emitted.
     */
    applyNodeLifecycle(
        actorUserId: string,
        input: {
            nodeId: string
            action: LifecycleAction
            confirmToken: string
        }
    ) {
        return Effect.gen({ self: this }, function* () {
            const row = yield* this.repository.findServerByAnyId(input.nodeId)
            const ledgerKey = row?.nodeId ?? input.nodeId
            const ledger = yield* this.repository.getNodeDrainState(ledgerKey)
            if (ledger === null || ledger.pendingTokenHash === null) {
                return yield* new FleetInvalid({
                    reason: 'No preview is pending for this node. Preview the action first, then confirm it.',
                })
            }
            const now = this.now()
            if (ledger.pendingTokenConsumedAt !== null) {
                return yield* new FleetInvalid({
                    reason: 'This preview was already applied. Preview the action again to change the node.',
                })
            }
            if (
                ledger.pendingTokenExpiresAt === null ||
                ledger.pendingTokenExpiresAt.getTime() <= now.getTime()
            ) {
                return yield* new FleetInvalid({
                    reason: 'This preview has expired. Preview the action again to confirm it.',
                })
            }
            if (ledger.pendingAction !== input.action) {
                return yield* new FleetInvalid({
                    reason: `This confirm token was issued for "${
                        ledger.pendingAction ?? 'no action'
                    }", not "${input.action}". Preview the action you mean to apply.`,
                })
            }
            if (!tokenMatches(input.confirmToken, ledger.pendingTokenHash)) {
                return yield* new FleetInvalid({
                    reason: 'The confirm token does not match the pending preview for this node.',
                })
            }

            // The fleet may have moved since the preview: refuse on today's facts.
            const computed = yield* this.computePreview({
                nodeId: input.nodeId,
                action: input.action,
            })
            if (!computed.allowed) {
                return yield* new FleetInvalid({
                    reason:
                        computed.refusalReason ??
                        'The action is no longer allowed; preview it again.',
                })
            }
            if (computed.swarmNodeId === null) {
                return yield* new FleetInvalid({
                    reason: 'This node has no swarm id, so the engine cannot change its availability.',
                })
            }
            if (!computed.controlAvailable) {
                return yield* new FleetUpstreamFailed({
                    reason: 'Node operations must run on a swarm manager; this engine is a worker, so the availability change was not sent.',
                })
            }

            const cluster = yield* SwarmClusterPort
            const engineNodes = yield* cluster.listSwarmNodes()
            // The same guard `ClusterService.updateNodeSpec` applies: drain and
            // pause of the only manager would lose the control plane; activating
            // a node never shrinks the quorum, so it carries no quorum check.
            if (input.action !== 'activate') {
                const quorumRefusal = checkNodeOperationQuorum(
                    engineNodes,
                    computed.swarmNodeId,
                    input.action
                )
                if (quorumRefusal !== null) {
                    return yield* new FleetInvalid({
                        reason: quorumRefusal.reason,
                    })
                }
            }

            const availability = availabilityOfAction(input.action)
            yield* cluster
                .updateSwarmNodeAvailability(computed.swarmNodeId, availability)
                .pipe(
                    Effect.catch((error: unknown) =>
                        Effect.fail(
                            new FleetUpstreamFailed({
                                reason: `The engine refused the ${input.action} update: ${error instanceof Error ? error.message : String(error)} Nothing was recorded as applied.`,
                            })
                        )
                    )
                )

            const applied = yield* this.repository.applyNodeDrainState({
                nodeId: computed.ledgerKey,
                tokenHash: hashToken(input.confirmToken),
                state: stateOfAction(input.action),
                previousState: computed.currentState,
                action: input.action,
                actorUserId,
                appliedAt: now,
            })
            if (applied === null) {
                return yield* new FleetConflict({
                    reason: 'This preview was already applied by a concurrent confirm. The node already carries the requested state, so nothing was applied twice.',
                })
            }

            const events = yield* NodeEventPort
            yield* events
                .enqueue({
                    topic: 'node.lifecycle.applied',
                    payload: {
                        eventId: randomUUID(),
                        aggregateType: 'node',
                        aggregateId: computed.ledgerKey,
                        eventType: 'node.lifecycle.applied',
                        version: '1',
                        occurredAt: now.toISOString(),
                        payload: {
                            nodeId: computed.ledgerKey,
                            swarmNodeId: computed.swarmNodeId,
                            action: input.action,
                            previousState: computed.currentState,
                            state: stateOfAction(input.action),
                            actorUserId,
                            affectedServices:
                                computed.affectedServices?.map(
                                    (service) => service.serviceName
                                ) ?? null,
                        },
                    },
                })
                .pipe(
                    Effect.catch((error: unknown) =>
                        Effect.logWarning(
                            `Node lifecycle audit event failed: ${error instanceof Error ? error.message : String(error)}`
                        )
                    )
                )

            const result: FleetNodeLifecycleApplyResult = {
                nodeId: computed.ledgerKey,
                swarmNodeId: computed.swarmNodeId,
                action: input.action,
                state: stateOfAction(input.action),
                previousState: computed.currentState,
                appliedAt: now.toISOString(),
                actorUserId,
            }
            return result
        })
    }
}

/** The shape the controller yields: repositories plus the swarm and event ports. */
export type NodeLifecycleServiceShape = {
    readonly previewNodeLifecycle: (input: {
        nodeId: string
        action: LifecycleAction
    }) => Effect.Effect<
        FleetNodeLifecyclePreview,
        unknown,
        SwarmClusterPort | SwarmFleetPort | DockerEngine | FleetDatabasePort
    >
    readonly applyNodeLifecycle: (
        actorUserId: string,
        input: {
            nodeId: string
            action: LifecycleAction
            confirmToken: string
        }
    ) => Effect.Effect<
        FleetNodeLifecycleApplyResult,
        unknown,
        | SwarmClusterPort
        | SwarmFleetPort
        | NodeEventPort
        | DockerEngine
        | FleetDatabasePort
    >
}

/**
 * The lifecycle use cases over the fleet registry and the engine ports.
 * The repository is a constructor argument (the narrow shape above); the
 * swarm and event ports are yielded per call, exactly as `ClusterService`
 * yields its ports, so the module context supplies them.
 */
export class NodeLifecycleService extends Context.Service<
    NodeLifecycleService,
    NodeLifecycleServiceShape
>()('fleet/NodeLifecycleService') {
    static readonly live = NodeLifecycleServiceImpl
}
