import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { bffContract } from '@deployer/bff-contracts'
import { accessDelegated, accessSelf, procedure } from '@deployer/nest-effect'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { InboxService } from '../services/inbox/inbox.service'

const SELF_REASON =
    "the inbox is per user: every read and write is keyed by the caller's own id, taken from the session and never from the request"

const APPROVAL_REASON =
    'svc-identity decides who may see and decide approval requests (approval:approve, a fresh proof of presence, no self-approval); the BFF forwards the caller’s credentials'

/**
 * The Inbox screen's procedures.
 *
 * The per-user state (seen watermark, snooze, dismiss) is keyed by the session's own id: the id
 * is read here, the only place the session exists, and never taken from the request. The
 * approval procedures are delegated, because identity owns what a caller may decide.
 */
@Controller()
export class InboxController {
    @Implement(bffContract.inbox.list)
    list() {
        return procedure(bffContract.inbox.list)
            .use(requireAuth())
            .use(accessSelf(SELF_REASON, ({ context }) => context.auth.user.id))
            .effect(function* ({ context, input }) {
                const inbox = yield* InboxService
                return yield* inbox.list(
                    context.auth.requireAuth().user.id,
                    input.query.state
                )
            })
    }

    @Implement(bffContract.inbox.attentionList)
    attentionList() {
        return procedure(bffContract.inbox.attentionList)
            .use(requireAuth())
            .use(accessSelf(SELF_REASON, ({ context }) => context.auth.user.id))
            .effect(function* ({ context, input }) {
                const inbox = yield* InboxService
                return yield* inbox.attention(
                    context.auth.requireAuth().user.id,
                    input.query
                )
            })
    }

    @Implement(bffContract.inbox.bell)
    bell() {
        return procedure(bffContract.inbox.bell)
            .use(requireAuth())
            .use(accessSelf(SELF_REASON, ({ context }) => context.auth.user.id))
            .effect(function* ({ context }) {
                const inbox = yield* InboxService
                return yield* inbox.bell(context.auth.requireAuth().user.id)
            })
    }

    @Implement(bffContract.inbox.markSeen)
    markSeen() {
        return procedure(bffContract.inbox.markSeen)
            .use(requireAuth())
            .use(accessSelf(SELF_REASON, ({ context }) => context.auth.user.id))
            .effect(function* ({ context }) {
                const inbox = yield* InboxService
                return yield* inbox.markSeen(context.auth.requireAuth().user.id)
            })
    }

    @Implement(bffContract.inbox.snooze)
    snooze() {
        return procedure(bffContract.inbox.snooze)
            .use(requireAuth())
            .use(accessSelf(SELF_REASON, ({ context }) => context.auth.user.id))
            .effect(function* ({ context, input }) {
                const inbox = yield* InboxService
                return yield* inbox.snooze(
                    context.auth.requireAuth().user.id,
                    input.fingerprint,
                    input.until
                )
            })
    }

    @Implement(bffContract.inbox.dismiss)
    dismiss() {
        return procedure(bffContract.inbox.dismiss)
            .use(requireAuth())
            .use(accessSelf(SELF_REASON, ({ context }) => context.auth.user.id))
            .effect(function* ({ context, input }) {
                const inbox = yield* InboxService
                return yield* inbox.dismiss(
                    context.auth.requireAuth().user.id,
                    input.fingerprint
                )
            })
    }

    @Implement(bffContract.inbox.restore)
    restore() {
        return procedure(bffContract.inbox.restore)
            .use(requireAuth())
            .use(accessSelf(SELF_REASON, ({ context }) => context.auth.user.id))
            .effect(function* ({ context, input }) {
                const inbox = yield* InboxService
                return yield* inbox.restore(
                    context.auth.requireAuth().user.id,
                    input.fingerprint
                )
            })
    }

    @Implement(bffContract.inbox.approvalList)
    approvalList() {
        return procedure(bffContract.inbox.approvalList)
            .use(requireAuth())
            .use(accessDelegated(APPROVAL_REASON))
            .effect(function* ({ context }) {
                const inbox = yield* InboxService
                return yield* inbox.listApprovals(
                    context.auth.requireAuth().user.id
                )
            })
    }

    @Implement(bffContract.inbox.approvalDecide)
    approvalDecide() {
        return procedure(bffContract.inbox.approvalDecide)
            .use(requireAuth())
            .use(accessDelegated(APPROVAL_REASON))
            .effect(function* ({ input }) {
                const inbox = yield* InboxService
                return yield* inbox.decideApproval(
                    input.params.id,
                    input.body.decision,
                    input.body.reason
                )
            })
    }

    @Implement(bffContract.inbox.approvalRequestAction)
    approvalRequestAction() {
        return procedure(bffContract.inbox.approvalRequestAction)
            .use(requireAuth())
            .use(accessSelf(SELF_REASON, ({ context }) => context.auth.user.id))
            .effect(function* ({ context, input }) {
                const inbox = yield* InboxService
                return yield* inbox.requestApprovalAction(
                    context.auth.requireAuth().user.id,
                    input.body
                )
            })
    }

    @Implement(bffContract.inbox.approvalRequireAction)
    approvalRequireAction() {
        return procedure(bffContract.inbox.approvalRequireAction)
            .use(requireAuth())
            .use(accessSelf(SELF_REASON, ({ context }) => context.auth.user.id))
            .effect(function* ({ context, input }) {
                const inbox = yield* InboxService
                return yield* inbox.requireApprovalAction(
                    context.auth.requireAuth().user.id,
                    input.body
                )
            })
    }
}
