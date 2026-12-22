import { Effect } from 'effect'

import { CurrentActor, HttpRequest } from '@n0safe-labs/effect-core'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { ApprovalRepository } from './approval.repository'
import { ApprovalService, type ApprovalActionInput } from './approval.service'

import type { ApprovalFailure } from './approval.errors'

/**
 * Run a high-risk mutation only after the action-bound approval guard has consumed the exact
 * approval. If `requireAction` refuses (missing/expired/already-consumed/wrong actor-resource),
 * the mutation effect is never started, so services cannot mutate before consent.
 *
 * Reusable by F5 service-account actions and any other module that wires a protected action:
 * `withActionApproval({ actionType, actionId, resourceHash }, mutation)`.
 */
export function withActionApproval<A, E, R>(
    input: ApprovalActionInput,
    mutation: Effect.Effect<A, E, R>
): Effect.Effect<
    A,
    E | ApprovalFailure,
    | R
    | ApprovalService
    | ApprovalRepository
    | CurrentActor
    | DatabasePort
    | HttpRequest
> {
    return Effect.gen(function* () {
        const approvals = yield* ApprovalService
        yield* approvals.requireAction(input)
        return yield* mutation
    })
}
