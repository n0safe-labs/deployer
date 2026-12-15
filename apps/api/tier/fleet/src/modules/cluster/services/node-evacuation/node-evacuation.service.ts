import { randomUUID } from 'node:crypto'

import { Cause, Context, Effect } from 'effect'
import z from 'zod/v4'

import type {
    DockerodeNodeSummary,
    DockerodeTaskSummary,
} from '@deployer/contracts-entities'
import { DockerEngine, type DockerEngineShape } from '@deployer/docker'
import type {
    ClusterEvacuationAction,
    ClusterEvacuationSummary,
    ClusterNodeEvacuationConfig,
    ClusterNodeEvacuationStatus,
    ClusterNodeEvacuationSweep,
    ClusterTriggerNodeEvacuationInput,
} from '@deployer/fleet-contracts'
import type { ServiceLifecycleShape } from '@deployer/nest-effect'
import type { ClusterNodesRow } from '@deployer/schema/local'
import { describeFailure, recover } from '@deployer/shared/core/utils/effects'

import {
    NodeEventPort,
    NodeInventoryPort,
    SwarmClusterPort,
} from '../../cluster.ports'
import { recordServiceOperationBestEffort } from '../service-operations/record-service-operation'

import {
    decideServiceEvacuation,
    hasSchedulableTarget,
    toEvacuationNode,
    toMissingEvacuationNode,
    toServicePlacementView,
    type EvacuationNode,
    type ServicePlacementView,
} from './node-evacuation.policy'

/**
 * FEAT-036: automatic evacuation of STATELESS workloads off an unreachable swarm node.
 *
 * ── WHY A SWEEP IS THE UNIT ─────────────────────────────────────────────────
 * A node that is down is a placement fact, not an event the engine delivers reliably (a partitioned
 * worker produces no local event on this manager). The reconciler observes `docker node ls`, keeps
 * `firstUnhealthyAt` per node, and only after a grace period looks at the services with tasks there.
 *
 * ── WHY FORCE-UPDATE AND NOTHING ELSE ───────────────────────────────────────
 * Draining the node would also move stateful workloads and rewrite the operator's scheduling intent.
 * A force update keeps the service's spec exactly as deployed (labels, placement, update strategy,
 * networks) and only bumps `TaskTemplate.ForceUpdate`, which asks the scheduler for fresh tasks. The
 * replacement is then verified as running on another node; a service with volumes, a managed
 * database, a platform/system marker or a node-pinning constraint is reported, never touched.
 *
 * State is in memory on purpose: the audit record is emitted to the event bus, and the last sweep is
 * readable through the status endpoint. A restart resets the grace timer, which is the safe direction
 * (no evacuation on a single uncertain observation).
 */

/** The collaborators every sweep needs. The lifecycle runner supplies them from the app runtime. */
export type NodeEvacuationRequirements =
    DockerEngine | SwarmClusterPort | NodeInventoryPort | NodeEventPort

export type NodeEvacuationOptions = Partial<ClusterNodeEvacuationConfig> & {
    /** How often a verification poll re-reads the service's tasks. */
    readonly pollIntervalMs?: number
    /** Delay after boot before the first automatic sweep. */
    readonly initialDelayMs?: number
    /** Test seam; production uses the wall clock. */
    readonly now?: () => number
}

type ResolvedConfig = ClusterNodeEvacuationConfig & {
    readonly pollIntervalMs: number
    readonly initialDelayMs: number
}

const DEFAULT_CONFIG: ResolvedConfig = {
    enabled: true,
    dryRun: false,
    gracePeriodMs: 120_000,
    cooldownMs: 600_000,
    maxServicesPerSweep: 3,
    verificationTimeoutMs: 30_000,
    sweepIntervalMs: 30_000,
    pollIntervalMs: 1_000,
    initialDelayMs: 15_000,
}

export type NodeEvacuationSweepInput = ClusterTriggerNodeEvacuationInput & {
    readonly trigger?: 'automatic' | 'manual'
}

/** The service's own surface: the loop lifecycle, the manual/one-shot sweep and the read. */
export type NodeEvacuationServiceShape =
    ServiceLifecycleShape<NodeEvacuationRequirements> & {
        /**
         * One reconciliation pass. Never fails: engine failures are reported in the sweep's actions (or
         * `skippedReason`), so an automatic loop and a manual trigger see the same honest record.
         */
        readonly sweepOnce: (
            input?: NodeEvacuationSweepInput
        ) => Effect.Effect<
            ClusterNodeEvacuationSweep,
            never,
            NodeEvacuationRequirements
        >
        /** A manual trigger: the same sweep with `trigger: 'manual'`. */
        readonly trigger: (
            input?: ClusterTriggerNodeEvacuationInput
        ) => Effect.Effect<
            ClusterNodeEvacuationSweep,
            never,
            NodeEvacuationRequirements
        >
        /** Effective configuration plus the last sweep's decisions. */
        readonly status: () => Effect.Effect<ClusterNodeEvacuationStatus>
    }

/** The service spec fields the updater must preserve. Unknown engine fields stay in `Spec`. */
const serviceUpdateSpecSchema = z
    .object({
        ID: z.string().min(1),
        Version: z.object({ Index: z.number() }).loose(),
        Spec: z.record(z.string(), z.unknown()),
    })
    .loose()

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value)

const isRunningTask = (task: DockerodeTaskSummary): boolean =>
    task.Status.State.toLowerCase() === 'running' &&
    task.DesiredState.toLowerCase() !== 'shutdown'

const isActiveTask = (task: DockerodeTaskSummary): boolean => {
    const state = task.Status.State.toLowerCase()
    return (
        task.DesiredState.toLowerCase() !== 'shutdown' &&
        !['shutdown', 'complete', 'failed', 'rejected', 'remove'].includes(
            state
        )
    )
}

type Captured<A> =
    | { readonly ok: true; readonly value: A }
    | { readonly ok: false; readonly message: string }

/**
 * Runs `effect`, turning a failure into data for the sweep report while letting an INTERRUPTION
 * through. `Effect.exit` would swallow a cancelled request and the sweep could still force-update a
 * service after its client (or shutdown) stopped waiting for it.
 */
const capture = <A, E, R>(
    effect: Effect.Effect<A, E, R>
): Effect.Effect<Captured<A>, never, R> =>
    effect.pipe(
        Effect.map((value): Captured<A> => ({ ok: true, value })),
        Effect.catchCause((cause) =>
            Cause.hasInterrupts(cause)
                ? Effect.failCause(cause as Cause.Cause<never>)
                : Effect.succeed({
                      ok: false as const,
                      message: describeFailure(Cause.squash(cause)),
                  })
        )
    )

const iso = (millis: number): string => new Date(millis).toISOString()

const summarize = (
    actions: readonly ClusterEvacuationAction[]
): ClusterEvacuationSummary => {
    const summary: ClusterEvacuationSummary = {
        evacuated: 0,
        planned: 0,
        pending: 0,
        failed: 0,
        notEvacuated: 0,
    }
    for (const action of actions) {
        switch (action.status) {
            case 'evacuated':
                summary.evacuated += 1
                break
            case 'planned':
                summary.planned += 1
                break
            case 'pending':
                summary.pending += 1
                break
            case 'failed':
                summary.failed += 1
                break
            case 'not-evacuated':
                summary.notEvacuated += 1
                break
        }
    }
    return summary
}

/** A service id as the engine reports it, with the name as the last-resort key. */
const serviceKey = (service: {
    readonly ID?: string
    readonly Spec: { readonly Name: string }
}): string => service.ID ?? service.Spec.Name

export class NodeEvacuationService extends Context.Service<
    NodeEvacuationService,
    NodeEvacuationServiceShape
>()('fleet/NodeEvacuationService') {
    static readonly live = class NodeEvacuationServiceImpl implements NodeEvacuationServiceShape {
        private readonly config: ResolvedConfig
        private readonly clock: () => number
        /** Node id → first observation of an unhealthy state. */
        private readonly firstUnhealthyAt = new Map<string, number>()
        /** Service id → last successful force update (cooldown start). */
        private readonly lastActionAt = new Map<string, number>()
        private lastSweep: ClusterNodeEvacuationSweep | null = null
        /** An automatic pass and a manual trigger must not both act on the same observation. */
        private sweeping = false

        constructor(options: NodeEvacuationOptions = {}) {
            const { now, pollIntervalMs, initialDelayMs, ...overrides } =
                options
            this.clock = now ?? Date.now
            this.config = {
                ...DEFAULT_CONFIG,
                ...overrides,
                ...(pollIntervalMs === undefined ? {} : { pollIntervalMs }),
                ...(initialDelayMs === undefined ? {} : { initialDelayMs }),
            }
        }

        status(): Effect.Effect<ClusterNodeEvacuationStatus> {
            const { config } = this
            return Effect.sync(() => ({
                config: {
                    enabled: config.enabled,
                    dryRun: config.dryRun,
                    gracePeriodMs: config.gracePeriodMs,
                    cooldownMs: config.cooldownMs,
                    maxServicesPerSweep: config.maxServicesPerSweep,
                    verificationTimeoutMs: config.verificationTimeoutMs,
                    sweepIntervalMs: config.sweepIntervalMs,
                },
                lastSweep: this.lastSweep,
            }))
        }

        trigger(
            input: ClusterTriggerNodeEvacuationInput = {}
        ): ReturnType<NodeEvacuationServiceShape['trigger']> {
            return this.sweepOnce({ ...input, trigger: 'manual' })
        }

        sweepOnce(
            input: NodeEvacuationSweepInput = {}
        ): ReturnType<NodeEvacuationServiceShape['sweepOnce']> {
            const trigger = input.trigger ?? 'manual'
            const dryRun = input.dryRun ?? this.config.dryRun
            return Effect.suspend(() => {
                if (this.sweeping) {
                    const startedAt = this.clock()
                    return Effect.succeed({
                        sweepId: randomUUID(),
                        trigger,
                        dryRun,
                        startedAt: iso(startedAt),
                        finishedAt: iso(this.clock()),
                        skippedReason: 'sweep-in-progress',
                        nodes: [],
                        actions: [],
                        summary: summarize([]),
                    })
                }
                this.sweeping = true
                return Effect.gen({ self: this }, function* () {
                    const startedAt = this.clock()
                    const report: ClusterNodeEvacuationSweep = {
                        sweepId: randomUUID(),
                        trigger,
                        dryRun,
                        startedAt: iso(startedAt),
                        finishedAt: null,
                        skippedReason: null,
                        nodes: [],
                        actions: [],
                        summary: summarize([]),
                    }

                    if (trigger === 'automatic' && !this.config.enabled) {
                        report.skippedReason = 'disabled'
                        return yield* this.finish(report)
                    }

                    const cluster = yield* SwarmClusterPort
                    const inventory = yield* NodeInventoryPort
                    const engine = yield* DockerEngine

                    const snapshot = yield* capture(
                        cluster.getLocalClusterSnapshot()
                    )
                    if (!snapshot.ok) {
                        report.skippedReason = `swarm-unavailable: ${snapshot.message}`
                        return yield* this.finish(report)
                    }
                    if (!snapshot.value.controlAvailable) {
                        // `docker node ls` is manager-only. A worker outside a swarm has nothing to
                        // observe, and pretending it did would be a silent no-op.
                        report.skippedReason = 'not-a-swarm-manager'
                        return yield* this.finish(report)
                    }

                    const nodesExit = yield* capture(cluster.listSwarmNodes())
                    if (!nodesExit.ok) {
                        report.skippedReason = `swarm-unavailable: ${nodesExit.message}`
                        return yield* this.finish(report)
                    }
                    const servicesExit = yield* capture(
                        engine.swarmServices.list()
                    )
                    if (!servicesExit.ok) {
                        report.skippedReason = `swarm-unavailable: ${servicesExit.message}`
                        return yield* this.finish(report)
                    }
                    const tasksExit = yield* capture(
                        engine.swarmServices.listAllTasks()
                    )
                    if (!tasksExit.ok) {
                        report.skippedReason = `swarm-unavailable: ${tasksExit.message}`
                        return yield* this.finish(report)
                    }
                    const inventoryRows = yield* inventory
                        .list()
                        .pipe(Effect.catch(() => Effect.succeed([])))

                    const observations = this.observeNodes(
                        nodesExit.value,
                        inventoryRows
                    )
                    const healthyNodeIds = new Set(
                        observations
                            .filter((node) => node.health === 'healthy')
                            .map((node) => node.nodeId)
                    )
                    const filtered =
                        input.nodeId === undefined
                            ? observations
                            : observations.filter(
                                  (node) => node.nodeId === input.nodeId
                              )
                    if (input.nodeId !== undefined && filtered.length === 0) {
                        report.skippedReason = 'node-not-found'
                        return yield* this.finish(report)
                    }

                    const gracePeriodMs =
                        input.gracePeriodMs ?? this.config.gracePeriodMs
                    const now = this.clock()
                    for (const node of filtered) {
                        report.nodes.push(
                            this.describeNode(
                                node,
                                observations,
                                gracePeriodMs,
                                now
                            )
                        )
                    }

                    const maxServices =
                        input.maxServicesPerSweep ??
                        this.config.maxServicesPerSweep
                    const services = new Map<string, ServicePlacementView>()
                    for (const service of servicesExit.value) {
                        try {
                            const view = toServicePlacementView(service)
                            services.set(serviceKey(service), view)
                        } catch {
                            // A malformed service is not a reason to skip the whole sweep. If it has
                            // tasks on the bad node it is reported as `service-not-found` below.
                        }
                    }

                    const tasksByNode = new Map<
                        string,
                        DockerodeTaskSummary[]
                    >()
                    for (const task of tasksExit.value) {
                        if (task.NodeID === null || task.NodeID === undefined) {
                            continue
                        }
                        const active = tasksByNode.get(task.NodeID) ?? []
                        if (isActiveTask(task)) active.push(task)
                        tasksByNode.set(task.NodeID, active)
                    }

                    let started = 0
                    for (const nodeReport of report.nodes) {
                        if (!nodeReport.eligible) continue
                        const node = observations.find(
                            (candidate) =>
                                candidate.nodeId === nodeReport.nodeId
                        )
                        if (node === undefined) continue
                        const tasksOnNode = tasksByNode.get(node.nodeId) ?? []
                        const byService = new Map<
                            string,
                            DockerodeTaskSummary[]
                        >()
                        for (const task of tasksOnNode) {
                            const group = byService.get(task.ServiceID) ?? []
                            group.push(task)
                            byService.set(task.ServiceID, group)
                        }
                        for (const serviceId of [...byService.keys()].sort()) {
                            const nodeTasks = byService.get(serviceId) ?? []
                            const service = services.get(serviceId)
                            const action: ClusterEvacuationAction = {
                                serviceId,
                                serviceName: service?.serviceName ?? '',
                                nodeId: node.nodeId,
                                status: 'not-evacuated',
                                reason: null,
                                detail: null,
                                action: 'none',
                                tasksOnNode: nodeTasks.length,
                                runningElsewhere: tasksExit.value.filter(
                                    (task) =>
                                        task.ServiceID === serviceId &&
                                        task.NodeID !== null &&
                                        task.NodeID !== undefined &&
                                        healthyNodeIds.has(task.NodeID) &&
                                        isRunningTask(task)
                                ).length,
                                replacementTarget: nodeTasks.length,
                                forceUpdate: null,
                                startedAt: iso(this.clock()),
                                finishedAt: null,
                            }
                            const record = (): void => {
                                action.finishedAt = iso(this.clock())
                                report.actions.push(action)
                            }

                            if (service === undefined) {
                                action.reason = 'service-not-found'
                                action.detail =
                                    'The engine reported tasks for a service it no longer lists.'
                                record()
                                continue
                            }
                            action.serviceName = service.serviceName

                            const decision = decideServiceEvacuation(
                                service,
                                node,
                                observations
                            )
                            if (!decision.safe) {
                                action.reason = decision.reason
                                action.detail = decision.detail
                                record()
                                continue
                            }

                            // The engine may have rescheduled the workload on its own. In that case
                            // force-updating again is exactly the churn the cooldown is meant to stop.
                            if (
                                action.runningElsewhere >=
                                action.replacementTarget
                            ) {
                                action.reason = 'already-running-elsewhere'
                                action.detail =
                                    'Replacement tasks are already running outside the bad node.'
                                record()
                                continue
                            }

                            const lastAction = this.lastActionAt.get(serviceId)
                            if (
                                lastAction !== undefined &&
                                this.clock() - lastAction <
                                    this.config.cooldownMs
                            ) {
                                action.reason = 'cooldown'
                                action.detail = `Last evacuation was ${String(
                                    this.clock() - lastAction
                                )} ms ago.`
                                record()
                                continue
                            }

                            if (dryRun) {
                                action.status = 'planned'
                                action.reason = 'dry-run'
                                action.detail =
                                    'The service is safe to move; dry-run mode did not change it.'
                                action.action = 'force-update'
                                record()
                                continue
                            }

                            if (started >= maxServices) {
                                action.reason = 'sweep-cap'
                                action.detail = `The per-sweep cap (${String(
                                    maxServices
                                )}) was reached.`
                                record()
                                continue
                            }

                            const forceUpdate = yield* capture(
                                this.forceUpdate(engine, serviceId)
                            )
                            // A failed update is still an attempt: cool it down so a persistent
                            // engine refusal is not retried on every 30 s sweep.
                            this.lastActionAt.set(serviceId, this.clock())
                            if (!forceUpdate.ok) {
                                action.status = 'failed'
                                action.reason = 'force-update-failed'
                                action.detail = forceUpdate.message
                                record()
                                continue
                            }

                            started += 1
                            action.action = 'force-update'
                            action.forceUpdate = forceUpdate.value
                            const trimmedServiceName = action.serviceName.trim()
                            yield* recordServiceOperationBestEffort({
                                serviceId,
                                serviceName:
                                    trimmedServiceName === ''
                                        ? null
                                        : trimmedServiceName,
                                nodeId: action.nodeId,
                                action: 'force-update',
                                source: 'fleet.node-evacuation',
                                actorId: null,
                                actorName: 'node-evacuation',
                                reason: 'unhealthy-node-evacuation',
                                detail: { forceUpdate: forceUpdate.value },
                            })

                            const verification = yield* capture(
                                this.awaitReplacement(
                                    engine,
                                    serviceId,
                                    healthyNodeIds,
                                    action.replacementTarget
                                )
                            )
                            if (!verification.ok) {
                                action.status = 'pending'
                                action.reason = 'verification-failed'
                                action.detail = verification.message
                            } else if (verification.value.verified) {
                                action.status = 'evacuated'
                                action.reason = 'replacement-running'
                                action.detail = `${String(
                                    verification.value.running
                                )} replacement task(s) running outside the bad node.`
                            } else {
                                action.status = 'pending'
                                action.reason = 'replacement-not-running'
                                action.detail = `Only ${String(
                                    verification.value.running
                                )} of ${String(
                                    action.replacementTarget
                                )} replacement task(s) were running before the verification timeout.`
                            }
                            record()
                        }
                    }

                    return yield* this.finish(report)
                }).pipe(
                    Effect.ensuring(
                        Effect.sync(() => {
                            this.sweeping = false
                        })
                    )
                )
            })
        }

        /** One automatic pass on a schedule. A disabled service logs once and ends its loop. */
        run(): ReturnType<NonNullable<NodeEvacuationServiceShape['run']>> {
            if (!this.config.enabled) {
                return Effect.logInfo(
                    'Node evacuation reconciler is disabled by configuration'
                )
            }
            return Effect.gen({ self: this }, function* () {
                yield* Effect.sleep(this.config.initialDelayMs)
                for (;;) {
                    yield* recover(
                        this.sweepOnce({ trigger: 'automatic' }),
                        (error) =>
                            Effect.logWarning(
                                `Node evacuation sweep failed: ${describeFailure(error)}`
                            )
                    )
                    yield* Effect.sleep(this.config.sweepIntervalMs)
                }
            })
        }

        /** The engine's nodes plus inventory-only rows the engine no longer lists. */
        private observeNodes(
            engineNodes: readonly DockerodeNodeSummary[],
            inventoryRows: readonly ClusterNodesRow[]
        ): EvacuationNode[] {
            const listed = new Set(engineNodes.map((node) => node.ID))
            return [
                ...engineNodes.map(toEvacuationNode),
                ...inventoryRows
                    .filter(
                        (row) => row.state === 'down' && !listed.has(row.nodeId)
                    )
                    .map(toMissingEvacuationNode),
            ]
        }

        /**
         * Grace is tracked HERE, not in the inventory row: `upsertFromEngine` refreshes
         * `lastSeenAt` on every sweep even when the node is down, so it cannot answer "how long has
         * this been down". A missing node is the exception: no later sweep will touch its row, so
         * the persisted `lastSeenAt` is the last time it was seen.
         */
        private describeNode(
            node: EvacuationNode,
            observations: readonly EvacuationNode[],
            gracePeriodMs: number,
            now: number
        ): ClusterNodeEvacuationSweep['nodes'][number] {
            if (node.health !== 'unhealthy') {
                this.firstUnhealthyAt.delete(node.nodeId)
                return {
                    nodeId: node.nodeId,
                    hostname: node.hostname,
                    health: node.health,
                    state: node.state,
                    availability: node.availability,
                    firstUnhealthyAt: null,
                    unhealthyForMs: null,
                    eligible: false,
                    reason: node.health,
                }
            }

            let first = this.firstUnhealthyAt.get(node.nodeId)
            if (first === undefined) {
                const persisted =
                    node.missing && node.lastSeenAt !== null
                        ? Date.parse(node.lastSeenAt)
                        : Number.NaN
                first = Number.isNaN(persisted) ? now : Math.min(now, persisted)
                this.firstUnhealthyAt.set(node.nodeId, first)
            }
            const unhealthyForMs = Math.max(0, now - first)
            const target = hasSchedulableTarget(node, observations)
            const eligible = target && unhealthyForMs >= gracePeriodMs
            return {
                nodeId: node.nodeId,
                hostname: node.hostname,
                health: node.health,
                state: node.state,
                availability: node.availability,
                firstUnhealthyAt: iso(first),
                unhealthyForMs,
                eligible,
                reason: !target
                    ? 'no-target-node'
                    : eligible
                      ? 'selected'
                      : 'grace-period',
            }
        }

        /**
         * Bumps only `TaskTemplate.ForceUpdate`; every other field comes from the engine's current
         * spec, so deployment strategy, placement/affinity and labels survive untouched.
         */
        private forceUpdate(
            engine: DockerEngineShape,
            serviceId: string
        ): Effect.Effect<number, unknown> {
            return Effect.gen(function* () {
                const inspected = yield* engine.swarmServices.inspect(serviceId)
                const current = serviceUpdateSpecSchema.parse(inspected)
                const template = current.Spec.TaskTemplate
                if (!isRecord(template)) {
                    return yield* Effect.fail(
                        new Error(
                            `Service '${serviceId}' has no TaskTemplate to force-update`
                        )
                    )
                }
                const previous =
                    typeof template.ForceUpdate === 'number'
                        ? template.ForceUpdate
                        : 0
                const next = previous + 1
                const updateSpec = {
                    ...current.Spec,
                    TaskTemplate: {
                        ...template,
                        ForceUpdate: next,
                    },
                } as Parameters<DockerEngineShape['swarmServices']['update']>[2]
                yield* engine.swarmServices.update(
                    current.ID,
                    current.Version.Index,
                    updateSpec
                )
                return next
            })
        }

        /** Polls the service's tasks until enough replacements run outside the bad node. */
        private awaitReplacement(
            engine: DockerEngineShape,
            serviceId: string,
            healthyNodeIds: ReadonlySet<string>,
            target: number
        ): Effect.Effect<
            { readonly running: number; readonly verified: boolean },
            unknown
        > {
            const { verificationTimeoutMs, pollIntervalMs } = this.config
            const clock = this.clock
            return Effect.gen(function* () {
                const startedAt = clock()
                for (;;) {
                    const tasks = yield* engine.swarmServices.listAllTasks({
                        serviceId,
                    })
                    const running = tasks.filter(
                        (task) =>
                            task.NodeID !== null &&
                            task.NodeID !== undefined &&
                            healthyNodeIds.has(task.NodeID) &&
                            isRunningTask(task)
                    ).length
                    if (running >= target) {
                        return { running, verified: true }
                    }
                    if (clock() - startedAt >= verificationTimeoutMs) {
                        return { running, verified: false }
                    }
                    yield* Effect.sleep(pollIntervalMs)
                }
            })
        }

        /** Stamps the report, stores it, and emits one audit event per node that was examined. */
        private finish(
            report: ClusterNodeEvacuationSweep
        ): Effect.Effect<ClusterNodeEvacuationSweep, never, NodeEventPort> {
            return Effect.gen({ self: this }, function* () {
                report.finishedAt = iso(this.clock())
                report.summary = summarize(report.actions)
                this.lastSweep = report

                for (const node of report.nodes) {
                    const actions = report.actions.filter(
                        (action) =>
                            action.nodeId === node.nodeId &&
                            action.status !== 'not-evacuated'
                    )
                    const blocked = report.actions.filter(
                        (action) =>
                            action.nodeId === node.nodeId &&
                            action.status === 'not-evacuated'
                    )
                    // A blocked-only pass (a stateful service under a down node) is already visible
                    // through the status read; re-emitting it every sweep would flood the outbox.
                    if (actions.length === 0) continue
                    yield* recover(
                        this.publishAudit(report, node, actions, blocked),
                        (error) =>
                            Effect.logWarning(
                                `Node evacuation audit event failed: ${describeFailure(error)}`
                            )
                    )
                }
                return report
            })
        }

        private publishAudit(
            report: ClusterNodeEvacuationSweep,
            node: ClusterNodeEvacuationSweep['nodes'][number],
            actions: readonly ClusterEvacuationAction[],
            blocked: readonly ClusterEvacuationAction[]
        ): Effect.Effect<void, unknown, NodeEventPort> {
            return Effect.gen(function* () {
                const events = yield* NodeEventPort
                yield* events.enqueue({
                    topic: 'node.workloads.evacuated',
                    payload: {
                        eventId: randomUUID(),
                        aggregateType: 'node',
                        aggregateId: node.nodeId,
                        eventType: 'node.workloads.evacuated',
                        version: '1',
                        occurredAt: report.finishedAt ?? report.startedAt,
                        payload: {
                            sweepId: report.sweepId,
                            nodeId: node.nodeId,
                            hostname: node.hostname,
                            trigger: report.trigger,
                            dryRun: report.dryRun,
                            actions: actions.map((action) => ({
                                serviceId: action.serviceId,
                                serviceName: action.serviceName,
                                status: action.status,
                                reason: action.reason,
                            })),
                            notEvacuated: blocked.map((action) => ({
                                serviceId: action.serviceId,
                                serviceName: action.serviceName,
                                reason: action.reason,
                                detail: action.detail,
                            })),
                        },
                    },
                })
            })
        }
    }
}
