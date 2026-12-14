import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { chatopsContract } from '@deployer/bff-contracts/modules/chatops'
import { accessDelegated, procedure } from '@deployer/nest-effect'

import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { ChatopsService } from '../services/chatops.service'

const contract = chatopsContract

const ADMIN_REASON =
    'connection and invocation administration is operator-only; secrets are write-only here and reads answer configured booleans, never sealed plaintext'

/**
 * The ChatOps admin surface. The inbound provider webhook is the sibling plain
 * controller — its signature is its authentication, so it is not an oRPC
 * procedure and carries no access declaration (see the module doc).
 */
@Controller()
export class ChatopsController {
    @Implement(contract.connectionsList)
    connectionsList() {
        return procedure(contract.connectionsList)
            .use(requireAuth())
            .use(accessDelegated(ADMIN_REASON))
            .effect(function* () {
                const chatops = yield* ChatopsService
                return yield* chatops.listConnections()
            })
    }

    @Implement(contract.connectionCreate)
    connectionCreate() {
        return procedure(contract.connectionCreate)
            .use(requireAuth())
            .use(accessDelegated(ADMIN_REASON))
            .effect(function* ({ context, input }) {
                const chatops = yield* ChatopsService
                const { user } = context.auth.requireAuth()
                return yield* chatops.createConnection(input, user.id)
            })
    }

    @Implement(contract.connectionUpdate)
    connectionUpdate() {
        return procedure(contract.connectionUpdate)
            .use(requireAuth())
            .use(accessDelegated(ADMIN_REASON))
            .effect(function* ({ context, input }) {
                const chatops = yield* ChatopsService
                const { user } = context.auth.requireAuth()
                return yield* chatops.updateConnection(
                    input.params.id,
                    input.body ?? {},
                    user.id
                )
            })
    }

    @Implement(contract.connectionDisable)
    connectionDisable() {
        return procedure(contract.connectionDisable)
            .use(requireAuth())
            .use(accessDelegated(ADMIN_REASON))
            .effect(function* ({ context, input }) {
                const chatops = yield* ChatopsService
                const { user } = context.auth.requireAuth()
                return yield* chatops.disableConnection(
                    input.params.id,
                    user.id
                )
            })
    }

    @Implement(contract.invocationsList)
    invocationsList() {
        return procedure(contract.invocationsList)
            .use(requireAuth())
            .use(accessDelegated(ADMIN_REASON))
            .effect(function* ({ input }) {
                const chatops = yield* ChatopsService
                return yield* chatops.listInvocations(
                    input.query.connectionId,
                    input.query.limit
                )
            })
    }
}
