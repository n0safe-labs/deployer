import { Controller } from '@nestjs/common'
import { Effect } from 'effect'

import type { UnixContext } from '@deployer/effect-unix'
import { procedure } from '@deployer/nest-effect'
import {
    runtimeConfigContract,
    runtimeDiscoveryContract,
    runtimeFlagsContract,
    runtimeJobsContract,
    runtimeLogsContract,
    runtimeMetaContract,
    runtimeMetricsContract,
} from '@deployer/runtime-app-contracts'

import { RuntimeServiceNotFound } from '../runtime.errors'
import { RuntimeService } from '../services/runtime.service'

const DISCOVERY_SCOPE_MESSAGE = 'Workload token lacks required scope: discovery'
const LOGS_SCOPE_MESSAGE = 'Workload token lacks required scope: logs.read'
const METRICS_SCOPE_MESSAGE =
    'Workload token lacks required scope: metrics.read'
const CONFIG_SCOPE_MESSAGE = 'Workload token lacks required scope: config.read'
const FLAGS_SCOPE_MESSAGE = 'Workload token lacks required scope: flags.read'
const JOBS_SCOPE_MESSAGE = 'Workload token lacks required scope: jobs.read'
const JOBS_RUN_SCOPE_MESSAGE = 'Workload token lacks required scope: jobs.run'

/**
 * The runtime example's oRPC surface: declarative procedure bindings over
 * `RuntimeService`, nothing more.
 *
 * Authentication and context are the transport's job, not this controller's:
 * the app-owned Unix transport verifies the workload token and supplies the
 * `UnixContext` (workload, request, request id, Effect context) before any
 * handler runs, so each procedure here only reads its typed context and
 * delegates. That is also why there is no access middleware — the
 * `Auth`-context middlewares do not apply at the Unix door — and no
 * `@Implement`: transport is not the Nest HTTP adapter, so routes are data
 * the transport assembly binds into its router (the node-agent mesh
 * controllers' precedent), and `@Implement` expects the HTTP host's default
 * context rather than `UnixContext`.
 *
 * The same scope gates as the node agent apply before the service runs:
 * discovery (`resolve`, `list`) needs `discovery`, config (`get`) needs
 * `config.read`, flags (`evaluate`) needs `flags.read`, jobs reads need
 * `jobs.read`, durable `enqueue`/`get` need `jobs.run`, logs (`query`, `stream`)
 * need `logs.read`, and metrics (`snapshot`) needs `metrics.read`. `info` and
 * `whoami` need none — the transport has already authenticated the caller.
 */
@Controller()
export class RuntimeController {
    info() {
        return procedure(runtimeMetaContract.info)
            .$context<UnixContext>()
            .effect(function* () {
                const runtime = yield* RuntimeService
                return yield* runtime.info()
            })
    }

    whoami() {
        return procedure(runtimeMetaContract.whoami)
            .$context<UnixContext>()
            .effect(function* ({ context }) {
                const runtime = yield* RuntimeService
                return yield* runtime.whoami(context.workload)
            })
    }

    resolve() {
        return procedure(runtimeDiscoveryContract.resolve)
            .$context<UnixContext>()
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
                        (error): error is RuntimeServiceNotFound =>
                            error instanceof RuntimeServiceNotFound,
                        () =>
                            Effect.fail(
                                // The typed `errors` map, in the standard
                                // payload shape every runtime-app contract
                                // declares for `NOT_FOUND` (the fleet/docker
                                // `.effect()` precedent passes the same shape
                                // via `standardErrorOptions`, which is not a
                                // dependency of this example).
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

    list() {
        return procedure(runtimeDiscoveryContract.list)
            .$context<UnixContext>()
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

    logs() {
        return procedure(runtimeLogsContract.query)
            .$context<UnixContext>()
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
                // cannot ask for another deployment's lines.
                const deploymentId = context.workload.deploymentId
                // The typed query is required but the builder's runtime
                // envelope omits it when every field is optional; normalise
                // the type to what can actually arrive.
                const query = input.query as typeof input.query | undefined
                const limit = query?.limit ?? 300
                const since = query?.since
                const runtime = yield* RuntimeService
                return yield* runtime.logs(deploymentId, {
                    limit,
                    ...(since === undefined ? {} : { since }),
                })
            })
    }

    stream() {
        return procedure(runtimeLogsContract.stream)
            .$context<UnixContext>()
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
                // cannot ask to follow another deployment.
                const deploymentId = context.workload.deploymentId
                // Same absent-envelope tolerance as the history read: the
                // builder omits the query when every field is optional.
                const query = input.query as typeof input.query | undefined
                const tail = query?.tail ?? 200
                const since = query?.since
                const runtime = yield* RuntimeService
                return yield* runtime.streamLogs(deploymentId, {
                    tail,
                    ...(since === undefined ? {} : { since }),
                })
            })
    }

    metrics() {
        return procedure(runtimeMetricsContract.snapshot)
            .$context<UnixContext>()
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
                const runtime = yield* RuntimeService
                return yield* runtime.metrics(context.workload.deploymentId)
            })
    }

    config() {
        return procedure(runtimeConfigContract.get)
            .$context<UnixContext>()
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
                const runtime = yield* RuntimeService
                return yield* runtime.config(context.workload)
            })
    }

    flags() {
        return procedure(runtimeFlagsContract.evaluate)
            .$context<UnixContext>()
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
                const runtime = yield* RuntimeService
                const query: typeof input.query | undefined = input.query
                return yield* runtime.flags(context.workload, {
                    ...(query?.keys === undefined ? {} : { keys: query.keys }),
                    ...(query?.subjectId === undefined
                        ? {}
                        : { subjectId: query.subjectId }),
                })
            })
    }

    jobs() {
        return procedure(runtimeJobsContract.list)
            .$context<UnixContext>()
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
                const runtime = yield* RuntimeService
                return yield* runtime.jobs(context.workload)
            })
    }

    jobRuns() {
        return procedure(runtimeJobsContract.listRuns)
            .$context<UnixContext>()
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
                const runtime = yield* RuntimeService
                const query = input.query as
                    { readonly limit?: number } | undefined
                return yield* runtime.jobRuns(context.workload, {
                    id: input.params.id,
                    limit: query?.limit ?? 50,
                })
            })
    }

    jobEnqueue() {
        return procedure(runtimeJobsContract.enqueue)
            .$context<UnixContext>()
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
                const runtime = yield* RuntimeService
                return yield* runtime.enqueueJob(context.workload, input)
            })
    }

    jobGet() {
        return procedure(runtimeJobsContract.get)
            .$context<UnixContext>()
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
                const runtime = yield* RuntimeService
                return yield* runtime
                    .getJob(context.workload, input.params.id)
                    .pipe(
                        Effect.catchIf(
                            (error): error is RuntimeServiceNotFound =>
                                error instanceof RuntimeServiceNotFound,
                            () => {
                                const message = `Unknown job: '${input.params.id}'`
                                return Effect.fail(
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
                            }
                        )
                    )
            })
    }
}
