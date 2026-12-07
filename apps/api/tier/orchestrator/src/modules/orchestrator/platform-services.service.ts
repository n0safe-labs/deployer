import { Context, Duration, Effect, Stream } from 'effect'

import type { DockerodeTaskSummary } from '@deployer/contracts-entities'
import type { DockerEngineShape } from '@deployer/docker'
import type { DockerError } from '@deployer/docker'
import type {
    NodeLogAgent,
    NodeLogDoor,
    NodeLogRoster,
} from '@deployer/mesh-client'
import { nodeLogDoorFromEnv, SWARM_NODE_ID_LABEL } from '@deployer/mesh-client'
import type { RuntimeMode } from '@deployer/orchestrator'
import type {
    OrchestratorLifecycleResult,
    OrchestratorPlatformLogEvent,
    OrchestratorServices,
    PlatformService,
} from '@deployer/orchestrator-contracts'
import { EnvService } from '@deployer/shared/config/env/env.module'

import {
    belongsTo,
    buildPlatformServices,
    platformCatalog,
    readInspect,
    replicaCounts,
    type CatalogEntry,
    type EngineContainer,
    type EngineInspect,
    type Replicas,
} from './platform-services.mapper'

type SwarmServiceSpec = Parameters<
    DockerEngineShape['swarmServices']['update']
>[2]

export type PlatformServicesShape = {
    readonly read: (mode: RuntimeMode) => Effect.Effect<OrchestratorServices>
    /** Restart every replica of one catalog service on this node/cluster. */
    readonly restart: (
        service: string,
        mode: RuntimeMode
    ) => Effect.Effect<OrchestratorLifecycleResult>
    /** One service's logs: every Swarm replica's node agent when the mesh answers, this node's engine otherwise. */
    readonly logs: (input: {
        readonly service: string
        readonly follow?: boolean
        readonly tail?: number
        readonly since?: string
    }) => Effect.Effect<
        Stream.Stream<OrchestratorPlatformLogEvent, DockerError>,
        DockerError
    >
}

type NotChecked = OrchestratorServices['notChecked'][number]

type LogInput = {
    readonly service: string
    readonly follow?: boolean
    readonly tail?: number
    readonly since?: string
}

/** One Swarm task's container on one node, as the fan-out sees it. */
type SwarmLogTarget = {
    readonly nodeId: string
    /** The agent that owns `nodeId`, when the roster publishes its Swarm id. */
    readonly agent: NodeLogAgent | undefined
    /** The task's container id, or undefined when the engine has not named one yet. */
    readonly container: string | undefined
    /** What the line is tagged with when more than one node is in play. */
    readonly display: string
}

const messageOf = (error: unknown): string =>
    error instanceof Error ? error.message : String(error)

/**
 * The tasks a log call must follow, one target per node/container pair.
 *
 * A task names its node by the ENGINE id and its container by the engine's id. The roster publishes that same engine id
 * as a label, so the mapping is data rather than a guess by hostname. A task whose container the engine has not named
 * yet falls back to the service selector, which lets the agent pick the replica it finds.
 */
export function swarmLogTargets(
    tasks: readonly DockerodeTaskSummary[],
    agents: ReadonlyMap<string, NodeLogAgent>,
    hostnames: ReadonlyMap<string, string>
): SwarmLogTarget[] {
    const targets: SwarmLogTarget[] = []
    const seen = new Set<string>()
    for (const task of tasks) {
        const nodeId = task.NodeID
        if (nodeId === undefined || nodeId === null || nodeId === '') continue
        const container = task.Status.ContainerStatus?.ContainerID
        const key =
            container === undefined || container === ''
                ? `${nodeId}:service`
                : `${nodeId}:${container}`
        if (seen.has(key)) continue
        seen.add(key)
        targets.push({
            nodeId,
            agent: agents.get(nodeId),
            container:
                container === undefined || container === ''
                    ? undefined
                    : container,
            display: hostnames.get(nodeId) ?? nodeId,
        })
    }
    return targets
}

type PlatformServicesOptions = {
    /**
     * How long a node's agent is given to answer before the stream moves on without it. A dead node must cost this much,
     * never the whole request.
     */
    readonly openTimeoutMs?: number
}

const DEFAULT_OPEN_TIMEOUT_MS = 2_000

/**
 * The platform's own services, as the orchestrator owns them: what it provisions (the catalog), joined with what the
 * engine it mounts reports.
 *
 * ── WHY A SOURCE THAT FAILS IS `notChecked` AND NOT EMPTY ───────────────────
 * The catalog is always answered, so a screen can name every service even when the engine is down. A service with no
 * processes and `engine` in `notChecked` is UNKNOWN; only a service with no processes and an engine that answered is
 * stopped.
 *
 * ── WHY THIS NODE ONLY (FOR READ/RESTART) ───────────────────────────────────
 * The engine socket is this node's, so `processes` are the replicas on this node. In a swarm the cluster-wide counts
 * (`desiredReplicas`, `runningReplicas`) come from the swarm service and task lists. `logs` is the exception: it resolves
 * each replica's task to the agent of its node, because a service's output is on whichever engine scheduled it.
 */
class PlatformServicesServiceImpl {
    private readonly door: NodeLogDoor | null
    private readonly openTimeoutMs: number

    constructor(
        private readonly env: EnvService,
        private readonly docker: DockerEngineShape,
        door?: NodeLogDoor | null,
        options: PlatformServicesOptions = {}
    ) {
        this.door = door === undefined ? (nodeLogDoorFromEnv() ?? null) : door
        this.openTimeoutMs = options.openTimeoutMs ?? DEFAULT_OPEN_TIMEOUT_MS
    }

    logs(
        input: LogInput
    ): Effect.Effect<
        Stream.Stream<OrchestratorPlatformLogEvent, DockerError>,
        DockerError
    > {
        return Effect.gen({ self: this }, function* () {
            const catalog = platformCatalog(
                this.env.get('DEPLOYER_PREFIX'),
                this.env.get('SETUP_API_PORT')
            )
            const entry = catalog.find(
                (candidate) =>
                    candidate.name === input.service ||
                    candidate.engineName === input.service
            )
            if (entry === undefined) {
                return Stream.make({
                    type: 'ended' as const,
                    service: input.service,
                    reason: `Unknown platform service '${input.service}'.`,
                })
            }

            // ── THE SWARM FIRST, THIS NODE SECOND ──────────────────────────
            // A platform service is one Swarm service with a task per replica, and each task names the node whose engine
            // holds its container. Reading only this node's engine is exactly the bug this fixes; the local path stays as
            // the fallback for compose, a lone node, or a mesh with no agent to ask.
            const fannedOut = yield* this.swarmStream(entry, input)
            if (fannedOut !== null) return fannedOut
            return yield* this.localStream(entry, input)
        }).pipe(Effect.withSpan('orchestrator.platform.logs'))
    }

    /**
     * One stream per node task, multiplexed. A node's open is bounded (`openTimeoutMs`) and its failure is recorded, not
     * thrown: a dead node must not stop the others from streaming, and the single final `ended` carries the reasons.
     */
    private swarmStream(
        entry: CatalogEntry,
        input: LogInput
    ): Effect.Effect<
        Stream.Stream<OrchestratorPlatformLogEvent, DockerError> | null,
        DockerError
    > {
        return Effect.gen({ self: this }, function* () {
            const lists = yield* Effect.match(
                Effect.all([
                    this.docker.swarmServices.list(),
                    this.docker.swarmServices.listAllTasks(),
                ]),
                {
                    onFailure: () => null,
                    onSuccess: ([services, tasks]) => ({ services, tasks }),
                }
            )
            if (lists === null) return null
            const service = lists.services.find(
                (candidate) => candidate.Spec.Name === entry.engineName
            )
            if (service === undefined) return null

            const tasks = lists.tasks.filter(
                (task) =>
                    task.ServiceID === service.ID &&
                    task.NodeID !== undefined &&
                    task.NodeID !== null &&
                    task.NodeID !== ''
            )
            if (tasks.length === 0) return null

            const roster = yield* this.roster()
            if (roster === null) return null
            return yield* this.fanOut(entry, input, tasks, roster)
        })
    }

    /** This node's agent roster, or null when there is no agent or it does not answer in the bounded window. */
    private roster(): Effect.Effect<NodeLogRoster | null> {
        const door = this.door
        if (door === null) return Effect.succeed(null)
        return Effect.tryPromise({
            try: () => door.roster(),
            catch: () => null,
        }).pipe(
            Effect.timeoutOrElse({
                duration: Duration.millis(this.openTimeoutMs),
                orElse: () => Effect.succeed(null),
            }),
            Effect.catch(() => Effect.succeed(null))
        )
    }

    private fanOut(
        entry: CatalogEntry,
        input: LogInput,
        tasks: readonly DockerodeTaskSummary[],
        roster: NodeLogRoster
    ): Effect.Effect<
        Stream.Stream<OrchestratorPlatformLogEvent, DockerError>,
        DockerError
    > {
        return Effect.gen({ self: this }, function* () {
            const agents = new Map<string, NodeLogRoster['self']>()
            for (const agent of [roster.self, ...roster.agents]) {
                const swarmNodeId = agent.labels?.[SWARM_NODE_ID_LABEL]
                if (swarmNodeId !== undefined && swarmNodeId !== '') {
                    agents.set(swarmNodeId, agent)
                }
            }
            const hostnames = yield* this.swarmHostnames()
            const targets = swarmLogTargets(tasks, agents, hostnames)
            if (targets.length === 0) {
                return yield* this.localStream(entry, input)
            }

            const multiple =
                new Set(targets.map((target) => target.nodeId)).size > 1
            const failures: string[] = []
            let linesSeen = 0
            const branches: Stream.Stream<OrchestratorPlatformLogEvent>[] = []
            for (const target of targets) {
                const agent = target.agent
                if (agent === undefined) {
                    failures.push(
                        `${target.display}: no agent published Swarm node ${target.nodeId}`
                    )
                    continue
                }
                branches.push(
                    this.remoteBranch(
                        entry,
                        input,
                        { ...target, agent },
                        multiple,
                        failures,
                        () => {
                            linesSeen += 1
                        }
                    )
                )
            }
            if (branches.length === 0) {
                const missing = targets
                    .map(
                        (target) =>
                            `${target.display} (Swarm node ${target.nodeId})`
                    )
                    .join(', ')
                return yield* this.localStream(
                    entry,
                    input,
                    `No node agent answered for ${missing}; showing this node only.`
                )
            }

            const reasonFor = (): string | undefined =>
                failures.length === 0
                    ? undefined
                    : `Some nodes did not answer: ${failures.join('; ')}.`
            return Stream.concat(
                Stream.mergeAll(branches, { concurrency: 'unbounded' }),
                Stream.unwrap(
                    Effect.gen({ self: this }, function* () {
                        // No node produced a line and at least one failed: the mesh could not answer. Fall back to
                        // the engine mounted here, which is the same path a node with no agent takes.
                        if (linesSeen === 0 && failures.length > 0) {
                            return yield* this.localStream(
                                entry,
                                input,
                                reasonFor()
                            )
                        }
                        const reason = reasonFor()
                        return Stream.make({
                            type: 'ended' as const,
                            service: entry.name,
                            ...(reason === undefined ? {} : { reason }),
                        })
                    })
                )
            )
        })
    }

    private remoteBranch(
        entry: CatalogEntry,
        input: LogInput,
        target: SwarmLogTarget & { agent: NodeLogAgent },
        multiple: boolean,
        failures: string[],
        onLine: () => void
    ): Stream.Stream<OrchestratorPlatformLogEvent> {
        const door = this.door
        if (door === null) return Stream.empty
        const request = {
            node: target.agent.nodeId,
            service: entry.engineName,
            ...(target.container === undefined
                ? {}
                : { container: target.container }),
            tail: input.tail ?? 200,
            follow: input.follow === true,
            ...(input.since === undefined ? {} : { since: input.since }),
        }
        const opened = Effect.tryPromise({
            try: () => door.stream(request),
            catch: (error) => error,
        }).pipe(
            Effect.timeoutOrElse({
                duration: Duration.millis(this.openTimeoutMs),
                orElse: () =>
                    Effect.fail(
                        new Error(
                            `did not answer within ${String(this.openTimeoutMs)}ms`
                        )
                    ),
            }),
            Effect.map((events) =>
                Stream.fromAsyncIterable(events, (error) => error).pipe(
                    Stream.map((event): OrchestratorPlatformLogEvent | null => {
                        if (event.type === 'ended') {
                            if (
                                event.reason !== undefined &&
                                event.reason !== ''
                            ) {
                                failures.push(
                                    `${target.display}: ${event.reason}`
                                )
                            }
                            return null
                        }
                        onLine()
                        return {
                            type: 'line' as const,
                            service: entry.name,
                            line: event.line,
                            stream: event.stream,
                            ...(multiple ? { node: target.display } : {}),
                        }
                    }),
                    Stream.filter(
                        (event): event is OrchestratorPlatformLogEvent =>
                            event !== null
                    ),
                    Stream.catch((error) => {
                        failures.push(`${target.display}: ${messageOf(error)}`)
                        return Stream.empty
                    })
                )
            ),
            Effect.catch((error) => {
                failures.push(`${target.display}: ${messageOf(error)}`)
                return Effect.succeed(Stream.empty)
            })
        )
        return Stream.unwrap(opened)
    }

    /** Node ids as an operator reads them; a failed read falls back to the id the task named. */
    private swarmHostnames(): Effect.Effect<ReadonlyMap<string, string>> {
        return this.docker.swarmNodes.list().pipe(
            Effect.map(
                (nodes) =>
                    new Map(
                        nodes.map((node) => [
                            node.ID,
                            node.Description.Hostname === ''
                                ? node.ID
                                : node.Description.Hostname,
                        ])
                    )
            ),
            Effect.catch(() => Effect.succeed(new Map()))
        )
    }

    /**
     * This node's engine, the original path. Kept for compose mode, a lone node, and a mesh whose agent does not answer.
     * `extraReason` is set when the fan-out also knew of nodes it could not ask: the local lines are shown, and the
     * single `ended` still says what was missed.
     */
    private localStream(
        entry: CatalogEntry,
        input: LogInput,
        extraReason?: string
    ): Effect.Effect<
        Stream.Stream<OrchestratorPlatformLogEvent, DockerError>,
        DockerError
    > {
        return Effect.gen({ self: this }, function* () {
            const containers = yield* this.docker.containers.list({
                all: true,
            })
            const owned = containers.filter((candidate) =>
                belongsTo(candidate, entry.engineName)
            )
            const target =
                owned.find((candidate) => candidate.State === 'running') ??
                owned[0]
            if (target === undefined) {
                return Stream.make({
                    type: 'ended' as const,
                    service: entry.name,
                    reason:
                        extraReason ??
                        `No container for '${entry.engineName}' on this node.`,
                })
            }

            const options = {
                tail: input.tail ?? 200,
                ...(input.since === undefined ? {} : { since: input.since }),
            }
            const lines: Stream.Stream<string, DockerError> =
                input.follow === true
                    ? this.docker.logs.stream(target.Id, {
                          ...options,
                          follow: true,
                      })
                    : Stream.unwrap(
                          this.docker.logs
                              .read(target.Id, options)
                              .pipe(
                                  Effect.map((text) =>
                                      Stream.fromIterable(
                                          text
                                              .split('\n')
                                              .filter((line) => line.length > 0)
                                      )
                                  )
                              )
                      )

            return Stream.concat(
                lines.pipe(
                    Stream.map((line) =>
                        line.startsWith('[stderr] ')
                            ? {
                                  type: 'line' as const,
                                  service: entry.name,
                                  line: line.slice('[stderr] '.length),
                                  stream: 'stderr' as const,
                              }
                            : {
                                  type: 'line' as const,
                                  service: entry.name,
                                  line,
                                  stream: 'stdout' as const,
                              }
                    )
                ),
                Stream.make({
                    type: 'ended' as const,
                    service: entry.name,
                    ...(extraReason === undefined
                        ? {}
                        : { reason: extraReason }),
                })
            )
        })
    }

    restart(
        service: string,
        mode: RuntimeMode
    ): Effect.Effect<OrchestratorLifecycleResult> {
        return Effect.gen({ self: this }, function* () {
            const catalog = platformCatalog(
                this.env.get('DEPLOYER_PREFIX'),
                this.env.get('SETUP_API_PORT')
            )
            const entry = catalog.find(
                (candidate) =>
                    candidate.name === service ||
                    candidate.engineName === service
            )
            if (entry === undefined) {
                return {
                    ok: false,
                    detail: `Unknown platform service '${service}'.`,
                    services: [],
                }
            }

            if (mode === 'swarm') {
                const services = yield* this.docker.swarmServices.list()
                const match = services.filter(
                    (candidate) => candidate.Spec.Name === entry.engineName
                )
                if (match.length === 0) {
                    return {
                        ok: false,
                        detail: `Swarm service '${entry.engineName}' is not scheduled.`,
                        services: [],
                    }
                }
                for (const candidate of match) {
                    const spec = candidate.Spec as Record<string, unknown>
                    const forceUpdate =
                        typeof spec.ForceUpdate === 'number'
                            ? spec.ForceUpdate + 1
                            : 1
                    yield* this.docker.swarmServices.update(
                        String(candidate.ID),
                        candidate.Version.Index,
                        {
                            ...candidate.Spec,
                            ForceUpdate: forceUpdate,
                        } as SwarmServiceSpec
                    )
                }
                return {
                    ok: true,
                    services: [entry.engineName],
                    detail: `Restarted ${String(match.length)} swarm task(s).`,
                }
            }

            const containers = yield* this.docker.containers.list({ all: true })
            const match = containers.filter((candidate) =>
                belongsTo(candidate, entry.engineName)
            )
            if (match.length === 0) {
                return {
                    ok: false,
                    detail: `Container '${entry.engineName}' is not running.`,
                    services: [],
                }
            }
            yield* Effect.forEach(
                match,
                (candidate) => this.docker.containers.restart(candidate.Id),
                { concurrency: 1 }
            )
            return {
                ok: true,
                services: [entry.engineName],
                detail: `Restarted ${String(match.length)} container(s).`,
            }
        }).pipe(
            Effect.catch((error) =>
                Effect.succeed({
                    ok: false,
                    detail:
                        error instanceof Error
                            ? error.message
                            : 'The engine refused the restart.',
                    services: [],
                })
            ),
            Effect.withSpan('orchestrator.platform.restart')
        )
    }

    read(mode: RuntimeMode): Effect.Effect<OrchestratorServices> {
        const docker = this.docker
        const catalog = platformCatalog(
            this.env.get('DEPLOYER_PREFIX'),
            this.env.get('SETUP_API_PORT')
        )

        return Effect.gen(function* () {
            const notChecked: NotChecked[] = []

            // ── THE CONTAINERS OF THIS NODE ─────────────────────────────
            const containers = yield* Effect.match(
                docker.containers.list({ all: true }),
                {
                    onFailure: () => null,
                    onSuccess: (list): EngineContainer[] => list,
                }
            )
            if (containers === null) notChecked.push('engine')

            // Health, restart count and start time are not in the list: inspect only the containers that matter.
            const inspects = new Map<string, EngineInspect>()
            if (containers !== null) {
                const owned = containers.filter((c) =>
                    catalog.some((entry) => belongsTo(c, entry.engineName))
                )
                yield* Effect.forEach(
                    owned,
                    (c) =>
                        Effect.match(docker.containers.inspect(c.Id), {
                            // Without an inspect the process keeps what the list said; the unknown fields stay null.
                            onFailure: () => undefined,
                            onSuccess: (info) => {
                                inspects.set(c.Id, readInspect(info))
                            },
                        }),
                    { concurrency: 8 }
                )
            }

            // ── THE SWARM'S OWN COUNTS ──────────────────────────────────
            let replicas: Map<string, Replicas> | null = null
            if (mode === 'swarm') {
                replicas = yield* Effect.match(
                    Effect.all([
                        docker.swarmServices.list(),
                        docker.swarmServices.listAllTasks(),
                    ]),
                    {
                        onFailure: () => null,
                        onSuccess: ([services, tasks]) =>
                            replicaCounts(services, tasks),
                    }
                )
                if (replicas === null) notChecked.push('swarm')
            }

            const services: PlatformService[] = buildPlatformServices({
                catalog,
                containers,
                inspects,
                replicas,
            })

            return {
                mode,
                services,
                notChecked,
                generatedAt: new Date().toISOString(),
            }
        })
    }
}

/** The tag: what a module provides and a controller asks for. */
export class PlatformServicesService extends Context.Service<
    PlatformServicesService,
    PlatformServicesShape
>()('orchestrator/PlatformServicesService') {
    static readonly live = PlatformServicesServiceImpl
}
