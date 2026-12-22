import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import {
    organizationServiceAccountsCreateContract,
    organizationServiceAccountsGetContract,
    organizationServiceAccountsListContract,
    organizationServiceAccountsMintTokenContract,
    organizationServiceAccountsRevokeContract,
    organizationServiceAccountsRevokeTokenContract,
    organizationServiceAccountsRotateTokenContract,
} from '@deployer/identity-contracts'
import { accessDeferred, procedure } from '@deployer/nest-effect'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { ServiceAccountService } from './service-account.service'

const MANAGER_REASON =
    'the caller must be an owner or admin member of the target organization and within the role ceiling; the service-account service enforces both before any account or token is read or written'

/**
 * Organization service accounts (`H06`): non-human identities and their rotatable bearer tokens.
 *
 * Every procedure is session-authenticated and delegates the tenant/role-ceiling decision to the
 * service via `accessDeferred`. The raw token appears only in mint/rotate answers.
 */
@Controller()
export class ServiceAccountController {
    @Implement(organizationServiceAccountsListContract)
    list() {
        return procedure(organizationServiceAccountsListContract)
            .use(requireAuth())
            .use(accessDeferred(MANAGER_REASON))
            .effect(function* ({ input }) {
                const accounts = yield* ServiceAccountService
                const data = yield* accounts.list(input.params.organizationId)
                return { data }
            })
    }

    @Implement(organizationServiceAccountsGetContract)
    get() {
        return procedure(organizationServiceAccountsGetContract)
            .use(requireAuth())
            .use(accessDeferred(MANAGER_REASON))
            .effect(function* ({ input }) {
                const accounts = yield* ServiceAccountService
                return yield* accounts.get(
                    input.params.organizationId,
                    input.params.accountId
                )
            })
    }

    @Implement(organizationServiceAccountsCreateContract)
    create() {
        return procedure(organizationServiceAccountsCreateContract)
            .use(requireAuth())
            .use(accessDeferred(MANAGER_REASON))
            .effect(function* ({ input }) {
                const accounts = yield* ServiceAccountService
                return yield* accounts.create(
                    input.params.organizationId,
                    input.body
                )
            })
    }

    @Implement(organizationServiceAccountsRevokeContract)
    revoke() {
        return procedure(organizationServiceAccountsRevokeContract)
            .use(requireAuth())
            .use(accessDeferred(MANAGER_REASON))
            .effect(function* ({ input }) {
                const accounts = yield* ServiceAccountService
                yield* accounts.revoke(
                    input.params.organizationId,
                    input.params.accountId
                )
                return { revoked: true as const }
            })
    }

    @Implement(organizationServiceAccountsMintTokenContract)
    mintToken() {
        return procedure(organizationServiceAccountsMintTokenContract)
            .use(requireAuth())
            .use(accessDeferred(MANAGER_REASON))
            .effect(function* ({ input }) {
                const accounts = yield* ServiceAccountService
                return yield* accounts.mintToken(
                    input.params.organizationId,
                    input.params.accountId,
                    input.body ?? {}
                )
            })
    }

    @Implement(organizationServiceAccountsRotateTokenContract)
    rotateToken() {
        return procedure(organizationServiceAccountsRotateTokenContract)
            .use(requireAuth())
            .use(accessDeferred(MANAGER_REASON))
            .effect(function* ({ input }) {
                const accounts = yield* ServiceAccountService
                return yield* accounts.rotateToken(
                    input.params.organizationId,
                    input.params.accountId,
                    input.params.tokenId,
                    input.body ?? {}
                )
            })
    }

    @Implement(organizationServiceAccountsRevokeTokenContract)
    revokeToken() {
        return procedure(organizationServiceAccountsRevokeTokenContract)
            .use(requireAuth())
            .use(accessDeferred(MANAGER_REASON))
            .effect(function* ({ input }) {
                const accounts = yield* ServiceAccountService
                yield* accounts.revokeToken(
                    input.params.organizationId,
                    input.params.accountId,
                    input.params.tokenId
                )
                return { revoked: true as const }
            })
    }
}
