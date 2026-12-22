import { Context, Effect, Option } from 'effect'

import { fromAbortable } from '@n0safe-labs/effect-core'

import type { UnixPolicyInput, WorkloadPrincipal } from '@deployer/effect-unix'
import {
    RUNTIME_SERVED_FEATURES,
    runtimeMaxProtocolVersion,
    runtimeMinProtocolVersion,
    runtimeProtocolVersion,
    type RuntimeEffectivePolicySummary,
    type RuntimeFeature,
    type RuntimeLogLine,
    type RuntimeLogStreamQuery,
    type RuntimeLogsPage,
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
import { MeshNoReplica } from '../../mesh/mesh.errors'
import { MeshDirectory } from '../../mesh/services/directory/directory.service'

import {
    RuntimeDiscoveryHealth,
    RuntimeDiscoveryWaitTimeoutError,
    waitForDiscoveryService,
} from './runtime-discovery-health.service'
import {
    compareRuntimeLogCursors,
    formatRuntimeLogCursor,
    parseRuntimeLogCursor,
    RuntimeLogCursorInvalid,
    type RuntimeLogCursor,
} from './runtime-log-cursor'
import {
    parseRuntimeLogFrame,
    parseRuntimeLogFrames,
} from './runtime-logs.parse'
import { RuntimePolicyService } from './runtime-policy.service'
import {
    RuntimeQuotaPolicyService,
    provideRuntimeQuotaPolicyContext,
    runtimeDefaultsQuotaSummary,
    runtimeQuotaSummaryFromResolution,
} from './runtime-quota-policy.service'

import type { RuntimeDomainCall } from './runtime-domain-gateway.service'
import type { LogFrame } from '../../../network/doors/log-frames/log-frames'
import type { MeshDirectoryRepository } from '../../mesh/repositories/directory.repository'
import type { ReplicaRecord } from '../../mesh/rules/replica-record'
import type { MeshClock } from '../../mesh/services/mesh-clock.service'
import type { NodeIdentity } from '../../mesh/services/node-identity.service'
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

/** Workload token claims the verifier may project beyond the base principal. */
type RuntimeWhoamiPrincipal = WorkloadPrincipal & {
    readonly gen?: number
    readonly exp?: number
    readonly jti?: string
    readonly aud?: string
    readonly nodes?: readonly string[]
}

/** Request context the controller supplies for per-call policy resolution. */
export type RuntimeWhoamiInput = {
    readonly call?: RuntimeDomainCall
    readonly policy?: UnixPolicyInput
}

/** What a logs read asks for: a bounded tail, optionally from a point in time. */
export type RuntimeLogsInput = {
    readonly since?: Date
    readonly limit: number
}

/** What a live stream asks for, before the effective cursor is resolved. */
export type RuntimeLogStreamInput = RuntimeLogStreamQuery

/** The default advertised feature set: the features this runtime slice serves. */
export const RUNTIME_DEFAULT_FEATURES = [
    ...RUNTIME_SERVED_FEATURES,
] as const satisfies readonly RuntimeFeature[]

export class RuntimeFeatureConfigError extends Error {
    readonly code = 'RUNTIME_FEATURE_CONFIG_INVALID' as const
    readonly envVar = 'NODE_AGENT_RUNTIME_FEATURES'

    constructor(readonly feature: string) {
        super(
            `NODE_AGENT_RUNTIME_FEATURES contains unknown runtime feature "${feature}"; expected a comma-separated subset of: ${RUNTIME_SERVED_FEATURES.join(', ')}`
        )
        this.name = 'RuntimeFeatureConfigError'
    }
}

/**
 * Parse the advertised-feature env var: trim/lowercase, ignore empty entries,
 * default to all implemented features when unset/empty, and refuse an unknown
 * feature at boot rather than silently dropping it.
 */
export function resolveRuntimeFeatures(
    raw: string | undefined
): readonly RuntimeFeature[] {
    if (raw === undefined || raw.trim() === '') {
        return [...RUNTIME_DEFAULT_FEATURES]
    }
    const known = new Set<string>(RUNTIME_SERVED_FEATURES)
    const features: RuntimeFeature[] = []
    for (const entry of raw.split(',')) {
        const name = entry.trim().toLowerCase()
        if (name === '') continue
        if (!known.has(name)) {
            throw new RuntimeFeatureConfigError(name)
        }
        const feature = name as RuntimeFeature
        if (!features.includes(feature)) features.push(feature)
    }
    return features.length === 0 ? [...RUNTIME_DEFAULT_FEATURES] : features
}

export type RuntimeServiceOptions = {
    readonly features?: readonly RuntimeFeature[]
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
        const collected = yield* fromAbortable(
            () => drainFrames(frames),
            (error) =>
                new DockerEngineError({
                    status: 0,
                    message:
                        error instanceof Error ? error.message : String(error),
                })
        )
        return parseRuntimeLogFrames({
            container: {
                id: container.id,
                name: container.names[0] ?? container.id,
            },
            frames: collected,
            readAt,
        })
    })

function streamLineForFrame(input: {
    readonly container: ContainerLogSummary
    readonly frame: LogFrame
    readonly index: number
    readonly readAt: Date
    readonly query: RuntimeLogStreamInput
    readonly after: RuntimeLogCursor | undefined
}): RuntimeLogLine | undefined {
    const line = parseRuntimeLogFrame({
        container: {
            id: input.container.id,
            name: input.container.names[0] ?? input.container.id,
        },
        frame: input.frame,
        readAt: input.readAt,
        index: input.index,
    })
    if (line === null) return undefined
    if (input.query.level !== undefined && line.level !== input.query.level) {
        return undefined
    }
    if (
        input.query.stream !== undefined &&
        line.stream !== input.query.stream
    ) {
        return undefined
    }
    const cursor: RuntimeLogCursor = {
        at: line.at,
        atMs: Date.parse(line.at),
        containerId: line.containerId,
        sequence: input.index,
    }
    if (
        input.after !== undefined &&
        compareRuntimeLogCursors(cursor, input.after) <= 0
    ) {
        return undefined
    }
    return {
        ...line,
        id: formatRuntimeLogCursor({
            at: cursor.at,
            containerId: cursor.containerId,
            sequence: cursor.sequence,
        }),
    }
}

function cursorOfLine(line: RuntimeLogLine): RuntimeLogCursor {
    return {
        at: line.at,
        atMs: Date.parse(line.at),
        containerId: line.containerId,
        sequence: Number(line.id.slice(line.id.lastIndexOf('|') + 1)),
    }
}

async function collectStreamLines(input: {
    readonly selected: readonly ContainerLogSummary[]
    readonly frames: readonly AsyncIterable<LogFrame>[]
    readonly query: RuntimeLogStreamInput
    readonly after: RuntimeLogCursor | undefined
}): Promise<RuntimeLogLine[]> {
    const readAt = new Date()
    const perContainer = await Promise.all(
        input.selected.map(async (container, sourceIndex) => {
            const frames = input.frames[sourceIndex]
            if (frames === undefined) return []
            const lines: RuntimeLogLine[] = []
            let index = 0
            const collected: LogFrame[] = []
            try {
                for await (const frame of frames) collected.push(frame)
            } catch (error) {
                throw new DockerEngineError({
                    status: 0,
                    message:
                        error instanceof Error ? error.message : String(error),
                })
            }
            for (const frame of collected) {
                const line = streamLineForFrame({
                    container,
                    frame,
                    index: index++,
                    readAt,
                    query: input.query,
                    after: input.after,
                })
                if (line !== undefined) lines.push(line)
            }
            return lines
        })
    )
    return perContainer
        .flat()
        .sort((a, b) =>
            compareRuntimeLogCursors(cursorOfLine(a), cursorOfLine(b))
        )
}

/**
 * Concurrently pull frames from every container and merge lines as they
 * arrive. Used when `follow` is true; cancellation propagates to the
 * producers when the consumer stops iterating.
 */
async function* mergeLiveStreams(input: {
    readonly selected: readonly ContainerLogSummary[]
    readonly frames: readonly AsyncIterable<LogFrame>[]
    readonly query: RuntimeLogStreamInput
    readonly after: RuntimeLogCursor | undefined
}): AsyncGenerator<RuntimeLogLine> {
    const queue: RuntimeLogLine[] = []
    let notify: (() => void) | undefined
    let active = input.selected.length
    const control: { aborted: boolean; failure: Error | undefined } = {
        aborted: false,
        failure: undefined,
    }
    const iterators: AsyncIterator<LogFrame>[] = []
    const isAborted = (): boolean => control.aborted

    const wake = (): void => {
        const callback = notify
        notify = undefined
        callback?.()
    }
    const emit = (line: RuntimeLogLine): void => {
        queue.push(line)
        wake()
    }
    const done = (): void => {
        active -= 1
        if (active === 0) wake()
    }

    for (
        let sourceIndex = 0;
        sourceIndex < input.selected.length;
        sourceIndex++
    ) {
        const container = input.selected[sourceIndex]
        const frames = input.frames[sourceIndex]
        if (container === undefined || frames === undefined) {
            active -= 1
            continue
        }
        void (async () => {
            const iterator = frames[Symbol.asyncIterator]()
            iterators.push(iterator)
            let index = 0
            try {
                while (!isAborted()) {
                    const step = await iterator.next()
                    if (step.done === true || isAborted()) break
                    const line = streamLineForFrame({
                        container,
                        frame: step.value,
                        index: index++,
                        readAt: new Date(),
                        query: input.query,
                        after: input.after,
                    })
                    if (line !== undefined) emit(line)
                }
            } catch (error) {
                if (!isAborted()) {
                    control.failure =
                        error instanceof Error
                            ? error
                            : new Error(String(error))
                }
            } finally {
                done()
            }
        })()
    }

    try {
        for (;;) {
            if (queue.length > 0) {
                const next = queue.shift()
                if (next !== undefined) yield next
                continue
            }
            if (control.failure !== undefined) throw control.failure
            if (active === 0) return
            await new Promise<void>((resolve) => {
                notify = resolve
            })
        }
    } finally {
        control.aborted = true
        for (const iterator of iterators) {
            try {
                void iterator.return?.()
            } catch {
                // best-effort cancellation; the consumer is already gone
            }
        }
    }
}

/**
 * The node agent's runtime surface: protocol handshake, caller identity,
 * service discovery over the mesh directory and container log reads.
 *
 * `info` and `whoami` need no collaborator. `resolve` and `list` delegate to
 * `MeshDirectory`, so their requirement channels carry both the directory tag
 * itself and the services its methods require — the same spelling
 * `MeshBroker` uses. `MeshNoReplica` propagates untouched: mapping it to the
 * discovery contract's `NOT_FOUND` is the controller's job.
 */
export type RuntimeServiceShape = {
    readonly info: () => Effect.Effect<RuntimeInfo>
    readonly whoami: (
        workload: WorkloadPrincipal,
        input?: RuntimeWhoamiInput
    ) => Effect.Effect<RuntimeWhoami>
    readonly resolve: (
        name: string
    ) => Effect.Effect<
        RuntimeServiceRecord,
        MeshNoReplica,
        | MeshDirectory
        | MeshDirectoryRepository
        | NodeIdentity
        | MeshClock
        | RuntimeDiscoveryHealth
    >
    readonly list: () => Effect.Effect<
        { services: RuntimeServiceRecord[] },
        never,
        | MeshDirectory
        | MeshDirectoryRepository
        | MeshClock
        | RuntimeDiscoveryHealth
    >
    readonly wait: (
        name: string,
        input: {
            readonly timeoutMs?: number
            readonly pollIntervalMs?: number
        }
    ) => Effect.Effect<
        RuntimeServiceRecord,
        RuntimeDiscoveryWaitTimeoutError,
        | MeshDirectory
        | MeshDirectoryRepository
        | NodeIdentity
        | MeshClock
        | RuntimeDiscoveryHealth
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
     * Live/streamed log lines for the principal's deployment. Resolves the
     * cursor and opens every container stream before returning the iterator so
     * malformed cursors and Docker failures become typed pre-response errors.
     * A resume past retention returns the earliest retained lines without error.
     */
    readonly stream: (
        deploymentId: string,
        input: RuntimeLogStreamInput
    ) => Effect.Effect<
        AsyncIterable<RuntimeLogLine>,
        DockerEngineError | RuntimeLogCursorInvalid,
        DockerEngine
    >
}

/**
 * Tag and implementation together, the mesh-directory precedent: the tag is
 * the contract, `live` the one implementation, provided as
 * `{ provide: RuntimeService, useValue: new RuntimeService.live({ features }) }`.
 *
 * There are no constructor dependencies: each method yields the tags it needs
 * from the Effect context when it runs.
 */
export class RuntimeService extends Context.Service<
    RuntimeService,
    RuntimeServiceShape
>()('node-agent/RuntimeService') {
    static readonly live = class RuntimeServiceImpl implements RuntimeServiceShape {
        private readonly features: readonly RuntimeFeature[]

        constructor(options: RuntimeServiceOptions = {}) {
            this.features = options.features
                ? [...options.features]
                : [...RUNTIME_DEFAULT_FEATURES]
        }

        info(): ReturnType<RuntimeServiceShape['info']> {
            return Effect.succeed({
                protocolVersion: runtimeProtocolVersion,
                minProtocolVersion: runtimeMinProtocolVersion,
                maxProtocolVersion: runtimeMaxProtocolVersion,
                features: [...this.features],
            })
        }

        whoami(
            workload: WorkloadPrincipal,
            input: RuntimeWhoamiInput = {}
        ): ReturnType<RuntimeServiceShape['whoami']> {
            const principal: RuntimeWhoamiPrincipal = workload
            const organizationId = workload.organizationId
            const environmentId = workload.environmentId
            const gen = principal.gen
            const exp = principal.exp
            const jti = principal.jti
            const aud = principal.aud
            const nodes = principal.nodes
            const features = [...this.features]
            return Effect.gen(function* () {
                let effectivePolicy: RuntimeEffectivePolicySummary | undefined
                const policyService =
                    yield* Effect.serviceOption(RuntimePolicyService)
                if (Option.isSome(policyService)) {
                    const described =
                        yield* policyService.value.describeEffectivePolicy(
                            input.policy
                        )
                    if (described !== null) {
                        effectivePolicy = {
                            allowedFeatures: [...described.allowedFeatures],
                            deniedProcedures: [...described.deniedProcedures],
                            allowedScopes: [...described.allowedScopes],
                            ...(typeof described.scopeKind === 'string'
                                ? { scopeKind: described.scopeKind }
                                : {}),
                            ...(described.scopeRef !== undefined
                                ? { scopeRef: described.scopeRef }
                                : {}),
                            ...(typeof described.revision === 'number' &&
                            Number.isInteger(described.revision) &&
                            described.revision > 0
                                ? { revision: described.revision }
                                : {}),
                        }
                    }
                }

                let quota: RuntimeWhoami['quota']
                const quotaPolicy = yield* Effect.serviceOption(
                    RuntimeQuotaPolicyService
                )
                if (Option.isSome(quotaPolicy)) {
                    if (!quotaPolicy.value.syncEnabled) {
                        quota = runtimeDefaultsQuotaSummary()
                    } else if (input.call !== undefined) {
                        const resolution =
                            yield* provideRuntimeQuotaPolicyContext(
                                quotaPolicy.value.syncIfNeeded(input.call)
                            ).pipe(
                                Effect.map((resolved) => ({
                                    ok: true as const,
                                    resolved,
                                })),
                                Effect.catch(() =>
                                    Effect.succeed({ ok: false as const })
                                )
                            )
                        if (resolution.ok && resolution.resolved !== null) {
                            const summary = runtimeQuotaSummaryFromResolution(
                                resolution.resolved
                            )
                            if (summary !== null) quota = summary
                        } else if (
                            resolution.ok &&
                            resolution.resolved === null
                        ) {
                            quota = runtimeDefaultsQuotaSummary()
                        }
                    }
                }

                const validGen =
                    typeof gen === 'number' && Number.isInteger(gen) && gen > 0
                        ? gen
                        : undefined
                const validExp =
                    typeof exp === 'number' && Number.isInteger(exp) && exp >= 0
                        ? exp
                        : undefined
                const validJti =
                    typeof jti === 'string' && jti !== '' ? jti : undefined
                const validAud = aud === 'deployer-runtime' ? aud : undefined
                const validNodes =
                    nodes !== undefined &&
                    nodes.length > 0 &&
                    nodes.every((node) => node.length > 0)
                        ? [...nodes]
                        : undefined

                return {
                    workloadId: workload.workloadId,
                    serviceId: workload.serviceId,
                    deploymentId: workload.deploymentId,
                    projectId: workload.projectId,
                    environment: workload.environment,
                    node: workload.node,
                    scopes: [...workload.scopes],
                    protocolVersion: runtimeProtocolVersion,
                    ...(typeof organizationId === 'string' &&
                    organizationId !== ''
                        ? { organizationId }
                        : {}),
                    ...(typeof environmentId === 'string' &&
                    environmentId !== ''
                        ? { environmentId }
                        : {}),
                    ...(validGen === undefined ? {} : { gen: validGen }),
                    ...(validExp === undefined ? {} : { exp: validExp }),
                    ...(validJti === undefined ? {} : { jti: validJti }),
                    ...(validAud === undefined ? {} : { aud: validAud }),
                    ...(validNodes === undefined ? {} : { nodes: validNodes }),
                    features,
                    ...(effectivePolicy === undefined
                        ? {}
                        : { effectivePolicy }),
                    ...(quota === undefined ? {} : { quota }),
                }
            })
        }

        resolve(name: string): ReturnType<RuntimeServiceShape['resolve']> {
            return Effect.gen(function* () {
                const directory = yield* MeshDirectory
                const health = yield* RuntimeDiscoveryHealth
                const resolution = yield* directory.resolve({
                    service: name,
                })
                const snapshot = yield* directory.snapshot()
                const healthy = yield* health.probe(resolution.replica.address)
                return {
                    name,
                    endpoint: resolution.replica.address,
                    healthy,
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
                const health = yield* RuntimeDiscoveryHealth
                // The directory snapshot already drops expired records
                // (the repository evicts `expiresAt <= now`); liveness is
                // additionally confirmed by probing each selected replica.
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
                const services = yield* Effect.forEach(
                    [...byService.keys()].sort(),
                    (name) =>
                        Effect.gen(function* () {
                            const group = byService.get(name) ?? []
                            const best = group.reduce((a, b) =>
                                b.load < a.load ||
                                (b.load === a.load && b.replicaId < a.replicaId)
                                    ? b
                                    : a
                            )
                            const healthy = yield* health.probe(best.address)
                            return {
                                name,
                                endpoint: best.address,
                                healthy,
                                replicas: group.length,
                                deploymentId: null,
                            } satisfies RuntimeServiceRecord
                        }),
                    { concurrency: 'unbounded' }
                )
                return { services }
            })
        }

        wait(
            name: string,
            input: {
                readonly timeoutMs?: number
                readonly pollIntervalMs?: number
            }
        ): ReturnType<RuntimeServiceShape['wait']> {
            return Effect.gen(function* () {
                const directory = yield* MeshDirectory
                const health = yield* RuntimeDiscoveryHealth
                const timeoutMs = input.timeoutMs ?? 5_000
                const pollIntervalMs = input.pollIntervalMs ?? 100
                return yield* waitForDiscoveryService({
                    service: name,
                    timeoutMs,
                    pollIntervalMs,
                    attempt: () =>
                        Effect.gen(function* () {
                            const resolution = yield* directory
                                .resolve({ service: name })
                                .pipe(
                                    Effect.catchIf(
                                        (error): error is MeshNoReplica =>
                                            error instanceof MeshNoReplica,
                                        () => Effect.succeed(undefined)
                                    )
                                )
                            if (resolution === undefined) return null
                            const healthy = yield* health.probe(
                                resolution.replica.address
                            )
                            if (!healthy) return null
                            const snapshot = yield* directory.snapshot()
                            return {
                                name,
                                endpoint: resolution.replica.address,
                                healthy: true,
                                replicas: snapshot.filter(
                                    (record) => record.service === name
                                ).length,
                                deploymentId: null,
                            } satisfies RuntimeServiceRecord
                        }),
                })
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

        stream(
            deploymentId: string,
            input: RuntimeLogStreamInput
        ): ReturnType<RuntimeServiceShape['stream']> {
            return Effect.gen(function* () {
                const parsed =
                    input.after === undefined
                        ? undefined
                        : parseRuntimeLogCursor(input.after)
                if (input.after !== undefined && parsed === null) {
                    return yield* Effect.fail(new RuntimeLogCursorInvalid())
                }
                const after: RuntimeLogCursor | undefined =
                    parsed === null ? undefined : parsed
                const engine = yield* DockerEngine
                const containers = yield* engine.listContainers()
                const selected = containers.filter(
                    (container) =>
                        container.labels[DEPLOYMENT_LABEL] === deploymentId
                )
                if (selected.length === 0) {
                    return {
                        [Symbol.asyncIterator]: () => ({
                            next: () =>
                                Promise.resolve({
                                    done: true as const,
                                    value: undefined,
                                }),
                        }),
                    }
                }
                const since =
                    after === undefined
                        ? undefined
                        : String(Math.floor(after.atMs / 1000))
                const frames = yield* Effect.forEach(
                    selected,
                    (container) =>
                        engine.containerLogs(container.id, {
                            tail: input.tail,
                            follow: input.follow,
                            timestamps: true,
                            ...(since === undefined ? {} : { since }),
                        }),
                    { concurrency: 'unbounded' }
                )
                if (input.follow) {
                    return mergeLiveStreams({
                        selected,
                        frames,
                        query: input,
                        after,
                    })
                }
                const lines = yield* Effect.tryPromise({
                    try: async (signal) => {
                        signal.throwIfAborted()
                        const result = await collectStreamLines({
                            selected,
                            frames,
                            query: input,
                            after,
                        })
                        signal.throwIfAborted()
                        return result
                    },
                    catch: (error) =>
                        error instanceof DockerEngineError
                            ? error
                            : new DockerEngineError({
                                  status: 0,
                                  message:
                                      error instanceof Error
                                          ? error.message
                                          : String(error),
                              }),
                })
                return {
                    async *[Symbol.asyncIterator](): AsyncGenerator<RuntimeLogLine> {
                        await Promise.resolve()
                        for (const line of lines) yield line
                    },
                }
            })
        }
    }
}
