import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import {
    bffAttentionDismissContract,
    bffAttentionListContract,
    bffAttentionSeenContract,
    bffAttentionSnoozeContract,
} from '@deployer/bff-contracts'
import { procedure } from '@deployer/nest-effect'

import { requireAuth } from '@/core/modules/auth/orpc/middlewares'

import { AttentionService } from '../services/attention.service'

/**
 * The operations inbox surface.
 *
 * ── WHY EVERY PROCEDURE IS AUTHENTICATED ────────────────────────────────────
 * The queue names other people's pending requests and a service's failures, so it
 * is an operator surface, not a public one. Each handler reads the ACTOR for the
 * per-user state from the session — the state is keyed by that id, never taken
 * from the request body, so one user cannot read or change another's watermark.
 *
 * ── WHY THE CONTROLLER HOLDS THE RULES THAT NEED A USER ─────────────────────
 * The service derives rows without a user. The watermark, the snooze and the
 * dismiss are per user, so the id is read here (the only place the session exists)
 * and passed down; the refusal of a blocking row lives in the service so every
 * caller gets it.
 */
@Controller()
export class AttentionController {
    /** The queue, in severity order, with the caller's seen/snoozed state applied. */
    @Implement(bffAttentionListContract)
    list() {
        return procedure(bffAttentionListContract)
            .use(requireAuth())
            .effect(function* ({ context, input }) {
                const attention = yield* AttentionService
                return yield* attention.list(
                    context.auth.requireAuth().user.id,
                    input.query.state
                )
            })
    }

    /** Mark the whole queue seen: one watermark write for this user. */
    @Implement(bffAttentionSeenContract)
    seen() {
        return procedure(bffAttentionSeenContract)
            .use(requireAuth())
            .effect(function* ({ context }) {
                const attention = yield* AttentionService
                const seenAt = yield* attention.markSeen(
                    context.auth.requireAuth().user.id
                )
                // `create()` answers 201 with the body: the contract decides, not
                // the handler (a bare body fails the status/body check).
                return { status: 201 as const, body: { seenAt } }
            })
    }

    /** Quiet one non-blocking row until `until` (the service caps it at a day). */
    @Implement(bffAttentionSnoozeContract)
    snooze() {
        return procedure(bffAttentionSnoozeContract)
            .use(requireAuth())
            .effect(function* ({ context, input }) {
                const attention = yield* AttentionService
                yield* attention.snooze(
                    context.auth.requireAuth().user.id,
                    input.fingerprint,
                    input.until
                )
                return { status: 201 as const, body: { ok: true } }
            })
    }

    /** Dismiss one non-blocking row until its evidence changes. */
    @Implement(bffAttentionDismissContract)
    dismiss() {
        return procedure(bffAttentionDismissContract)
            .use(requireAuth())
            .effect(function* ({ context, input }) {
                const attention = yield* AttentionService
                yield* attention.dismiss(
                    context.auth.requireAuth().user.id,
                    input.fingerprint
                )
                return { status: 201 as const, body: { ok: true } }
            })
    }
}
