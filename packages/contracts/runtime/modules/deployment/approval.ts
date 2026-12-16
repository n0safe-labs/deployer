import z from 'zod/v4'

import { deploymentSchema } from '@deployer/contracts-entities'
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * PROJ-089/DEPLOY-009 — the production approval gate.
 *
 * A deploy whose project setting `requireApprovalForProduction` is on does not
 * start: the deployment is created in `awaiting_approval`, one `deployment_approvals`
 * row records who asked and when the request stops being answerable, and the queue
 * job waits until a project owner/maintainer approves it. These procedures are the
 * contract the UI's approval action and inbox read.
 */

export const deploymentApprovalStatusSchema = z.enum([
    'pending',
    'approved',
    'rejected',
    'expired',
])
export type DeploymentApprovalStatus = z.infer<
    typeof deploymentApprovalStatusSchema
>

export const deploymentApprovalVoteDecisionSchema = z.enum([
    'approved',
    'rejected',
    'break_glass',
])
export type DeploymentApprovalVoteDecision = z.infer<
    typeof deploymentApprovalVoteDecisionSchema
>

export const deploymentApprovalVoteSchema = z.object({
    userId: z.string(),
    decision: deploymentApprovalVoteDecisionSchema,
    comment: z.string().nullable(),
    decidedAt: z.string(),
})
export type DeploymentApprovalVote = z.infer<
    typeof deploymentApprovalVoteSchema
>

export const deploymentApprovalSchema = z.object({
    id: z.uuid(),
    deploymentId: z.uuid(),
    status: deploymentApprovalStatusSchema,
    requestedBy: z.string().nullable(),
    requestedBySystem: z.string().nullable(),
    /** The project role a decider needs (`maintainer` or `owner`). */
    requiredRole: z.string(),
    /** How many distinct eligible people must approve. */
    requiredApprovals: z.number().int().min(1).max(10),
    /** Distinct approvals recorded so far. */
    approvals: z.number().int().min(0),
    rejected: z.boolean(),
    votes: z.array(deploymentApprovalVoteSchema),
    /** Caller-specific: the service sets it when this viewer may break glass. */
    breakGlassAllowed: z.boolean().optional(),
    /**
     * Caller-specific: whether THIS viewer can approve the request now (role,
     * allow-list, delegation, no self-approval except a sole project member and
     * no recorded vote). The UI enables the button from this answer, not from
     * its own reading of `requestedByYou`.
     */
    canApprove: z.boolean().optional(),
    decidedBy: z.string().nullable(),
    decidedAt: z.string().nullable(),
    comment: z.string().nullable(),
    expiresAt: z.string(),
    createdAt: z.string(),
    updatedAt: z.string(),
})
export type DeploymentApproval = z.infer<typeof deploymentApprovalSchema>

export const deploymentApprovalDecisionSchema = z.object({
    deployment: deploymentSchema,
    approval: deploymentApprovalSchema,
})

// ─── get approval ────────────────────────────────────────────────────────────

const deploymentApprovalOps = standard.zod(
    deploymentApprovalSchema,
    'deploymentApproval'
)

export const deploymentGetApprovalContract = deploymentApprovalOps
    .read()
    .input((b) => b.params((p) => p`/${p('id', z.uuid())}/approval`))
    .output(deploymentApprovalSchema.nullable())
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ─── list pending approvals (the inbox) ──────────────────────────────────────

export const deploymentListPendingApprovalsOutputSchema = z.object({
    items: z.array(
        deploymentApprovalSchema.extend({
            serviceId: z.uuid(),
            environment: z.string(),
        })
    ),
    total: z.number().int().min(0),
})
export type DeploymentListPendingApprovalsOutput = z.infer<
    typeof deploymentListPendingApprovalsOutputSchema
>

const deploymentPendingApprovalsOps = standard.zod(
    deploymentListPendingApprovalsOutputSchema,
    'deploymentPendingApprovals'
)

export const deploymentListPendingApprovalsContract =
    deploymentPendingApprovalsOps
        .list()
        // Two segments: a single-segment static sibling of `GET /deployments/{id}`
        // would be captured by the id route (the BFF's route-collision guard).
        .path('/approvals/pending')
        .input((b) =>
            b.query(
                z.object({
                    projectId: z.uuid().optional(),
                    serviceId: z.uuid().optional(),
                })
            )
        )
        .output(deploymentListPendingApprovalsOutputSchema)
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

// ─── approve ─────────────────────────────────────────────────────────────────

const deploymentApproveOps = standard.zod(
    deploymentApprovalDecisionSchema,
    'deploymentApprove'
)

export const deploymentApproveContract = deploymentApproveOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/${p('id', z.uuid())}/approve`)
            .body(z.object({ comment: z.string().max(2000).optional() }))
    )
    .output(deploymentApprovalDecisionSchema)
    .errors((e) => [
        // 404 unknown deployment; 409 not awaiting approval / already decided / expired;
        // 403 not a project maintainer (or approving your own request).
        ...standardDomainErrorContracts(e),
    ])
    .build()

// ─── reject ──────────────────────────────────────────────────────────────────

const deploymentRejectOps = standard.zod(
    deploymentApprovalDecisionSchema,
    'deploymentReject'
)

export const deploymentRejectContract = deploymentRejectOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/${p('id', z.uuid())}/reject`)
            .body(z.object({ reason: z.string().min(1).max(2000) }))
    )
    .output(deploymentApprovalDecisionSchema)
    .errors((e) => [
        // 404 unknown deployment; 409 not awaiting approval / already decided / expired;
        // 403 not a project maintainer.
        ...standardDomainErrorContracts(e),
    ])
    .build()

// ─── break glass ─────────────────────────────────────────────────────────────

const deploymentBreakGlassOps = standard.zod(
    deploymentApprovalDecisionSchema,
    'deploymentBreakGlass'
)

export const deploymentBreakGlassContract = deploymentBreakGlassOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/${p('id', z.uuid())}/break-glass`)
            .body(z.object({ reason: z.string().min(1).max(2000) }))
    )
    .output(deploymentApprovalDecisionSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
