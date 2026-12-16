import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { runtimeAppContract } from '@deployer/bff-contracts/modules/runtime-app'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { RuntimeAppPolicyService } from '../services/runtime-app-policy.service'

/** Runtime capability policies are platform configuration, like flags. */
const RUNTIME_APP_POLICY_ROLES = ['superAdmin', 'admin'] as const

const DELEGATED =
    'the BFF owns the runtime capability policy rows and the audit actor; the platform role is re-checked here before any write, and the tenant comes from the request context'

/**
 * `/runtime-app/policies`.
 *
 * Every procedure is platform-administrator only: a policy can change which
 * runtime procedures a workload may call, so a project member cannot read or
 * write the catalogue.
 */
@Controller()
export class RuntimeAppPolicyController {
    @Implement(runtimeAppContract.list)
    list() {
        return procedure(runtimeAppContract.list)
            .use(requireAuth())
            .use(requirePlatformRole([...RUNTIME_APP_POLICY_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const policies = yield* RuntimeAppPolicyService
                return yield* policies.list(input.query ?? {})
            })
    }

    @Implement(runtimeAppContract.create)
    create() {
        return procedure(runtimeAppContract.create)
            .use(requireAuth())
            .use(requirePlatformRole([...RUNTIME_APP_POLICY_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context, input }) {
                const policies = yield* RuntimeAppPolicyService
                return yield* policies.create(
                    context.auth.requireAuth().user.id,
                    input
                )
            })
    }

    @Implement(runtimeAppContract.update)
    update() {
        return procedure(runtimeAppContract.update)
            .use(requireAuth())
            .use(requirePlatformRole([...RUNTIME_APP_POLICY_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context, input }) {
                const policies = yield* RuntimeAppPolicyService
                return yield* policies.update(
                    context.auth.requireAuth().user.id,
                    input.params.id,
                    input.body
                )
            })
    }

    @Implement(runtimeAppContract.delete)
    delete() {
        return procedure(runtimeAppContract.delete)
            .use(requireAuth())
            .use(requirePlatformRole([...RUNTIME_APP_POLICY_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const policies = yield* RuntimeAppPolicyService
                return yield* policies.remove(
                    input.params.id,
                    input.query.revision
                )
            })
    }
}
