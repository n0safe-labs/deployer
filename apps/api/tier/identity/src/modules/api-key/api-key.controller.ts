import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import {
    apiKeyCreateContract,
    apiKeyListContract,
    apiKeyRevokeContract,
} from '@deployer/identity-contracts'
import { procedure } from '@deployer/nest-effect'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares'

import { ApiKeyService } from './api-key.service'

/**
 * The caller's OWN API keys (`AUTH-021`).
 *
 * No capability guards these: the rows are scoped by `requireAuth()`'s actor id, so an account can only see or revoke
 * its own keys. Minting is capped in the service against the same role hierarchy `role.create` uses.
 */
@Controller()
export class ApiKeyController {
    @Implement(apiKeyCreateContract)
    create() {
        return procedure(apiKeyCreateContract)
            .use(requireAuth())
            .effect(function* ({ input }) {
                const keys = yield* ApiKeyService
                return yield* keys.create(input)
            })
    }

    @Implement(apiKeyListContract)
    list() {
        return procedure(apiKeyListContract)
            .use(requireAuth())
            .effect(function* () {
                const keys = yield* ApiKeyService
                const data = yield* keys.list()
                return { data }
            })
    }

    @Implement(apiKeyRevokeContract)
    revoke() {
        return procedure(apiKeyRevokeContract)
            .use(requireAuth())
            .effect(function* ({ input }) {
                const keys = yield* ApiKeyService
                yield* keys.revoke(input.params.id)
                return { revoked: true as const }
            })
    }
}
