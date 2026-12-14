import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { workloadIdentityContract } from '@deployer/bff-contracts/modules/workload-identity'
import { accessDelegated, accessPublic, procedure } from '@deployer/nest-effect'

import {
    publicAccess,
    requireAuth,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { WorkloadIdentityService } from '../services/workload-identity.service'

const contract = workloadIdentityContract

const ADMIN_REASON =
    'registration administration is operator-only; the service enforces the platform role ceiling (refuseRoleGrant) against the session role before any row is written'

const EXCHANGE_REASON =
    'the caller is an external workload with no session: its signed OIDC token is the credential, verified against the registered issuer JWKS before anything is minted'

/**
 * Workload identities: admin CRUD plus the public OIDC exchange.
 *
 * Every admin procedure declares `accessDelegated`: there is no BFF resource
 * catalogue entry for workload identities, so — following the access module's
 * pattern — the decision (administrator + role ceiling) is made in the service
 * from the session role, and the identity mint path re-checks the ceiling
 * identity-side. The exchange is the one public procedure: the JWT is the
 * credential — see the module doc.
 */
@Controller()
export class WorkloadIdentityController {
    @Implement(contract.list)
    listIdentities() {
        return procedure(contract.list)
            .use(requireAuth())
            .use(accessDelegated(ADMIN_REASON))
            .effect(function* () {
                const workloads = yield* WorkloadIdentityService
                return yield* workloads.list()
            })
    }

    @Implement(contract.create)
    createIdentity() {
        return procedure(contract.create)
            .use(requireAuth())
            .use(accessDelegated(ADMIN_REASON))
            .effect(function* ({ context, input }) {
                const workloads = yield* WorkloadIdentityService
                const { user } = context.auth.requireAuth()
                return yield* workloads.create(input, {
                    userId: user.id,
                    role: user.role ?? null,
                })
            })
    }

    @Implement(contract.update)
    updateIdentity() {
        return procedure(contract.update)
            .use(requireAuth())
            .use(accessDelegated(ADMIN_REASON))
            .effect(function* ({ context, input }) {
                const workloads = yield* WorkloadIdentityService
                const { user } = context.auth.requireAuth()
                return yield* workloads.update(
                    input.params.id,
                    input.body ?? {},
                    {
                        userId: user.id,
                        role: user.role ?? null,
                    }
                )
            })
    }

    @Implement(contract.revoke)
    revokeIdentity() {
        return procedure(contract.revoke)
            .use(requireAuth())
            .use(accessDelegated(ADMIN_REASON))
            .effect(function* ({ input }) {
                const workloads = yield* WorkloadIdentityService
                return yield* workloads.revoke(input.params.id)
            })
    }

    @Implement(contract.exchange)
    exchange() {
        return procedure(contract.exchange)
            .use(publicAccess())
            .use(accessPublic(EXCHANGE_REASON))
            .effect(function* ({ input }) {
                const workloads = yield* WorkloadIdentityService
                return yield* workloads.exchange(input)
            })
    }
}
