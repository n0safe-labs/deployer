import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { runtimeAppSecretGrantsContract } from '@deployer/bff-contracts/modules/runtime-app/secret-grants'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { RuntimeAppSecretGrantsService } from '../services/runtime-app-secret-grants.service'

const RUNTIME_APP_SECRET_GRANT_ROLES = ['superAdmin', 'admin'] as const

const DELEGATED =
    'the BFF owns secret grant rows, soft revocations and the audit actor; the platform role is re-checked here before any read or write, and the tenant comes from the request context'

/** `/runtime-app/secret-grants`: platform-admin secret grant config. */
@Controller()
export class RuntimeAppSecretGrantsController {
    @Implement(runtimeAppSecretGrantsContract.list)
    list() {
        return procedure(runtimeAppSecretGrantsContract.list)
            .use(requireAuth())
            .use(requirePlatformRole([...RUNTIME_APP_SECRET_GRANT_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const grants = yield* RuntimeAppSecretGrantsService
                return yield* grants.list(input.query)
            })
    }

    @Implement(runtimeAppSecretGrantsContract.get)
    get() {
        return procedure(runtimeAppSecretGrantsContract.get)
            .use(requireAuth())
            .use(requirePlatformRole([...RUNTIME_APP_SECRET_GRANT_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const grants = yield* RuntimeAppSecretGrantsService
                return yield* grants.get(input.params.grantId)
            })
    }

    @Implement(runtimeAppSecretGrantsContract.create)
    create() {
        return procedure(runtimeAppSecretGrantsContract.create)
            .use(requireAuth())
            .use(requirePlatformRole([...RUNTIME_APP_SECRET_GRANT_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context, input }) {
                const grants = yield* RuntimeAppSecretGrantsService
                return yield* grants.create(
                    context.auth.requireAuth().user.id,
                    input
                )
            })
    }

    @Implement(runtimeAppSecretGrantsContract.update)
    update() {
        return procedure(runtimeAppSecretGrantsContract.update)
            .use(requireAuth())
            .use(requirePlatformRole([...RUNTIME_APP_SECRET_GRANT_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context, input }) {
                const grants = yield* RuntimeAppSecretGrantsService
                return yield* grants.update(
                    context.auth.requireAuth().user.id,
                    input.params.grantId,
                    input.body
                )
            })
    }

    @Implement(runtimeAppSecretGrantsContract.revoke)
    revoke() {
        return procedure(runtimeAppSecretGrantsContract.revoke)
            .use(requireAuth())
            .use(requirePlatformRole([...RUNTIME_APP_SECRET_GRANT_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context, input }) {
                const grants = yield* RuntimeAppSecretGrantsService
                return yield* grants.revoke(
                    context.auth.requireAuth().user.id,
                    input.params.grantId,
                    input.body
                )
            })
    }
}
