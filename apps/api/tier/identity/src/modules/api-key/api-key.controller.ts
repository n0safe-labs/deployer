import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import {
    apiKeyCreateContract,
    apiKeyListContract,
    apiKeyRevokeContract,
} from '@deployer/identity-contracts'
import { accessSelf, procedure } from '@deployer/nest-effect'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares'

import { ApiKeyService } from './api-key.service'

/** Every row is scoped to the session's own account; there is no other account's key to reach. */
const SELF_REASON =
    'API keys belong to the caller: every read and write is scoped to the session account, and minting is capped by the caller role'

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
            .use(accessSelf(SELF_REASON, ({ context }) => context.auth.user.id))
            .effect(function* ({ input }) {
                const keys = yield* ApiKeyService
                return yield* keys.create(input)
            })
    }

    @Implement(apiKeyListContract)
    list() {
        return procedure(apiKeyListContract)
            .use(requireAuth())
            .use(accessSelf(SELF_REASON, ({ context }) => context.auth.user.id))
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
            .use(accessSelf(SELF_REASON, ({ context }) => context.auth.user.id))
            .effect(function* ({ input }) {
                const keys = yield* ApiKeyService
                yield* keys.revoke(input.params.id)
                return { revoked: true as const }
            })
    }
}
