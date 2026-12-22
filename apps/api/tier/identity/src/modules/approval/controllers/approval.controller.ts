import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'
import { Effect } from 'effect'

import { ForbiddenError } from '@n0safe-labs/errors'

import {
    approvalConsumeContract,
    approvalDecideContract,
    approvalListContract,
    approvalRequestActionContract,
    approvalRequestContract,
    approvalRequireActionContract,
    approvalRequireContract,
} from '@deployer/identity-contracts'
import {
    accessDelegated,
    accessRequired,
    accessSelf,
    procedure,
} from '@deployer/nest-effect'
import {
    requireAuth,
    requireSystemActor,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { Approval } from '../access/approval.resource'
import { ApprovalService } from '../approval.service'

/** The requester's own record is the only thing these two procedures may touch. */
const SELF_REASON =
    'the approval belongs to the caller: requesting binds it to the session and only the requester may spend it'

/**
 * The approval ledger's surface (`SEC-072`).
 *
 * Capability checks live in the service; the transport resolves the session and maps the typed refusals.
 */
@Controller()
export class ApprovalController {
    @Implement(approvalRequestContract)
    request() {
        return procedure(approvalRequestContract)
            .use(requireAuth())
            .use(accessSelf(SELF_REASON, ({ context }) => context.auth.user.id))
            .effect(function* ({ input }) {
                const approvals = yield* ApprovalService
                return yield* approvals.request(input)
            })
    }

    @Implement(approvalRequestActionContract)
    requestAction() {
        return procedure(approvalRequestActionContract)
            .use(requireAuth())
            .use(accessSelf(SELF_REASON, ({ context }) => context.auth.user.id))
            .effect(function* ({ input }) {
                const approvals = yield* ApprovalService
                return yield* approvals.requestAction(input)
            })
    }

    @Implement(approvalListContract)
    list() {
        return procedure(approvalListContract)
            .use(requireAuth())
            .use(accessRequired(Approval.can('read')))
            .effect(function* ({ input }) {
                const approvals = yield* ApprovalService
                const data = yield* approvals.list(input.query)
                return { data }
            })
    }

    @Implement(approvalDecideContract)
    decide() {
        return procedure(approvalDecideContract)
            .use(requireAuth())
            .use(accessRequired(Approval.can('approve')))
            .effect(function* ({ input }) {
                const approvals = yield* ApprovalService
                return yield* approvals.decide(
                    input.params.id,
                    input.body.decision,
                    input.body.reason
                )
            })
    }

    /**
     * The guard a PEER service calls (`SEC-069`): a system actor, vouched for by a claim signed with the platform secret.
     *
     * The call carries no browser session, so the requester comes from the body, and the claim is what makes that usable: its
     * `subject` must be the requester the body names, so a claim minted for one requester cannot ask about another.
     */
    @Implement(approvalRequireContract)
    require() {
        return procedure(approvalRequireContract)
            .use(requireSystemActor('identity'))
            .use(
                accessDelegated(
                    'a peer service authenticated its caller and signs the claim that names the requester; the ledger decides inside'
                )
            )
            .effect(function* ({ input, context }) {
                if (context.systemActor.subject !== input.requesterId) {
                    return yield* Effect.fail(
                        new ForbiddenError(
                            'the claim does not name the requester this check is about'
                        )
                    )
                }
                const approvals = yield* ApprovalService
                const hasBinding =
                    input.actionType !== undefined ||
                    input.actionId !== undefined ||
                    input.resourceHash !== undefined
                if (hasBinding) {
                    yield* approvals.requireActionFor(input.requesterId, {
                        actionType: input.actionType ?? '',
                        actionId: input.actionId ?? '',
                        resourceHash: input.resourceHash ?? '',
                        permission: input.permission,
                    })
                } else {
                    yield* approvals.requireFor(
                        input.requesterId,
                        input.permission,
                        input.actionHash
                    )
                }
                return { allowed: true as const }
            })
    }

    @Implement(approvalRequireActionContract)
    requireAction() {
        return procedure(approvalRequireActionContract)
            .use(requireSystemActor('identity'))
            .use(
                accessDelegated(
                    'a peer service authenticated its caller and signs the claim that names the requester; the action-bound ledger decides inside'
                )
            )
            .effect(function* ({ input, context }) {
                if (context.systemActor.subject !== input.requesterId) {
                    return yield* Effect.fail(
                        new ForbiddenError(
                            'the claim does not name the requester this check is about'
                        )
                    )
                }
                const approvals = yield* ApprovalService
                yield* approvals.requireActionFor(input.requesterId, {
                    actionType: input.actionType,
                    actionId: input.actionId,
                    resourceHash: input.resourceHash,
                    permission: input.permission,
                })
                return { allowed: true as const }
            })
    }

    @Implement(approvalConsumeContract)
    consume() {
        return procedure(approvalConsumeContract)
            .use(requireAuth())
            .use(accessSelf(SELF_REASON, ({ context }) => context.auth.user.id))
            .effect(function* ({ input }) {
                const approvals = yield* ApprovalService
                return yield* approvals.consume(input.actionHash)
            })
    }
}
