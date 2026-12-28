import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { identityInternalContract } from '@deployer/identity-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import { requireSystemActor } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { AttentionItemRepository } from '../repositories/attention-item.repository'

const DELEGATED_REASON =
    'identity owns attention_items; the BFF verified its caller and delegates inbox/board attention store reads and writes'

@Controller()
export class AttentionInternalController {
    @Implement(identityInternalContract.listAttentionShared)
    listAttentionShared() {
        return procedure(identityInternalContract.listAttentionShared)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* () {
                const repository = yield* AttentionItemRepository
                return yield* repository.listShared()
            })
    }

    @Implement(identityInternalContract.listAttentionUserRows)
    listAttentionUserRows() {
        return procedure(identityInternalContract.listAttentionUserRows)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* AttentionItemRepository
                return yield* repository.listUserRows(input.userId)
            })
    }

    @Implement(identityInternalContract.findAttentionShared)
    findAttentionShared() {
        return procedure(identityInternalContract.findAttentionShared)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* AttentionItemRepository
                return yield* repository.findShared(input.fingerprint)
            })
    }

    @Implement(identityInternalContract.upsertAttentionShared)
    upsertAttentionShared() {
        return procedure(identityInternalContract.upsertAttentionShared)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* AttentionItemRepository
                return yield* repository.upsertShared(input)
            })
    }

    @Implement(identityInternalContract.upsertAttentionUserRows)
    upsertAttentionUserRows() {
        return procedure(identityInternalContract.upsertAttentionUserRows)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* AttentionItemRepository
                yield* repository.upsertUserRows(input)
                return { ok: true as const }
            })
    }

    @Implement(identityInternalContract.updateAttentionUserState)
    updateAttentionUserState() {
        return procedure(identityInternalContract.updateAttentionUserState)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* AttentionItemRepository
                yield* repository.updateUserState(input)
                return { ok: true as const }
            })
    }

    @Implement(identityInternalContract.resolveAbsentAttentionItems)
    resolveAbsentAttentionItems() {
        return procedure(
            identityInternalContract.resolveAbsentAttentionItems
        )
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* AttentionItemRepository
                return yield* repository.resolveAbsent(input)
            })
    }

    @Implement(identityInternalContract.resolveAttentionSource)
    resolveAttentionSource() {
        return procedure(identityInternalContract.resolveAttentionSource)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* AttentionItemRepository
                return yield* repository.resolveSource(input)
            })
    }
}
