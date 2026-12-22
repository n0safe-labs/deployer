import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { runtimeAppPlatformSecretBindingsContract } from '@deployer/bff-contracts/modules/runtime-app/platform-secret-bindings'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { RuntimeAppPlatformSecretBindingsService } from '../services/runtime-app-platform-secret-bindings.service'

const RUNTIME_APP_BINDING_ROLES = ['superAdmin', 'admin'] as const

const DELEGATED =
    'the BFF owns platform-secret binding rows, sealed references and the audit actor; the platform role is re-checked here before any read or write, and the tenant comes from the request context'

/** `/runtime-app/platform-secret-bindings`: admin binding CRUD, metadata only. */
@Controller()
export class RuntimeAppPlatformSecretBindingsController {
    @Implement(runtimeAppPlatformSecretBindingsContract.list)
    list() {
        return procedure(runtimeAppPlatformSecretBindingsContract.list)
            .use(requireAuth())
            .use(requirePlatformRole([...RUNTIME_APP_BINDING_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const bindings = yield* RuntimeAppPlatformSecretBindingsService
                return yield* bindings.list(input.query)
            })
    }

    @Implement(runtimeAppPlatformSecretBindingsContract.get)
    get() {
        return procedure(runtimeAppPlatformSecretBindingsContract.get)
            .use(requireAuth())
            .use(requirePlatformRole([...RUNTIME_APP_BINDING_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const bindings = yield* RuntimeAppPlatformSecretBindingsService
                return yield* bindings.get(input.params.bindingId)
            })
    }

    @Implement(runtimeAppPlatformSecretBindingsContract.create)
    create() {
        return procedure(runtimeAppPlatformSecretBindingsContract.create)
            .use(requireAuth())
            .use(requirePlatformRole([...RUNTIME_APP_BINDING_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context, input }) {
                const bindings = yield* RuntimeAppPlatformSecretBindingsService
                return yield* bindings.create(
                    context.auth.requireAuth().user.id,
                    input
                )
            })
    }

    @Implement(runtimeAppPlatformSecretBindingsContract.revoke)
    revoke() {
        return procedure(runtimeAppPlatformSecretBindingsContract.revoke)
            .use(requireAuth())
            .use(requirePlatformRole([...RUNTIME_APP_BINDING_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context, input }) {
                const bindings = yield* RuntimeAppPlatformSecretBindingsService
                return yield* bindings.revoke(
                    context.auth.requireAuth().user.id,
                    input.params.bindingId,
                    input.body ?? {}
                )
            })
    }
}
