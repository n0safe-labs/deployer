import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { aiContract } from '@deployer/bff-contracts/modules/ai'
import { accessDelegated, procedure } from '@deployer/nest-effect'

import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { AiService } from '../services/ai.service'

/** The assistant's switch is a platform setting, not a project role. */
const AI_ADMIN_ROLES = ['superAdmin', 'admin'] as const

const DELEGATED =
    'the platform read models decide what the caller may see (the incident ledger is operator-scoped and the release read enforces the runtime rule); the BFF assembles and redacts the evidence and performs only its own suggestion/usage writes'

/**
 * AI-assisted operations — advisory only.
 *
 * The assistant answers from the platform's own reads, so every procedure here
 * delegates visibility to the service that owns the fact. The only local
 * decision is the kill switch: `controlSet` is platform-administrator gated,
 * while a read of the switch is available to anyone who may use the assistant
 * (a screen must be able to explain why it is unavailable).
 */
@Controller()
export class AiController {
    @Implement(aiContract.status)
    status() {
        return procedure(aiContract.status)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* () {
                const ai = yield* AiService
                return yield* ai.status()
            })
    }

    @Implement(aiContract.suggest)
    suggest() {
        return procedure(aiContract.suggest)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context, input }) {
                const ai = yield* AiService
                return yield* ai.suggest(
                    context.auth.requireAuth().user.id,
                    input
                )
            })
    }

    @Implement(aiContract.suggestions)
    suggestions() {
        return procedure(aiContract.suggestions)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context, input }) {
                const ai = yield* AiService
                return yield* ai.list(
                    context.auth.requireAuth().user.id,
                    input.query
                )
            })
    }

    @Implement(aiContract.suggestion)
    suggestion() {
        return procedure(aiContract.suggestion)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context, input }) {
                const ai = yield* AiService
                return yield* ai.get(
                    context.auth.requireAuth().user.id,
                    input.params.suggestionId
                )
            })
    }

    @Implement(aiContract.usage)
    usage() {
        return procedure(aiContract.usage)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context, input }) {
                const ai = yield* AiService
                return yield* ai.usage(
                    context.auth.requireAuth().user.id,
                    input.query
                )
            })
    }

    @Implement(aiContract.control)
    control() {
        return procedure(aiContract.control)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* () {
                const ai = yield* AiService
                return yield* ai.control()
            })
    }

    @Implement(aiContract.controlSet)
    controlSet() {
        return procedure(aiContract.controlSet)
            .use(requireAuth())
            .use(requirePlatformRole([...AI_ADMIN_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context, input }) {
                const ai = yield* AiService
                return yield* ai.controlSet(
                    context.auth.requireAuth().user.id,
                    input
                )
            })
    }
}
