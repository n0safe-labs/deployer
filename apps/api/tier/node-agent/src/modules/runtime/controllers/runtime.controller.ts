import { Controller } from '@nestjs/common'
import { Effect } from 'effect'

import { withEventMeta } from '@orpc/server'

import type { UnixContext } from '@deployer/effect-unix'
import { procedure } from '@deployer/nest-effect'
import {
    runtimeDiscoveryContract,
    runtimeLogsContract,
    runtimeMetaContract,
    runtimeProcedureFeature,
    type RuntimeFeature,
    type RuntimeLogLine,
    type RuntimeLogStreamQuery,
} from '@deployer/runtime-app-contracts'

import { DockerEngineError } from '../../../network/doors/docker-engine/docker-engine'
import { MeshNoReplica } from '../../mesh/mesh.errors'
import { RuntimeLogCursorInvalid } from '../services/runtime-log-cursor'
import { RuntimeService, type RuntimeInfo } from '../services/runtime.service'

const DISCOVERY_SCOPE_MESSAGE = 'Workload token lacks required scope: discovery'
const LOGS_SCOPE_MESSAGE = 'Workload token lacks required scope: logs.read'

function requireFeatureFor(path: string): RuntimeFeature {
    const feature = runtimeProcedureFeature(path)
    if (feature === undefined) {
        throw new Error(`No feature is mapped to runtime procedure ${path}`)
    }
    return feature
}

function permissionDenied(message: string) {
    return {
        message,
        data: {
            statusCode: 403,
            code: 'PERMISSION_DENIED' as const,
            message,
            orpcCode: 'PERMISSION_DENIED',
        },
    }
}

function featureUnsupported(
    feature: RuntimeFeature,
    info: RuntimeInfo,
    requestId: string
) {
    const message = `The runtime does not advertise the required feature '${feature}'`
    return {
        message,
        data: {
            statusCode: 412,
            code: 'FAILED_PRECONDITION' as const,
            message,
            orpcCode: 'FAILED_PRECONDITION',
            requestId,
            details: {
                feature,
                supportedFeatures: [...info.features],
            },
        },
    }
}

function notFound(message: string) {
    return {
        message,
        data: {
            statusCode: 404,
            code: 'NOT_FOUND' as const,
            message,
            orpcCode: 'NOT_FOUND',
        },
    }
}

function unavailable(message: string, details?: Record<string, unknown>) {
    return {
        message,
        data: {
            statusCode: 503,
            code: 'UNAVAILABLE' as const,
            message,
            orpcCode: 'UNAVAILABLE',
            ...(details === undefined ? {} : { details }),
        },
    }
}

function invalidArgument(message: string) {
    return {
        message,
        data: {
            statusCode: 400,
            code: 'INVALID_ARGUMENT' as const,
            message,
            orpcCode: 'INVALID_ARGUMENT',
        },
    }
}

/**
 * The node agent's runtime oRPC surface: declarative procedure bindings over
 * `RuntimeService`, nothing more.
 *
 * Authentication and context are the transport's job, not this controller's:
 * the app-owned Unix transport verifies the workload token and supplies the
 * `UnixContext` (workload, request, request id, Effect context) before any
 * handler runs, so each procedure here only reads its typed context and
 * delegates. That is also why there is no `@Implement`: transport is not the
 * Nest HTTP adapter, so routes are data the transport assembly binds into its
 * router (the node-agent mesh controllers' precedent), and `@Implement`
 * expects the HTTP host's default context rather than `UnixContext`.
 *
 * Scope checks remain defence in depth beside the transport policy port, and
 * each procedure also refuses with typed `FAILED_PRECONDITION` when the
 * runtime does not advertise its required feature.
 */
@Controller()
export class RuntimeController {
    info() {
        return procedure(runtimeMetaContract.info)
            .$context<UnixContext>()
            .effect(function* () {
                const runtime = yield* RuntimeService
                // `meta.info` is always callable when authenticated, even
                // with an empty feature set, so clients can discover it.
                return yield* runtime.info()
            })
    }

    whoami() {
        return procedure(runtimeMetaContract.whoami)
            .$context<UnixContext>()
            .effect(function* ({ context, errors }) {
                const runtime = yield* RuntimeService
                const info = yield* runtime.info()
                const feature = requireFeatureFor('/v1/meta/whoami')
                if (!info.features.includes(feature)) {
                    return yield* Effect.fail(
                        errors.FAILED_PRECONDITION(
                            featureUnsupported(feature, info, context.requestId)
                        )
                    )
                }
                return yield* runtime.whoami(context.workload)
            })
    }

    resolve() {
        return procedure(runtimeDiscoveryContract.resolve)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                if (!context.workload.scopes.includes('discovery')) {
                    return yield* Effect.fail(
                        errors.PERMISSION_DENIED(
                            permissionDenied(DISCOVERY_SCOPE_MESSAGE)
                        )
                    )
                }

                const runtime = yield* RuntimeService
                const info = yield* runtime.info()
                const feature = requireFeatureFor('/v1/discovery/services')
                if (!info.features.includes(feature)) {
                    return yield* Effect.fail(
                        errors.FAILED_PRECONDITION(
                            featureUnsupported(feature, info, context.requestId)
                        )
                    )
                }
                const name = input.params.name
                const message = `Unknown service: '${name}'`
                return yield* runtime.resolve(name).pipe(
                    Effect.catchIf(
                        (error): error is MeshNoReplica =>
                            error instanceof MeshNoReplica,
                        () => Effect.fail(errors.NOT_FOUND(notFound(message)))
                    )
                )
            })
    }

    list() {
        return procedure(runtimeDiscoveryContract.list)
            .$context<UnixContext>()
            .effect(function* ({ context, errors }) {
                if (!context.workload.scopes.includes('discovery')) {
                    return yield* Effect.fail(
                        errors.PERMISSION_DENIED(
                            permissionDenied(DISCOVERY_SCOPE_MESSAGE)
                        )
                    )
                }

                const runtime = yield* RuntimeService
                const info = yield* runtime.info()
                const feature = requireFeatureFor('/v1/discovery/services')
                if (!info.features.includes(feature)) {
                    return yield* Effect.fail(
                        errors.FAILED_PRECONDITION(
                            featureUnsupported(feature, info, context.requestId)
                        )
                    )
                }
                return yield* runtime.list()
            })
    }

    logs() {
        return procedure(runtimeLogsContract.query)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                if (!context.workload.scopes.includes('logs.read')) {
                    return yield* Effect.fail(
                        errors.PERMISSION_DENIED(
                            permissionDenied(LOGS_SCOPE_MESSAGE)
                        )
                    )
                }

                const runtime = yield* RuntimeService
                const info = yield* runtime.info()
                const feature = requireFeatureFor('/v1/logs')
                if (!info.features.includes(feature)) {
                    return yield* Effect.fail(
                        errors.FAILED_PRECONDITION(
                            featureUnsupported(feature, info, context.requestId)
                        )
                    )
                }

                // The principal's deployment, never the query: a workload
                // cannot ask this node for another deployment's containers.
                const deploymentId = context.workload.deploymentId
                const notFoundMessage = `Deployment '${deploymentId}' was not found on this node`
                // `runtimeLogsQuerySchema` defaults `limit` to 300.
                const limit = input.query.limit
                const since = input.query.since
                return yield* Effect.catchIf(
                    runtime.logs(deploymentId, {
                        limit,
                        ...(since === undefined ? {} : { since }),
                    }),
                    (error: DockerEngineError) => error.status === 404,
                    () =>
                        Effect.fail(
                            errors.NOT_FOUND(notFound(notFoundMessage))
                        ),
                    (error: DockerEngineError) => {
                        const message = `Could not read logs for deployment '${deploymentId}': ${error.message}`
                        return Effect.fail(
                            errors.UNAVAILABLE(
                                unavailable(message, {
                                    engineStatus: error.status,
                                })
                            )
                        )
                    }
                )
            })
    }

    stream() {
        return procedure(runtimeLogsContract.stream)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                if (!context.workload.scopes.includes('logs.read')) {
                    return yield* Effect.fail(
                        errors.PERMISSION_DENIED(
                            permissionDenied(LOGS_SCOPE_MESSAGE)
                        )
                    )
                }

                const runtime = yield* RuntimeService
                const info = yield* runtime.info()
                const feature = requireFeatureFor('/v1/logs/stream')
                if (!info.features.includes(feature)) {
                    return yield* Effect.fail(
                        errors.FAILED_PRECONDITION(
                            featureUnsupported(feature, info, context.requestId)
                        )
                    )
                }

                const header = context.request.headers['last-event-id']
                const headerCursor = Array.isArray(header) ? header[0] : header
                const after = input.query.after ?? headerCursor
                const deploymentId = context.workload.deploymentId
                const query: RuntimeLogStreamQuery = {
                    ...input.query,
                    ...(after === undefined ? {} : { after }),
                }
                const lines = yield* runtime.stream(deploymentId, query).pipe(
                    Effect.mapError((error) => {
                        if (error instanceof RuntimeLogCursorInvalid) {
                            return errors.INVALID_ARGUMENT(
                                invalidArgument('Malformed log cursor')
                            )
                        }
                        const message = `Could not stream logs for deployment '${deploymentId}': ${error.message}`
                        return errors.UNAVAILABLE(
                            unavailable(message, {
                                engineStatus: error.status,
                            })
                        )
                    })
                )
                return (async function* (): AsyncGenerator<RuntimeLogLine> {
                    const iterator = lines[Symbol.asyncIterator]()
                    try {
                        for (;;) {
                            const step = await iterator.next()
                            if (step.done === true) return
                            yield withEventMeta(step.value, {
                                id: step.value.id,
                            })
                        }
                    } finally {
                        await iterator.return?.()
                    }
                })()
            })
    }
}
