import { Context, Effect } from 'effect'

import type { WorkloadPrincipal } from '@deployer/effect-unix'
import {
    runtimeProtocolVersion,
    type RuntimeLogsPage,
    type RuntimeMetricsSnapshot,
    type runtimeInfoSchema,
    type runtimeServiceSchema,
    type runtimeWhoamiSchema,
} from '@deployer/runtime-app-contracts'

import {
    DockerEngine,
    DockerEngineError,
    type ContainerLogSummary,
    type DockerEngineShape,
} from '../../../network/doors/docker-engine/docker-engine'
import { MeshDirectory } from '../../mesh/services/directory/directory.service'

import { parseRuntimeLogFrames } from './runtime-logs.parse'
import {
    closeLogStream,
    multiplexLogStreams,
    type OpenedLogStream,
} from './runtime-logs.stream'

import type { LogFrame } from '../../../network/doors/log-frames/log-frames'
import type { MeshNoReplica } from '../../mesh/mesh.errors'
import type { MeshDirectoryRepository } from '../../mesh/repositories/directory.repository'
import type { MeshClock } from '../../mesh/services/mesh-clock.service'
import type { NodeIdentity } from '../../mesh/services/node-identity.service'
import type { ReplicaRecord } from '../../mesh/rules/replica-record'

import type { z } from 'zod/v4'

/**
 * The record types below are derived from the contract schemas, not
 * restated: a schema change moves these with it. The `z` import is type-only
 * (erased at runtime), so this file carries no zod runtime import in src.
 */
/** One resolvable service, exactly as the discovery contract declares it. */
export type RuntimeServiceRecord = z.infer<typeof runtimeServiceSchema>

/** The `meta.info` answer, exactly as the contract declares it. */
export type RuntimeInfo = z.infer<typeof runtimeInfoSchema>

/** The `meta.whoami` answer, exactly as the contract declares it. */
export type RuntimeWhoami = z.infer<typeof runtimeWhoamiSchema>

/** One line exactly as the logs contract declares it. */
type RuntimeLogLine = RuntimeLogsPage['lines'][number]

/** What a logs read asks for: a bounded tail, optionally from a point in time. */
export type RuntimeLogsInput = {
    readonly since?: Date
    readonly limit: number
}

/** What a followed read asks for: a bounded replay before following, optionally from a point in time. */
export type RuntimeLogsStreamInput = {
    readonly since?: Date
    readonly tail: number
}

/** The deployment label the runner writes on every managed replica. */
const DEPLOYMENT_LABEL = 'deployer.deployment_id'

/** A container's engine frames, drained so they can be parsed after every read settles. */
const drainFrames = async (
    frames: AsyncIterable<LogFrame>
): Promise<LogFrame[]> => {
    const collected: LogFrame[] = []
    for await (const frame of frames) collected.push(frame)
    return collected
}

/** One sample's resource figures, in the units the metrics contract declares. */
type ResourceUsage = {
    readonly cpuUsage: number
    readonly memoryUsage: number
    readonly memoryLimit: number
}

/** The engine sent an object, and only then can a field be read from it. */
const asRecord = (value: unknown): Record<string, unknown> | null => {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        return null
    }
    return value as Record<string, unknown>
}

/** A finite number from an engine payload; anything else is unreadable. */
const asNumber = (value: unknown): number | null =>
    typeof value === 'number' && Number.isFinite(value) ? value : null

/**
 * One engine sample's CPU percent and memory bytes, or null when the payload
 * is missing a field: a malformed sample must not die the whole read.
 *
 * Same delta formula as the shared Docker package's `health` helper: CPU
 * percent between the two samples, rounded to 2dp.
 */
const resourceUsageOf = (
    sample: Record<string, unknown>
): ResourceUsage | null => {
    const cpu = asRecord(sample.cpu_stats)
    const previous = asRecord(sample.precpu_stats)
    const memory = asRecord(sample.memory_stats)
    const cpuUsage = asRecord(cpu?.cpu_usage)
    const previousUsage = asRecord(previous?.cpu_usage)

    const totalUsage = asNumber(cpuUsage?.total_usage)
    const systemUsage = asNumber(cpu?.system_cpu_usage)
    const previousTotal = asNumber(previousUsage?.total_usage)
    const previousSystem = asNumber(previous?.system_cpu_usage)
    const usage = asNumber(memory?.usage)
    const limit = asNumber(memory?.limit)
    if (
        totalUsage === null ||
        systemUsage === null ||
        previousTotal === null ||
        previousSystem === null ||
        usage === null ||
        limit === null
    ) {
        return null
    }

    const cpuDelta = totalUsage - previousTotal
    const systemDelta = systemUsage - previousSystem
    const cpuUsagePercent =
        cpuDelta > 0 && systemDelta > 0 ? (cpuDelta / systemDelta) * 100 : 0
    return {
        cpuUsage: Math.round(cpuUsagePercent * 100) / 100,
        memoryUsage: usage,
        memoryLimit: limit,
    }
}

/**
 * One contract sample from one engine payload, or null when the payload is
 * unreadable. A container with no sample yet (just started) is omitted.
 */
const toMetricsSample = (
    container: ContainerLogSummary,
    sample: Record<string, unknown> | null,
    at: string
): RuntimeMetricsSnapshot['containers'][number] | null => {
    if (sample === null) return null
    const usage = resourceUsageOf(sample)
    return usage === null
        ? null
        : {
              containerId: container.id,
              containerName: container.names[0] ?? container.id,
              ...usage,
              at,
          }
}

/**
 * Read one container's tail and parse it into contract lines.
 *
 * A stream that fails mid-read becomes a `DockerEngineError` with status 0:
 * transport failures carry no HTTP status, and the contract's error set is
 * what the controller maps, not the engine's own vocabulary.
 */
const readContainerLogs = (
    engine: DockerEngineShape,
    container: ContainerLogSummary,
    input: RuntimeLogsInput,
    readAt: Date
): Effect.Effect<RuntimeLogsPage['lines'], DockerEngineError> =>
    Effect.gen(function* () {
        const frames = yield* engine.containerLogs(container.id, {
            tail: input.limit,
            timestamps: true,
            ...(input.since === undefined
                ? {}
                : {
                      since: String(Math.floor(input.since.getTime() / 1000)),
                  }),
        })
        const collected = yield* Effect.tryPromise({
            try: () => drainFrames(frames),
            catch: (error) =>
                new DockerEngineError({
                    status: 0,
                    message:
                        error instanceof Error ? error.message : String(error),
                }),
        })
        return parseRuntimeLogFrames({
            container: {
                id: container.id,
                name: container.names[0] ?? container.id,
            },
            frames: collected,
            readAt,
        })
    })

/**
 * The node agent's runtime surface: protocol handshake, caller identity,
 * service discovery over the mesh directory, container log reads and resource
 * reads.
 *
 * `info` and `whoami` need no collaborator. `resolve` and `list` delegate to
 * `MeshDirectory`, so their requirement channels carry both the directory tag
 * itself and the services its methods require — the same spelling
 * `MeshBroker` uses. `MeshNoReplica` propagates untouched: mapping it to the
 * discovery contract's `NOT_FOUND` is the controller's job. `logs`,
 * `streamLogs` and `metrics` read the same engine door.
 */
export type RuntimeServiceShape = {
    readonly info: () => Effect.Effect<RuntimeInfo>
    readonly whoami: (
        workload: WorkloadPrincipal
    ) => Effect.Effect<RuntimeWhoami>
    readonly resolve: (
        name: string
    ) => Effect.Effect<
        RuntimeServiceRecord,
        MeshNoReplica,
        MeshDirectory | MeshDirectoryRepository | NodeIdentity | MeshClock
    >
    readonly list: () => Effect.Effect<
        { services: RuntimeServiceRecord[] },
        never,
        MeshDirectory | MeshDirectoryRepository | MeshClock
    >
    /**
     * The tail of one deployment's containers on THIS node. An empty answer is
     * a valid window — "the deployment is not on this node" is not an error —
     * and the deployment id is always the authenticated principal's.
     */
    readonly logs: (
        deploymentId: string,
        input: RuntimeLogsInput
    ) => Effect.Effect<RuntimeLogsPage, DockerEngineError, DockerEngine>
    /**
     * A followed stream of this deployment's containers on THIS node, already
     * tagged and multiplexed. Zero containers is a valid empty iterator, not an
     * error; the deployment may live on another node. Each container keeps its
     * own order while containers interleave by arrival.
     */
    readonly streamLogs: (
        deploymentId: string,
        input: RuntimeLogsStreamInput
    ) => Effect.Effect<
        AsyncGenerator<RuntimeLogLine>,
        DockerEngineError,
        DockerEngine
    >
    /**
     * One resource sample per container of the caller's deployment on THIS
     * node, sorted by container name. A container whose stats cannot be read
     * is omitted — a just-started container has no cgroup sample yet — and an
     * empty snapshot is valid: the deployment may live on another node.
     */
    readonly metrics: (
        deploymentId: string
    ) => Effect.Effect<RuntimeMetricsSnapshot, DockerEngineError, DockerEngine>
}

/**
 * Tag and implementation together, the mesh-directory precedent: the tag is
 * the contract, `live` the one implementation, provided as
 * `{ provide: RuntimeService, useClass: RuntimeService.live }`.
 *
 * There are no constructor dependencies: each method yields the tags it needs
 * from the Effect context when it runs.
 */
export class RuntimeService extends Context.Service<
    RuntimeService,
    RuntimeServiceShape
>()('node-agent/RuntimeService') {
    static readonly live = class RuntimeServiceImpl implements RuntimeServiceShape {
        info(): ReturnType<RuntimeServiceShape['info']> {
            return Effect.succeed({
                protocolVersion: runtimeProtocolVersion,
                minProtocolVersion: 1,
                maxProtocolVersion: 1,
                features: [
                    'identity',
                    'discovery',
                    'config',
                    'flags',
                    'logs',
                    'metrics',
                    'jobs',
                ],
            })
        }

        whoami(
            workload: WorkloadPrincipal
        ): ReturnType<RuntimeServiceShape['whoami']> {
            return Effect.succeed({
                workloadId: workload.workloadId,
                serviceId: workload.serviceId,
                deploymentId: workload.deploymentId,
                projectId: workload.projectId,
                environment: workload.environment,
                node: workload.node,
                scopes: [...workload.scopes],
                protocolVersion: runtimeProtocolVersion,
            })
        }

        resolve(name: string): ReturnType<RuntimeServiceShape['resolve']> {
            return Effect.gen(function* () {
                const directory = yield* MeshDirectory
                const resolution = yield* directory.resolve({
                    service: name,
                })
                const snapshot = yield* directory.snapshot()
                return {
                    name,
                    endpoint: resolution.replica.address,
                    healthy: true,
                    replicas: snapshot.filter(
                        (record) => record.service === name
                    ).length,
                    // A replica record carries no deployment: discovery on
                    // this node cannot name one, so it stays null ("known
                    // service, no deployment" in the contract's terms).
                    deploymentId: null,
                }
            })
        }

        list(): ReturnType<RuntimeServiceShape['list']> {
            return Effect.gen(function* () {
                const directory = yield* MeshDirectory
                // The directory snapshot already drops expired records
                // (the repository evicts `expiresAt <= now`), so every
                // record below is a live replica and `healthy` is true.
                const snapshot = yield* directory.snapshot()

                const byService = new Map<string, ReplicaRecord[]>()
                for (const record of snapshot) {
                    const group = byService.get(record.service)
                    if (group === undefined) {
                        byService.set(record.service, [record])
                    } else {
                        group.push(record)
                    }
                }

                // Sorted by name so the answer is deterministic regardless
                // of registration or gossip order.
                const services: RuntimeServiceRecord[] = [...byService.keys()]
                    .sort()
                    .map((name) => {
                        const group = byService.get(name) ?? []
                        const best = group.reduce((a, b) =>
                            b.load < a.load ||
                            (b.load === a.load && b.replicaId < a.replicaId)
                                ? b
                                : a
                        )
                        return {
                            name,
                            endpoint: best.address,
                            healthy: true,
                            replicas: group.length,
                            deploymentId: null,
                        }
                    })
                return { services }
            })
        }

        logs(
            deploymentId: string,
            input: RuntimeLogsInput
        ): ReturnType<RuntimeServiceShape['logs']> {
            return Effect.gen(function* () {
                const engine = yield* DockerEngine
                const containers = yield* engine.listContainers()
                const selected = containers.filter(
                    (container) =>
                        container.labels[DEPLOYMENT_LABEL] === deploymentId
                )
                // No container on this node is a valid empty window, not a
                // failure: the deployment lives on another node, or nowhere.
                if (selected.length === 0) {
                    return { lines: [], truncated: false }
                }

                // One read time for the whole page: every line the engine did
                // not stamp is stamped with when this read happened.
                const readAt = new Date()
                const pages = yield* Effect.forEach(
                    selected,
                    (container) =>
                        readContainerLogs(engine, container, input, readAt),
                    { concurrency: 'unbounded' }
                )

                // Effect.forEach preserves input order, so the merge is
                // deterministic before the contract's ascending sort.
                const merged = pages.flat()
                merged.sort(
                    (a, b) =>
                        Date.parse(a.at) - Date.parse(b.at) ||
                        a.containerId.localeCompare(b.containerId) ||
                        a.id.localeCompare(b.id)
                )
                return {
                    lines: merged.slice(-input.limit),
                    truncated: merged.length > input.limit,
                }
            })
        }

        streamLogs(
            deploymentId: string,
            input: RuntimeLogsStreamInput
        ): ReturnType<RuntimeServiceShape['streamLogs']> {
            return Effect.gen(function* () {
                const engine = yield* DockerEngine
                const containers = yield* engine.listContainers()
                const selected = containers.filter(
                    (container) =>
                        container.labels[DEPLOYMENT_LABEL] === deploymentId
                )
                // No container on this node is a valid empty stream, not a
                // failure: the deployment lives on another node, or nowhere.
                if (selected.length === 0) {
                    return multiplexLogStreams([])
                }

                const options = {
                    follow: true,
                    timestamps: true,
                    tail: input.tail,
                    ...(input.since === undefined
                        ? {}
                        : {
                              since: String(
                                  Math.floor(input.since.getTime() / 1000)
                              ),
                          }),
                }
                // `timestamps: true` makes the parser's prefix authoritative:
                // followed frames arrive long after the read, so stamping them
                // all with one `readAt` would flatten their order.
                const results = yield* Effect.forEach(
                    selected,
                    (container) =>
                        engine.containerLogs(container.id, options).pipe(
                            Effect.map((frames) => ({
                                container: {
                                    id: container.id,
                                    name: container.names[0] ?? container.id,
                                },
                                frames,
                            })),
                            // One failed open must not strand the sockets the
                            // others already opened: the partition closes them.
                            Effect.result
                        ),
                    { concurrency: 'unbounded' }
                )

                let failure: DockerEngineError | undefined
                const opened: OpenedLogStream[] = []
                for (const result of results) {
                    if (result._tag === 'Failure') {
                        failure ??= result.failure
                        continue
                    }
                    opened.push(result.success)
                }
                if (failure !== undefined) {
                    for (const stream of opened) closeLogStream(stream.frames)
                    return yield* Effect.fail(failure)
                }
                return multiplexLogStreams(opened)
            })
        }

        metrics(
            deploymentId: string
        ): ReturnType<RuntimeServiceShape['metrics']> {
            return Effect.gen(function* () {
                const engine = yield* DockerEngine
                const containers = yield* engine.listContainers()
                const selected = containers.filter(
                    (container) =>
                        container.labels[DEPLOYMENT_LABEL] === deploymentId
                )
                // One read time for the whole snapshot: every sample below
                // says when this read happened, not when its call returned.
                const at = new Date().toISOString()
                // No container on this node is a valid snapshot, not a
                // failure: the deployment lives on another node, or nowhere.
                if (selected.length === 0) return { containers: [], at }

                const samples = yield* Effect.forEach(
                    selected,
                    (container) =>
                        engine.containerStats(container.id).pipe(
                            // A container with no sample yet is omitted, not
                            // fatal: the rest of the snapshot is still useful.
                            Effect.catch(() => Effect.succeed(null)),
                            Effect.map((sample) =>
                                toMetricsSample(container, sample, at)
                            )
                        ),
                    { concurrency: 'unbounded' }
                )

                const found = samples.filter(
                    (sample): sample is NonNullable<typeof sample> =>
                        sample !== null
                )
                // Sorted by name so the answer is deterministic regardless
                // of Docker's list order.
                found.sort(
                    (a, b) =>
                        a.containerName.localeCompare(b.containerName) ||
                        a.containerId.localeCompare(b.containerId)
                )
                return { containers: found, at }
            })
        }
    }
}
