import { Context, Effect, Option } from 'effect'

import { CurrentActor, HttpRequest } from '@n0safe-labs/effect-core'

import { isPermission } from '@deployer/auth/authz'
import {
    roleHasPermission,
    roleNamesWithPermission,
} from '@deployer/shared/core/authz/role-catalog/role-catalog'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { actionHash } from '@identity/core/utils/action-hash'
import { AuditService } from '@identity/modules/audit/audit.service'
import { GuardrailPolicyService } from '@identity/modules/guardrail/guardrail.service'
import { StepUpService } from '@identity/modules/step-up/step-up.service'

import { approvalActionHash } from './approval.action'
import {
    ApprovalAlreadyConsumed,
    ApprovalExpired,
    ApprovalForbidden,
    ApprovalInvalid,
    ApprovalNotFound,
    ApprovalPolicyMissing,
    ApprovalRequired,
    type ApprovalFailure,
} from './approval.errors'
import { approvalActionPolicyFor, approvalPolicyFor } from './approval.policy'
import {
    ApprovalRepository,
    type AccessRequestFilter,
    type AccessRequestRow,
    type AccessRequestVote,
    type ApprovalRepositoryShape,
} from './approval.repository'

export { approvalActionHash } from './approval.action'

export type ApprovalRequestInput = {
    readonly permission: string
    readonly scope: Record<string, unknown>
    readonly actionHash: string
    /** Optional action-bound fields; when present all three must be supplied. */
    readonly actionType?: string | undefined
    readonly actionId?: string | undefined
    readonly resourceHash?: string | undefined
    readonly reason: string
    readonly ttlSec: number
    readonly requiredApprovals: number
}

/** A concrete high-risk action an approval is bound to. */
export type ApprovalActionInput = {
    readonly actionType: string
    readonly actionId: string
    readonly resourceHash: string
    /** Optional assertion; when supplied it must match the action policy. */
    readonly permission?: string | undefined
}

/** Ask for approval of one concrete action; the policy supplies permission/quorum/ttl defaults. */
export type ApprovalActionRequestInput = ApprovalActionInput & {
    readonly scope: Record<string, unknown>
    readonly reason: string
    readonly ttlSec?: number | undefined
    readonly requiredApprovals?: number | undefined
}

export type ApprovalActionBinding = {
    readonly actionType: string
    readonly actionId: string
    readonly resourceHash: string
}

export type ApprovalActionStatus = {
    readonly actionType: string
    readonly actionId: string
    readonly resourceHash: string
    readonly actionHash: string
    readonly requestId: string | null
    readonly status: AccessRequestRow['status'] | null
    readonly expired: boolean
    readonly consumed: boolean
    readonly expiresAt: Date | null
    readonly consumedAt: Date | null
}

const ACTION_TYPE_MAX = 128
const ACTION_ID_MAX = 512
const RESOURCE_HASH_MAX = 256
const REASON_MAX = 2_000

/**
 * Optional guardrail enforcement on the request path.
 *
 * The service is resolved with `serviceOption` so approval specs and deployments that do not
 * wire the guardrail module keep their existing behaviour. Only an enforced guardrail deny
 * blocks the guard; shadow verdicts are reported by the evaluator and never change it.
 */
function enforceGuardrail(
    requesterId: string,
    input: {
        readonly permission: string
        readonly actionType?: string
        readonly actionId?: string
        readonly resourceHash?: string
        readonly facts?: Readonly<Record<string, unknown>>
    }
): Effect.Effect<string | null, ApprovalForbidden> {
    return Effect.gen(function* () {
        const guardrails = yield* Effect.serviceOption(GuardrailPolicyService)
        if (!Option.isSome(guardrails)) return null
        const actor = yield* Effect.serviceOption(CurrentActor)
        if (
            !Option.isSome(actor) ||
            actor.value.kind !== 'user' ||
            actor.value.id !== requesterId
        ) {
            return null
        }
        const evaluation = yield* (
            guardrails.value.evaluate({
                permission: input.permission,
                scope: { kind: 'platform' },
                ...(input.facts === undefined ? {} : { facts: input.facts }),
                ...(input.actionType === undefined
                    ? {}
                    : { actionType: input.actionType }),
                ...(input.actionId === undefined
                    ? {}
                    : { actionId: input.actionId }),
                ...(input.resourceHash === undefined
                    ? {}
                    : { resourceHash: input.resourceHash }),
            }) as unknown as Effect.Effect<
                import('@deployer/identity-contracts/modules/guardrail/index').GuardrailActionDecision,
                unknown
            >
        ).pipe(
            Effect.catch((cause) =>
                Effect.fail(
                    new ApprovalForbidden({
                        reason:
                            cause instanceof Error
                                ? cause.message
                                : 'guardrail evaluation failed',
                    })
                )
            )
        )
        return evaluation.mode === 'enforce' &&
            evaluation.guardrail.verdict.kind === 'deny'
            ? evaluation.guardrail.verdict.reason
            : null
    })
}

type Normalized =
    | { readonly ok: true; readonly value: ApprovalActionBinding }
    | {
          readonly ok: false
          readonly error: ApprovalInvalid
      }

function normalizeBinding(input: {
    readonly actionType: string
    readonly actionId: string
    readonly resourceHash: string
}): Normalized {
    const actionType = input.actionType.trim()
    const actionId = input.actionId.trim()
    const resourceHash = input.resourceHash.trim()
    if (actionType.length === 0 || actionType.length > ACTION_TYPE_MAX) {
        return {
            ok: false,
            error: new ApprovalInvalid({
                reason: `actionType must be a non-empty string no longer than ${String(ACTION_TYPE_MAX)} characters`,
            }),
        }
    }
    if (actionId.length === 0 || actionId.length > ACTION_ID_MAX) {
        return {
            ok: false,
            error: new ApprovalInvalid({
                reason: `actionId must be a non-empty string no longer than ${String(ACTION_ID_MAX)} characters`,
            }),
        }
    }
    if (resourceHash.length === 0 || resourceHash.length > RESOURCE_HASH_MAX) {
        return {
            ok: false,
            error: new ApprovalInvalid({
                reason: `resourceHash must be a non-empty string no longer than ${String(RESOURCE_HASH_MAX)} characters`,
            }),
        }
    }
    return { ok: true, value: { actionType, actionId, resourceHash } }
}

function isExpired(row: AccessRequestRow, now: Date): boolean {
    if (row.status === 'expired') return true
    return (
        (row.status === 'pending' || row.status === 'approved') &&
        row.expiresAt.getTime() <= now.getTime()
    )
}

function isConsumed(row: AccessRequestRow): boolean {
    return row.status === 'consumed' || row.consumedAt !== null
}

function refusalFor(
    row: AccessRequestRow | null,
    actionHash: string,
    now: Date
): ApprovalFailure {
    if (row !== null) {
        if (isConsumed(row)) {
            return new ApprovalAlreadyConsumed({ actionHash })
        }
        if (isExpired(row, now)) {
            return new ApprovalExpired({
                requestId: row.id,
                actionHash,
            })
        }
    }
    return new ApprovalRequired({ actionHash })
}

function findLatest(
    repository: ApprovalRepositoryShape,
    lookup: {
        readonly requesterId: string
        readonly actionHash: string
        readonly actionType?: string | null
        readonly actionId?: string | null
        readonly resourceHash?: string | null
    }
): Effect.Effect<
    AccessRequestRow | null,
    ApprovalFailure,
    ApprovalRepository | DatabasePort
> {
    // Preserve compatibility with older test doubles that omit the classification lookup.
    const finder = repository.findLatestForAction
    if (typeof finder !== 'function') return Effect.succeed(null)
    return finder.call(repository, lookup) as Effect.Effect<
        AccessRequestRow | null,
        ApprovalFailure,
        ApprovalRepository | DatabasePort
    >
}

export type ApprovalServiceShape = {
    readonly request: (
        input: ApprovalRequestInput
    ) => Effect.Effect<
        AccessRequestRow,
        ApprovalFailure,
        | ApprovalRepository
        | CurrentActor
        | DatabasePort
        | HttpRequest
        | AuditService
    >
    readonly requestAction: (
        input: ApprovalActionRequestInput
    ) => Effect.Effect<
        AccessRequestRow,
        ApprovalFailure,
        | ApprovalRepository
        | CurrentActor
        | DatabasePort
        | HttpRequest
        | AuditService
    >
    readonly list: (
        filter: AccessRequestFilter
    ) => Effect.Effect<
        AccessRequestRow[],
        ApprovalFailure,
        ApprovalRepository | CurrentActor | DatabasePort | HttpRequest
    >
    readonly decide: (
        id: string,
        decision: AccessRequestVote,
        /** Why the approver decided; optional, and recorded on the audit row. */
        reason?: string
    ) => Effect.Effect<
        AccessRequestRow,
        ApprovalFailure,
        | ApprovalRepository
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
        ApprovalRepository | CurrentActor | DatabasePort | HttpRequest
    >
    /**
     * Action-bound guard for concrete high-risk actions: checks the policy, capability/bypass rules
     * and consumes the exact requester/actionHash/actionType/actionId/resourceHash approval once.
     */
    readonly requireAction: (
        input: ApprovalActionInput
    ) => Effect.Effect<
        void,
        ApprovalFailure,
        ApprovalRepository | CurrentActor | DatabasePort | HttpRequest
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
        ApprovalRepository | CurrentActor | DatabasePort | HttpRequest
    >
    /** Action-bound peer guard; the peer names the authenticated requester. */
    readonly requireActionFor: (
        requesterId: string,
        input: ApprovalActionInput
    ) => Effect.Effect<void, ApprovalFailure, ApprovalRepository | DatabasePort>
    readonly consume: (
        actionHash: string
    ) => Effect.Effect<
        { readonly consumed: boolean },
        ApprovalFailure,
        | ApprovalRepository
        | CurrentActor
        | DatabasePort
        | HttpRequest
        | AuditService
    >
    /** Action-bound consume API for the requester; exact binding + consume-once. */
    readonly consumeAction: (
        input: ApprovalActionInput
    ) => Effect.Effect<
        { readonly consumed: boolean },
        ApprovalFailure,
        | ApprovalRepository
        | CurrentActor
        | DatabasePort
        | HttpRequest
        | AuditService
    >
    /** Latest status for one bound action (dashboard/status surface), or null when never asked. */
    readonly statusFor: (
        input: ApprovalActionInput & { readonly requesterId?: string }
    ) => Effect.Effect<
        ApprovalActionStatus | null,
        ApprovalFailure,
        ApprovalRepository | CurrentActor | DatabasePort
    >
}

/**
 * Approvals are a CAPABILITY question for the DECIDER and a plain ask for the requester.
 *
 * Asking is not a permission: an account that cannot do something is exactly the account that needs to ask. Deciding is
 * `approval:approve`, requires a fresh passkey proof, and is refused to the requester — one person cannot be two.
 *
 * Tag and implementation together: the tag is the contract, `live` the one implementation. The repository is yielded by
 * each use case at the point it reads or writes the ledger.
 */
export class ApprovalService extends Context.Service<
    ApprovalService,
    ApprovalServiceShape
>()('identity/ApprovalService') {
    static readonly live = class ApprovalServiceImpl implements ApprovalServiceShape {
        /**
         * The one guard, for both callers: an in-process actor and a peer that names the actor it authenticated.
         */
        private guard(
            requesterId: string,
            permission: string,
            actionHash: string
        ): Effect.Effect<
            void,
            ApprovalFailure,
            ApprovalRepository | DatabasePort
        > {
            return Effect.gen(function* () {
                // The named capability must exist, or the guard would be protecting something nothing enforces.
                if (!isPermission(permission)) {
                    return yield* Effect.fail(
                        new ApprovalForbidden({
                            reason: `"${permission}" is not a permission this platform declares`,
                        })
                    )
                }

                const deniedByGuardrail = yield* enforceGuardrail(requesterId, {
                    permission,
                    facts: { actionHash },
                })
                if (deniedByGuardrail !== null) {
                    return yield* Effect.fail(
                        new ApprovalForbidden({ reason: deniedByGuardrail })
                    )
                }

                const repository = yield* ApprovalRepository

                // Holding the capability is the normal path: an approval is only for what the caller cannot do alone.
                const role = yield* repository.roleOf(requesterId)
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
                const approvers = yield* repository.countApprovers(
                    roleNamesWithPermission('approval:approve')
                )
                if (approvers < 2) return

                const now = new Date()
                const consumed = yield* repository.consume(
                    requesterId,
                    actionHash,
                    now
                )
                if (!consumed) {
                    const latest = yield* findLatest(repository, {
                        requesterId,
                        actionHash,
                    })
                    return yield* Effect.fail(
                        refusalFor(latest, actionHash, now)
                    )
                }
            })
        }

        /** Action-bound guard: validates the binding/policy, respects capable bypass, then consumes once. */
        private guardAction(
            requesterId: string,
            input: ApprovalActionInput
        ): Effect.Effect<
            void,
            ApprovalFailure,
            ApprovalRepository | DatabasePort
        > {
            return Effect.gen(function* () {
                const normalized = normalizeBinding(input)
                if (!normalized.ok) return yield* Effect.fail(normalized.error)
                const binding = normalized.value

                const policy = approvalActionPolicyFor(binding.actionType)
                if (policy === null) {
                    return yield* Effect.fail(
                        new ApprovalPolicyMissing({
                            actionType: binding.actionType,
                        })
                    )
                }
                if (
                    input.permission !== undefined &&
                    input.permission !== policy.permission
                ) {
                    return yield* Effect.fail(
                        new ApprovalInvalid({
                            reason: `"${input.permission}" does not match policy permission "${policy.permission}" for action type "${binding.actionType}"`,
                        })
                    )
                }

                const deniedByGuardrail = yield* enforceGuardrail(requesterId, {
                    permission: policy.permission,
                    actionType: binding.actionType,
                    actionId: binding.actionId,
                    resourceHash: binding.resourceHash,
                })
                if (deniedByGuardrail !== null) {
                    return yield* Effect.fail(
                        new ApprovalForbidden({ reason: deniedByGuardrail })
                    )
                }

                const repository = yield* ApprovalRepository
                const role = yield* repository.roleOf(requesterId)
                if (
                    policy.allowCapableBypass !== false &&
                    role !== null &&
                    roleHasPermission(role, policy.permission)
                ) {
                    return
                }

                // Solo installs degrade to the caller's step-up; no second approver exists.
                const approvers = yield* repository.countApprovers(
                    roleNamesWithPermission('approval:approve')
                )
                if (approvers < 2) return

                const hash = approvalActionHash(
                    binding.actionType,
                    binding.actionId,
                    binding.resourceHash
                )
                const now = new Date()
                const consumed = yield* repository.consumeAction({
                    requesterId,
                    actionHash: hash,
                    actionType: binding.actionType,
                    actionId: binding.actionId,
                    resourceHash: binding.resourceHash,
                    now,
                })
                if (consumed) return

                const latest = yield* findLatest(repository, {
                    requesterId,
                    actionHash: hash,
                    actionType: binding.actionType,
                    actionId: binding.actionId,
                    resourceHash: binding.resourceHash,
                })
                return yield* Effect.fail(refusalFor(latest, hash, now))
            })
        }

        private createAction(
            actorId: string,
            input: ApprovalActionRequestInput
        ): Effect.Effect<
            AccessRequestRow,
            ApprovalFailure,
            ApprovalRepository | DatabasePort | AuditService | HttpRequest
        > {
            return Effect.gen(function* () {
                const normalized = normalizeBinding(input)
                if (!normalized.ok) return yield* Effect.fail(normalized.error)
                const binding = normalized.value

                const policy = approvalActionPolicyFor(binding.actionType)
                if (policy === null) {
                    return yield* Effect.fail(
                        new ApprovalPolicyMissing({
                            actionType: binding.actionType,
                        })
                    )
                }
                if (
                    input.permission !== undefined &&
                    input.permission !== policy.permission
                ) {
                    return yield* Effect.fail(
                        new ApprovalInvalid({
                            reason: `"${input.permission}" does not match policy permission "${policy.permission}" for action type "${binding.actionType}"`,
                        })
                    )
                }
                const reason = input.reason.trim()
                if (reason.length === 0 || reason.length > REASON_MAX) {
                    return yield* Effect.fail(
                        new ApprovalInvalid({
                            reason: `reason must be a non-empty string no longer than ${String(REASON_MAX)} characters`,
                        })
                    )
                }

                const requestedTtl = input.ttlSec ?? policy.ttlSec
                const ttlSec = Math.max(
                    1,
                    Math.min(requestedTtl, policy.ttlSec)
                )
                const requestedQuorum =
                    input.requiredApprovals ?? policy.requiredApprovals
                const requiredApprovals = Math.max(
                    requestedQuorum,
                    policy.requiredApprovals
                )
                const hash = approvalActionHash(
                    binding.actionType,
                    binding.actionId,
                    binding.resourceHash
                )
                const repository = yield* ApprovalRepository
                const created = yield* repository.create({
                    permission: policy.permission,
                    requesterId: actorId,
                    via: null,
                    scope: input.scope,
                    actionHash: hash,
                    actionType: binding.actionType,
                    actionId: binding.actionId,
                    resourceHash: binding.resourceHash,
                    reason,
                    requiredApprovals,
                    ttlSec,
                    expiresAt: new Date(Date.now() + ttlSec * 1000),
                })

                const audit = yield* AuditService
                yield* audit.record({
                    action: 'approval-requested',
                    actorId,
                    detail: {
                        requestId: created.id,
                        permission: created.permission,
                        actionHash: created.actionHash,
                        actionType: created.actionType,
                        actionId: created.actionId,
                        resourceHash: created.resourceHash,
                        requiredApprovals: created.requiredApprovals,
                    },
                })
                return created
            })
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
                const hasBindingFields =
                    input.actionType !== undefined ||
                    input.actionId !== undefined ||
                    input.resourceHash !== undefined
                if (hasBindingFields) {
                    if (
                        input.actionType === undefined ||
                        input.actionId === undefined ||
                        input.resourceHash === undefined
                    ) {
                        return yield* Effect.fail(
                            new ApprovalInvalid({
                                reason: 'actionType, actionId and resourceHash must be provided together',
                            })
                        )
                    }
                    // Legacy `/approvals` callers that provide action binding use the canonical hash,
                    // not a caller-supplied one.
                    return yield* this.createAction(actor.id, {
                        actionType: input.actionType,
                        actionId: input.actionId,
                        resourceHash: input.resourceHash,
                        permission: input.permission,
                        scope: input.scope,
                        reason: input.reason,
                        ttlSec: input.ttlSec,
                        requiredApprovals: input.requiredApprovals,
                    })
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
                        new ApprovalPolicyMissing({
                            permission: input.permission,
                        })
                    )
                }

                const repository = yield* ApprovalRepository
                const now = Date.now()
                const ttlSec = Math.min(input.ttlSec, policy.ttlSec)
                const created = yield* repository.create({
                    permission: input.permission,
                    requesterId: actor.id,
                    via: null,
                    scope: input.scope,
                    actionHash: input.actionHash,
                    actionType: null,
                    actionId: null,
                    resourceHash: null,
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
                return created
            })
        }

        requestAction(
            input: ApprovalActionRequestInput
        ): ReturnType<ApprovalServiceShape['requestAction']> {
            return Effect.gen({ self: this }, function* () {
                const actor = yield* CurrentActor
                if (actor.kind !== 'user') {
                    return yield* Effect.fail(
                        new ApprovalForbidden({
                            reason: 'only a signed-in account can ask for approval',
                        })
                    )
                }
                return yield* this.createAction(actor.id, input)
            })
        }

        list(
            filter: AccessRequestFilter
        ): ReturnType<ApprovalServiceShape['list']> {
            return Effect.gen(function* () {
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

                const repository = yield* ApprovalRepository
                // Expire before reading, so the queue never shows a request that can no longer be approved.
                yield* repository.expireStale(new Date())
                return yield* repository.list(filter)
            })
        }

        decide(
            id: string,
            decision: AccessRequestVote,
            reason?: string
        ): ReturnType<ApprovalServiceShape['decide']> {
            return Effect.gen(function* () {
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

                const repository = yield* ApprovalRepository
                const request = yield* repository.findById(id)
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
                const now = new Date()
                if (isConsumed(request)) {
                    return yield* Effect.fail(
                        new ApprovalAlreadyConsumed({
                            actionHash: request.actionHash,
                        })
                    )
                }
                if (isExpired(request, now)) {
                    return yield* Effect.fail(
                        new ApprovalExpired({
                            requestId: request.id,
                            actionHash: request.actionHash,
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

                // Bind the decision to the proof that passed `assertCritical`, so the vote cannot be re-attributed to another
                // request or approver. A raw WebAuthn assertion would need the browser to send it HERE; this is the digest of the
                // verified proof, which is the same guarantee without re-implementing the ceremony.
                const proof = yield* stepUp.latestProof()
                const proofHash =
                    proof === null
                        ? null
                        : actionHash('approval.decide', id, actor.id, proof.id)

                const decided = yield* repository.vote(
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

        requireAction(
            input: ApprovalActionInput
        ): ReturnType<ApprovalServiceShape['requireAction']> {
            return Effect.gen({ self: this }, function* () {
                const actor = yield* CurrentActor
                if (actor.kind !== 'user') {
                    return yield* Effect.fail(
                        new ApprovalForbidden({
                            reason: 'a system caller cannot be approved for this action',
                        })
                    )
                }
                return yield* this.guardAction(actor.id, input)
            })
        }

        requireFor(
            requesterId: string,
            permission: string,
            actionHash: string
        ): ReturnType<ApprovalServiceShape['requireFor']> {
            return this.guard(requesterId, permission, actionHash)
        }

        requireActionFor(
            requesterId: string,
            input: ApprovalActionInput
        ): ReturnType<ApprovalServiceShape['requireActionFor']> {
            return this.guardAction(requesterId, input)
        }

        consume(
            actionHash: string
        ): ReturnType<ApprovalServiceShape['consume']> {
            return Effect.gen(function* () {
                const actor = yield* CurrentActor
                if (actor.kind !== 'user') {
                    return yield* Effect.fail(
                        new ApprovalForbidden({
                            reason: 'only the requester can spend an approval',
                        })
                    )
                }
                const repository = yield* ApprovalRepository
                const now = new Date()
                const consumed = yield* repository.consume(
                    actor.id,
                    actionHash,
                    now
                )
                if (!consumed) {
                    const latest = yield* findLatest(repository, {
                        requesterId: actor.id,
                        actionHash,
                    })
                    const audit = yield* AuditService
                    yield* audit.record({
                        action: 'approval-consumed',
                        actorId: actor.id,
                        detail: { actionHash, consumed: false },
                    })
                    if (latest !== null) {
                        if (isConsumed(latest)) {
                            return yield* Effect.fail(
                                new ApprovalAlreadyConsumed({ actionHash })
                            )
                        }
                        if (isExpired(latest, now)) {
                            return yield* Effect.fail(
                                new ApprovalExpired({
                                    requestId: latest.id,
                                    actionHash,
                                })
                            )
                        }
                    }
                    return { consumed: false }
                }

                const audit = yield* AuditService
                yield* audit.record({
                    action: 'approval-consumed',
                    actorId: actor.id,
                    detail: { actionHash, consumed },
                })
                return { consumed }
            })
        }

        consumeAction(
            input: ApprovalActionInput
        ): ReturnType<ApprovalServiceShape['consumeAction']> {
            return Effect.gen(function* () {
                const actor = yield* CurrentActor
                if (actor.kind !== 'user') {
                    return yield* Effect.fail(
                        new ApprovalForbidden({
                            reason: 'only the requester can spend an approval',
                        })
                    )
                }
                const normalized = normalizeBinding(input)
                if (!normalized.ok) return yield* Effect.fail(normalized.error)
                const binding = normalized.value
                const policy = approvalActionPolicyFor(binding.actionType)
                if (policy === null) {
                    return yield* Effect.fail(
                        new ApprovalPolicyMissing({
                            actionType: binding.actionType,
                        })
                    )
                }
                if (
                    input.permission !== undefined &&
                    input.permission !== policy.permission
                ) {
                    return yield* Effect.fail(
                        new ApprovalInvalid({
                            reason: `"${input.permission}" does not match policy permission "${policy.permission}" for action type "${binding.actionType}"`,
                        })
                    )
                }
                const hash = approvalActionHash(
                    binding.actionType,
                    binding.actionId,
                    binding.resourceHash
                )
                const repository = yield* ApprovalRepository
                const now = new Date()
                const consumed = yield* repository.consumeAction({
                    requesterId: actor.id,
                    actionHash: hash,
                    actionType: binding.actionType,
                    actionId: binding.actionId,
                    resourceHash: binding.resourceHash,
                    now,
                })
                const audit = yield* AuditService
                const detail = {
                    actionHash: hash,
                    actionType: binding.actionType,
                    actionId: binding.actionId,
                    resourceHash: binding.resourceHash,
                    consumed,
                }
                yield* audit.record({
                    action: 'approval-consumed',
                    actorId: actor.id,
                    detail,
                })
                if (!consumed) {
                    const latest = yield* findLatest(repository, {
                        requesterId: actor.id,
                        actionHash: hash,
                        actionType: binding.actionType,
                        actionId: binding.actionId,
                        resourceHash: binding.resourceHash,
                    })
                    return yield* Effect.fail(refusalFor(latest, hash, now))
                }
                return { consumed }
            })
        }

        statusFor(
            input: ApprovalActionInput & { readonly requesterId?: string }
        ): ReturnType<ApprovalServiceShape['statusFor']> {
            return Effect.gen(function* () {
                const normalized = normalizeBinding(input)
                if (!normalized.ok) return yield* Effect.fail(normalized.error)
                const binding = normalized.value
                let requesterId = input.requesterId
                if (requesterId === undefined) {
                    const actor = yield* CurrentActor
                    if (actor.kind !== 'user') {
                        return yield* Effect.fail(
                            new ApprovalForbidden({
                                reason: 'only a signed-in account can inspect approval status',
                            })
                        )
                    }
                    requesterId = actor.id
                }
                const hash = approvalActionHash(
                    binding.actionType,
                    binding.actionId,
                    binding.resourceHash
                )
                const repository = yield* ApprovalRepository
                const row = yield* findLatest(repository, {
                    requesterId,
                    actionHash: hash,
                    actionType: binding.actionType,
                    actionId: binding.actionId,
                    resourceHash: binding.resourceHash,
                })
                if (row === null) return null
                const now = new Date()
                const expired = isExpired(row, now)
                const consumed = isConsumed(row)
                const status: AccessRequestRow['status'] = consumed
                    ? 'consumed'
                    : expired
                      ? 'expired'
                      : row.status
                return {
                    actionType: binding.actionType,
                    actionId: binding.actionId,
                    resourceHash: binding.resourceHash,
                    actionHash: hash,
                    requestId: row.id,
                    status,
                    expired,
                    consumed,
                    expiresAt: row.expiresAt,
                    consumedAt: row.consumedAt,
                }
            })
        }
    }
}
