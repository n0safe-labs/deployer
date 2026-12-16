import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { runtimeAppWorkloadCredentialsContract } from '@deployer/bff-contracts/modules/runtime-app/workload-credentials'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { RuntimeAppWorkloadCredentialsService } from '../services/runtime-app-workload-credentials.service'

/** Workload credentials can grant a runtime identity: platform admin only. */
const WORKLOAD_CREDENTIAL_ROLES = ['superAdmin', 'admin'] as const

const DELEGATED =
    'the BFF owns the workload credential rows/event audit ledger and re-checks the platform admin role; the tenant comes from the request context and every credential query is scoped to it'

/**
 * `/runtime-app/workload-credentials` — operator list/inspect/rotate/revoke
 * for workload runtime credentials. Responses never include token plaintext.
 */
@Controller()
export class RuntimeAppWorkloadCredentialsController {
    @Implement(runtimeAppWorkloadCredentialsContract.list)
    list() {
        return procedure(runtimeAppWorkloadCredentialsContract.list)
            .use(requireAuth())
            .use(requirePlatformRole([...WORKLOAD_CREDENTIAL_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const credentials = yield* RuntimeAppWorkloadCredentialsService
                return yield* credentials.list(input.query)
            })
    }

    @Implement(runtimeAppWorkloadCredentialsContract.inspect)
    inspect() {
        return procedure(runtimeAppWorkloadCredentialsContract.inspect)
            .use(requireAuth())
            .use(requirePlatformRole([...WORKLOAD_CREDENTIAL_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const credentials = yield* RuntimeAppWorkloadCredentialsService
                return yield* credentials.inspect(input.params.credentialId)
            })
    }

    @Implement(runtimeAppWorkloadCredentialsContract.rotate)
    rotate() {
        return procedure(runtimeAppWorkloadCredentialsContract.rotate)
            .use(requireAuth())
            .use(requirePlatformRole([...WORKLOAD_CREDENTIAL_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context, input }) {
                const credentials = yield* RuntimeAppWorkloadCredentialsService
                return yield* credentials.rotate(
                    context.auth.requireAuth().user.id,
                    input.params.credentialId,
                    input.body ?? {}
                )
            })
    }

    @Implement(runtimeAppWorkloadCredentialsContract.revoke)
    revoke() {
        return procedure(runtimeAppWorkloadCredentialsContract.revoke)
            .use(requireAuth())
            .use(requirePlatformRole([...WORKLOAD_CREDENTIAL_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context, input }) {
                const credentials = yield* RuntimeAppWorkloadCredentialsService
                return yield* credentials.revoke(
                    context.auth.requireAuth().user.id,
                    input.params.credentialId,
                    input.body
                )
            })
    }
}
