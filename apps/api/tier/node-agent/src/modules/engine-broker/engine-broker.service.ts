import { Context, Effect } from 'effect'

import type {
    EngineBrokerCreateContainerResult,
    EngineBrokerExecResult,
    EngineBrokerInspectContainerResult,
    EngineBrokerListContainersResult,
    EngineBrokerListNetworksResult,
    EngineBrokerListServicesResult,
    EngineBrokerListTasksResult,
    EngineBrokerLogsResult,
    EngineBrokerRequest,
    EngineBrokerSuccessResponse,
} from '@deployer/node-agent-contracts/node/engine-broker'

import { EngineBrokerStore } from '../../local/engine-broker-store/engine-broker-store'
import {
    DockerEngine,
    type DockerEngineError,
    type DockerEngineShape,
} from '../../network/doors/docker-engine/docker-engine'

import {
    ENGINE_BROKER_DEPENDENCY,
    ENGINE_BROKER_ENGINE_DEPENDENCY,
    ENGINE_BROKER_ENGINE_MANUAL_PATH,
    ENGINE_BROKER_GRANT_DEPENDENCY,
    ENGINE_BROKER_GRANT_MANUAL_PATH,
    ENGINE_BROKER_REQUEST_MANUAL_PATH,
    ENGINE_BROKER_STORE_DEPENDENCY,
    ENGINE_BROKER_STORE_MANUAL_PATH,
    ENGINE_BROKER_NOT_CONFIGURED_MANUAL_PATH,
    EngineBrokerCapabilityDeniedError,
    EngineBrokerEngineUnavailableError,
    EngineBrokerInvalidRequestError,
    EngineBrokerNotConfiguredError,
    EngineBrokerStoreUnavailableError,
    EngineBrokerUnsupportedVerbError,
    type EngineBrokerError,
} from './engine-broker.errors'
import {
    ENGINE_BROKER_DEFAULT_EXEC_TIMEOUT_MS,
    ENGINE_BROKER_DEFAULT_LOG_BYTES,
    ENGINE_BROKER_DEFAULT_LOG_TAIL,
    ENGINE_BROKER_MAX_EXEC_BYTES,
    boundEngineBrokerContainerSummary,
    boundEngineBrokerContainers,
    boundEngineBrokerExecResult,
    boundEngineBrokerLogOutput,
    boundEngineBrokerNetworks,
    boundEngineBrokerServices,
    boundEngineBrokerTasks,
    buildEngineBrokerContainerSpec,
    engineBrokerRequestHash,
    safeEngineBrokerLabel,
    sanitizeEngineBrokerMessage,
    validateEngineBrokerRequest,
} from './engine-broker.rules'

export type EngineBrokerServiceOptions = {
    readonly now?: () => number
    readonly enabled?: boolean
}

export type EngineBrokerServiceShape = {
    readonly execute: (
        callerId: string,
        request: unknown
    ) => Effect.Effect<
        EngineBrokerSuccessResponse,
        EngineBrokerError,
        DockerEngine | EngineBrokerStore
    >
}

const storeUnavailable = (
    operation: string
): EngineBrokerStoreUnavailableError =>
    new EngineBrokerStoreUnavailableError({
        operation,
        dependency: ENGINE_BROKER_STORE_DEPENDENCY,
        manualPath: ENGINE_BROKER_STORE_MANUAL_PATH,
    })

const engineFailure = (
    error: DockerEngineError
): EngineBrokerEngineUnavailableError =>
    new EngineBrokerEngineUnavailableError({
        reason: sanitizeEngineBrokerMessage(
            error.message.length > 0
                ? error.message
                : 'Docker engine request failed'
        ),
        dependency: ENGINE_BROKER_ENGINE_DEPENDENCY,
        manualPath: ENGINE_BROKER_ENGINE_MANUAL_PATH,
    })

const engineCall = <A>(
    effect: Effect.Effect<A, DockerEngineError>
): Effect.Effect<A, EngineBrokerEngineUnavailableError> =>
    Effect.mapError(effect, engineFailure)

/** The node-agent engine capability broker. One class, static live, tags yielded per call. */
export class EngineBroker extends Context.Service<
    EngineBroker,
    EngineBrokerServiceShape
>()('node-agent/EngineBroker') {
    static readonly live = class EngineBrokerImpl implements EngineBrokerServiceShape {
        private readonly clock: () => number
        private readonly enabled: boolean

        constructor(options: EngineBrokerServiceOptions = {}) {
            this.clock = options.now ?? Date.now
            this.enabled = options.enabled ?? true
        }

        execute(
            callerId: string,
            rawRequest: unknown
        ): ReturnType<EngineBrokerServiceShape['execute']> {
            return Effect.gen({ self: this }, function* () {
                const store = yield* EngineBrokerStore
                const engine = yield* DockerEngine
                const clock = (): number => this.clock()
                const safeCaller = safeEngineBrokerLabel(callerId, '', 128)
                const requestHash = engineBrokerRequestHash(rawRequest)

                if (safeCaller.length === 0) {
                    return yield* Effect.fail(
                        new EngineBrokerInvalidRequestError({
                            capability: 'unknown',
                            verb: 'unknown',
                            reason: 'Caller identity is required',
                            dependency: ENGINE_BROKER_DEPENDENCY,
                            manualPath: ENGINE_BROKER_REQUEST_MANUAL_PATH,
                        })
                    )
                }

                if (!this.enabled) {
                    return yield* Effect.fail(
                        new EngineBrokerNotConfiguredError({
                            reason: 'Engine broker is not configured',
                            dependency: ENGINE_BROKER_DEPENDENCY,
                            manualPath:
                                ENGINE_BROKER_NOT_CONFIGURED_MANUAL_PATH,
                        })
                    )
                }

                const validation = validateEngineBrokerRequest(rawRequest)
                if (!validation.ok) {
                    const audit = yield* Effect.result(
                        store.recordAudit({
                            callerId: safeCaller,
                            capability: validation.capability,
                            verb: validation.verb,
                            allowed: false,
                            reason: validation.code,
                            requestHash,
                            createdAt: clock(),
                        })
                    )
                    if (audit._tag === 'Failure') {
                        return yield* Effect.fail(
                            storeUnavailable('recordAudit')
                        )
                    }
                    if (validation.code === 'unknown_verb') {
                        return yield* Effect.fail(
                            new EngineBrokerUnsupportedVerbError({
                                verb: validation.verb,
                                capability: validation.capability,
                                reason: 'unknown_verb',
                                dependency: ENGINE_BROKER_DEPENDENCY,
                                manualPath: ENGINE_BROKER_REQUEST_MANUAL_PATH,
                            })
                        )
                    }
                    if (validation.code === 'unsupported_verb') {
                        return yield* Effect.fail(
                            new EngineBrokerUnsupportedVerbError({
                                verb: validation.verb,
                                capability: validation.capability,
                                reason: 'unsupported_verb',
                                dependency: ENGINE_BROKER_DEPENDENCY,
                                manualPath: ENGINE_BROKER_REQUEST_MANUAL_PATH,
                            })
                        )
                    }
                    return yield* Effect.fail(
                        new EngineBrokerInvalidRequestError({
                            capability: validation.capability,
                            verb: validation.verb,
                            reason: validation.reason,
                            dependency: ENGINE_BROKER_DEPENDENCY,
                            manualPath: ENGINE_BROKER_REQUEST_MANUAL_PATH,
                        })
                    )
                }

                const request = validation.request
                const grantOutcome = yield* Effect.result(
                    store.isGranted(safeCaller, request.capability)
                )
                if (grantOutcome._tag === 'Failure') {
                    return yield* Effect.fail(storeUnavailable('isGranted'))
                }
                if (!grantOutcome.success) {
                    const audit = yield* Effect.result(
                        store.recordAudit({
                            callerId: safeCaller,
                            capability: request.capability,
                            verb: request.verb,
                            allowed: false,
                            reason: 'capability_denied',
                            requestHash,
                            createdAt: clock(),
                        })
                    )
                    if (audit._tag === 'Failure') {
                        return yield* Effect.fail(
                            storeUnavailable('recordAudit')
                        )
                    }
                    return yield* Effect.fail(
                        new EngineBrokerCapabilityDeniedError({
                            callerId: safeCaller,
                            capability: request.capability,
                            verb: request.verb,
                            dependency: ENGINE_BROKER_GRANT_DEPENDENCY,
                            manualPath: ENGINE_BROKER_GRANT_MANUAL_PATH,
                        })
                    )
                }

                const work = yield* Effect.result(
                    this.dispatch(engine, request)
                )
                if (work._tag === 'Failure') {
                    const audit = yield* Effect.result(
                        store.recordAudit({
                            callerId: safeCaller,
                            capability: request.capability,
                            verb: request.verb,
                            allowed: true,
                            reason:
                                work.failure instanceof
                                EngineBrokerEngineUnavailableError
                                    ? 'engine_unavailable'
                                    : 'invalid_execution',
                            requestHash,
                            createdAt: clock(),
                        })
                    )
                    if (audit._tag === 'Failure') {
                        return yield* Effect.fail(
                            storeUnavailable('recordAudit')
                        )
                    }
                    return yield* Effect.fail(work.failure)
                }

                const audit = yield* Effect.result(
                    store.recordAudit({
                        callerId: safeCaller,
                        capability: request.capability,
                        verb: request.verb,
                        allowed: true,
                        reason: 'executed',
                        requestHash,
                        createdAt: clock(),
                    })
                )
                if (audit._tag === 'Failure') {
                    return yield* Effect.fail(storeUnavailable('recordAudit'))
                }
                return {
                    ok: true,
                    capability: request.capability,
                    verb: request.verb,
                    result: work.success,
                }
            })
        }

        private dispatch(
            engine: DockerEngineShape,
            request: EngineBrokerRequest
        ): Effect.Effect<
            | EngineBrokerInspectContainerResult
            | EngineBrokerListContainersResult
            | EngineBrokerLogsResult
            | EngineBrokerExecResult
            | EngineBrokerCreateContainerResult
            | { readonly ok: true }
            | { readonly exists: boolean }
            | { readonly pulled: true }
            | EngineBrokerListNetworksResult
            | { readonly nodeId: string | null }
            | EngineBrokerListServicesResult
            | EngineBrokerListTasksResult,
            EngineBrokerEngineUnavailableError | EngineBrokerInvalidRequestError
        > {
            switch (request.verb) {
                case 'inspectContainer':
                    return Effect.gen(function* () {
                        const summary = yield* engineCall(
                            engine.inspectContainer(request.name)
                        )
                        return {
                            container:
                                summary === null
                                    ? null
                                    : boundEngineBrokerContainerSummary(
                                          summary
                                      ),
                        }
                    })
                case 'listContainers':
                    return Effect.gen(function* () {
                        const containers = yield* engineCall(
                            engine.listContainers()
                        )
                        return {
                            containers: boundEngineBrokerContainers(containers),
                        }
                    })
                case 'logs':
                    return Effect.gen(function* () {
                        const options = {
                            tail:
                                request.tail ?? ENGINE_BROKER_DEFAULT_LOG_TAIL,
                            follow: false,
                            ...(request.sinceSeconds === undefined
                                ? {}
                                : { since: String(request.sinceSeconds) }),
                            ...(request.timestamps === undefined
                                ? {}
                                : { timestamps: request.timestamps }),
                        }
                        const frames = yield* engineCall(
                            engine.containerLogs(request.idOrName, options)
                        )
                        const maxBytes =
                            request.maxBytes ?? ENGINE_BROKER_DEFAULT_LOG_BYTES
                        return yield* Effect.tryPromise({
                            try: (signal) => {
                                signal.throwIfAborted()
                                return boundEngineBrokerLogOutput(
                                    frames,
                                    maxBytes,
                                    signal
                                )
                            },
                            catch: (cause) =>
                                new EngineBrokerEngineUnavailableError({
                                    reason: sanitizeEngineBrokerMessage(
                                        cause instanceof Error
                                            ? cause.message
                                            : 'Failed to read container logs'
                                    ),
                                    dependency: ENGINE_BROKER_ENGINE_DEPENDENCY,
                                    manualPath:
                                        ENGINE_BROKER_ENGINE_MANUAL_PATH,
                                }),
                        })
                    })
                case 'exec':
                    return Effect.gen(function* () {
                        const result = yield* engineCall(
                            engine.execInContainer(
                                request.idOrName,
                                request.command.join(' '),
                                request.timeoutMs ??
                                    ENGINE_BROKER_DEFAULT_EXEC_TIMEOUT_MS
                            )
                        )
                        return boundEngineBrokerExecResult(
                            result,
                            request.maxOutputBytes ??
                                ENGINE_BROKER_MAX_EXEC_BYTES
                        )
                    })
                case 'createContainer':
                    return Effect.gen(function* () {
                        const built = buildEngineBrokerContainerSpec(request)
                        if (!built.ok) {
                            return yield* Effect.fail(
                                new EngineBrokerInvalidRequestError({
                                    capability: request.capability,
                                    verb: request.verb,
                                    reason: built.message,
                                    dependency: ENGINE_BROKER_DEPENDENCY,
                                    manualPath:
                                        ENGINE_BROKER_REQUEST_MANUAL_PATH,
                                })
                            )
                        }
                        const id = yield* engineCall(
                            engine.createContainer(
                                built.spec.name,
                                built.spec as unknown as Record<string, unknown>
                            )
                        )
                        return {
                            containerId:
                                safeEngineBrokerLabel(id, 'unknown', 256) ||
                                'unknown',
                        }
                    })
                case 'startContainer':
                    return Effect.gen(function* () {
                        yield* engineCall(engine.startContainer(request.id))
                        return { ok: true as const }
                    })
                case 'removeContainer':
                    return Effect.gen(function* () {
                        yield* engineCall(engine.removeContainer(request.id))
                        return { ok: true as const }
                    })
                case 'imageExists':
                    return Effect.gen(function* () {
                        const exists = yield* engineCall(
                            engine.imageExists(request.image)
                        )
                        return { exists }
                    })
                case 'pullImage':
                    return Effect.gen(function* () {
                        yield* engineCall(engine.pullImage(request.image))
                        return { pulled: true as const }
                    })
                case 'networkExists':
                    return Effect.gen(function* () {
                        const exists = yield* engineCall(
                            engine.networkExists(request.name)
                        )
                        return { exists }
                    })
                case 'listNetworks':
                    return Effect.gen(function* () {
                        const networks = yield* engineCall(
                            engine.listNetworks()
                        )
                        return { networks: boundEngineBrokerNetworks(networks) }
                    })
                case 'swarmNodeId':
                    return Effect.gen(function* () {
                        const nodeId = yield* engineCall(engine.swarmNodeId())
                        return {
                            nodeId:
                                nodeId === null || nodeId.length === 0
                                    ? null
                                    : safeEngineBrokerLabel(
                                          nodeId,
                                          'unknown',
                                          256
                                      ),
                        }
                    })
                case 'listServices':
                    return Effect.gen(function* () {
                        const services = yield* engineCall(
                            engine.listServices()
                        )
                        return { services: boundEngineBrokerServices(services) }
                    })
                case 'listTasks':
                    return Effect.gen(function* () {
                        const tasks = yield* engineCall(
                            engine.listTasks(
                                request.service === undefined
                                    ? {}
                                    : { service: request.service }
                            )
                        )
                        return { tasks: boundEngineBrokerTasks(tasks) }
                    })
            }
        }
    }
}
