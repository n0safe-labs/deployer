import { Controller } from '@nestjs/common'
import { Effect } from 'effect'

import type { UnixContext } from '@deployer/effect-unix'
import { procedure } from '@deployer/nest-effect'
import {
    runtimeDiscoveryContract,
    runtimeMetaContract,
} from '@deployer/runtime-app-contracts'

import { MeshNoReplica } from '../../mesh/mesh.errors'
import { RuntimeService } from '../services/runtime.service'

const DISCOVERY_SCOPE_MESSAGE = 'Workload token lacks required scope: discovery'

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
 * One rule the example does not have: discovery (`resolve`, `list`) is gated
 * on the workload's `discovery` scope. `info` and `whoami` need none — the
 * transport has already authenticated the caller.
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
}
