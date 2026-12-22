import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { access } from '@deployer/auth/authz/meta'
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/** The lifecycle of a request. A closed set, so a reader never has to interpret a free string. */
export const accessRequestStatusSchema = z.enum([
    'pending',
    'approved',
    'denied',
    'expired',
    'consumed',
])

export const accessRequestSchema = z.object({
    id: z.string(),
    /** The capability the requester wants to use. */
    permission: z.string(),
    requesterId: z.string(),
    /** Display name of the requester, so an approver does not decide on an opaque id. */
    requesterName: z.string().nullable(),
    via: z.string().nullable(),
    scope: z.record(z.string(), z.unknown()),
    /** sha256 of the canonical action; an approval is single-use and bound to exactly this. */
    actionHash: z.string(),
    /** Concrete high-risk action type; null/absent for legacy permission-only requests. */
    actionType: z.string().nullable().optional(),
    /** The target id the action is bound to; null/absent for legacy requests. */
    actionId: z.string().nullable().optional(),
    /** Canonical hash of the bound resource/tenant; null/absent for legacy requests. */
    resourceHash: z.string().nullable().optional(),
    reason: z.string(),
    requiredApprovals: z.number().int(),
    status: accessRequestStatusSchema,
    ttlSec: z.number().int(),
    expiresAt: z.coerce.date(),
    consumedAt: z.coerce.date().nullable(),
    createdAt: z.coerce.date(),
    /** Distinct people who said yes, so a UI can show "1 of 2". */
    approvals: z.number().int(),
})

export type AccessRequest = z.infer<typeof accessRequestSchema>

const approvalOps = standard.zod(accessRequestSchema, 'approvalRequest')

const actionBindingFields = {
    actionType: z.string().trim().min(1).max(128),
    actionId: z.string().trim().min(1).max(512),
    resourceHash: z.string().trim().min(1).max(256),
}

const requestBodySchema = z.object({
    permission: z.string().min(3),
    scope: z.record(z.string(), z.unknown()).default({}),
    actionHash: z.string().min(16),
    // Optional action-bound fields; when present the service binds the canonical action hash.
    actionType: actionBindingFields.actionType.optional(),
    actionId: actionBindingFields.actionId.optional(),
    resourceHash: actionBindingFields.resourceHash.optional(),
    reason: z.string().min(5),
    ttlSec: z.coerce.number().int().min(60).max(86_400).default(3600),
    requiredApprovals: z.coerce.number().int().min(1).max(3).default(1),
})

const actionRequestBodySchema = z.object({
    ...actionBindingFields,
    permission: z.string().min(3).optional(),
    scope: z.record(z.string(), z.unknown()).default({}),
    reason: z.string().trim().min(5).max(2000),
    ttlSec: z.coerce.number().int().min(60).max(86_400).optional(),
    requiredApprovals: z.coerce.number().int().min(1).max(3).optional(),
})

/**
 * Ask for a second person (`SEC-072`).
 *
 * Not a capability: every signed-in account may ask for what it cannot do alone. `actionHash` binds the approval to the
 * exact action, so approving "delete project X" cannot be replayed for "delete project Y".
 */
export const approvalRequestContract = approvalOps
    .create()
    .path('/approvals')
    .input((b) => b.body(requestBodySchema))
    .output(accessRequestSchema)
    .tags('Approvals')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .meta(
        access({
            self: true,
            reason: 'any signed-in caller may ask for something they cannot do alone',
        })
    )
    .build()

/**
 * Ask for an action-bound approval (`H06`).
 *
 * The policy for `actionType` supplies the required permission, quorum and TTL ceiling; the
 * service refuses with `approval_policy_missing` when no policy protects that action and writes
 * no ledger row. `actionHash` is the canonical hash of `(actionType, actionId, resourceHash)`.
 */
export const approvalRequestActionContract = approvalOps
    .create()
    .path('/approvals/action')
    .input((b) => b.body(actionRequestBodySchema))
    .output(accessRequestSchema)
    .tags('Approvals')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .meta(
        access({
            self: true,
            reason: 'any signed-in caller may ask for a protected action they cannot do alone',
        })
    )
    .build()

/** Pending (or filtered) requests an approver may act on; `approval:read`. */
export const approvalListContract = approvalOps
    .list()
    .path('/approvals')
    .input((b) =>
        b.query(
            z.object({
                status: accessRequestStatusSchema.default('pending'),
                actionType: z.string().trim().min(1).max(128).optional(),
                limit: z.coerce.number().int().min(1).max(100).default(50),
            })
        )
    )
    .output(z.object({ data: z.array(accessRequestSchema) }))
    .tags('Approvals')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * Approve or deny (`approval:approve`).
 *
 * Three refusals the service makes: the requester cannot decide their own request, the caller needs a fresh passkey
 * proof, and a request that expired or was already decided is not reopened.
 *
 * `reason` is optional: an approver may say WHY, and it is recorded on the audit row for that decision.
 */
export const approvalDecideContract = approvalOps
    .create()
    .path('/approvals/{id}/decide')
    .input((b) =>
        b.params(z.object({ id: z.uuid() })).body(
            z.object({
                decision: z.enum(['approve', 'deny']),
                reason: z.string().min(1).max(500).optional(),
            })
        )
    )
    .output(accessRequestSchema)
    .tags('Approvals')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * Spend an approved request (`SEC-072`).
 *
 * The requester calls this when it retries the action; the row is consumed ATOMICALLY only when the hash matches, so two
 * retries cannot both proceed on one approval. A guard calls the same store method inside the action it protects.
 */
export const approvalConsumeContract = approvalOps
    .create()
    .path('/approvals/consume')
    .input((b) => b.body(z.object({ actionHash: z.string().min(16) })))
    .output(z.object({ consumed: z.boolean() }))
    .tags('Approvals')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .meta(
        access({
            self: true,
            reason: 'only the requester spends their own approval; the service checks the actor',
        })
    )
    .build()

/**
 * The guard a PEER service calls before a protected action (`SEC-069`).
 *
 * Internal: a service authenticates the caller, then asks identity whether that caller holds the capability or has an
 * approval for exactly this action. The actor is named explicitly because a mesh call carries no browser session; the
 * mesh peer is what makes the claim trustworthy.
 */
export const approvalRequireContract = approvalOps
    .create()
    .path('/require')
    .input((b) =>
        b.body(
            z.object({
                requesterId: z.string().min(1),
                permission: z.string().min(3),
                actionHash: z.string().min(16),
                // Optional action binding; when all three are present the peer guard is action-bound.
                actionType: actionBindingFields.actionType.optional(),
                actionId: actionBindingFields.actionId.optional(),
                resourceHash: actionBindingFields.resourceHash.optional(),
            })
        )
    )
    .output(z.object({ allowed: z.literal(true) }))
    .tags('Approvals')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * Action-bound peer guard (`H06`).
 *
 * A mesh peer names the authenticated requester and the concrete action binding; identity
 * checks the action policy, consumes the exact approval once, and returns a typed refusal
 * (`approval_policy_missing`, `approval_expired`, `approval_already_consumed`,
 * `approval_required`).
 */
export const approvalRequireActionContract = approvalOps
    .create()
    .path('/require-action')
    .input((b) =>
        b.body(
            z.object({
                requesterId: z.string().min(1),
                ...actionBindingFields,
                permission: z.string().min(3).optional(),
            })
        )
    )
    .output(z.object({ allowed: z.literal(true) }))
    .tags('Approvals')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** The approval namespace the service exposes. */
export const approvalContract = oc.router({
    request: approvalRequestContract,
    requestAction: approvalRequestActionContract,
    list: approvalListContract,
    decide: approvalDecideContract,
    consume: approvalConsumeContract,
    require: approvalRequireContract,
    requireAction: approvalRequireActionContract,
})

export type ApprovalContract = typeof approvalContract
