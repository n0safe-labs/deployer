import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { identityInternalContract } from '@deployer/identity-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import { requireSystemActor } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { AiRepository } from '../repositories/ai.repository'

const DELEGATED_REASON =
    'identity owns ai_runtime_control, ai_suggestions and ai_usage_events; the BFF verified its caller and delegates AI ledger reads and writes'

@Controller()
export class AiInternalController {
    @Implement(identityInternalContract.getAiRuntimeControl)
    getAiRuntimeControl() {
        return procedure(identityInternalContract.getAiRuntimeControl)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* () {
                const repository = yield* AiRepository
                return yield* repository.getControl()
            })
    }

    @Implement(identityInternalContract.setAiRuntimeControl)
    setAiRuntimeControl() {
        return procedure(identityInternalContract.setAiRuntimeControl)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* AiRepository
                return yield* repository.setControl(input)
            })
    }

    @Implement(identityInternalContract.createAiSuggestion)
    createAiSuggestion() {
        return procedure(identityInternalContract.createAiSuggestion)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* AiRepository
                return yield* repository.createSuggestion(input)
            })
    }

    @Implement(identityInternalContract.findAiSuggestionForActor)
    findAiSuggestionForActor() {
        return procedure(identityInternalContract.findAiSuggestionForActor)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* AiRepository
                return yield* repository.findSuggestionForActor(input)
            })
    }

    @Implement(identityInternalContract.listAiSuggestions)
    listAiSuggestions() {
        return procedure(identityInternalContract.listAiSuggestions)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* AiRepository
                return yield* repository.listSuggestions(input)
            })
    }

    @Implement(identityInternalContract.createAiUsageEvent)
    createAiUsageEvent() {
        return procedure(identityInternalContract.createAiUsageEvent)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* AiRepository
                return yield* repository.createUsage(input)
            })
    }

    @Implement(identityInternalContract.listAiUsageWindow)
    listAiUsageWindow() {
        return procedure(identityInternalContract.listAiUsageWindow)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* AiRepository
                return yield* repository.usageWindow(input)
            })
    }
}
