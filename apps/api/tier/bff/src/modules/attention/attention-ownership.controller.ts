import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { bffContract } from '@deployer/bff-contracts'
import { accessDelegated, accessSelf, procedure } from '@deployer/nest-effect'

import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { AttentionService } from '@/modules/attention/services/attention/attention.service'

const ASSIGN_REASON =
    'the attention queue is operator-visible and row ownership is decided per row: any authenticated operator may assign a shared row, while a personal row is assignable only by its owner, and identity decides which users are visible assignees'

const SNOOZE_REASON =
    "snoozing is per user: the snooze row is keyed by the caller's own id, taken from the session and never from the request, and who/why are recorded from that session"

/**
 * Attention queue ownership (E05): assign a row, snooze a row with
 * who-and-why. Assignment is delegated because the queue is shared and the
 * row decides who may assign it; snoozing is self because the quiet row is
 * the caller's own.
 */
@Controller()
export class AttentionOwnershipController {
    @Implement(bffContract.inbox.attentionAssign)
    attentionAssign() {
        return procedure(bffContract.inbox.attentionAssign)
            .use(requireAuth())
            .use(accessDelegated(ASSIGN_REASON))
            .effect(function* ({ context, input }) {
                const attention = yield* AttentionService
                return yield* attention.assign(
                    context.auth.requireAuth().user.id,
                    input.fingerprint,
                    input.userId
                )
            })
    }

    @Implement(bffContract.inbox.attentionSnooze)
    attentionSnooze() {
        return procedure(bffContract.inbox.attentionSnooze)
            .use(requireAuth())
            .use(
                accessSelf(SNOOZE_REASON, ({ context }) => context.auth.user.id)
            )
            .effect(function* ({ context, input }) {
                const attention = yield* AttentionService
                return yield* attention.snoozeWithReason(
                    context.auth.requireAuth().user.id,
                    input.fingerprint,
                    input.until,
                    input.reason
                )
            })
    }
}
