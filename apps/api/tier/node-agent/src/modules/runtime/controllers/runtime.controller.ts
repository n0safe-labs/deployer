import { Controller, UseInterceptors } from '@nestjs/common'
import { ImplementInterceptor } from '@orpc/nest'
import { Effect } from 'effect'

import type { UnixContext } from '@deployer/effect-unix'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import {
    runtimeConfigContract,
    runtimeDiscoveryContract,
    runtimeFlagsContract,
    runtimeJobsContract,
    runtimeLogsContract,
    runtimeMetaContract,
    runtimeMetricsContract,
} from '@deployer/runtime-app-contracts'

import { DockerEngineError } from '../../../network/doors/docker-engine/docker-engine'
import { MeshNoReplica } from '../../mesh/mesh.errors'
import {
    RuntimeGateway,
    type RuntimeGatewayError,
    type RuntimeGatewayErrorKind,
} from '../services/runtime-gateway.service'
import { RuntimeService } from '../services/runtime.service'

const DISCOVERY_SCOPE_MESSAGE = 'Workload token lacks required scope: discovery'
const CONFIG_SCOPE_MESSAGE = 'Workload token lacks required scope: config.read'
const FLAGS_SCOPE_MESSAGE = 'Workload token lacks required scope: flags.read'
const JOBS_SCOPE_MESSAGE = 'Workload token lacks required scope: jobs.read'
const JOBS_RUN_SCOPE_MESSAGE = 'Workload token lacks required scope: jobs.run'
const LOGS_SCOPE_MESSAGE = 'Workload token lacks required scope: logs.read'
const METRICS_SCOPE_MESSAGE =
    'Workload token lacks required scope: metrics.read'
const MISSING_TOKEN_MESSAGE = 'A valid workload bearer token is required.'

const GATEWAY_ERROR_STATUS: Record<
    RuntimeGatewayErrorKind,
    { readonly statusCode: number; readonly code: string }
> = {
    unauthorized: { statusCode: 401, code: 'UNAUTHORIZED' },
    forbidden: { statusCode: 403, code: 'FORBIDDEN' },
    not_found: { statusCode: 404, code: 'NOT_FOUND' },
    bad_request: { statusCode: 400, code: 'BAD_REQUEST' },
    conflict: { statusCode: 409, code: 'CONFLICT' },
    unavailable: { statusCode: 502, code: 'BAD_GATEWAY' },
}

const bearerTokenOf = (value: unknown): string | undefined => {
    let raw: string | undefined
    if (typeof value === 'string') {
        raw = value
    } else if (Array.isArray(value) && value.length === 1) {
        const only: unknown = value[0]
        raw = typeof only === 'string' ? only : undefined
    }
    if (raw === undefined) return undefined
    const match = /^bearer[ \t]+(\S+)$/iu.exec(raw.trim())
    return match?.[1]
}

const gatewayFailureOf = (error: RuntimeGatewayError) => {
    const { statusCode, code } = GATEWAY_ERROR_STATUS[error.kind]
    const message = error.message
    return {
        kind: error.kind,
        message,
        data: { statusCode, code, message, orpcCode: code },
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
 * Three gates the example does not have: discovery (`resolve`, `list`) needs
 * the workload's `discovery` scope, logs (`query`, `stream`) needs
 * `logs.read`, and metrics (`snapshot`) needs `metrics.read`. `info` and
 * `whoami` need none — the transport has already authenticated the caller.
 * A logs or metrics read always names the authenticated principal's
 * deployment, never one the caller supplies: neither contract has a
 * deployment parameter, so one workload cannot read another's containers.
 */
const DELEGATED_REASON =
    'UnixTransport verifies the workload bearer token before this handler; per-procedure workload scope is checked in the handler; no Better Auth session exists'

@Controller()
export class RuntimeController {
    @UseInterceptors(ImplementInterceptor)
    info() {
        return procedure(runtimeMetaContract.info)
            .$context<UnixContext>()
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* () {
                const runtime = yield* RuntimeService
                return yield* runtime.info()
            })
    }

    @UseInterceptors(ImplementInterceptor)
    whoami() {
        return procedure(runtimeMetaContract.whoami)
            .$context<UnixContext>()
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ context }) {
                const runtime = yield* RuntimeService
                return yield* runtime.whoami(context.workload)
            })
    }

    @UseInterceptors(ImplementInterceptor)
    resolve() {
        return procedure(runtimeDiscoveryContract.resolve)
            .$context<UnixContext>()
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                if (!context.workload.scopes.includes('discovery')) {
                    return yield* Effect.fail(
                        errors.FORBIDDEN({
                            message: DISCOVERY_SCOPE_MESSAGE,
                            data: {
                                statusCode: 403,
                                code: 'FORBIDDEN',
                                message: DISCOVERY_SCOPE_MESSAGE,
                                orpcCode: 'FORBIDDEN',
                            },
                        })
                    )
                }

                const runtime = yield* RuntimeService
                const name = input.params.name
                const message = `Unknown service: '${name}'`
                return yield* runtime.resolve(name).pipe(
                    Effect.catchIf(
                        (error): error is MeshNoReplica =>
                            error instanceof MeshNoReplica,
                        () =>
                            Effect.fail(
                                errors.NOT_FOUND({
                                    message,
                                    data: {
                                        statusCode: 404,
                                        code: 'NOT_FOUND',
                                        message,
                                        orpcCode: 'NOT_FOUND',
                                    },
                                })
                            )
                    )
                )
            })
    }

    @UseInterceptors(ImplementInterceptor)
    list() {
        return procedure(runtimeDiscoveryContract.list)
            .$context<UnixContext>()
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ context, errors }) {
                if (!context.workload.scopes.includes('discovery')) {
                    return yield* Effect.fail(
                        errors.FORBIDDEN({
                            message: DISCOVERY_SCOPE_MESSAGE,
                            data: {
                                statusCode: 403,
                                code: 'FORBIDDEN',
                                message: DISCOVERY_SCOPE_MESSAGE,
                                orpcCode: 'FORBIDDEN',
                            },
                        })
                    )
                }

                const runtime = yield* RuntimeService
                return yield* runtime.list()
            })
    }

    @UseInterceptors(ImplementInterceptor)
    logs() {
        return procedure(runtimeLogsContract.query)
            .$context<UnixContext>()
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                if (!context.workload.scopes.includes('logs.read')) {
                    return yield* Effect.fail(
                        errors.FORBIDDEN({
                            message: LOGS_SCOPE_MESSAGE,
                            data: {
                                statusCode: 403,
                                code: 'FORBIDDEN',
                                message: LOGS_SCOPE_MESSAGE,
                                orpcCode: 'FORBIDDEN',
                            },
                        })
                    )
                }

                // The principal's deployment, never the query: a workload
                // cannot ask this node for another deployment's containers.
                const deploymentId = context.workload.deploymentId
                const notFoundMessage = `Deployment '${deploymentId}' was not found on this node`
                // The typed query is required but the builder's runtime
                // envelope omits it when every field is optional; normalise
                // the type to what can actually arrive.
                const query = input.query as typeof input.query | undefined
                const limit = query?.limit ?? 300
                const since = query?.since
                const runtime = yield* RuntimeService
                return yield* runtime
                    .logs(deploymentId, {
                        limit,
                        ...(since === undefined ? {} : { since }),
                    })
                    .pipe(
                        // Two narrowings, not one handler returning a union:
                        // each step keeps a single error type, so the
                        // generator's yield stays inferred.
                        Effect.catchIf(
                            (error): error is DockerEngineError =>
                                error.status === 404,
                            () =>
                                Effect.fail(
                                    errors.NOT_FOUND({
                                        message: notFoundMessage,
                                        data: {
                                            statusCode: 404,
                                            code: 'NOT_FOUND',
                                            message: notFoundMessage,
                                            orpcCode: 'NOT_FOUND',
                                        },
                                    })
                                )
                        ),
                        Effect.catch((error) => {
                            const message = `Could not read logs for deployment '${deploymentId}': ${error.message}`
                            return Effect.fail(
                                errors.BAD_GATEWAY({
                                    message,
                                    data: {
                                        statusCode: 502,
                                        code: 'BAD_GATEWAY',
                                        message,
                                        orpcCode: 'BAD_GATEWAY',
                                    },
                                })
                            )
                        })
                    )
            })
    }

    @UseInterceptors(ImplementInterceptor)
    stream() {
        return procedure(runtimeLogsContract.stream)
            .$context<UnixContext>()
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                if (!context.workload.scopes.includes('logs.read')) {
                    return yield* Effect.fail(
                        errors.FORBIDDEN({
                            message: LOGS_SCOPE_MESSAGE,
                            data: {
                                statusCode: 403,
                                code: 'FORBIDDEN',
                                message: LOGS_SCOPE_MESSAGE,
                                orpcCode: 'FORBIDDEN',
                            },
                        })
                    )
                }

                // The principal's deployment, never the query: a workload
                // cannot ask this node to follow another deployment.
                const deploymentId = context.workload.deploymentId
                const notFoundMessage = `Deployment '${deploymentId}' was not found on this node`
                // Same absent-envelope tolerance as the history read: the
                // builder omits the query when every field is optional.
                const query = input.query as typeof input.query | undefined
                const tail = query?.tail ?? 200
                const since = query?.since
                const runtime = yield* RuntimeService
                return yield* runtime
                    .streamLogs(deploymentId, {
                        tail,
                        ...(since === undefined ? {} : { since }),
                    })
                    .pipe(
                        // Only the open can be mapped: a mid-stream failure
                        // happens after the response started and just ends
                        // that container's lines.
                        Effect.catchIf(
                            (error): error is DockerEngineError =>
                                error.status === 404,
                            () =>
                                Effect.fail(
                                    errors.NOT_FOUND({
                                        message: notFoundMessage,
                                        data: {
                                            statusCode: 404,
                                            code: 'NOT_FOUND',
                                            message: notFoundMessage,
                                            orpcCode: 'NOT_FOUND',
                                        },
                                    })
                                )
                        ),
                        Effect.catch((error) => {
                            const message = `Could not read logs for deployment '${deploymentId}': ${error.message}`
                            return Effect.fail(
                                errors.BAD_GATEWAY({
                                    message,
                                    data: {
                                        statusCode: 502,
                                        code: 'BAD_GATEWAY',
                                        message,
                                        orpcCode: 'BAD_GATEWAY',
                                    },
                                })
                            )
                        })
                    )
            })
    }

    @UseInterceptors(ImplementInterceptor)
    metrics() {
        return procedure(runtimeMetricsContract.snapshot)
            .$context<UnixContext>()
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ context, errors }) {
                if (!context.workload.scopes.includes('metrics.read')) {
                    return yield* Effect.fail(
                        errors.FORBIDDEN({
                            message: METRICS_SCOPE_MESSAGE,
                            data: {
                                statusCode: 403,
                                code: 'FORBIDDEN',
                                message: METRICS_SCOPE_MESSAGE,
                                orpcCode: 'FORBIDDEN',
                            },
                        })
                    )
                }

                // The principal's deployment: the contract has no id to pass,
                // so a workload cannot read another deployment's samples.
                const deploymentId = context.workload.deploymentId
                const notFoundMessage = `Deployment '${deploymentId}' was not found on this node`
                const runtime = yield* RuntimeService
                return yield* runtime.metrics(deploymentId).pipe(
                    Effect.catchIf(
                        (error): error is DockerEngineError =>
                            error.status === 404,
                        () =>
                            Effect.fail(
                                errors.NOT_FOUND({
                                    message: notFoundMessage,
                                    data: {
                                        statusCode: 404,
                                        code: 'NOT_FOUND',
                                        message: notFoundMessage,
                                        orpcCode: 'NOT_FOUND',
                                    },
                                })
                            )
                    ),
                    Effect.catch((error) => {
                        const message = `Could not read metrics for deployment '${deploymentId}': ${error.message}`
                        return Effect.fail(
                            errors.BAD_GATEWAY({
                                message,
                                data: {
                                    statusCode: 502,
                                    code: 'BAD_GATEWAY',
                                    message,
                                    orpcCode: 'BAD_GATEWAY',
                                },
                            })
                        )
                    })
                )
            })
    }

    @UseInterceptors(ImplementInterceptor)
    config() {
        return procedure(runtimeConfigContract.get)
            .$context<UnixContext>()
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ context, errors }) {
                if (!context.workload.scopes.includes('config.read')) {
                    return yield* Effect.fail(
                        errors.FORBIDDEN({
                            message: CONFIG_SCOPE_MESSAGE,
                            data: {
                                statusCode: 403,
                                code: 'FORBIDDEN',
                                message: CONFIG_SCOPE_MESSAGE,
                                orpcCode: 'FORBIDDEN',
                            },
                        })
                    )
                }

                const token = bearerTokenOf(
                    context.request.headers.authorization
                )
                if (token === undefined) {
                    return yield* Effect.fail(
                        errors.UNAUTHORIZED({
                            message: MISSING_TOKEN_MESSAGE,
                            data: {
                                statusCode: 401,
                                code: 'UNAUTHORIZED',
                                message: MISSING_TOKEN_MESSAGE,
                                orpcCode: 'UNAUTHORIZED',
                            },
                        })
                    )
                }

                const gateway = yield* RuntimeGateway
                return yield* gateway.config(token).pipe(
                    Effect.catch((error) => {
                        const failure = gatewayFailureOf(error)
                        const mapped =
                            failure.kind === 'unauthorized'
                                ? errors.UNAUTHORIZED({
                                      message: failure.message,
                                      data: failure.data,
                                  })
                                : failure.kind === 'forbidden'
                                  ? errors.FORBIDDEN({
                                        message: failure.message,
                                        data: failure.data,
                                    })
                                  : failure.kind === 'not_found'
                                    ? errors.NOT_FOUND({
                                          message: failure.message,
                                          data: failure.data,
                                      })
                                    : failure.kind === 'bad_request'
                                      ? errors.BAD_REQUEST({
                                            message: failure.message,
                                            data: failure.data,
                                        })
                                      : failure.kind === 'conflict'
                                        ? errors.CONFLICT({
                                              message: failure.message,
                                              data: failure.data,
                                          })
                                        : errors.BAD_GATEWAY({
                                              message: failure.message,
                                              data: failure.data,
                                          })
                        return Effect.fail(mapped)
                    })
                )
            })
    }

    @UseInterceptors(ImplementInterceptor)
    flags() {
        return procedure(runtimeFlagsContract.evaluate)
            .$context<UnixContext>()
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                if (!context.workload.scopes.includes('flags.read')) {
                    return yield* Effect.fail(
                        errors.FORBIDDEN({
                            message: FLAGS_SCOPE_MESSAGE,
                            data: {
                                statusCode: 403,
                                code: 'FORBIDDEN',
                                message: FLAGS_SCOPE_MESSAGE,
                                orpcCode: 'FORBIDDEN',
                            },
                        })
                    )
                }

                const token = bearerTokenOf(
                    context.request.headers.authorization
                )
                if (token === undefined) {
                    return yield* Effect.fail(
                        errors.UNAUTHORIZED({
                            message: MISSING_TOKEN_MESSAGE,
                            data: {
                                statusCode: 401,
                                code: 'UNAUTHORIZED',
                                message: MISSING_TOKEN_MESSAGE,
                                orpcCode: 'UNAUTHORIZED',
                            },
                        })
                    )
                }

                const query = input.query
                const gateway = yield* RuntimeGateway
                return yield* gateway
                    .flags(token, {
                        ...(query?.keys === undefined
                            ? {}
                            : { keys: query.keys }),
                        ...(query?.subjectId === undefined
                            ? {}
                            : { subjectId: query.subjectId }),
                    })
                    .pipe(
                        Effect.catch((error) => {
                            const failure = gatewayFailureOf(error)
                            const mapped =
                                failure.kind === 'unauthorized'
                                    ? errors.UNAUTHORIZED({
                                          message: failure.message,
                                          data: failure.data,
                                      })
                                    : failure.kind === 'forbidden'
                                      ? errors.FORBIDDEN({
                                            message: failure.message,
                                            data: failure.data,
                                        })
                                      : failure.kind === 'not_found'
                                        ? errors.NOT_FOUND({
                                              message: failure.message,
                                              data: failure.data,
                                          })
                                        : failure.kind === 'bad_request'
                                          ? errors.BAD_REQUEST({
                                                message: failure.message,
                                                data: failure.data,
                                            })
                                          : failure.kind === 'conflict'
                                            ? errors.CONFLICT({
                                                  message: failure.message,
                                                  data: failure.data,
                                              })
                                            : errors.BAD_GATEWAY({
                                                  message: failure.message,
                                                  data: failure.data,
                                              })
                            return Effect.fail(mapped)
                        })
                    )
            })
    }

    @UseInterceptors(ImplementInterceptor)
    jobs() {
        return procedure(runtimeJobsContract.list)
            .$context<UnixContext>()
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ context, errors }) {
                if (!context.workload.scopes.includes('jobs.read')) {
                    return yield* Effect.fail(
                        errors.FORBIDDEN({
                            message: JOBS_SCOPE_MESSAGE,
                            data: {
                                statusCode: 403,
                                code: 'FORBIDDEN',
                                message: JOBS_SCOPE_MESSAGE,
                                orpcCode: 'FORBIDDEN',
                            },
                        })
                    )
                }

                const token = bearerTokenOf(
                    context.request.headers.authorization
                )
                if (token === undefined) {
                    return yield* Effect.fail(
                        errors.UNAUTHORIZED({
                            message: MISSING_TOKEN_MESSAGE,
                            data: {
                                statusCode: 401,
                                code: 'UNAUTHORIZED',
                                message: MISSING_TOKEN_MESSAGE,
                                orpcCode: 'UNAUTHORIZED',
                            },
                        })
                    )
                }

                const gateway = yield* RuntimeGateway
                return yield* gateway.jobs(token).pipe(
                    Effect.catch((error) => {
                        const failure = gatewayFailureOf(error)
                        const mapped =
                            failure.kind === 'unauthorized'
                                ? errors.UNAUTHORIZED({
                                      message: failure.message,
                                      data: failure.data,
                                  })
                                : failure.kind === 'forbidden'
                                  ? errors.FORBIDDEN({
                                        message: failure.message,
                                        data: failure.data,
                                    })
                                  : failure.kind === 'not_found'
                                    ? errors.NOT_FOUND({
                                          message: failure.message,
                                          data: failure.data,
                                      })
                                    : failure.kind === 'bad_request'
                                      ? errors.BAD_REQUEST({
                                            message: failure.message,
                                            data: failure.data,
                                        })
                                      : failure.kind === 'conflict'
                                        ? errors.CONFLICT({
                                              message: failure.message,
                                              data: failure.data,
                                          })
                                        : errors.BAD_GATEWAY({
                                              message: failure.message,
                                              data: failure.data,
                                          })
                        return Effect.fail(mapped)
                    })
                )
            })
    }

    @UseInterceptors(ImplementInterceptor)
    jobRuns() {
        return procedure(runtimeJobsContract.listRuns)
            .$context<UnixContext>()
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                if (!context.workload.scopes.includes('jobs.read')) {
                    return yield* Effect.fail(
                        errors.FORBIDDEN({
                            message: JOBS_SCOPE_MESSAGE,
                            data: {
                                statusCode: 403,
                                code: 'FORBIDDEN',
                                message: JOBS_SCOPE_MESSAGE,
                                orpcCode: 'FORBIDDEN',
                            },
                        })
                    )
                }

                const token = bearerTokenOf(
                    context.request.headers.authorization
                )
                if (token === undefined) {
                    return yield* Effect.fail(
                        errors.UNAUTHORIZED({
                            message: MISSING_TOKEN_MESSAGE,
                            data: {
                                statusCode: 401,
                                code: 'UNAUTHORIZED',
                                message: MISSING_TOKEN_MESSAGE,
                                orpcCode: 'UNAUTHORIZED',
                            },
                        })
                    )
                }

                const query = input.query as
                    { readonly limit?: number } | undefined
                const gateway = yield* RuntimeGateway
                return yield* gateway
                    .jobRuns(token, {
                        id: input.params.id,
                        limit: query?.limit ?? 50,
                    })
                    .pipe(
                        Effect.catch((error) => {
                            const failure = gatewayFailureOf(error)
                            const mapped =
                                failure.kind === 'unauthorized'
                                    ? errors.UNAUTHORIZED({
                                          message: failure.message,
                                          data: failure.data,
                                      })
                                    : failure.kind === 'forbidden'
                                      ? errors.FORBIDDEN({
                                            message: failure.message,
                                            data: failure.data,
                                        })
                                      : failure.kind === 'not_found'
                                        ? errors.NOT_FOUND({
                                              message: failure.message,
                                              data: failure.data,
                                          })
                                        : failure.kind === 'bad_request'
                                          ? errors.BAD_REQUEST({
                                                message: failure.message,
                                                data: failure.data,
                                            })
                                          : failure.kind === 'conflict'
                                            ? errors.CONFLICT({
                                                  message: failure.message,
                                                  data: failure.data,
                                              })
                                            : errors.BAD_GATEWAY({
                                                  message: failure.message,
                                                  data: failure.data,
                                              })
                            return Effect.fail(mapped)
                        })
                    )
            })
    }

    @UseInterceptors(ImplementInterceptor)
    jobsEnqueue() {
        return procedure(runtimeJobsContract.enqueue)
            .$context<UnixContext>()
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                if (!context.workload.scopes.includes('jobs.run')) {
                    return yield* Effect.fail(
                        errors.FORBIDDEN({
                            message: JOBS_RUN_SCOPE_MESSAGE,
                            data: {
                                statusCode: 403,
                                code: 'FORBIDDEN',
                                message: JOBS_RUN_SCOPE_MESSAGE,
                                orpcCode: 'FORBIDDEN',
                            },
                        })
                    )
                }

                const token = bearerTokenOf(
                    context.request.headers.authorization
                )
                if (token === undefined) {
                    return yield* Effect.fail(
                        errors.UNAUTHORIZED({
                            message: MISSING_TOKEN_MESSAGE,
                            data: {
                                statusCode: 401,
                                code: 'UNAUTHORIZED',
                                message: MISSING_TOKEN_MESSAGE,
                                orpcCode: 'UNAUTHORIZED',
                            },
                        })
                    )
                }

                const gateway = yield* RuntimeGateway
                return yield* gateway.jobEnqueue(token, input).pipe(
                    Effect.catch((error) => {
                        const failure = gatewayFailureOf(error)
                        const mapped =
                            failure.kind === 'unauthorized'
                                ? errors.UNAUTHORIZED({
                                      message: failure.message,
                                      data: failure.data,
                                  })
                                : failure.kind === 'forbidden'
                                  ? errors.FORBIDDEN({
                                        message: failure.message,
                                        data: failure.data,
                                    })
                                  : failure.kind === 'not_found'
                                    ? errors.NOT_FOUND({
                                          message: failure.message,
                                          data: failure.data,
                                      })
                                    : failure.kind === 'bad_request'
                                      ? errors.BAD_REQUEST({
                                            message: failure.message,
                                            data: failure.data,
                                        })
                                      : failure.kind === 'conflict'
                                        ? errors.CONFLICT({
                                              message: failure.message,
                                              data: failure.data,
                                          })
                                        : errors.BAD_GATEWAY({
                                              message: failure.message,
                                              data: failure.data,
                                          })
                        return Effect.fail(mapped)
                    })
                )
            })
    }

    @UseInterceptors(ImplementInterceptor)
    jobsGet() {
        return procedure(runtimeJobsContract.get)
            .$context<UnixContext>()
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                if (!context.workload.scopes.includes('jobs.run')) {
                    return yield* Effect.fail(
                        errors.FORBIDDEN({
                            message: JOBS_RUN_SCOPE_MESSAGE,
                            data: {
                                statusCode: 403,
                                code: 'FORBIDDEN',
                                message: JOBS_RUN_SCOPE_MESSAGE,
                                orpcCode: 'FORBIDDEN',
                            },
                        })
                    )
                }

                const token = bearerTokenOf(
                    context.request.headers.authorization
                )
                if (token === undefined) {
                    return yield* Effect.fail(
                        errors.UNAUTHORIZED({
                            message: MISSING_TOKEN_MESSAGE,
                            data: {
                                statusCode: 401,
                                code: 'UNAUTHORIZED',
                                message: MISSING_TOKEN_MESSAGE,
                                orpcCode: 'UNAUTHORIZED',
                            },
                        })
                    )
                }

                const gateway = yield* RuntimeGateway
                return yield* gateway.jobGet(token, input.params.id).pipe(
                    Effect.catch((error) => {
                        const failure = gatewayFailureOf(error)
                        const mapped =
                            failure.kind === 'unauthorized'
                                ? errors.UNAUTHORIZED({
                                      message: failure.message,
                                      data: failure.data,
                                  })
                                : failure.kind === 'forbidden'
                                  ? errors.FORBIDDEN({
                                        message: failure.message,
                                        data: failure.data,
                                    })
                                  : failure.kind === 'not_found'
                                    ? errors.NOT_FOUND({
                                          message: failure.message,
                                          data: failure.data,
                                      })
                                    : failure.kind === 'bad_request'
                                      ? errors.BAD_REQUEST({
                                            message: failure.message,
                                            data: failure.data,
                                        })
                                      : failure.kind === 'conflict'
                                        ? errors.CONFLICT({
                                              message: failure.message,
                                              data: failure.data,
                                          })
                                        : errors.BAD_GATEWAY({
                                              message: failure.message,
                                              data: failure.data,
                                          })
                        return Effect.fail(mapped)
                    })
                )
            })
    }
}
