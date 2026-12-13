import { Controller } from '@nestjs/common'
import { Effect } from 'effect'

import type { UnixContext } from '@deployer/effect-unix'
import { procedure } from '@deployer/nest-effect'
import {
    runtimeDiscoveryContract,
    runtimeMetaContract,
} from '@deployer/runtime-app-contracts'

import { RuntimeServiceNotFound } from '../runtime.errors'
import { RuntimeService } from '../services/runtime.service'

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
            .effect(function* ({ input, errors }) {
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
            .effect(function* () {
                const runtime = yield* RuntimeService
                return yield* runtime.list()
            })
    }
}
