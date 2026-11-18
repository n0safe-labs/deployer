import { randomUUID } from 'node:crypto'

import { Cause, Context, Effect } from 'effect'

import { CurrentActor, HttpRequest } from '@n0safe-labs/effect-core'

import { isPermission } from '@deployer/auth/authz'
import {
    roleHasPermission,
    roleNamesWithPermission,
} from '@deployer/shared/core/authz/role-catalog'

import { DatabasePort } from '@identity/core/database/database.port'
import { actionHash } from '@identity/core/utils/action-hash'
import { AuditService } from '@identity/modules/audit/audit.service'
import { StepUpService } from '@identity/modules/step-up/step-up.service'

import {
    ApprovalForbidden,
    ApprovalInvalid,
    ApprovalNotFound,
    type ApprovalFailure,
} from './approval.errors'
import { approvalPolicyFor } from './approval.policy'
import {
    ApprovalRepository,
    type AccessRequestFilter,
    type AccessRequestRow,
    type AccessRequestVote,
} from './approval.repository'

export type ApprovalRequestInput = {
    readonly permission: string
    readonly scope: Record<string, unknown>
    readonly actionHash: string
    readonly reason: string
    readonly ttlSec: number
    readonly requiredApprovals: number
}

/**
 * What the approval publishes; structural so this module does not import the
 * outbox dispatcher class (the same shape the health and node producers use).
 */
export type ApprovalEventPublisher = {
    readonly enqueue: (input: {
        readonly topic: string
        readonly payload: Record<string, unknown>
    }) => Effect.Effect<void, unknown>
}

export type ApprovalServiceShape = {
    readonly request: (
        input: ApprovalRequestInput
    ) => Effect.Effect<
        AccessRequestRow,
        ApprovalFailure,
        CurrentActor | DatabasePort | HttpRequest | AuditService
    >
    readonly list: (
        filter: AccessRequestFilter
    ) => Effect.Effect<
        AccessRequestRow[],
        ApprovalFailure,
        CurrentActor | DatabasePort | HttpRequest
    >
    readonly decide: (
        id: string,
        decision: AccessRequestVote,
        /** Why the approver decided; optional, and recorded on the audit row. */
        reason?: string
    ) => Effect.Effect<
        AccessRequestRow,
        ApprovalFailure,
        | CurrentActor
        | DatabasePort
        | HttpRequest
        | StepUpService
        | AuditService
    >
    /**
     * The guard a protected action calls (`SEC-072`).
     *
     * Allowed when the actor's role already grants `permission`; otherwise an approved, unexpired, matching request is
     * consumed atomically. Anything else is a refusal, which the caller maps to its own domain error.
     */
    readonly require: (
        permission: string,
        actionHash: string
    ) => Effect.Effect<
        void,
        ApprovalFailure,
        CurrentActor | DatabasePort | HttpRequest
    >
    /**
     * The same guard for a PEER service, which names the actor it authenticated (`SEC-069`).
     *
     * A mesh call carries no browser session, so the peer asserts who it verified; the mesh trust is what makes that
     * claim usable. Everything else — capability, policy, consume, refusal — is identical.
     */
    readonly requireFor: (
        requesterId: string,
        permission: string,
        actionHash: string
    ) => Effect.Effect<
        void,
        ApprovalFailure,
        CurrentActor | DatabasePort | HttpRequest
    >
    readonly consume: (
        actionHash: string
    ) => Effect.Effect<
        { readonly consumed: boolean },
        ApprovalFailure,
        CurrentActor | DatabasePort | HttpRequest | AuditService
    >
}

/** The project a request is scoped to, when it names one; channels resolve from it. */
const projectIdOf = (scope: Record<string, unknown>): string | null => {
    const value = scope.projectId
    return typeof value === 'string' && value.length > 0 ? value : null
}

/**
 * Approvals are a CAPABILITY question for the DECIDER and a plain ask for the requester.
 *
 * Asking is not a permission: an account that cannot do something is exactly the account that needs to ask. Deciding is
 * `approval:approve`, requires a fresh passkey proof, and is refused to the requester — one person cannot be two.
 *
 * ── WHY THE ASK NOW WRITES AN OUTBOX ROW ────────────────────────────────────
 * The one decision the pager exists for was the only event with no producer
 * (33 §4.1): the request sat in a polled list while every notification channel
 * stayed silent. The write is best-effort — a failed enqueue must not fail the
 * request that is already recorded — so it logs instead of rethrowing.
 */
export class ApprovalService extends Context.Service<
    ApprovalService,
    ApprovalServiceShape
>()('identity/ApprovalService') {
    static readonly live = class ApprovalServiceImpl implements ApprovalServiceShape {
        constructor(
            private readonly repository: ApprovalRepository['Service'],
            private readonly publisher: ApprovalEventPublisher | null = null,
            private readonly now: () => Date = () => new Date()
        ) {}

        /**
         * The one guard, for both callers: an in-process actor and a peer that names the actor it authenticated.
         */
        private guard(
            requesterId: string,
            permission: string,
            actionHash: string
        ): Effect.Effect<void, ApprovalFailure, DatabasePort> {
            return Effect.gen({ self: this }, function* () {
                // The named capability must exist, or the guard would be protecting something nothing enforces.
                if (!isPermission(permission)) {
                    return yield* Effect.fail(
                        new ApprovalForbidden({
                            reason: `"${permission}" is not a permission this platform declares`,
                        })
                    )
                }

                // Holding the capability is the normal path: an approval is only for what the caller cannot do alone.
                const role = yield* this.repository.roleOf(requesterId)
                if (role !== null && roleHasPermission(role, permission)) return

                // Without a policy there is no second-person route: the refusal is the ordinary one, not "approval required".
                if (approvalPolicyFor(permission) === null) {
                    return yield* Effect.fail(
                        new ApprovalForbidden({
                            reason: `actor lacks ${permission}`,
                        })
                    )
                }

                // SOLO MODE (`DEC-AUTH-16`): with fewer than two people able to approve, a second person cannot exist, so
                // demanding one would lock the only administrator out. The caller has already demanded the passkey proof.
                const approvers = yield* this.repository.countApprovers(
                    roleNamesWithPermission('approval:approve')
                )
                if (approvers < 2) return

                const consumed = yield* this.repository.consume(
                    requesterId,
                    actionHash,
                    new Date()
                )
                if (!consumed) {
                    return yield* Effect.fail(
                        new ApprovalForbidden({
                            reason: `approval required: ask another admin to approve action ${actionHash}`,
                        })
                    )
                }
            })
        }

        /** Announce the ask to every channel that subscribes to approvals. */
        private publishRequested(
            row: AccessRequestRow
        ): Effect.Effect<void> {
            const { publisher, now } = this
            if (publisher === null) return Effect.void
            const projectId = projectIdOf(row.scope)
            return publisher
                .enqueue({
                    topic: 'approval.requested',
                    payload: {
                        eventId: randomUUID(),
                        aggregateType: 'approval',
                        aggregateId: row.id,
                        eventType: 'approval.requested',
                        version: '1',
                        occurredAt: now().toISOString(),
                        payload: {
                            approvalId: row.id,
                            permission: row.permission,
                            requesterId: row.requesterId,
                            requiredApprovals: row.requiredApprovals,
                            expiresAt: row.expiresAt.toISOString(),
                            ...(projectId === null ? {} : { projectId }),
                        },
                    },
                })
                .pipe(
                    Effect.catchCause((cause) =>
                        Effect.logWarning(
                            `approval.requested publish failed: ${Cause.pretty(cause)}`
                        )
                    )
                )
        }

        request(
            input: ApprovalRequestInput
        ): ReturnType<ApprovalServiceShape['request']> {
            return Effect.gen({ self: this }, function* () {
                const actor = yield* CurrentActor
                if (actor.kind !== 'user') {
                    return yield* Effect.fail(
                        new ApprovalForbidden({
                            reason: 'only a signed-in account can ask for approval',
                        })
                    )
                }
                // The ledger names a capability the guard will later check; a typo would record consent for nothing.
                if (!isPermission(input.permission)) {
                    return yield* Effect.fail(
                        new ApprovalInvalid({
                            reason: `"${input.permission}" is not a permission this platform declares`,
                        })
                    )
                }

                // Only a policied action is approvable. Otherwise the row would sit in a queue whose approval no guard reads,
                // and the requester would wait for consent that changes nothing.
                const policy = approvalPolicyFor(input.permission)
                if (policy === null) {
                    return yield* Effect.fail(
                        new ApprovalInvalid({
                            reason: `"${input.permission}" cannot be approved; it is not a policied action`,
                        })
                    )
                }

                const now = Date.now()
                const ttlSec = Math.min(input.ttlSec, policy.ttlSec)
                const created = yield* this.repository.create({
                    permission: input.permission,
                    requesterId: actor.id,
                    via: null,
                    scope: input.scope,
                    actionHash: input.actionHash,
                    reason: input.reason,
                    // The policy decides the quorum, never the requester's payload: asking for fewer approvers must not shorten
                    // the rule.
                    requiredApprovals: Math.max(
                        input.requiredApprovals,
                        policy.requiredApprovals
                    ),
                    ttlSec,
                    expiresAt: new Date(now + ttlSec * 1000),
                })

                const audit = yield* AuditService
                yield* audit.record({
                    action: 'approval-requested',
                    actorId: actor.id,
                    detail: {
                        requestId: created.id,
                        permission: created.permission,
                        actionHash: created.actionHash,
                        requiredApprovals: created.requiredApprovals,
                    },
                })

                yield* this.publishRequested(created)
                return created
            })
        }

        list(
            filter: AccessRequestFilter
        ): ReturnType<ApprovalServiceShape['list']> {
            return Effect.gen({ self: this }, function* () {
                const actor = yield* CurrentActor
                if (
                    actor.kind !== 'user' ||
                    !roleHasPermission(actor.role, 'approval:read')
                ) {
                    return yield* Effect.fail(
                        new ApprovalForbidden({
                            reason: 'actor lacks approval:read',
                        })
                    )
                }

                // Expire before reading, so the queue never shows a request that can no longer be approved.
                yield* this.repository.expireStale(new Date())
                return yield* this.repository.list(filter)
            })
        }

        decide(
            id: string,
            decision: AccessRequestVote,
            reason?: string
        ): ReturnType<ApprovalServiceShape['decide']> {
            return Effect.gen({ self: this }, function* () {
                const actor = yield* CurrentActor
                if (
                    actor.kind !== 'user' ||
                    !roleHasPermission(actor.role, 'approval:approve')
                ) {
                    return yield* Effect.fail(
                        new ApprovalForbidden({
                            reason: 'actor lacks approval:approve',
                        })
                    )
                }

                const stepUp = yield* StepUpService
                yield* stepUp.assertCritical().pipe(
                    Effect.mapError(
                        () =>
                            new ApprovalForbidden({
                                reason: 'a fresh passkey proof is required to approve',
                            })
                    )
                )

                const request = yield* this.repository.findById(id)
                if (request === null)
                    return yield* Effect.fail(new ApprovalNotFound({ id }))

                // Two people means two PEOPLE: the requester's own vote is not a second opinion.
                if (request.requesterId === actor.id) {
                    return yield* Effect.fail(
                        new ApprovalForbidden({
                            reason: 'you cannot decide your own request',
                        })
                    )
                }
                if (request.status !== 'pending') {
                    return yield* Effect.fail(
                        new ApprovalInvalid({
                            reason: `request is already ${request.status}`,
                        })
                    )
                }

                const now = new Date()
                if (request.expiresAt.getTime() <= now.getTime()) {
                    return yield* Effect.fail(
                        new ApprovalInvalid({ reason: 'request has expired' })
                    )
                }

                // Bind the decision to the proof that passed `assertCritical`, so the vote cannot be re-attributed to another
                // request or approver. A raw WebAuthn assertion would need the browser to send it HERE; this is the digest of the
                // verified proof, which is the same guarantee without re-implementing the ceremony.
                const proof = yield* stepUp.latestProof()
                const proofHash =
                    proof === null
                        ? null
                        : actionHash('approval.decide', id, actor.id, proof.id)

                const decided = yield* this.repository.vote(
                    id,
                    actor.id,
                    decision,
                    proofHash
                )
                if (decided === null)
                    return yield* Effect.fail(new ApprovalNotFound({ id }))

                const audit = yield* AuditService
                yield* audit.record({
                    action: 'approval-decided',
                    actorId: actor.id,
                    targetId: decided.requesterId,
                    detail: {
                        requestId: decided.id,
                        permission: decided.permission,
                        decision,
                        status: decided.status,
                        proofHash,
                        // The approver's stated reason, when they gave one. Stored on
                        // the audit row rather than the vote: the vote table has no
                        // reason column and this batch adds no migration.
                        ...(reason === undefined ? {} : { reason }),
                    },
                })
                return decided
            })
        }

        require(
            permission: string,
            actionHash: string
        ): ReturnType<ApprovalServiceShape['require']> {
            return Effect.gen({ self: this }, function* () {
                const actor = yield* CurrentActor
                if (actor.kind !== 'user') {
                    return yield* Effect.fail(
                        new ApprovalForbidden({
                            reason: 'a system caller cannot be approved for this action',
                        })
                    )
                }
                return yield* this.guard(actor.id, permission, actionHash)
            })
        }

        requireFor(
            requesterId: string,
            permission: string,
            actionHash: string
        ): ReturnType<ApprovalServiceShape['requireFor']> {
            return this.guard(requesterId, permission, actionHash)
        }

        consume(
            actionHash: string
        ): ReturnType<ApprovalServiceShape['consume']> {
            return Effect.gen({ self: this }, function* () {
                const actor = yield* CurrentActor
                if (actor.kind !== 'user') {
                    return yield* Effect.fail(
                        new ApprovalForbidden({
                            reason: 'only the requester can spend an approval',
                        })
                    )
                }
                const consumed = yield* this.repository.consume(
                    actor.id,
                    actionHash,
                    new Date()
                )

                const audit = yield* AuditService
                yield* audit.record({
                    action: 'approval-consumed',
                    actorId: actor.id,
                    detail: { actionHash, consumed },
                })
                return { consumed }
            })
        }
    }
}
