/**
 * The node's mesh agent as a swarm GLOBAL service — the opt-in shape of the agent's deployment.
 *
 * Everything the agent IS lives in `@deployer/node-agent-container` and `node-agent-swarm-spec.ts`; this
 * supervisor only decides where it runs and keeps it there. It converges the service, STOPS a platform-managed host
 * container that holds the node's agent port, and REMOVES it only once this node's task is running — two owners
 * would fight for the run volume's socket and the host's `deployer-mesh` interface, but a node whose predecessor was
 * deleted before its replacement existed has no agent at all.
 *
 * The default remains the host container: the agent must exist before Swarm. See
 * `docs/architecture/node-agent-service.md`.
 */
import { Effect } from 'effect'

import type { SwarmServiceSpecInput } from '@deployer/contracts-entities'
import {
    resolveSupervisorRuntime,
    type DockerEngineShape,
    type DockerError,
} from '@deployer/docker'
import {
    NODE_AGENT_CONTAINER_NAME,
    NODE_AGENT_ROLE,
    NODE_AGENT_ROLE_LABEL,
} from '@deployer/node-agent-container'
import {
    withBackoff,
    type ProbeResult,
    type SupervisorSpec,
} from '@deployer/supervision'

import {
    describeDockerFailure,
    isDockerNotFound,
    sanitizeFailureCause,
    SupervisedResourceMissing,
    SupervisedResourceUnavailable,
} from '../errors'
import { SwarmServiceOpsLive } from '../swarm-service/swarm-service-ops'

import { nodeAgentSwarmSpec } from './node-agent-swarm-spec'
import {
    NODE_AGENT_SWARM_SUPERVISOR_ID,
    nodeAgentSwarmProcessInfoSchema,
    nodeAgentSwarmSupervisorPayloadSchema,
    type NodeAgentSwarmSupervisorPayload,
} from './schemas'

export type NodeAgentSwarmConfig = {
    /** The agent's swarm service name (`deployer-node-agent-swarm[-<prefix>]`). */
    readonly serviceName: () => string
    readonly image: () => string
    /** The `SUPERVISOR_RUNTIME` override. */
    readonly runtimeOverride: () => string | undefined
    /**
     * How long one convergence attempt waits for this node's task to run before handing the node back to the host
     * container. Defaults to {@link DEFAULT_TASK_HEALTH_WAIT_MS}; a spec compresses it.
     */
    readonly taskHealthWaitMs?: () => number
}

/** How long the node's task has to come up before its predecessor is restarted. */
export const DEFAULT_TASK_HEALTH_WAIT_MS = 60_000

/** Cadence of the task poll: the engine's own scheduling latency is seconds, not milliseconds. */
const TASK_POLL_MS = 2_000

export type NodeAgentSwarmDeps = {
    readonly engine: DockerEngineShape
    readonly config: NodeAgentSwarmConfig
    readonly logger: {
        readonly log: (message: string) => void
        readonly warn: (message: string) => void
    }
}

export type NodeAgentSwarmSupervisor = {
    readonly spec: SupervisorSpec<
        typeof nodeAgentSwarmSupervisorPayloadSchema,
        typeof nodeAgentSwarmProcessInfoSchema
    >
    /** What the supervisor would schedule now; the registration test and the process view read it. */
    readonly desiredSpec: () => SwarmServiceSpecInput
}

/** This node's task state, or null when the service has no task here (or cannot be listed). */
type LocalTask = { readonly serviceId: string | null; readonly state: string }

export function makeNodeAgentSwarmSupervisor({
    engine,
    config,
    logger,
}: NodeAgentSwarmDeps): NodeAgentSwarmSupervisor {
    const ops = new SwarmServiceOpsLive(engine)
    const desiredSpec = (): SwarmServiceSpecInput =>
        nodeAgentSwarmSpec({
            name: config.serviceName(),
            image: config.image(),
        })

    const payload = (
        startedAt: number,
        fields: Partial<
            Pick<NodeAgentSwarmSupervisorPayload, 'service' | 'taskState'>
        > = {}
    ): NodeAgentSwarmSupervisorPayload => ({
        checkedAt: new Date().toISOString(),
        latencyMs: Date.now() - startedAt,
        runtime: 'swarm-global',
        taskState: fields.taskState ?? null,
        service: fields.service ?? null,
    })

    /**
     * The host container this service replaces, when it is still there AND the platform started it. A
     * container squatting the name that the platform did not start is left alone (as the container path
     * refuses to replace it).
     */
    const hostContainer: Effect.Effect<{ readonly running: boolean } | null> =
        Effect.suspend(() =>
            engine.containers.inspect(NODE_AGENT_CONTAINER_NAME).pipe(
                Effect.map((container) =>
                    container.Config.Labels[NODE_AGENT_ROLE_LABEL] ===
                    NODE_AGENT_ROLE
                        ? { running: container.State.Running }
                        : null
                ),
                Effect.catchTag('DockerNotFound', () => Effect.succeed(null)),
                Effect.catch((error) =>
                    Effect.sync(() => {
                        logger.warn(
                            `Could not read the host ${NODE_AGENT_CONTAINER_NAME} container (${sanitizeFailureCause(error)}) — it is left as it is`
                        )
                        return null
                    })
                )
            )
        )

    /**
     * Stop the predecessor, KEEPING it.
     *
     * Stopping is what releases the node's agent port, and a stopped container is recoverable: if the task never
     * comes up, `startHostContainer` hands the node its agent back. DELETING it is the irreversible step, so it
     * happens only after the replacement is proven to run.
     */
    const stopHostContainer = (
        host: { readonly running: boolean } | null
    ): Effect.Effect<void> =>
        !host?.running
            ? Effect.void
            : engine.containers.stop(NODE_AGENT_CONTAINER_NAME).pipe(
                  Effect.tap(() =>
                      Effect.sync(() => {
                          logger.log(
                              `Stopped the host ${NODE_AGENT_CONTAINER_NAME} container — its port is now the task's to bind`
                          )
                      })
                  ),
                  Effect.catch((error) =>
                      Effect.sync(() => {
                          logger.warn(
                              `Host ${NODE_AGENT_CONTAINER_NAME} container not stopped (${sanitizeFailureCause(error)}) — it and the swarm task would fight for the node's port`
                          )
                      })
                  )
              )

    /** Give the node back its agent when the replacement did not come up. Idempotent, best effort. */
    const startHostContainer = (
        host: { readonly running: boolean } | null
    ): Effect.Effect<void> =>
        host === null
            ? Effect.void
            : engine.containers.start(NODE_AGENT_CONTAINER_NAME).pipe(
                  Effect.tap(() =>
                      Effect.sync(() => {
                          logger.log(
                              `Restarted the host ${NODE_AGENT_CONTAINER_NAME} container — the swarm task did not run`
                          )
                      })
                  ),
                  Effect.catch((error) =>
                      Effect.sync(() => {
                          logger.warn(
                              `Host ${NODE_AGENT_CONTAINER_NAME} container not restarted (${sanitizeFailureCause(error)})`
                          )
                      })
                  )
              )

    /** Delete the predecessor: the task on this node owns the agent from here. */
    const removeHostContainer = (
        host: { readonly running: boolean } | null
    ): Effect.Effect<void> =>
        host === null
            ? Effect.void
            : engine.containers.removeIfExists(NODE_AGENT_CONTAINER_NAME).pipe(
                  Effect.tap(() =>
                      Effect.sync(() => {
                          logger.log(
                              `Removed the host ${NODE_AGENT_CONTAINER_NAME} container — the swarm service now owns this node's agent`
                          )
                      })
                  ),
                  Effect.catch((error) =>
                      Effect.sync(() => {
                          logger.warn(
                              `Host mesh agent container not removed (${sanitizeFailureCause(error)}) — it is stopped, so it no longer competes`
                          )
                      })
                  )
              )

    /** This node's task state, or null when the service has no task here; only not-found is absent, other engine failures propagate. */
    const localTask = (
        serviceName: string
    ): Effect.Effect<LocalTask | null, DockerError> =>
        Effect.gen(function* () {
            const service = yield* engine.swarmServices.inspect(serviceName)
            const tasks = yield* engine.swarmServices
                .listTasks(serviceName)
                .pipe(
                    Effect.catchTag('DockerNotFound', () =>
                        Effect.succeed([])
                    )
                )
            const selfNodeId = yield* engine.swarmCluster.info().pipe(
                Effect.map((info) => (info.NodeID === '' ? null : info.NodeID)),
                Effect.catchTag('DockerNotFound', () => Effect.succeed(null))
            )
            const local =
                selfNodeId === null
                    ? tasks[0]
                    : tasks.find((task) => task.NodeID === selfNodeId)
            return local === undefined
                ? null
                : { serviceId: service.ID ?? null, state: local.Status.State }
        }).pipe(Effect.catchTag('DockerNotFound', () => Effect.succeed(null)))

    /**
     * Wait until THIS node's task runs — the supervisor's own definition of healthy, and the same one `probe`
     * reports — or until the budget runs out. Another node's task is not this node's concern.
     */
    const waitForLocalTaskRunning = (
        serviceName: string
    ): Effect.Effect<boolean, DockerError> =>
        Effect.gen(function* () {
            const deadline =
                Date.now() +
                (config.taskHealthWaitMs?.() ?? DEFAULT_TASK_HEALTH_WAIT_MS)
            for (;;) {
                const task = yield* localTask(serviceName)
                if (task?.state === 'running') return true
                if (Date.now() >= deadline) return false
                yield* Effect.sleep(TASK_POLL_MS)
            }
        })

    const converge: Effect.Effect<void, unknown> = Effect.gen(function* () {
        const { runtime } = resolveSupervisorRuntime({
            managed: false,
            rawRuntime: config.runtimeOverride(),
            swarmActive: yield* engine.swarmCluster.isActive(),
            scope: 'node-local',
        })
        if (runtime === 'unavailable') {
            return yield* Effect.fail(
                new SupervisedResourceUnavailable({
                    resource: 'Mesh agent (swarm)',
                    reason: 'requires an active swarm engine — NODE_AGENT_SWARM_MODE is for clusters; the host container is the pre-swarm shape',
                })
            )
        }

        yield* withBackoff(
            'Mesh agent (swarm) convergence',
            Effect.gen(function* () {
                const spec = desiredSpec()
                // 1. THE REPLACEMENT FIRST. Removing the predecessor before the service existed left the node with
                //    no agent at all when the reconcile failed.
                yield* engine.swarmServices.reconcile(spec)
                const service = yield* engine.swarmServices.inspect(spec.name)
                if (service.ID === '') {
                    return yield* Effect.fail(
                        new SupervisedResourceMissing({
                            resource: `mesh agent swarm service '${spec.name}'`,
                        })
                    )
                }
                // 2. The predecessor holds the agent's port, so the task cannot bind while it runs. Stop it, keep it.
                const host = yield* hostContainer
                yield* stopHostContainer(host)
                // 3. HEALTHY BEFORE THE DELETION. Nothing is removed until this node's task is running.
                const healthy = yield* waitForLocalTaskRunning(spec.name)
                if (!healthy) {
                    yield* startHostContainer(host)
                    return yield* Effect.fail(
                        new SupervisedResourceUnavailable({
                            resource: `mesh agent task on this node ('${spec.name}')`,
                            reason: 'the task did not run within the budget — the host agent container was restarted so the node keeps its agent, and the next attempt retries the switch',
                        })
                    )
                }
                // 4. Only now, with a running replacement on this node, delete the predecessor.
                yield* removeHostContainer(host)
            }),
            {
                maxAttempts: 5,
                // A budget already spent is deterministic for THIS pass: the supervisor converges again on its next
                // tick, which is the retry that can see a scheduler that has moved on.
                isFatal: (error) =>
                    error instanceof SupervisedResourceUnavailable,
            }
        )
    })

    let lastProbeFailure: string | null = null

    /** Health: THIS node's task runs. */
    const probe: Effect.Effect<
        ProbeResult<NodeAgentSwarmSupervisorPayload>,
        unknown
    > = Effect.gen(function* () {
        const startedAt = Date.now()
        const serviceName = config.serviceName()
        const observed = yield* localTask(serviceName).pipe(
            Effect.map((task) => ({ task, failure: null as string | null })),
            Effect.catch((error) =>
                Effect.gen(function* () {
                    if (isDockerNotFound(error))
                        return { task: null, failure: null }
                    const cause = describeDockerFailure(error)
                    if (lastProbeFailure !== cause) {
                        lastProbeFailure = cause
                        yield* Effect.sync(() => {
                            logger.warn(
                                `mesh agent task probe failed: ${cause}`
                            )
                        })
                    }
                    return { task: null, failure: cause }
                })
            )
        )
        if (observed.failure !== null) {
            return {
                healthy: false,
                detail: `mesh agent task probe failed: ${observed.failure}`,
                payload: payload(startedAt),
            }
        }
        lastProbeFailure = null
        const task = observed.task
        const healthy = task?.state === 'running'
        return {
            healthy,
            ...(healthy
                ? {}
                : {
                      detail: `mesh agent task on this node is ${task?.state ?? 'missing'}`,
                  }),
            payload: payload(startedAt, {
                taskState: task?.state ?? null,
                service:
                    task === null
                        ? null
                        : {
                              id: task.serviceId ?? '',
                              name: serviceName,
                              runningTasks: healthy ? 1 : 0,
                              exists: true,
                          },
            }),
        }
    })

    const spec: SupervisorSpec<
        typeof nodeAgentSwarmSupervisorPayloadSchema,
        typeof nodeAgentSwarmProcessInfoSchema
    > = {
        id: NODE_AGENT_SWARM_SUPERVISOR_ID,
        description:
            "Mesh agent (one task per node: the node's WireGuard interface, doors and roster)",
        payloadSchema: nodeAgentSwarmSupervisorPayloadSchema,
        processInfoSchema: nodeAgentSwarmProcessInfoSchema,
        converge,
        probe,
        degradedPayload: () => payload(Date.now()),
        processInfo: ops
            .describeProcess(desiredSpec())
            .pipe(Effect.map((process) => ({ process }))),
        blocker: engine.swarmCluster
            .isActive()
            .pipe(
                Effect.map((active) =>
                    active
                        ? null
                        : "deferred until an active swarm exists — the agent's host container is the pre-swarm shape"
                )
            ),
    }

    return { spec, desiredSpec }
}
