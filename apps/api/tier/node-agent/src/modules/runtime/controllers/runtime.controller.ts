import { Controller } from '@nestjs/common'
import { Effect } from 'effect'

import type { UnixContext } from '@deployer/effect-unix'
import { procedure } from '@deployer/nest-effect'
import {
    runtimeDiscoveryContract,
    runtimeLogsContract,
    runtimeMetaContract,
} from '@deployer/runtime-app-contracts'

import { DockerEngineError } from '../../../network/doors/docker-engine/docker-engine'
import { MeshNoReplica } from '../../mesh/mesh.errors'
import { RuntimeService } from '../services/runtime.service'

const DISCOVERY_SCOPE_MESSAGE = 'Workload token lacks required scope: discovery'
const LOGS_SCOPE_MESSAGE = 'Workload token lacks required scope: logs.read'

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
 * Two gates the example does not have: discovery (`resolve`, `list`) needs
 * the workload's `discovery` scope, and logs (`query`) needs `logs.read`.
 * `info` and `whoami` need none — the transport has already authenticated
 * the caller. A logs read always names the authenticated principal's
 * deployment, never one the caller supplies: the contract has no deployment
 * parameter, so one workload cannot read another's containers.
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
                // cannot ask this node for another deployment's containers.
                const deploymentId = context.workload.deploymentId
                const notFoundMessage = `Deployment '${deploymentId}' was not found on this node`
                // The typed query is required but the builder's runtime
                // envelope omits it when every field is optional; read it
                // defensively.
                const limit = input.query?.limit ?? 300
                const since = input.query?.since
                const runtime = yield* RuntimeService
                return yield* runtime
                    .logs(deploymentId, {
                        limit,
                        ...(since === undefined ? {} : { since }),
                    })
                    .pipe(
                        Effect.catchIf(
                            (error): error is DockerEngineError =>
                                error instanceof DockerEngineError,
                            (error) => {
                                if (error.status === 404) {
                                    return Effect.fail(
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
                                }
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
                            }
                        )
                    )
            })
    }
}
